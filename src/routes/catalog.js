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

catalogRouter.get('/', async (req, res) => {
    const { majorId } = z.object({ majorId: idSchema }).parse(req.query);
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
    const { rows } = await pool.query('SELECT id, name FROM subjects WHERE is_active ORDER BY name');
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