import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { useAi } from '../services/aiGuard.js';
import { reviewClass } from '../services/aiReview.js';
import { submitExpired } from '../services/attemptRunner.js';
import { findOwnClass, getMemberIds } from '../services/classes.js';
import { average, getAssignmentResults, getClassProgress, getClassSummary } from '../services/classResults.js';
import { getAssignmentStats } from '../services/classStats.js';
import { parseId } from '../services/common.js';
import { remind } from '../services/reminders.js';
import { buildAssignmentFile, buildClassFile, toFileName } from '../services/scoreFiles.js';

// Kết quả của một bài: khai báo dưới /api/assignments. Kết quả của cả lớp: khai báo dưới /api/classes.
export const assignmentResultsRouter = Router();
export const classResultsRouter = Router();
const teacher = requireRole('teacher');

// ---------- Kết quả của một bài ----------

// Nộp các bài vừa hết giờ trước, để số liệu không còn bài Đang làm đã quá hạn.
async function loadAssignment(req) {
    const id = parseId(req);
    const { rows: [assignment] } = await pool.query(
        `SELECT a.id, a.title, a.kind, a.class_id AS "classId", c.name AS "className", a.version_id AS "versionId",
       a.practice_set_id AS "practiceSetId", a.opens_at AS "opensAt", a.closes_at AS "closesAt"
     FROM assignments a LEFT JOIN classes c ON c.id = a.class_id
     WHERE a.id = $1 AND a.teacher_id = $2 AND a.canceled_at IS NULL`,
        [id, req.user.id]
    );
    if (!assignment) throw new HttpError(404, 'Không tìm thấy bài');
    if (assignment.opensAt > new Date()) throw new HttpError(409, 'Bài chưa mở nên chưa có kết quả');
    await submitExpired({ assignmentId: id });
    return assignment;
}

// Bảng điểm chỉ có ở bài giao cho lớp. Đề ôn tập công khai chỉ có thống kê.
async function loadClassAssignment(req) {
    const assignment = await loadAssignment(req);
    if (assignment.practiceSetId) throw new HttpError(404, 'Đề ôn tập công khai không có bảng điểm');
    return assignment;
}

const summarize = (scores) => ({
    average: average(scores),
    highest: scores.length ? Math.max(...scores) : null,
    lowest: scores.length ? Math.min(...scores) : null,
});

assignmentResultsRouter.get('/:id/results', teacher, async (req, res) => {
    const assignment = await loadClassAssignment(req);
    const results = await getAssignmentResults(assignment);
    const scores = results.map((row) => row.score).filter((score) => score !== null);
    const { id, title, kind, className, closesAt } = assignment;
    res.json({
        assignment: { id, title, kind, className, closesAt },
        summary: { submitted: scores.length, total: results.length, ...summarize(scores) },
        results,
    });
});

const RANGES = [[0, 2], [2, 4], [4, 6], [6, 8], [8, 10]];

assignmentResultsRouter.get('/:id/stats', teacher, async (req, res) => {
    const assignment = await loadAssignment(req);
    const { scores, ...stats } = await getAssignmentStats(assignment.id, assignment.versionId);
    res.json({
        ...stats,
        ...summarize(scores),
        // Mỗi khoảng gồm mốc dưới, không gồm mốc trên. Riêng khoảng cuối gồm cả điểm 10.
        distribution: RANGES.map(([from, to]) => ({
            label: `${from}-${to}`,
            count: scores.filter((score) => score >= from && (score < to || (to === 10 && score === 10))).length,
        })),
    });
});

const fileQuery = z.object({ fileName: z.string().max(200).optional() });

assignmentResultsRouter.get('/:id/export', teacher, async (req, res) => {
    const { fileName } = fileQuery.parse(req.query);
    const assignment = await loadClassAssignment(req);
    const file = await buildAssignmentFile(assignment, await getAssignmentResults(assignment));
    res.attachment(toFileName(fileName, `${assignment.className} - ${assignment.title}`)).send(file);
});

// Nhắc mọi người chưa nộp (G1).
assignmentResultsRouter.post('/:id/remind', teacher, async (req, res) => {
    const { id, classId, title, closesAt } = await loadClassAssignment(req);
    if (closesAt <= new Date()) throw new HttpError(409, 'Bài đã đóng');
    const { rows: submitted } = await pool.query(
        'SELECT student_id AS id FROM attempts WHERE assignment_id = $1 AND submitted_at IS NOT NULL',
        [id]
    );
    const done = new Set(submitted.map((row) => row.id));
    const waiting = (await getMemberIds(pool, classId)).filter((studentId) => !done.has(studentId));
    const reminded = await remind(waiting, {
        scope: `assignment:${id}`,
        title: `Giáo viên nhắc bạn làm bài: ${title}`,
        link: `/tests/${id}`,
    });
    res.json({ reminded });
});

// ---------- AI nhận xét lớp (D9) ----------

const MIN_SUBMISSIONS = 5;
const LOW_SCORE = 5;
const REVIEW_BELOW = 60;

async function getReviewData(assignment) {
    const stats = await getAssignmentStats(assignment.id, assignment.versionId);
    const results = await getAssignmentResults(assignment);
    return {
        stats,
        view: {
            topics: stats.topics,
            questions: stats.questions
                .filter((question) => question.percent < REVIEW_BELOW)
                .map(({ versionQuestionId, position, content, topicName, percent }) => ({
                    versionQuestionId,
                    position,
                    content,
                    topicName,
                    percent,
                })),
            lowScores: results
                .filter((row) => row.score !== null && row.score < LOW_SCORE)
                .map(({ studentId, studentCode, fullName, score }) => ({ studentId, studentCode, fullName, score })),
        },
    };
}

const toReviewView = (result, reviewedCount, { stats, view }) => {
    const { mock = false, ...review } = result ?? {};
    return { mock, submittedCount: stats.submittedCount, reviewedCount, review: result ? review : null, stats: view };
};

// Chỉ đọc nhận xét đã lưu, không gọi AI.
assignmentResultsRouter.get('/:id/ai-review', teacher, async (req, res) => {
    const assignment = await loadClassAssignment(req);
    const { rows: [saved] } = await pool.query(
        `SELECT result, submitted_count AS "submittedCount" FROM ai_reviews
     WHERE kind = 'class_review' AND assignment_id = $1 ORDER BY id DESC LIMIT 1`,
        [assignment.id]
    );
    // Nhận xét mẫu không còn được dùng khi đã bật Gemini thật.
    const current = saved && (!saved.result.mock || config.ai.mock) ? saved : null;
    res.json(toReviewView(current?.result, current?.submittedCount ?? 0, await getReviewData(assignment)));
});

assignmentResultsRouter.post('/:id/ai-review', teacher, async (req, res) => {
    const assignment = await loadClassAssignment(req);
    const data = await getReviewData(assignment);
    const count = data.stats.submittedCount;
    // Kiểm tra trước useAi, để chưa đủ bài thì không mất lượt.
    if (count < MIN_SUBMISSIONS) throw new HttpError(409, `Cần ít nhất ${MIN_SUBMISSIONS} bài nộp, hiện có ${count}`);
    const result = await useAi(req.user, 'class_review', () => reviewClass(data.stats));
    await pool.query(
        `INSERT INTO ai_reviews (kind, user_id, assignment_id, result, submitted_count) VALUES ('class_review', $1, $2, $3, $4)`,
        [req.user.id, assignment.id, JSON.stringify(result), count]
    );
    res.json(toReviewView(result, count, data));
});

// ---------- Kết quả của cả lớp ----------

async function loadClass(req) {
    const found = await findOwnClass(parseId(req), req.user.id);
    await submitExpired(); // nộp mọi bài đã hết giờ trước khi tính điểm
    return found;
}

classResultsRouter.get('/:id/results', teacher, async (req, res) => {
    const { id } = await loadClass(req);
    res.json(await getClassSummary(id));
});

classResultsRouter.get('/:id/results/export', teacher, async (req, res) => {
    const { fileName } = fileQuery.parse(req.query);
    const { id, name } = await loadClass(req);
    res.attachment(toFileName(fileName, `${name} - tổng kết`)).send(await buildClassFile(name, await getClassSummary(id)));
});

// Theo dõi tiến độ (B6). isReminded: đã được nhắc trong 24 giờ qua.
classResultsRouter.get('/:id/progress', teacher, async (req, res) => {
    const { id } = await loadClass(req);
    const { rows } = await pool.query(
        `SELECT DISTINCT user_id AS "studentId" FROM notifications
     WHERE event_key LIKE $1 AND created_at > NOW() - INTERVAL '24 hours'`,
        [`remind:class:${id}:%`]
    );
    const reminded = new Set(rows.map((row) => row.studentId));
    const students = await getClassProgress(id);
    res.json(students.map((student) => ({ ...student, isReminded: reminded.has(student.studentId) })));
});

const remindSchema = z.object({ studentIds: z.array(z.int().positive()).min(1).max(500) });

classResultsRouter.post('/:id/remind', teacher, async (req, res) => {
    const studentIds = [...new Set(remindSchema.parse(req.body).studentIds)];
    const { id, name } = await findOwnClass(parseId(req), req.user.id);
    const members = new Set(await getMemberIds(pool, id));
    if (studentIds.some((studentId) => !members.has(studentId))) throw new HttpError(400, 'Có sinh viên không thuộc lớp');

    // Bài đang mở mà từng sinh viên chưa nộp, bài sắp đóng nhất đứng đầu.
    const { rows: waiting } = await pool.query(
        `SELECT cm.student_id AS "studentId", a.id FROM class_members cm
     JOIN assignments a ON a.class_id = cm.class_id AND a.practice_set_id IS NULL AND a.canceled_at IS NULL
     WHERE cm.class_id = $1 AND a.opens_at <= NOW() AND a.closes_at > NOW() AND NOT EXISTS (
       SELECT 1 FROM attempts t WHERE t.assignment_id = a.id AND t.student_id = cm.student_id AND t.submitted_at IS NOT NULL)
     ORDER BY a.closes_at`,
        [id]
    );
    const reminded = [];
    for (const studentId of studentIds) {
        const assignment = waiting.find((row) => row.studentId === studentId);
        const link = assignment ? `/tests/${assignment.id}` : `/my-classes/${id}`;
        reminded.push(...(await remind([studentId], { scope: `class:${id}`, title: `Giáo viên lớp ${name} nhắc bạn học bài`, link })));
    }
    res.json({ reminded });
});