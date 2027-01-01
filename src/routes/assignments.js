import { Router } from 'express';
import { z } from 'zod';
import { createFilter, pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { cancelAssignment, createAssignment, suggestMinutes, updateAssignment } from '../services/assignments.js';
import { closeAssignment } from '../services/attemptRunner.js';
import { idSchema, optional, parseId } from '../services/common.js';
import { arrangeQuestions } from '../services/grading.js';
import { hideAnswers } from '../services/snapshot.js';
import { findOwnSet, listVersionQuestions } from '../services/sets.js';

export const assignmentsRouter = Router();
const teacher = requireRole('teacher');

const ASSIGNMENT_SQL = `SELECT a.id, a.title, a.kind, a.class_id AS "classId", c.name AS "className",
    v.set_id AS "setId", a.version_id AS "versionId", a.practice_set_id AS "practiceSetId",
    a.opens_at AS "opensAt", a.closes_at AS "closesAt", a.duration_minutes AS "durationMinutes",
    a.shuffle_questions AS "shuffleQuestions", a.shuffle_options AS "shuffleOptions",
    a.result_release AS "resultRelease", a.send_reminder AS "sendReminder", u.full_name AS "teacherName",
    (SELECT COUNT(*) FROM version_questions vq WHERE vq.version_id = a.version_id) AS "questionCount",
    (SELECT COUNT(DISTINCT t.student_id) FROM attempts t
     WHERE t.assignment_id = a.id AND t.submitted_at IS NOT NULL) AS "submittedCount",
    (SELECT COUNT(*) FROM class_members m WHERE m.class_id = a.class_id) AS "memberCount",
    EXISTS (SELECT 1 FROM attempts t WHERE t.assignment_id = a.id) AS "hasAttempts",
    CASE WHEN a.opens_at > NOW() THEN 'upcoming'
         WHEN a.closes_at IS NULL OR a.closes_at > NOW() THEN 'open' ELSE 'closed' END AS status
  FROM assignments a
  JOIN quiz_set_versions v ON v.id = a.version_id
  JOIN quiz_sets s ON s.id = v.set_id
  LEFT JOIN classes c ON c.id = a.class_id
  LEFT JOIN users u ON u.id = a.teacher_id
  WHERE a.canceled_at IS NULL`;

// Các trường sinh viên được biết trước khi làm bài.
const toStudentView = ({ id, title, kind, classId, className, teacherName, practiceSetId, opensAt, closesAt, ...row }) => ({
    id,
    title,
    kind,
    classId,
    className,
    teacherName,
    practiceSetId,
    opensAt,
    closesAt,
    durationMinutes: row.durationMinutes,
    questionCount: row.questionCount,
    resultRelease: row.resultRelease,
    status: row.status,
});

// ---------- Danh sách và giao bài (F1) ----------

assignmentsRouter.get('/', teacher, async (req, res) => {
    const { classId } = z.object({ classId: optional(idSchema) }).parse(req.query);
    const filter = createFilter(['a.teacher_id = ?', req.user.id], ['a.class_id = ?', classId]);
    const { rows } = await pool.query(
        `${ASSIGNMENT_SQL} AND a.practice_set_id IS NULL AND ${filter.where()} ORDER BY a.opens_at DESC, a.id DESC`,
        filter.params
    );
    res.json(rows);
});

const dateSchema = z.iso.datetime({ offset: true, error: 'Giờ không hợp lệ' }).transform((text) => new Date(text));

const fieldsSchema = z.object({
    title: z.string().trim().min(1).max(200),
    opensAt: dateSchema,
    closesAt: dateSchema,
    durationMinutes: z.int().min(1).max(180),
    shuffleQuestions: z.boolean(),
    shuffleOptions: z.boolean(),
    resultRelease: z.enum(['submit', 'close']),
});

const createSchema = fieldsSchema.extend({
    classId: z.int().positive(),
    setId: z.int().positive(),
    kind: z.enum(['test', 'practice']).default('test'),
    shuffleQuestions: z.boolean().default(false),
    shuffleOptions: z.boolean().default(false),
    resultRelease: fieldsSchema.shape.resultRelease.optional(),
    sendReminder: z.boolean().default(true),
    confirmWarnings: z.boolean().default(false),
});

function checkClosesAt(opensAt, closesAt) {
    const fail = (message) => {
        throw new HttpError(400, message, { closesAt: message });
    };
    if (opensAt && closesAt <= opensAt) fail('Giờ đóng phải sau giờ mở');
    if (closesAt <= new Date()) fail('Giờ đóng phải sau giờ hiện tại');
}

async function findOwnAssignment(id, teacherId) {
    const { rows: [row] } = await pool.query(`${ASSIGNMENT_SQL} AND a.id = $1 AND a.teacher_id = $2`, [id, teacherId]);
    if (!row) throw new HttpError(404, 'Không tìm thấy bài');
    return row;
}

assignmentsRouter.post('/', teacher, async (req, res) => {
    const data = createSchema.parse(req.body);
    checkClosesAt(data.opensAt, data.closesAt);
    data.resultRelease ??= data.kind === 'test' ? 'close' : 'submit';
    const { id, warnings } = await createAssignment(req.user.id, data);
    // Giao diện hiện cảnh báo. Giáo viên bấm lần nữa thì gửi lại kèm confirmWarnings: true.
    if (warnings) return res.status(409).json({ message: 'Kiểm tra lại trước khi giao', warnings });
    res.status(201).json(await findOwnAssignment(id, req.user.id));
});

const previewSchema = z.object({ setId: z.int().positive(), shuffleQuestions: z.boolean(), shuffleOptions: z.boolean() });

// Đề của hai sinh viên mẫu, trộn bằng đúng hàm dùng khi làm bài thật. Không lưu gì.
assignmentsRouter.post('/preview-shuffle', teacher, async (req, res) => {
    const { setId, ...options } = previewSchema.parse(req.body);
    const set = await findOwnSet(setId, req.user.id);
    const questions = await listVersionQuestions(set.currentVersionId);
    const arrange = () =>
        arrangeQuestions(questions, options).map(({ versionQuestionId, position, snapshot, optionOrder }) => ({
            versionQuestionId,
            originalPosition: position,
            ...hideAnswers(snapshot, optionOrder),
        }));
    res.json({
        suggestedMinutes: suggestMinutes(questions.map((question) => question.snapshot.difficulty)),
        students: [arrange(), arrange()],
    });
});

// ---------- Một bài (F2) ----------

assignmentsRouter.get('/:id', requireRole('teacher', 'student'), async (req, res) => {
    const id = parseId(req);
    if (req.user.role === 'teacher') return res.json(await findOwnAssignment(id, req.user.id));
    const { rows: [row] } = await pool.query(
        `${ASSIGNMENT_SQL} AND a.id = $1 AND (
       (a.practice_set_id IS NULL AND EXISTS (SELECT 1 FROM class_members m WHERE m.class_id = a.class_id AND m.student_id = $2))
       OR (a.kind = 'practice' AND s.kind = 'practice' AND s.deleted_at IS NULL)
       OR (a.kind = 'ai_practice' AND s.owner_id = $2))`,
        [id, req.user.id]
    );
    if (!row) throw new HttpError(404, 'Không tìm thấy bài');
    const result = toStudentView(row);
    const { rows: attempts } = await pool.query(
        `SELECT id, attempt_no AS "attemptNo", submitted_at AS "submittedAt", score FROM attempts
     WHERE assignment_id = $1 AND student_id = $2 ORDER BY attempt_no DESC`,
        [id, req.user.id]
    );
    result.attempts = attempts;
    res.json(result);
});

assignmentsRouter.patch('/:id', teacher, async (req, res) => {
    const id = parseId(req);
    const changes = fieldsSchema.partial().parse(req.body);
    if (changes.closesAt) {
        const { closesAt } = await findOwnAssignment(id, req.user.id);
        // Chỉ xét giờ hiện tại khi giờ đóng thật sự đổi, để vẫn sửa được lúc xem đáp án của bài đã đóng.
        if (closesAt?.getTime() !== changes.closesAt.getTime()) checkClosesAt(null, changes.closesAt);
    }
    await updateAssignment(id, req.user.id, changes);
    res.json(await findOwnAssignment(id, req.user.id));
});

assignmentsRouter.delete('/:id', teacher, async (req, res) => {
    await cancelAssignment(parseId(req), req.user.id);
    res.status(204).end();
});

assignmentsRouter.post('/:id/close', teacher, async (req, res) => {
    const id = parseId(req);
    if (!(await closeAssignment(id, req.user.id))) throw new HttpError(404, 'Không tìm thấy bài đang mở');
    res.json(await findOwnAssignment(id, req.user.id));
});

// ---------- Email nhắc (G5) ----------

assignmentsRouter.get('/:id/emails', teacher, async (req, res) => {
    const { id } = await findOwnAssignment(parseId(req), req.user.id);
    const { rows } = await pool.query(
        `SELECT e.id, e.student_id AS "studentId", u.student_code AS "studentCode", u.full_name AS "fullName", u.email,
       e.type, e.status, e.send_at AS "sendAt", e.sent_at AS "sentAt", e.error
     FROM assignment_emails e JOIN users u ON u.id = e.student_id
     WHERE e.assignment_id = $1 ORDER BY e.id DESC`,
        [id]
    );
    res.json(rows);
});

const resendSchema = z.union([
    z.object({ all: z.literal(true) }),
    z.object({ ids: z.array(z.int().positive()).min(1).max(500) }),
]);

// Chỉ thư đã gửi lỗi mới gửi lại được.
assignmentsRouter.post('/:id/emails/resend', teacher, async (req, res) => {
    const { ids } = resendSchema.parse(req.body);
    const { id } = await findOwnAssignment(parseId(req), req.user.id);
    const filter = createFilter(['assignment_id = ?', id], ['id = ANY(?)', ids]);
    const result = await pool.query(
        `UPDATE assignment_emails SET status = 'pending', retry_count = 0, error = NULL, send_at = NOW()
     WHERE status = 'failed' AND ${filter.where()}`,
        filter.params
    );
    res.json({ queued: result.rowCount });
});