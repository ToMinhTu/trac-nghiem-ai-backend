import { Router } from 'express';
import { z } from 'zod';
import { createFilter, pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { idSchema, optional, pageSchema, parseId, toLike } from '../services/common.js';
import { getProgress } from '../services/studyQueries.js';

// Môn học theo học kì (I1, I2) và trang Tất cả tài liệu ôn (I4).
export const courseTermsRouter = Router();
export const libraryRouter = Router();
const both = requireRole('teacher', 'student');

const TERM_SQL = `SELECT ct.id, s.id AS "subjectId", s.name AS "subjectName", m.id AS "majorId", m.name AS "majorName", m.level,
    ct.year_no AS "yearNo", ct.term_no AS "termNo", ct.category
  FROM course_terms ct JOIN subjects s ON s.id = ct.subject_id JOIN majors m ON m.id = ct.major_id`;

const withTermName = (row) => ({ ...row, termName: `Năm ${row.yearNo}, học kì ${row.termNo}` });

// Không xét ngành của sinh viên: ai cũng xem được mọi ngành (QT16).
courseTermsRouter.get('/', both, async (req, res) => {
    const { majorId } = z.object({ majorId: idSchema }).parse(req.query);
    const { rows } = await pool.query(
        `${TERM_SQL} WHERE ct.major_id = $1 AND s.is_active ORDER BY ct.year_no, ct.term_no, ct.id`,
        [majorId]
    );
    // Một truy vấn cho mọi môn, thay vì mỗi môn một truy vấn.
    const progress = await getProgress(req.user.id, rows.map((row) => row.id));
    res.json(rows.map((row) => ({ ...withTermName(row), progress: progress.get(row.id) })));
});

courseTermsRouter.get('/:id', both, async (req, res) => {
    const id = parseId(req);
    const { rows: [term] } = await pool.query(`${TERM_SQL} WHERE ct.id = $1`, [id]);
    if (!term) throw new HttpError(404, 'Không tìm thấy học kì');
    const { rows: materials } = await pool.query(
        `SELECT m.id, m.title, m.topic_id AS "topicId", t.name AS "topicName", m.read_minutes AS "readMinutes",
       EXISTS (SELECT 1 FROM material_progress p WHERE p.material_id = m.id AND p.user_id = $1) AS "isDone"
     FROM study_materials m JOIN topics t ON t.id = m.topic_id
     WHERE m.course_term_id = $2 AND m.deleted_at IS NULL ORDER BY m.topic_id, m.id`,
        [req.user.id, id]
    );
    const { rows: practiceSets } = await pool.query(
        `SELECT a.id AS "assignmentId", s.id AS "setId", s.title, u.full_name AS "ownerName", a.duration_minutes AS "durationMinutes",
       (SELECT COUNT(*) FROM version_questions vq WHERE vq.version_id = s.current_version_id) AS "questionCount",
       (SELECT MAX(t.score) FROM attempts t
        WHERE t.assignment_id = a.id AND t.student_id = $1 AND t.submitted_at IS NOT NULL) AS "bestScore"
     FROM quiz_sets s JOIN assignments a ON a.practice_set_id = s.id JOIN users u ON u.id = s.owner_id
     WHERE s.course_term_id = $2 AND s.kind = 'practice' AND s.deleted_at IS NULL ORDER BY s.id`,
        [req.user.id, id]
    );
    const progress = await getProgress(req.user.id, [id]);
    res.json({ ...withTermName(term), progress: progress.get(id), materials, practiceSets });
});

// ---------- Tất cả tài liệu ôn ----------

const PAGE_SIZE = 20;

const librarySchema = z.object({
    keyword: optional(z.string().trim().max(200)),
    type: optional(z.enum(['material', 'set'])),
    level: optional(z.enum(['college', 'university'])),
    majorId: optional(idSchema),
    subjectId: optional(idSchema),
    yearNo: optional(z.coerce.number().int().min(1).max(4)),
    termNo: optional(z.coerce.number().int().min(1).max(2)),
    page: pageSchema,
});

// Gộp tài liệu và đề ôn công khai. Đề kiểm tra và đề AI cá nhân không được có ở đây (I4).
const ITEMS_SQL = `SELECT 'material' AS type, m.id, NULL::int AS assignment_id, m.title, m.course_term_id, m.read_minutes, m.created_at
  FROM study_materials m WHERE m.deleted_at IS NULL
  UNION ALL
  SELECT 'set', s.id, a.id, s.title, s.course_term_id, NULL, v.created_at
  FROM quiz_sets s JOIN quiz_set_versions v ON v.id = s.current_version_id JOIN assignments a ON a.practice_set_id = s.id
  WHERE s.kind = 'practice' AND s.deleted_at IS NULL`;

libraryRouter.get('/', both, async (req, res) => {
    const { keyword, page, ...data } = librarySchema.parse(req.query);
    const filter = createFilter(
        ['x.title ILIKE ?', keyword && toLike(keyword)],
        ['x.type = ?', data.type],
        ['m.level = ?', data.level],
        ['m.id = ?', data.majorId],
        ['s.id = ?', data.subjectId],
        ['ct.year_no = ?', data.yearNo],
        ['ct.term_no = ?', data.termNo]
    );
    const from = `FROM (${ITEMS_SQL}) x
    JOIN course_terms ct ON ct.id = x.course_term_id
    JOIN subjects s ON s.id = ct.subject_id
    JOIN majors m ON m.id = ct.major_id
    WHERE ${filter.where()}`;
    const { rows: [{ total }] } = await pool.query(`SELECT COUNT(*) AS total ${from}`, filter.params);
    const limit = filter.param(PAGE_SIZE);
    const offset = filter.param((page - 1) * PAGE_SIZE);
    const { rows } = await pool.query(
        `SELECT x.type, x.id, x.assignment_id AS "assignmentId", x.title, x.read_minutes AS "readMinutes",
       x.course_term_id AS "courseTermId", s.name AS "subjectName", m.name AS "majorName", m.level,
       ct.year_no AS "yearNo", ct.term_no AS "termNo", x.created_at AS "createdAt"
     ${from} ORDER BY x.created_at DESC, x.type, x.id DESC LIMIT ${limit} OFFSET ${offset}`,
        filter.params
    );
    res.json({ items: rows.map(withTermName), total, pageSize: PAGE_SIZE });
});