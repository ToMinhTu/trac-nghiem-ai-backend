import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { idSchema } from '../services/common.js';

// Danh mục ngành. Trang đăng ký cần khi chưa đăng nhập nên không kiểm tra vai trò.
export const catalogRouter = Router();
// Môn và chủ đề để chọn khi soạn câu, tạo lớp.
export const subjectsRouter = Router();
export const topicsRouter = Router();

const YEARS = { college: 3, university: 4 };

catalogRouter.get('/majors', async (req, res) => {
    const { rows } = await pool.query('SELECT id, level, name FROM majors WHERE is_active ORDER BY level, id');
    res.json(rows.map((row) => ({ ...row, years: YEARS[row.level] })));
});

// Các môn của một ngành trong một bậc học, dùng cho ô chọn môn ở trang AI tạo đề.
catalogRouter.get('/course-terms', async (req, res) => {
    const { level, majorId } = z.object({ level: z.enum(['college', 'university']), majorId: idSchema }).parse(req.query);
    const { rows } = await pool.query(
        `SELECT ct.id, m.level, m.id AS "majorId", m.name AS "majorName", ct.category AS kind,
       s.name AS "subjectName", ct.year_no AS "studyYear", 'hk' || ct.term_no AS term
     FROM course_terms ct
     JOIN subjects s ON s.id = ct.subject_id
     JOIN majors m ON m.id = ct.major_id
     WHERE ct.major_id = $1 AND m.level = $2 AND s.is_active AND m.is_active
     ORDER BY ct.year_no, ct.term_no, ct.id`,
        [majorId, level]
    );
    res.json(rows);
});

// Không có majorId: trả Catalog theo API-CAN-CO.md (số năm của từng bậc, môn đại cương). Ô chọn nơi học dùng cách này.
// Có majorId: trả các môn của ngành đó.
catalogRouter.get('/', async (req, res) => {
    const { majorId } = z.object({ majorId: idSchema.optional() }).parse(req.query);
    if (!majorId) {
        const { rows } = await pool.query(
            `SELECT DISTINCT s.name FROM course_terms ct JOIN subjects s ON s.id = ct.subject_id
     WHERE ct.category = 'general' AND s.is_active ORDER BY s.name`
        );
        res.json({ years: YEARS, generalSubjects: rows.map((row) => row.name) });
        return;
    }
    const { rows } = await pool.query(
        `SELECT ct.id AS "courseTermId", s.id AS "subjectId", s.name AS "subjectName", ct.category,
       ct.year_no AS "yearNo", ct.term_no AS "termNo"
     FROM course_terms ct JOIN subjects s ON s.id = ct.subject_id
     WHERE ct.major_id = $1 AND s.is_active ORDER BY ct.year_no, ct.term_no, ct.id`,
        [majorId]
    );
    res.json(rows.map((row) => ({ ...row, termName: `Năm ${row.yearNo}, học kì ${row.termNo}` })));
});

subjectsRouter.get('/', requireRole('teacher', 'student', 'admin'), async (req, res) => {
    // Mỗi môn kèm các chương đang dùng, theo đặc tả: [{ id, name, topics: [{ id, name }] }]
    const { rows } = await pool.query(
        `SELECT s.id, s.name,
       COALESCE((SELECT json_agg(json_build_object('id', t.id, 'name', t.name) ORDER BY t.id)
                 FROM topics t WHERE t.subject_id = s.id AND t.is_active), '[]'::json) AS topics
     FROM subjects s WHERE s.is_active ORDER BY s.name`
    );
    res.json(rows);
});

topicsRouter.get('/', requireRole('teacher', 'student'), async (req, res) => {
    const { subjectId } = z.object({ subjectId: idSchema }).parse(req.query);
    const { rows } = await pool.query('SELECT id, name FROM topics WHERE subject_id = $1 AND is_active ORDER BY id', [subjectId]);
    res.json(rows);
});

const topicSchema = z.object({ subjectId: z.int().positive(), name: z.string().trim().min(1).max(100) });

topicsRouter.post('/', requireRole('teacher'), async (req, res) => {
    const { subjectId, name } = topicSchema.parse(req.body);
    const { rows: [subject] } = await pool.query('SELECT id FROM subjects WHERE id = $1 AND is_active', [subjectId]);
    if (!subject) throw new HttpError(400, 'Không tìm thấy môn', { subjectId: 'Không tìm thấy môn' });
    // Trùng tên thì trả lại chủ đề đã có, để biểu mẫu soạn câu dùng được ngay.
    await pool.query('INSERT INTO topics (subject_id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [subjectId, name]);
    const { rows: [topic] } = await pool.query('SELECT id, name FROM topics WHERE subject_id = $1 AND name = $2', [subjectId, name]);
    res.status(201).json(topic);
});