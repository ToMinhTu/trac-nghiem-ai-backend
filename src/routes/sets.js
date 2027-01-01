import { Router } from 'express';
import { z } from 'zod';
import { isDuplicate, pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { emailSchema } from '../services/accountSchemas.js';
import { idSchema, optional, parseId, queryBoolean } from '../services/common.js';
import { shuffle } from '../services/grading.js';
import { notify } from '../services/notifications.js';
import { questionInputSchema } from '../services/questionInput.js';
import {
    copySet,
    createSet,
    findOwnSet,
    findReadableSet,
    findVersion,
    listSets,
    listVersionQuestions,
    restoreVersion,
    saveSetQuestions,
    updateSet,
} from '../services/sets.js';

export const setsRouter = Router();
const teacher = requireRole('teacher');

const idList = z
    .array(z.int().positive())
    .min(1, 'Cần ít nhất 1 câu')
    .max(100, 'Tối đa 100 câu')
    .refine((ids) => new Set(ids).size === ids.length, 'Có câu bị trùng');

const infoSchema = z.object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(1000),
    kind: z.enum(['test', 'practice']),
    courseTermId: z.int().positive().nullable(),
    durationMinutes: z.int().min(1).max(180),
    classId: z.int().positive().nullable(),
});

const createSchema = infoSchema.extend({
    subjectId: z.int().positive(),
    description: infoSchema.shape.description.default(''),
    kind: infoSchema.shape.kind.default('test'),
    courseTermId: infoSchema.shape.courseTermId.default(null),
    durationMinutes: infoSchema.shape.durationMinutes.default(20),
    classId: infoSchema.shape.classId.default(null),
    questionIds: idList,
});

const filterSchema = z.object({
    shared: optional(queryBoolean),
    // Theo đặc tả: scope=mine (bộ đề của mình) hoặc scope=shared (được chia sẻ với mình)
    scope: optional(z.enum(['mine', 'shared'])),
    kind: optional(z.enum(['test', 'practice'])),
    subjectId: optional(idSchema),
    keyword: optional(z.string().trim().max(200)),
});

// Mỗi giáo viên chỉ có vài chục bộ đề, nên lọc bằng JavaScript cho dễ đọc.
setsRouter.get('/', teacher, async (req, res) => {
    const { shared, scope, kind, subjectId, keyword } = filterSchema.parse(req.query);
    const sets = await listSets(req.user.id, { shared: shared || scope === 'shared' });
    const text = keyword?.toLowerCase();
    const items = sets.filter(
        (set) =>
            (!kind || set.kind === kind) &&
            (!subjectId || set.subjectId === subjectId) &&
            (!text || set.title.toLowerCase().includes(text))
    );
    // Theo đặc tả: { practiceCode, items }. Mã luyện tập là của giáo viên đang đăng nhập.
    const { rows: [me] } = await pool.query('SELECT practice_code AS "practiceCode" FROM users WHERE id = $1', [req.user.id]);
    res.json({ practiceCode: me?.practiceCode ?? null, items });
});

// Kèm theo các câu của phiên bản hiện tại.
async function getSetDetail(set, userId) {
    const { rows: counts } = await pool.query(
        'SELECT stars, COUNT(*) AS count FROM set_ratings WHERE set_id = $1 GROUP BY stars',
        [set.id]
    );
    const { rows: [mine] } = await pool.query('SELECT stars FROM set_ratings WHERE set_id = $1 AND user_id = $2', [set.id, userId]);
    const starCounts = [5, 4, 3, 2, 1].map((stars) => ({ stars, count: Number(counts.find((row) => row.stars === stars)?.count ?? 0) }));
    return {
        ...set,
        isOwner: set.ownerId === userId,
        starCounts,
        myStars: mine?.stars ?? null,
        canReview: set.kind === 'practice' && set.ownerId !== userId,
        questions: await listVersionQuestions(set.currentVersionId),
    };
}

// Chấm sao đề ôn tập của người khác. Chấm lại thì ghi đè.
const ratingSchema = z.object({ stars: z.int().min(1).max(5) });

setsRouter.put('/:id/rating', teacher, async (req, res) => {
    const set = await findReadableSet(parseId(req), req.user.id);
    if (set.kind !== 'practice' || set.ownerId === req.user.id) throw new HttpError(400, 'Chỉ chấm được đề ôn tập của người khác');
    const { stars } = ratingSchema.parse(req.body);
    await pool.query(
        `INSERT INTO set_ratings (set_id, user_id, stars) VALUES ($1, $2, $3)
     ON CONFLICT (set_id, user_id) DO UPDATE SET stars = EXCLUDED.stars, updated_at = NOW()`,
        [set.id, req.user.id, stars]
    );
    res.json({ stars });
});

setsRouter.post('/', teacher, async (req, res) => {
    // Trang tạo bộ đề gửi questions: [{ id, refresh }] theo SetInput, cũng nhận questionIds như trước.
    const { questions, ...rest } = req.body ?? {};
    const questionIds = rest.questionIds ?? (Array.isArray(questions) ? questions.map((q) => q?.id) : undefined);
    const id = await createSet(req.user.id, createSchema.parse({ ...rest, questionIds }));
    res.status(201).json(await getSetDetail(await findOwnSet(id, req.user.id), req.user.id));
});

// ---------- Chọn câu tự động (E2) ----------

const pickSchema = z.object({
    subjectId: z.int().positive(),
    rows: z
        .array(
            z.object({
                topicId: z.int().positive().nullish(), // bỏ trống là mọi chủ đề
                difficulty: z.enum(['easy', 'medium', 'hard']).nullish(),
                count: z.int().min(1).max(100),
            })
        )
        .min(1)
        .max(30),
});

setsRouter.post('/pick-questions', teacher, async (req, res) => {
    const { subjectId, rows } = pickSchema.parse(req.body);
    const { rows: bank } = await pool.query(
        `SELECT q.id, q.topic_id AS "topicId", q.difficulty FROM questions q JOIN topics t ON t.id = q.topic_id
     WHERE q.owner_id = $1 AND t.subject_id = $2 AND q.deleted_at IS NULL`,
        [req.user.id, subjectId]
    );
    const picked = [];
    const fields = {};
    rows.forEach(({ topicId, difficulty, count }, index) => {
        const matches = bank.filter(
            (item) => (!topicId || item.topicId === topicId) && (!difficulty || item.difficulty === difficulty) && !picked.includes(item.id)
        );
        if (matches.length < count) fields[`rows.${index}`] = `Thiếu ${count - matches.length} câu`;
        else picked.push(...shuffle(matches).slice(0, count).map((item) => item.id));
    });
    if (Object.keys(fields).length) throw new HttpError(409, 'Ngân hàng chưa đủ câu', fields);
    if (picked.length > 100) throw new HttpError(400, 'Tối đa 100 câu');
    res.json({ questionIds: picked });
});

// ---------- Một bộ đề ----------

setsRouter.get('/:id', teacher, async (req, res) => {
    res.json(await getSetDetail(await findReadableSet(parseId(req), req.user.id), req.user.id));
});

setsRouter.patch('/:id', teacher, async (req, res) => {
    const id = parseId(req);
    await updateSet(id, req.user.id, infoSchema.partial().parse(req.body));
    res.json(await getSetDetail(await findOwnSet(id, req.user.id), req.user.id));
});

// Chỉ ẩn đi. Bài đã giao và lượt làm cũ vẫn còn.
setsRouter.delete('/:id', teacher, async (req, res) => {
    const { id } = await findOwnSet(parseId(req), req.user.id);
    await pool.query('UPDATE quiz_sets SET deleted_at = NOW() WHERE id = $1', [id]);
    res.status(204).end();
});

// ---------- Phiên bản (E3) ----------

setsRouter.get('/:id/versions', teacher, async (req, res) => {
    const { id } = await findReadableSet(parseId(req), req.user.id);
    const { rows } = await pool.query(
        `SELECT v.id AS "versionId", v.version_no AS "versionNo", v.note, v.created_at AS "createdAt",
       (SELECT COUNT(*) FROM version_questions vq WHERE vq.version_id = v.id) AS "questionCount"
     FROM quiz_set_versions v WHERE v.set_id = $1 ORDER BY v.version_no DESC`,
        [id]
    );
    res.json(rows);
});

const versionSchema = z.object({
    questionIds: idList,
    refreshQuestionIds: z.array(z.int().positive()).max(100).default([]),
    edits: z
        .array(z.object({ versionQuestionId: z.int().positive(), question: z.record(z.string(), z.unknown()) }))
        .max(100)
        .default([]),
    baseVersionId: z.int().positive(),
    note: z.string().trim().max(200).default(''),
});

// Câu sửa có thể thiếu chủ đề và độ khó. Điền tạm hai trường này để dùng được quy định chung ở C1.
function parseEdit({ versionQuestionId, question }) {
    const parsed = questionInputSchema.parse({ topicId: 1, difficulty: 'easy', ...question });
    return { versionQuestionId, question: Object.fromEntries(Object.keys(parsed).filter((key) => question[key] !== undefined).map((key) => [key, parsed[key]])) };
}

setsRouter.post('/:id/versions', teacher, async (req, res) => {
    const data = versionSchema.parse(req.body);
    res.status(201).json(await saveSetQuestions(parseId(req), req.user.id, { ...data, edits: data.edits.map(parseEdit) }));
});

// Dùng cho trang in và trang xem lại phiên bản cũ.
// Tra theo số phiên bản (1, 2, ...), như trang giao bài và trang in đang gửi.
setsRouter.get('/:id/versions/:versionNumber', teacher, async (req, res) => {
    const set = await findReadableSet(parseId(req), req.user.id);
    const { rows: [version] } = await pool.query(
        `SELECT id AS "versionId", version_no AS "versionNo", version_no AS "versionNumber", note, created_at AS "createdAt"
     FROM quiz_set_versions WHERE set_id = $1 AND version_no = $2`,
        [set.id, parseId(req, 'versionNumber')]
    );
    if (!version) throw new HttpError(404, 'Không tìm thấy phiên bản');
    const { title, description, subjectName } = set;
    res.json({ ...version, title, description, subjectName, questions: await listVersionQuestions(version.versionId) });
});

const restoreSchema = z.object({ versionId: z.int().positive(), baseVersionId: z.int().positive() });

setsRouter.post('/:id/restore', teacher, async (req, res) => {
    res.status(201).json(await restoreVersion(parseId(req), req.user.id, restoreSchema.parse(req.body)));
});

// ---------- Chia sẻ và sao chép (E4) ----------

setsRouter.get('/:id/shares', teacher, async (req, res) => {
    const { id } = await findOwnSet(parseId(req), req.user.id);
    const { rows } = await pool.query(
        `SELECT u.id AS "teacherId", u.full_name AS "fullName", u.email, sh.created_at AS "createdAt"
     FROM quiz_set_shares sh JOIN users u ON u.id = sh.teacher_id WHERE sh.set_id = $1 ORDER BY sh.created_at`,
        [id]
    );
    res.json(rows);
});

setsRouter.post('/:id/shares', teacher, async (req, res) => {
    const { email } = z.object({ email: emailSchema }).parse(req.body);
    const set = await findOwnSet(parseId(req), req.user.id);
    const { rows: [other] } = await pool.query(
        `SELECT id AS "teacherId", full_name AS "fullName", email FROM users WHERE email = $1 AND role = 'teacher'`,
        [email]
    );
    if (!other) throw new HttpError(404, 'Không tìm thấy giáo viên', { email: 'Không tìm thấy giáo viên' });
    if (other.teacherId === req.user.id) throw new HttpError(409, 'Đây là bộ đề của bạn');
    try {
        await pool.query('INSERT INTO quiz_set_shares (set_id, teacher_id) VALUES ($1, $2)', [set.id, other.teacherId]);
    } catch (err) {
        if (isDuplicate(err)) throw new HttpError(409, 'Đã chia sẻ cho người này');
        throw err;
    }
    await notify(pool, [other.teacherId], {
        eventKey: `set-shared:${set.id}`,
        title: `${set.ownerName} chia sẻ bộ đề: ${set.title}`,
        link: `/sets/${set.id}`,
    });
    res.status(201).json(other);
});

setsRouter.delete('/:id/shares/:teacherId', teacher, async (req, res) => {
    const { id } = await findOwnSet(parseId(req), req.user.id);
    await pool.query('DELETE FROM quiz_set_shares WHERE set_id = $1 AND teacher_id = $2', [id, parseId(req, 'teacherId')]);
    res.status(204).end();
});

setsRouter.post('/:id/copy', teacher, async (req, res) => {
    res.status(201).json({ id: await copySet(parseId(req), req.user.id) });
});