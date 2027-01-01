import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../middleware/auth.js';
import { idSchema, optional, parseId } from '../services/common.js';
import { changeMakeupQuestion, startMakeup } from '../services/makeupSets.js';
import { namedQuestionSchema } from '../services/questionInput.js';
import { blockWhileTesting } from '../services/aiGuard.js';
import { sendMessage, startByForm, startByMessage } from '../services/quizChat.js';
import {
    findSession,
    getSessionView,
    listSessions,
    removeSessionQuestion,
    saveSession,
    updateSessionQuestion,
} from '../services/quizSessions.js';

// Soạn đề bằng AI. Đề ôn bù (D10) và tìm trên mạng (D6, D7) dùng chung các API này. Khai báo dưới /api/ai.
export const quizSessionsRouter = Router();
const teacher = requireRole('teacher');
const both = requireRole('teacher', 'student');

const makeupSchema = z.object({
    assignmentId: z.int().positive(),
    topicIds: z.array(z.int().positive()).min(1, 'Chọn ít nhất một chương').max(50),
    questionCount: z.int().min(3).max(15),
});

quizSessionsRouter.post('/makeup-sessions', teacher, async (req, res) => {
    const data = makeupSchema.parse(req.body);
    res.status(202).json(await startMakeup(req.user, { ...data, topicIds: [...new Set(data.topicIds)] }));
});

quizSessionsRouter.get('/quiz-sessions', both, async (req, res) => {
    res.json(await listSessions(req.user.id));
});

const messageSchema = z.object({ content: z.string().trim().min(1).max(500) });
const formSchema = z.object({
    courseTermId: z.int().positive(),
    questionCount: z.int().min(1).max(20),
    difficulty: z.enum(['easy', 'medium', 'hard', 'mixed']).default('mixed'),
    topic: z.string().trim().max(100).nullish(),
});

// Nhận { content } từ khung chat, hoặc các trường của biểu mẫu.
quizSessionsRouter.post('/quiz-sessions', both, blockWhileTesting, async (req, res) => {
    const result =
        req.body?.content === undefined
            ? await startByForm(req.user, formSchema.parse(req.body))
            : await startByMessage(req.user, messageSchema.parse(req.body).content);
    res.status(202).json(result);
});

quizSessionsRouter.get('/quiz-sessions/:id', both, async (req, res) => {
    const { reveal } = z.object({ reveal: optional(idSchema) }).parse(req.query);
    res.json(await getSessionView(parseId(req), req.user, reveal));
});

quizSessionsRouter.post('/quiz-sessions/:id/messages', both, blockWhileTesting, async (req, res) => {
    const { content } = messageSchema.parse(req.body);
    const session = await findSession(parseId(req), req.user.id);
    const handle = session.kind === 'makeup' ? changeMakeupQuestion : sendMessage;
    res.status(202).json(await handle(req.user, session, content));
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