import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../middleware/auth.js';
import { idSchema, optional, parseId } from '../services/common.js';
import { createContribution, findContribution, listContributions } from '../services/contributions.js';
import { reviewContribution } from '../services/publicSets.js';
import { namedQuestionSchema } from '../services/questionInput.js';
import { toSnapshot } from '../services/snapshot.js';

export const contributionsRouter = Router();
export const setContributionsRouter = Router(); // khai báo dưới /api/sets
const both = requireRole('teacher', 'student');

// ---------- Gửi đóng góp (E9) ----------

const changeSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('add'), question: namedQuestionSchema }),
    z.object({ type: z.literal('edit'), versionQuestionId: z.int().positive(), question: namedQuestionSchema }),
    z.object({ type: z.literal('delete'), versionQuestionId: z.int().positive() }),
]);

const createSchema = z.object({
    baseVersionId: z.int().positive(),
    note: z.string().trim().min(1, 'Hãy ghi lý do').max(500),
    changes: z.array(changeSchema).min(1, 'Cần ít nhất một thay đổi').max(100),
});

setContributionsRouter.post('/:id/contributions', both, async (req, res) => {
    const id = await createContribution(req.user, parseId(req), createSchema.parse(req.body));
    res.status(201).json(await findContribution(id, req.user));
});

// ---------- Xem và duyệt (E10) ----------

const listSchema = z.object({
    box: z.enum(['received', 'sent']).default('received'),
    setId: optional(idSchema),
    status: optional(z.enum(['pending', 'accepted', 'partial', 'rejected'])),
});

contributionsRouter.get('/', both, async (req, res) => {
    res.json(await listContributions(req.user, listSchema.parse(req.query)));
});

contributionsRouter.get('/:id', both, async (req, res) => {
    res.json(await findContribution(parseId(req), req.user));
});

const reviewSchema = z.object({
    reply: z.string().trim().max(500).default(''),
    decisions: z.record(
        z.string().regex(/^\d+$/),
        z.object({
            decision: z.enum(['accepted', 'rejected']),
            // Có khi giáo viên bấm "Chỉnh sửa rồi nhận". Câu này đến từ trình duyệt nên phải kiểm tra lại.
            finalSnapshot: namedQuestionSchema.transform(toSnapshot).optional(),
        })
    ),
});

contributionsRouter.post('/:id/review', requireRole('teacher'), async (req, res) => {
    const id = parseId(req);
    const { decisions, reply } = reviewSchema.parse(req.body);
    res.json(await reviewContribution({ contributionId: id, ownerId: req.user.id, decisions, reply }));
});