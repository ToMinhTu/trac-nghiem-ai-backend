import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { idSchema, optional, parseId } from '../services/common.js';
import { changeMakeupQuestion, startMakeup } from '../services/makeupSets.js';
import { namedQuestionSchema } from '../services/questionInput.js';
import {
    findSession,
    getSessionView,
    removeSessionQuestion,
    saveSession,
    updateSessionQuestion,
} from '../services/quizSessions.js';

// Soạn đề bằng AI. Đề ôn bù (D10) và tìm trên mạng (D6, D7) dùng chung các API này. Khai báo dưới /api/ai.
export const quizSessionsRouter = Router();
const teacher = requireRole('teacher');
const both = teacher; // sinh viên dùng được từ giai đoạn 9

const makeupSchema = z.object({
    assignmentId: z.int().positive(),
    topicIds: z.array(z.int().positive()).min(1, 'Chọn ít nhất một chương').max(50),
    questionCount: z.int().min(3).max(15),
});

quizSessionsRouter.post('/makeup-sessions', teacher, async (req, res) => {
    const data = makeupSchema.parse(req.body);
    res.status(202).json(await startMakeup(req.user, { ...data, topicIds: [...new Set(data.topicIds)] }));
});

const messageSchema = z.object({ content: z.string().trim().min(1).max(500) });

quizSessionsRouter.get('/quiz-sessions/:id', both, async (req, res) => {
    const { reveal } = z.object({ reveal: optional(idSchema) }).parse(req.query);
    res.json(await getSessionView(parseId(req), req.user, reveal));
});

quizSessionsRouter.post('/quiz-sessions/:id/messages', both, async (req, res) => {
    const { content } = messageSchema.parse(req.body);
    const session = await findSession(parseId(req), req.user.id);
    if (session.kind !== 'makeup') throw new HttpError(404, 'Không tìm thấy yêu cầu soạn đề');
    res.status(202).json(await changeMakeupQuestion(req.user, session, content));
});

const updateSchema = z
    .object({ isApproved: z.boolean(), question: namedQuestionSchema })
    .partial()
    .refine((data) => Object.keys(data).length > 0, 'Không có gì để sửa');

quizSessionsRouter.patch('/quiz-sessions/:id/questions/:questionId', teacher, async (req, res) => {
    const id = parseId(req);
    await updateSessionQuestion(id, parseId(req, 'questionId'), req.user.id, updateSchema.parse(req.body));
    res.json(await getSessionView(id, req.user));
});

quizSessionsRouter.delete('/quiz-sessions/:id/questions/:questionId', both, async (req, res) => {
    const id = parseId(req);
    await removeSessionQuestion(id, parseId(req, 'questionId'), req.user.id);
    res.json(await getSessionView(id, req.user));
});

quizSessionsRouter.post('/quiz-sessions/:id/save', both, async (req, res) => {
    res.status(201).json(await saveSession(parseId(req), req.user));
});