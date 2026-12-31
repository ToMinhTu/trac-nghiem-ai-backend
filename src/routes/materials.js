import { Router } from 'express';
import { z } from 'zod';
import { insert, pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { parseId } from '../services/common.js';

export const materialsRouter = Router();
const teacher = requireRole('teacher');

const WORDS_PER_MINUTE = 200;
const countReadMinutes = (body) => Math.max(1, Math.ceil(body.split(/\s+/).length / WORDS_PER_MINUTE));

const LIST_SQL = `SELECT m.id, m.title, m.course_term_id AS "courseTermId", s.name AS "subjectName", mj.name AS "majorName",
    mj.level, ct.year_no AS "yearNo", ct.term_no AS "termNo", m.topic_id AS "topicId", t.name AS "topicName",
    m.read_minutes AS "readMinutes", m.created_at AS "createdAt"
  FROM study_materials m
  JOIN course_terms ct ON ct.id = m.course_term_id
  JOIN subjects s ON s.id = ct.subject_id
  JOIN majors mj ON mj.id = ct.major_id
  JOIN topics t ON t.id = m.topic_id`;

materialsRouter.get('/', teacher, async (req, res) => {
    const { rows } = await pool.query(`${LIST_SQL} WHERE m.owner_id = $1 AND m.deleted_at IS NULL ORDER BY m.id DESC`, [req.user.id]);
    res.json(rows);
});

const createSchema = z.object({
    courseTermId: z.int().positive(),
    topicId: z.int().positive(),
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(20).max(20_000),
    example: z.string().trim().max(1000).nullish(),
});

materialsRouter.post('/', teacher, async (req, res) => {
    const data = createSchema.parse(req.body);
    const { rows: [term] } = await pool.query(
        `SELECT ct.id, t.id AS "topicId" FROM course_terms ct
     LEFT JOIN topics t ON t.subject_id = ct.subject_id AND t.id = $1 WHERE ct.id = $2`,
        [data.topicId, data.courseTermId]
    );
    if (!term) throw new HttpError(400, 'Không tìm thấy học kì', { courseTermId: 'Không tìm thấy học kì' });
    if (!term.topicId) throw new HttpError(400, 'Chương không thuộc môn này', { topicId: 'Chương không thuộc môn này' });
    const id = await insert(pool, 'study_materials', {
        course_term_id: data.courseTermId,
        topic_id: data.topicId,
        owner_id: req.user.id,
        title: data.title,
        body: data.body,
        example: data.example || null,
        read_minutes: countReadMinutes(data.body),
    });
    const { rows: [row] } = await pool.query(`${LIST_SQL} WHERE m.id = $1`, [id]);
    res.status(201).json(row);
});

// Mọi sinh viên đọc được mọi tài liệu, không xét ngành (QT16).
materialsRouter.get('/:id', requireRole('teacher', 'student'), async (req, res) => {
    const { rows: [row] } = await pool.query(
        `SELECT m.id, m.title, m.body, m.example, m.read_minutes AS "readMinutes", m.course_term_id AS "courseTermId",
       m.topic_id AS "topicId", t.name AS "topicName", s.name AS "subjectName", u.full_name AS "ownerName",
       m.owner_id = $1 AS "isOwner",
       EXISTS (SELECT 1 FROM material_progress p WHERE p.material_id = m.id AND p.user_id = $2) AS "isDone",
       (SELECT n.id FROM study_materials n
        WHERE n.course_term_id = m.course_term_id AND n.deleted_at IS NULL AND (n.topic_id, n.id) > (m.topic_id, m.id)
        ORDER BY n.topic_id, n.id LIMIT 1) AS "nextMaterialId"
     FROM study_materials m
     JOIN topics t ON t.id = m.topic_id
     JOIN course_terms ct ON ct.id = m.course_term_id
     JOIN subjects s ON s.id = ct.subject_id
     JOIN users u ON u.id = m.owner_id
     WHERE m.id = $3 AND m.deleted_at IS NULL`,
        [req.user.id, req.user.id, parseId(req)]
    );
    if (!row) throw new HttpError(404, 'Không tìm thấy tài liệu');
    res.json(row);
});

materialsRouter.put('/:id/progress', requireRole('student'), async (req, res) => {
    const { isDone } = z.object({ isDone: z.boolean() }).parse(req.body);
    const id = parseId(req);
    const { rows: [row] } = await pool.query('SELECT id FROM study_materials WHERE id = $1 AND deleted_at IS NULL', [id]);
    if (!row) throw new HttpError(404, 'Không tìm thấy tài liệu');
    // Bấm Đã học hai lần không lỗi, vì dòng thứ hai bị bỏ qua.
    if (isDone) await pool.query('INSERT INTO material_progress (user_id, material_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.id, id]);
    else await pool.query('DELETE FROM material_progress WHERE user_id = $1 AND material_id = $2', [req.user.id, id]);
    res.json({ isDone });
});

materialsRouter.delete('/:id', teacher, async (req, res) => {
    const result = await pool.query(
        'UPDATE study_materials SET deleted_at = NOW() WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL',
        [parseId(req), req.user.id]
    );
    if (result.rowCount === 0) throw new HttpError(404, 'Không tìm thấy tài liệu');
    res.status(204).end();
});