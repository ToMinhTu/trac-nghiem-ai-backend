import { Router } from 'express';
import { z } from 'zod';
import { insert, pool, update, withTransaction } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { scheduleForNewMembers } from '../services/assignmentEmails.js';
import { createAttemptLimiter } from '../services/attemptLimiter.js';
import {
    findOwnClass,
    findVisibleClass,
    getMemberIds,
    listClassMaterials,
    listPosts,
    listTeacherClasses,
} from '../services/classes.js';
import { requestToJoin, reviewRequests } from '../services/classRequests.js';
import { withNewClassCode } from '../services/codes.js';
import { idSchema, optional, parseId, toLike } from '../services/common.js';
import { fullNameSchema, studentCodeSchema } from '../services/accountSchemas.js';
import { notify } from '../services/notifications.js';
import { ASSIGNMENT_SQL } from './assignments.js';

export const classesRouter = Router();
export const classRequestsRouter = Router();

const teacher = requireRole('teacher');
const student = requireRole('student');
const both = requireRole('teacher', 'student');

// Trang lớp của giáo viên cần danh sách bài của lớp (trường assignments).
async function ownClassDetail(classId, teacherId) {
    const row = await findOwnClass(classId, teacherId);
    const { rows } = await pool.query(
        `${ASSIGNMENT_SQL} AND a.class_id = $1 AND a.practice_set_id IS NULL ORDER BY a.opens_at DESC, a.id DESC`,
        [classId]
    );
    return { ...row, assignments: rows };
}

// ---------- Lớp của giáo viên (B1) ----------

const createSchema = z.object({
    name: z.string().trim().min(1).max(100),
    subjectId: z.int().positive(),
    termName: z.string().trim().max(60).default(''),
});

classesRouter.get('/', teacher, async (req, res) => {
    res.json(await listTeacherClasses(req.user.id));
});

classesRouter.post('/', teacher, async (req, res) => {
    const data = createSchema.parse(req.body);
    const { rows: [subject] } = await pool.query('SELECT id FROM subjects WHERE id = $1 AND is_active', [data.subjectId]);
    if (!subject) throw new HttpError(400, 'Không tìm thấy môn', { subjectId: 'Không tìm thấy môn' });
    const id = await withNewClassCode((conn, code) =>
        insert(conn, 'classes', {
            teacher_id: req.user.id,
            subject_id: data.subjectId,
            name: data.name,
            term_name: data.termName,
            join_code: code,
        })
    );
    res.status(201).json(await ownClassDetail(id, req.user.id));
});

// ---------- Sinh viên xin vào lớp (B2) ----------

const codeSchema = z.string().trim().toUpperCase().min(1).max(20);
const codeLimiter = createAttemptLimiter({ max: 10, windowMs: 15 * 60_000 });

// Nhập sai mã 10 lần trong 15 phút thì phải chờ.
async function limitCodeTries(userId, work) {
    codeLimiter.check(userId);
    try {
        const result = await work();
        codeLimiter.reset(userId);
        return result;
    } catch (err) {
        if (err.status === 404) codeLimiter.fail(userId);
        throw err;
    }
}

// Phải đặt trước '/:id', nếu không Express hiểu "lookup" là một id.
classesRouter.get('/lookup', student, async (req, res) => {
    const code = codeSchema.parse(req.query.code);
    const found = await limitCodeTries(req.user.id, async () => {
        const { rows: [row] } = await pool.query(
            `SELECT c.id, c.name, s.name AS "subjectName", c.term_name AS "termName", u.full_name AS "teacherName",
         c.is_locked AS "isLocked",
         EXISTS (SELECT 1 FROM class_members m WHERE m.class_id = c.id AND m.student_id = $1) AS "isMember"
       FROM classes c JOIN subjects s ON s.id = c.subject_id JOIN users u ON u.id = c.teacher_id
       WHERE c.join_code = $2 AND c.is_archived = FALSE`,
            [req.user.id, code]
        );
        if (!row) throw new HttpError(404, 'Không tìm thấy lớp');
        return row;
    });
    res.json(found);
});

const joinSchema = z.object({ code: codeSchema, fullName: fullNameSchema, studentCode: studentCodeSchema });

const REQUEST_SQL = `SELECT r.id, r.class_id AS "classId", c.name AS "className", r.status, r.reason, r.created_at AS "createdAt"
  FROM class_requests r JOIN classes c ON c.id = r.class_id`;

export async function listMyRequests(studentId) {
    const { rows } = await pool.query(
        `${REQUEST_SQL} WHERE r.student_id = $1 AND r.status IN ('pending', 'rejected') ORDER BY r.created_at DESC`,
        [studentId]
    );
    return rows;
}

classRequestsRouter.post('/', student, async (req, res) => {
    const data = joinSchema.parse(req.body);
    const { id } = await limitCodeTries(req.user.id, () => requestToJoin(req.user, data));
    const { rows: [request] } = await pool.query(`${REQUEST_SQL} WHERE r.id = $1`, [id]);
    res.status(201).json(request);
});

classRequestsRouter.delete('/:id', student, async (req, res) => {
    const result = await pool.query("DELETE FROM class_requests WHERE id = $1 AND student_id = $2 AND status = 'pending'", [
        parseId(req),
        req.user.id,
    ]);
    if (result.rowCount === 0) throw new HttpError(404, 'Yêu cầu không còn chờ duyệt');
    res.status(204).end();
});

classesRouter.post('/:id/leave', student, async (req, res) => {
    const classId = parseId(req);
    const result = await pool.query('DELETE FROM class_members WHERE class_id = $1 AND student_id = $2', [classId, req.user.id]);
    if (result.rowCount === 0) throw new HttpError(404, 'Không tìm thấy lớp');
    res.status(204).end();
});

// ---------- Một lớp cụ thể ----------

classesRouter.get('/:id', teacher, async (req, res) => {
    res.json(await ownClassDetail(parseId(req), req.user.id));
});

const updateSchema = z
    .object({
        name: z.string().trim().min(1).max(100),
        termName: z.string().trim().max(60),
        isLocked: z.boolean(),
        isArchived: z.boolean(),
    })
    .partial();
const COLUMNS = { name: 'name', termName: 'term_name', isLocked: 'is_locked', isArchived: 'is_archived' };

classesRouter.patch('/:id', teacher, async (req, res) => {
    const data = updateSchema.parse(req.body);
    const { id } = await findOwnClass(parseId(req), req.user.id);
    if (data.isArchived) {
        const { rows: open } = await pool.query(
            `SELECT id FROM assignments WHERE class_id = $1 AND practice_set_id IS NULL AND canceled_at IS NULL
       AND closes_at > NOW() LIMIT 1`,
            [id]
        );
        if (open.length) throw new HttpError(409, 'Lớp còn bài chưa đóng nên chưa lưu trữ được');
    }
    const changes = Object.fromEntries(Object.entries(data).map(([name, value]) => [COLUMNS[name], value]));
    await update(pool, 'classes', id, changes);
    res.json(await ownClassDetail(id, req.user.id));
});

classesRouter.post('/:id/reset-code', teacher, async (req, res) => {
    const { id } = await findOwnClass(parseId(req), req.user.id);
    const joinCode = await withNewClassCode(async (conn, code) => {
        await conn.query('UPDATE classes SET join_code = $1 WHERE id = $2', [code, id]);
        return code;
    });
    res.json({ joinCode });
});

// ---------- Duyệt yêu cầu và thành viên (B3) ----------

classesRouter.get('/:id/requests', teacher, async (req, res) => {
    const { id } = await findOwnClass(parseId(req), req.user.id);
    const { rows } = await pool.query(
        `SELECT r.id, r.student_id AS "studentId", r.student_code AS "studentCode", r.full_name AS "fullName", u.email,
       r.created_at AS "createdAt"
     FROM class_requests r JOIN users u ON u.id = r.student_id
     WHERE r.class_id = $1 AND r.status = 'pending' ORDER BY r.created_at, r.id`,
        [id]
    );
    res.json(rows);
});

const reviewSchema = z.object({
    ids: z.array(z.int().positive()).min(1).max(500),
    action: z.enum(['accept', 'reject']),
    reason: z.string().trim().max(200).nullish(),
});

classesRouter.post('/:id/requests/review', teacher, async (req, res) => {
    const { ids, action, reason } = reviewSchema.parse(req.body);
    const review = { ids: [...new Set(ids)], action, reason: reason || null };
    // Người vào lớp muộn cũng nhận thư nhắc cho các bài chưa đóng.
    res.json(await reviewRequests(req.user.id, parseId(req), review, scheduleForNewMembers));
});

const memberFilter = z.object({ keyword: optional(z.string().trim().max(100)) });

classesRouter.get('/:id/members', teacher, async (req, res) => {
    const { keyword } = memberFilter.parse(req.query);
    const { id } = await findOwnClass(parseId(req), req.user.id);
    const { rows } = await pool.query(
        `SELECT u.id AS "studentId", u.student_code AS "studentCode", u.full_name AS "fullName", u.email, m.joined_at AS "joinedAt"
     FROM class_members m JOIN users u ON u.id = m.student_id
     WHERE m.class_id = $1 AND (u.full_name ILIKE $2 OR u.email ILIKE $2 OR u.student_code ILIKE $2)
     ORDER BY u.student_code, u.id`,
        [id, toLike(keyword ?? '')]
    );
    res.json(rows);
});

classesRouter.delete('/:id/members/:userId', teacher, async (req, res) => {
    const { id } = await findOwnClass(parseId(req), req.user.id);
    // Chỉ bỏ khỏi lớp. Bài làm và điểm cũ giữ nguyên.
    const result = await pool.query('DELETE FROM class_members WHERE class_id = $1 AND student_id = $2', [
        id,
        parseId(req, 'userId'),
    ]);
    if (result.rowCount === 0) throw new HttpError(404, 'Sinh viên không có trong lớp');
    res.status(204).end();
});

// ---------- Thông báo và tài liệu của lớp (B4) ----------

classesRouter.get('/:id/posts', both, async (req, res) => {
    const { id } = await findVisibleClass(parseId(req), req.user);
    res.json(await listPosts(id));
});

const postSchema = z.object({ content: z.string().trim().min(1).max(1000) });

classesRouter.post('/:id/posts', teacher, async (req, res) => {
    const { content } = postSchema.parse(req.body);
    const { id, name } = await findOwnClass(parseId(req), req.user.id);
    const post = await withTransaction(async (conn) => {
        const postId = await insert(conn, 'class_posts', { class_id: id, content });
        await notify(conn, await getMemberIds(conn, id), {
            eventKey: `class-post:${postId}`,
            title: `Lớp ${name} có thông báo mới`,
            link: `/my-classes/${id}?tab=posts`,
        });
        return { id: postId, content, createdAt: new Date() };
    });
    res.status(201).json(post);
});

classesRouter.delete('/:id/posts/:postId', teacher, async (req, res) => {
    const { id } = await findOwnClass(parseId(req), req.user.id);
    const result = await pool.query('DELETE FROM class_posts WHERE id = $1 AND class_id = $2', [parseId(req, 'postId'), id]);
    if (result.rowCount === 0) throw new HttpError(404, 'Không tìm thấy thông báo');
    res.status(204).end();
});

classesRouter.get('/:id/materials', both, async (req, res) => {
    const { id } = await findVisibleClass(parseId(req), req.user);
    res.json(await listClassMaterials(id, req.user));
});

classesRouter.post('/:id/materials', teacher, async (req, res) => {
    const { materialId } = z.object({ materialId: idSchema }).parse(req.body);
    const { id, name } = await findOwnClass(parseId(req), req.user.id);
    const { rows: [material] } = await pool.query(
        'SELECT id, title FROM study_materials WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL',
        [materialId, req.user.id]
    );
    if (!material) throw new HttpError(404, 'Không tìm thấy tài liệu của bạn');
    await withTransaction(async (conn) => {
        await conn.query('INSERT INTO class_materials (class_id, material_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, materialId]);
        await notify(conn, await getMemberIds(conn, id), {
            eventKey: `class-material:${id}:${materialId}`,
            title: `Lớp ${name} có tài liệu mới: ${material.title}`.slice(0, 200),
            link: `/my-classes/${id}?tab=materials`,
        });
    });
    res.status(201).json({ materialId });
});

// Chỉ bỏ liên kết. Tài liệu gốc và tiến độ đọc của sinh viên vẫn còn.
classesRouter.delete('/:id/materials/:materialId', teacher, async (req, res) => {
    const { id } = await findOwnClass(parseId(req), req.user.id);
    const result = await pool.query('DELETE FROM class_materials WHERE class_id = $1 AND material_id = $2', [
        id,
        parseId(req, 'materialId'),
    ]);
    if (result.rowCount === 0) throw new HttpError(404, 'Tài liệu không có trong lớp');
    res.status(204).end();
});