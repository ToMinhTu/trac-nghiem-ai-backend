import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { config } from '../config.js';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { reserveAi, useAi } from '../services/aiGuard.js';
import { findOrCreateTopic, insertQuestion, loadCompareKeys } from '../services/questions.js';
import { namedQuestionSchema, toCompareKey } from '../services/questionInput.js';
import { expireStale, generateQuestions, hasRunning, loadCourseTerm, loadOwned, runGeneration, toSession } from '../services/quizSessions.js';

// Trang AI tạo đề: phiên chat hoặc biểu mẫu, duyệt câu, lưu. Đường dẫn đầy đủ là /api/ai/quiz-sessions...
export const quizSessionRouter = Router();
quizSessionRouter.use(requireRole('teacher', 'student'));

const formSchema = z.object({
    courseTermId: z.int().positive(),
    count: z.int().min(1).max(20),
    difficulty: z.enum(['mix', 'easy', 'medium', 'hard']),
});
const chatSchema = z.object({ content: z.string().trim().min(1, 'Hãy nhập yêu cầu').max(1000), courseTermId: z.int().positive().optional() });

// Đọc yêu cầu từ khung chat hoặc biểu mẫu. Chat không có ô số câu nên lấy từ lời nhắn (vd "8 câu"), tối đa 20.
function readStart(body) {
    if (body && body.content !== undefined) {
        const { content, courseTermId } = chatSchema.parse(body);
        const match = /(\d+)\s*câu/i.exec(content);
        const count = match ? Math.min(20, Math.max(1, Number(match[1]))) : 10;
        return { content, courseTermId: courseTermId ?? null, count, difficulty: 'mix', chat: true };
    }
    return { ...formSchema.parse(body), content: null, chat: false };
}

const TOO_MANY = 'Đang soạn đề, hãy đợi xong rồi gửi tiếp.';

// Danh sách: phiên đang chạy (nếu có) và các đề đã tạo. Đề đã tạo thành bài tập chưa có, nên để trống.
quizSessionRouter.get('/quiz-sessions', async (req, res) => {
    await expireStale(req.user.id);
    const { rows: [current] } = await pool.query(
        "SELECT * FROM ai_quiz_sessions WHERE owner_id = $1 AND status = 'running' ORDER BY id DESC LIMIT 1",
        [req.user.id]
    );
    res.json({ mock: Boolean(config.ai.mock), current: current ? toSession(current, req.user) : null, suggestedCourse: null, quizzes: [] });
});

quizSessionRouter.post('/quiz-sessions', async (req, res) => {
    const input = readStart(req.body);
    if (!input.courseTermId) throw new HttpError(400, 'Hãy chọn môn', { courseTermId: 'Hãy chọn môn' });
    await expireStale(req.user.id);
    if (await hasRunning(req.user.id)) throw new HttpError(409, TOO_MANY);
    const term = await loadCourseTerm(input.courseTermId);
    // Giữ lượt trước khi tạo phiên, để hết lượt thì không để lại phiên kẹt
    const usage = await reserveAi(req.user, 'generate');
    const messages = input.chat ? [{ id: randomUUID(), sender: 'user', content: input.content }] : [];
    const sessionConfig = { courseTerm: term, count: input.count, difficulty: input.difficulty, topicName: null, request: input.content };
    const { rows: [row] } = await pool.query(
        "INSERT INTO ai_quiz_sessions (owner_id, status, config, messages) VALUES ($1, 'running', $2, $3) RETURNING *",
        [req.user.id, JSON.stringify(sessionConfig), JSON.stringify(messages)]
    );
    runGeneration({ sessionId: row.id, usageId: usage.id, term, request: input.content, count: input.count, difficulty: input.difficulty });
    res.status(201).json(toSession(row, req.user));
});

quizSessionRouter.get('/quiz-sessions/:id', async (req, res) => {
    await expireStale(req.user.id);
    res.json(toSession(await loadOwned(req.params.id, req.user), req.user));
});

quizSessionRouter.post('/quiz-sessions/:id/messages', async (req, res) => {
    const row = await loadOwned(req.params.id, req.user);
    const input = readStart(req.body);
    await expireStale(req.user.id);
    if (await hasRunning(req.user.id)) throw new HttpError(409, TOO_MANY);
    const usage = await reserveAi(req.user, 'generate');
    const term = row.config.courseTerm;
    const message = input.chat ? { id: randomUUID(), sender: 'user', content: input.content } : null;
    const { rows: [updated] } = await pool.query(
        "UPDATE ai_quiz_sessions SET status = 'running', messages = messages || $2::jsonb, updated_at = now() WHERE id = $1 RETURNING *",
        [row.id, JSON.stringify(message ? [message] : [])]
    );
    runGeneration({ sessionId: row.id, usageId: usage.id, term, request: input.content, count: input.count, difficulty: input.difficulty });
    res.json(toSession(updated, req.user));
});

// Ẩn hoặc xem đáp án. Giáo viên duyệt tất cả một lần.
quizSessionRouter.patch('/quiz-sessions/:id', async (req, res) => {
    const row = await loadOwned(req.params.id, req.user);
    const body = z.object({ answersVisible: z.boolean().optional(), approveAll: z.literal(true).optional() }).parse(req.body);
    if (body.approveAll && req.user.role !== 'teacher') throw new HttpError(403, 'Chỉ giáo viên mới duyệt được câu');
    const questions = body.approveAll ? row.questions.map((q) => ({ ...q, isApproved: true })) : row.questions;
    const answersVisible = body.answersVisible ?? row.answers_visible;
    const { rows: [updated] } = await pool.query(
        'UPDATE ai_quiz_sessions SET questions = $2::jsonb, answers_visible = $3, updated_at = now() WHERE id = $1 RETURNING *',
        [row.id, JSON.stringify(questions), answersVisible]
    );
    res.json(toSession(updated, req.user));
});

const questionPatch = z.union([z.object({ isApproved: z.boolean() }), z.object({ replace: z.literal(true) })]);

// Duyệt một câu (giáo viên), hoặc soạn lại một câu mới thay câu này.
quizSessionRouter.patch('/quiz-sessions/:id/questions/:questionId', async (req, res) => {
    const row = await loadOwned(req.params.id, req.user);
    const index = row.questions.findIndex((q) => q.id === req.params.questionId);
    if (index === -1) throw new HttpError(404, 'Không tìm thấy câu hỏi');
    const body = questionPatch.parse(req.body);
    let questions = row.questions;
    if ('isApproved' in body) {
        if (req.user.role !== 'teacher') throw new HttpError(403, 'Chỉ giáo viên mới duyệt được câu');
        questions = questions.map((q, i) => (i === index ? { ...q, isApproved: body.isApproved } : q));
    } else {
        if (row.status === 'running') throw new HttpError(409, TOO_MANY);
        const term = row.config.courseTerm;
        const { questions: [fresh] } = await useAi(req.user, 'generate', () =>
            generateQuestions({ term, request: row.config.request, count: 1, difficulty: row.config.difficulty })
        );
        questions = questions.map((q, i) => (i === index ? fresh : q));
    }
    const { rows: [updated] } = await pool.query('UPDATE ai_quiz_sessions SET questions = $2::jsonb, updated_at = now() WHERE id = $1 RETURNING *', [row.id, JSON.stringify(questions)]);
    res.json(toSession(updated, req.user));
});

quizSessionRouter.delete('/quiz-sessions/:id/questions/:questionId', async (req, res) => {
    const row = await loadOwned(req.params.id, req.user);
    if (!row.questions.some((q) => q.id === req.params.questionId)) throw new HttpError(404, 'Không tìm thấy câu hỏi');
    const questions = row.questions.filter((q) => q.id !== req.params.questionId);
    const { rows: [updated] } = await pool.query('UPDATE ai_quiz_sessions SET questions = $2::jsonb, updated_at = now() WHERE id = $1 RETURNING *', [row.id, JSON.stringify(questions)]);
    res.json(toSession(updated, req.user));
});

// Giáo viên: ghi các câu đã duyệt vào ngân hàng (trùng nội dung thì dùng lại câu cũ), rồi trả bản nháp dùng id của ngân hàng.
quizSessionRouter.post('/quiz-sessions/:id/save', async (req, res) => {
    const row = await loadOwned(req.params.id, req.user);
    if (req.user.role !== 'teacher') throw new HttpError(503, 'Lưu đề thành bài tập cho sinh viên chưa được bật');
    if (row.questions.length === 0) throw new HttpError(409, 'Chưa có câu nào để lưu');
    const approved = row.questions.filter((q) => q.isApproved);
    if (approved.length === 0) throw new HttpError(409, 'Hãy duyệt ít nhất một câu trước khi lưu');
    const term = row.config.courseTerm;

    // Kiểm tra đủ quy định của ngân hàng trước khi ghi, để không lưu dở dang
    const checked = approved.map((q) => {
        const result = namedQuestionSchema.safeParse({ type: q.type, content: q.content, options: q.options, difficulty: q.difficulty, explanation: q.explanation, topicName: q.topicName });
        if (!result.success) throw new HttpError(400, `Câu "${q.content.slice(0, 50)}" chưa hợp lệ: ${result.error.issues[0].message}`);
        return { ...result.data, sourceUrl: q.sourceUrl ?? null, sourceChecked: Boolean(q.sourceChecked) };
    });

    const saved = await withTransaction(async (conn) => {
        const existing = await loadCompareKeys(conn, req.user.id);
        const topicIds = new Map();
        const out = [];
        for (const q of checked) {
            const key = toCompareKey(q.content);
            if (existing.has(key)) {
                out.push({ bankId: existing.get(key), q });
                continue;
            }
            if (!topicIds.has(q.topicName)) topicIds.set(q.topicName, await findOrCreateTopic(conn, term.subjectId, q.topicName));
            const bankId = await insertQuestion(conn, req.user.id, { ...q, topicId: topicIds.get(q.topicName) }, q.sourceUrl ? 'ai_web' : 'ai', q.sourceUrl);
            existing.set(key, bankId);
            out.push({ bankId, q });
        }
        // Bản ghi riêng theo mã giáo viên, theo yêu cầu trước đó
        for (const { bankId, q } of out) {
            await conn.query('INSERT INTO approved_questions (teacher_id, question_id, content, payload) VALUES ($1, $2, $3, $4::jsonb)', [
                req.user.id,
                bankId,
                q.content,
                JSON.stringify({ type: q.type, options: q.options, difficulty: q.difficulty, topicName: q.topicName, sourceUrl: q.sourceUrl, sessionId: Number(row.id) }),
            ]);
        }
        return out;
    });

    const questions = saved.map(({ bankId, q }) => ({
        id: bankId,
        type: q.type,
        content: q.content,
        options: q.options,
        difficulty: q.difficulty,
        topicName: q.topicName,
        explanation: q.explanation ?? '',
        sourceUrl: q.sourceUrl,
        sourceChecked: q.sourceChecked,
        isApproved: true,
    }));
    res.json({
        draft: {
            title: `Đề ${term.subjectName}`,
            description: '',
            subjectId: term.subjectId,
            courseTerm: term,
            durationMinutes: Math.max(5, Math.ceil(questions.length * 1.5)),
            questions,
        },
    });
});
