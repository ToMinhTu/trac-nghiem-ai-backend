import { Router } from 'express';
import { z } from 'zod';
import { insert, pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { createAttemptLimiter } from '../services/attemptLimiter.js';
import { idSchema, optional, pageSchema, parseId } from '../services/common.js';
import { findPublicSet, getRating, hasSubmitted, listPublicSets } from '../services/publicSets.js';
import { listVersionQuestions } from '../services/sets.js';
import { hideAnswers } from '../services/snapshot.js';

// Kho đề ôn tập công khai (E7) và đánh giá, nhận xét (E8).
export const publicSetsRouter = Router();
export const practiceCodesRouter = Router();
export const setFeedbackRouter = Router(); // khai báo dưới /api/sets
const both = requireRole('teacher', 'student');

const listSchema = z.object({
    keyword: optional(z.string().trim().max(200)),
    subjectId: optional(idSchema),
    minStars: optional(z.coerce.number().int().min(0).max(4)), // 0 là chưa có đánh giá
    sort: z.enum(['rating', 'attempts', 'newest']).default('rating'), // tên này ghép vào câu SQL nên phải kiểm tra
});

publicSetsRouter.get('/', both, async (req, res) => {
    res.json(await listPublicSets(listSchema.parse(req.query)));
});

const canReview = async (set, user) => user.role === 'teacher' || (await hasSubmitted(set.assignmentId, user.id));

publicSetsRouter.get('/:id', both, async (req, res) => {
    const set = await findPublicSet(parseId(req));
    const canSee = await canReview(set, req.user);
    const { rows: [mine] } = await pool.query('SELECT stars FROM set_ratings WHERE set_id = $1 AND user_id = $2', [set.id, req.user.id]);
    const questions = await listVersionQuestions(set.currentVersionId);
    const isOwner = set.ownerId === req.user.id;
    res.json({
        ...set,
        ...(await getRating(set.id)),
        isOwner,
        myStars: mine?.stars ?? null,
        canReview: canSee && !isOwner, // chấm sao, gửi đóng góp
        canComment: canSee,
        questions: questions.map(({ versionQuestionId, position, snapshot }) => ({
            versionQuestionId,
            position,
            // Sinh viên chưa nộp lượt nào thì không nhận đáp án (T16).
            ...(canSee ? snapshot : hideAnswers(snapshot)),
        })),
    });
});

// ---------- Nhập mã ôn tập ----------

const codeLimiter = createAttemptLimiter({ max: 10, windowMs: 15 * 60_000 });

practiceCodesRouter.get('/:code', both, async (req, res) => {
    const code = z.string().trim().toUpperCase().max(20).parse(req.params.code);
    codeLimiter.check(req.user.id);
    const { rows: [owner] } = await pool.query('SELECT id, full_name AS "fullName" FROM users WHERE practice_code = $1', [code]);
    if (!owner) {
        codeLimiter.fail(req.user.id);
        throw new HttpError(404, 'Không tìm thấy mã ôn tập');
    }
    codeLimiter.reset(req.user.id);
    res.json({ code, ownerName: owner.fullName, sets: await listPublicSets({ ownerId: owner.id }) });
});

// ---------- Sao và nhận xét ----------

setFeedbackRouter.put('/:id/rating', both, async (req, res) => {
    const { stars } = z.object({ stars: z.int().min(1).max(5) }).parse(req.body);
    const set = await findPublicSet(parseId(req));
    if (set.ownerId === req.user.id) throw new HttpError(409, 'Bạn không chấm sao cho đề của mình');
    if (!(await canReview(set, req.user))) throw new HttpError(409, 'Bạn cần nộp ít nhất một lượt trước khi chấm sao');
    // Chấm lại thì thay số sao cũ (T17).
    await pool.query(
        `INSERT INTO set_ratings (set_id, user_id, stars) VALUES ($1, $2, $3)
     ON CONFLICT (set_id, user_id) DO UPDATE SET stars = EXCLUDED.stars, updated_at = NOW()`,
        [set.id, req.user.id, stars]
    );
    res.json({ ...(await getRating(set.id)), myStars: stars });
});

const COMMENTS_PER_PAGE = 20;

setFeedbackRouter.get('/:id/comments', both, async (req, res) => {
    const { page } = z.object({ page: pageSchema }).parse(req.query);
    const { id } = await findPublicSet(parseId(req));
    const { rows: [{ total }] } = await pool.query('SELECT COUNT(*) AS total FROM set_comments WHERE set_id = $1', [id]);
    const { rows } = await pool.query(
        `SELECT c.id, c.content, c.created_at AS "createdAt", u.full_name AS "fullName", u.role, c.user_id = $2 AS "isMine"
     FROM set_comments c JOIN users u ON u.id = c.user_id WHERE c.set_id = $1 ORDER BY c.id DESC LIMIT $3 OFFSET $4`,
        [id, req.user.id, COMMENTS_PER_PAGE, (page - 1) * COMMENTS_PER_PAGE]
    );
    res.json({ items: rows, total, pageSize: COMMENTS_PER_PAGE });
});

setFeedbackRouter.post('/:id/comments', both, async (req, res) => {
    const { content } = z.object({ content: z.string().trim().min(1).max(1000) }).parse(req.body);
    const set = await findPublicSet(parseId(req));
    if (!(await canReview(set, req.user))) throw new HttpError(409, 'Bạn cần nộp ít nhất một lượt trước khi nhận xét');
    const id = await insert(pool, 'set_comments', { set_id: set.id, user_id: req.user.id, content });
    res.status(201).json({ id, content, createdAt: new Date(), isMine: true });
});

// Chỉ xóa được nhận xét của mình.
setFeedbackRouter.delete('/:id/comments/:commentId', both, async (req, res) => {
    const result = await pool.query('DELETE FROM set_comments WHERE id = $1 AND set_id = $2 AND user_id = $3', [
        parseId(req, 'commentId'),
        parseId(req),
        req.user.id,
    ]);
    if (result.rowCount === 0) throw new HttpError(404, 'Không tìm thấy nhận xét');
    res.status(204).end();
});