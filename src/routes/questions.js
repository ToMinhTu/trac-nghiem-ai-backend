import express, { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { idSchema, optional, pageSchema, parseId } from '../services/common.js';
import { saveImage } from '../services/images.js';
import { namedQuestionSchema, questionInputSchema, toCompareKey } from '../services/questionInput.js';
import { checkTopics, findOrCreateTopic, insertQuestion, loadCompareKeys, searchQuestions, updateQuestion } from '../services/questions.js';

export const questionsRouter = Router();
questionsRouter.use(requireRole('teacher'));

// Dùng chung cho danh sách và xuất Excel.
export const questionFilter = z.object({
    subjectId: optional(idSchema),
    topicId: optional(idSchema),
    difficulty: optional(z.enum(['easy', 'medium', 'hard'])),
    type: optional(z.enum(['single', 'multiple', 'true_false'])),
    source: optional(z.enum(['manual', 'ai', 'ai_web', 'import'])),
    keyword: optional(z.string().trim().max(200)),
    page: pageSchema,
});

questionsRouter.get('/', async (req, res) => {
    res.json(await searchQuestions(pool, req.user.id, questionFilter.parse(req.query)));
});

const createSchema = z.object({
    questions: z.array(z.record(z.string(), z.unknown())).min(1).max(50),
    source: z.enum(['manual', 'ai']).default('manual'), // import và ai_web do server tự đặt
    allowDuplicates: z.boolean().default(false),
});

// Câu nhập tay có topicId. Câu do AI soạn có topicName và subjectId, chủ đề chưa có thì tạo mới (theo API-CAN-CO.md).
function parseQuestion(item) {
    if (item.topicId !== undefined) return questionInputSchema.parse(item);
    const subjectId = z.int().positive().parse(item.subjectId);
    return { ...namedQuestionSchema.parse(item), subjectId };
}

questionsRouter.post('/', async (req, res) => {
    const body = createSchema.parse(req.body);
    const source = body.source;
    const allowDuplicates = body.allowDuplicates;
    const questions = body.questions.map(parseQuestion);
    await checkTopics(pool, questions.filter((question) => question.topicId !== undefined).map((question) => question.topicId));
    if (!allowDuplicates) {
        const existing = await loadCompareKeys(pool, req.user.id);
        const duplicates = questions
            .map((question, index) => ({ index, questionId: existing.get(toCompareKey(question.content)) }))
            .filter((item) => item.questionId);
        if (duplicates.length) throw new HttpError(409, 'Có câu trùng với ngân hàng', undefined, { duplicates });
    }
    // Một câu lỗi thì cả danh sách không được lưu.
    const ids = await withTransaction(async (conn) => {
        const saved = [];
        for (const question of questions) {
            const topicId = question.topicId ?? (await findOrCreateTopic(conn, question.subjectId, question.topicName));
            saved.push(await insertQuestion(conn, req.user.id, { ...question, topicId }, source));
        }
        return saved;
    });
    res.status(201).json({ ids });
});

questionsRouter.post('/delete', async (req, res) => {
    const { ids } = z.object({ ids: z.array(z.int().positive()).min(1).max(500) }).parse(req.body);
    const result = await pool.query(
        'UPDATE questions SET deleted_at = NOW() WHERE id = ANY($1) AND owner_id = $2 AND deleted_at IS NULL',
        [ids, req.user.id]
    );
    res.json({ deleted: result.rowCount });
});

// Giao diện gửi thẳng nội dung tệp ảnh trong thân yêu cầu.
questionsRouter.post('/images', express.raw({ type: ['image/jpeg', 'image/png'], limit: '2mb' }), async (req, res) => {
    res.status(201).json({ imagePath: await saveImage(req.user.id, req.body) });
});

questionsRouter.put('/:id', async (req, res) => {
    const id = parseId(req);
    const question = questionInputSchema.parse(req.body);
    await checkTopics(pool, [question.topicId]);
    await withTransaction((conn) => updateQuestion(conn, req.user.id, id, question));
    res.json({ id, ...question });
});