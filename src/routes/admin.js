import { Router } from 'express';
import { z } from 'zod';
import { createFilter, insert, isDuplicate, pool, update } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { idSchema, optional, pageSchema, parseId, queryBoolean, toLike } from '../services/common.js';

export const adminRouter = Router();
adminRouter.use(requireRole('admin'));

// ---------- Tài khoản (H1) ----------

const PAGE_SIZE = 20;
const userFilter = z.object({
    keyword: optional(z.string().trim().max(100)),
    role: optional(z.enum(['teacher', 'student', 'admin'])),
    isLocked: optional(queryBoolean),
    page: pageSchema,
});

// Liệt kê rõ từng cột, không dùng SELECT *, để không bao giờ trả nhầm mật khẩu đã băm và năm sinh.
const USER_SQL = `SELECT id, full_name AS "fullName", email, role, student_code AS "studentCode", is_locked AS "isLocked",
    email_verified_at IS NOT NULL AS "isVerified", created_at AS "createdAt" FROM users`;

adminRouter.get('/users', async (req, res) => {
    const { keyword, role, isLocked, page } = userFilter.parse(req.query);
    const filter = createFilter(
        ['(full_name ILIKE ? OR email ILIKE ? OR student_code ILIKE ?)', keyword && toLike(keyword)],
        ['role = ?', role],
        ['is_locked = ?', isLocked]
    );
    const { rows: [{ total }] } = await pool.query(`SELECT COUNT(*) AS total FROM users WHERE ${filter.where()}`, filter.params);
    const where = filter.where();
    const limit = filter.param(PAGE_SIZE);
    const offset = filter.param((page - 1) * PAGE_SIZE);
    const { rows } = await pool.query(`${USER_SQL} WHERE ${where} ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}`, filter.params);
    res.json({ items: rows, total, pageSize: PAGE_SIZE });
});

// Khóa có tác dụng ngay ở yêu cầu tiếp theo, vì requireRole đọc lại CSDL mỗi lần (T12).
adminRouter.patch('/users/:id', async (req, res) => {
    const id = parseId(req);
    const { isLocked } = z.object({ isLocked: z.boolean() }).parse(req.body);
    if (id === req.user.id) throw new HttpError(409, 'Bạn không khóa được tài khoản của mình');
    await update(pool, 'users', id, { is_locked: isLocked });
    const { rows: [user] } = await pool.query(`${USER_SQL} WHERE id = $1`, [id]);
    if (!user) throw new HttpError(404, 'Không tìm thấy tài khoản');
    res.json(user);
});

// ---------- Môn và chủ đề (H2) ----------

const nameSchema = z.string().trim().min(1).max(100);
const changeSchema = z.object({ name: nameSchema, isActive: z.boolean() }).partial();

// Trùng tên thì báo tại ô nhập.
async function saveName(work) {
    try {
        return await work();
    } catch (err) {
        if (isDuplicate(err)) throw new HttpError(409, 'Tên này đã có', { name: 'Tên này đã có' });
        throw err;
    }
}

const toColumns = ({ name, isActive }) =>
    Object.fromEntries(Object.entries({ name, is_active: isActive }).filter(([, value]) => value !== undefined));

const SUBJECT_SQL = `SELECT s.id, s.name, s.is_active AS "isActive",
    (SELECT COUNT(*) FROM topics t WHERE t.subject_id = s.id) AS "topicCount" FROM subjects s`;
const TOPIC_SQL = 'SELECT id, subject_id AS "subjectId", name, is_active AS "isActive" FROM topics';

async function findRow(sql, id) {
    const { rows: [row] } = await pool.query(`${sql} WHERE id = $1`, [id]);
    if (!row) throw new HttpError(404, 'Không tìm thấy');
    return row;
}

adminRouter.get('/subjects', async (req, res) => {
    const { rows } = await pool.query(`${SUBJECT_SQL} ORDER BY s.name`);
    res.json(rows);
});

adminRouter.post('/subjects', async (req, res) => {
    const { name } = z.object({ name: nameSchema }).parse(req.body);
    const id = await saveName(() => insert(pool, 'subjects', { name }));
    res.status(201).json(await findRow(SUBJECT_SQL, id));
});

// Không có API xóa. Ngừng dùng thì môn biến mất khỏi danh sách chọn, dữ liệu cũ vẫn xem được.
adminRouter.patch('/subjects/:id', async (req, res) => {
    const id = parseId(req);
    const changes = toColumns(changeSchema.parse(req.body));
    await saveName(() => update(pool, 'subjects', id, changes));
    res.json(await findRow(SUBJECT_SQL, id));
});

adminRouter.get('/topics', async (req, res) => {
    const { subjectId } = z.object({ subjectId: idSchema }).parse(req.query);
    const { rows } = await pool.query(`${TOPIC_SQL} WHERE subject_id = $1 ORDER BY id`, [subjectId]);
    res.json(rows);
});

adminRouter.post('/topics', async (req, res) => {
    const { subjectId, name } = z.object({ subjectId: z.int().positive(), name: nameSchema }).parse(req.body);
    await findRow(SUBJECT_SQL, subjectId);
    const id = await saveName(() => insert(pool, 'topics', { subject_id: subjectId, name }));
    res.status(201).json(await findRow(TOPIC_SQL, id));
});

adminRouter.patch('/topics/:id', async (req, res) => {
    const id = parseId(req);
    const changes = toColumns(changeSchema.parse(req.body));
    await saveName(() => update(pool, 'topics', id, changes));
    res.json(await findRow(TOPIC_SQL, id));
});

// ---------- Theo dõi và giới hạn AI (H3) ----------

const usageQuery = z
    .object({ from: z.iso.date(), to: z.iso.date() })
    .refine(({ from, to }) => from <= to, { path: ['to'], message: 'Ngày cuối phải sau ngày đầu' });

// from, to là ngày Việt Nam, tính cả ngày to.
adminRouter.get('/ai-usage', async (req, res) => {
    const { from, to } = usageQuery.parse(req.query);
    const { rows } = await pool.query(
        `SELECT TO_CHAR(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day, feature, COUNT(*) AS calls,
       COUNT(*) FILTER (WHERE status = 'error') AS errors,
       SUM(input_tokens) AS "inputTokens", SUM(output_tokens) AS "outputTokens"
     FROM ai_usage
     WHERE created_at >= $1::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'
       AND created_at < ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'
     GROUP BY 1, feature ORDER BY 1, feature`,
        [from, to]
    );
    res.json(rows);
});

async function getSettings() {
    const { rows } = await pool.query('SELECT name, value FROM settings');
    const values = Object.fromEntries(rows.map((row) => [row.name, Number(row.value)]));
    return { teacherDailyLimit: values.ai_daily_limit_teacher, studentDailyLimit: values.ai_daily_limit_student };
}

adminRouter.get('/settings', async (req, res) => {
    res.json(await getSettings());
});

const limitSchema = z.int().min(0).max(1000); // 0 là tắt AI cho vai trò đó
const SETTING_NAMES = { teacherDailyLimit: 'ai_daily_limit_teacher', studentDailyLimit: 'ai_daily_limit_student' };

adminRouter.patch('/settings', async (req, res) => {
    const data = z.object({ teacherDailyLimit: limitSchema, studentDailyLimit: limitSchema }).partial().parse(req.body);
    for (const [key, value] of Object.entries(data)) {
        await pool.query('UPDATE settings SET value = $1 WHERE name = $2', [String(value), SETTING_NAMES[key]]);
    }
    res.json(await getSettings());
});