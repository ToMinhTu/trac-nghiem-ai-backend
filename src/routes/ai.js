import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { useAi } from '../services/aiGuard.js';
import { generateFromText } from '../services/aiQuestions.js';
import { checkQuestion, suggestStudy } from '../services/aiAdvice.js';
import { checkSet } from '../services/aiReview.js';
import { questionInputSchema } from '../services/questionInput.js';
import { loadCompareKeys } from '../services/questions.js';
import { getTopicResults } from '../services/studyQueries.js';

export const aiRouter = Router();
const teacher = requireRole('teacher');

const textSchema = z.string().trim().min(100, 'Tài liệu cần ít nhất 100 ký tự').max(30_000, 'Hãy chọn phần ngắn hơn 30.000 ký tự');
const typeSchema = z.enum(['single', 'multiple', 'true_false']);
const levelSchema = z.enum(['easy', 'medium', 'hard']);

const generateSchema = z.object({
    text: textSchema,
    subjectId: z.int().positive(),
    count: z.int().min(5).max(20),
    types: z.array(typeSchema).min(1).max(3).default(['single']),
    difficulty: levelSchema,
});

// D1. Kiểm tra dữ liệu trước khi gọi useAi, để dữ liệu sai không mất lượt.
aiRouter.post('/generate-questions', teacher, async (req, res) => {
    const input = generateSchema.parse(req.body);
    const usedContents = [...(await loadCompareKeys(pool, req.user.id)).keys()];
    res.json(await useAi(req.user, 'generate', () => generateFromText({ ...input, usedContents })));
});

const regenerateSchema = z.object({
    text: textSchema,
    question: z.object({ type: typeSchema, difficulty: levelSchema, content: z.string().max(2000) }),
    avoid: z.array(z.string().max(2000)).max(20).default([]),
});

// D2: soạn lại một câu nháp. avoid là nội dung các câu nháp khác.
aiRouter.post('/regenerate-question', teacher, async (req, res) => {
    const { text, question, avoid } = regenerateSchema.parse(req.body);
    const input = {
        text,
        count: 1,
        types: [question.type],
        difficulty: question.difficulty,
        usedContents: [...avoid, question.content],
    };
    const { mock, questions } = await useAi(req.user, 'generate', () => generateFromText(input));
    res.json({ mock, question: questions[0] });
});

const checkSetSchema = z.object({ setId: z.int().positive(), refresh: z.boolean().default(false) });

// D8. Phiên bản đã soát thì trả lại kết quả cũ, không gọi AI.
aiRouter.post('/check-set', teacher, async (req, res) => {
    const { setId, refresh } = checkSetSchema.parse(req.body);
    const { rows: [set] } = await pool.query(
        'SELECT current_version_id AS "versionId" FROM quiz_sets WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL',
        [setId, req.user.id]
    );
    if (!set) throw new HttpError(404, 'Không tìm thấy bộ đề');
    const { rows: [old] } = await pool.query(
        "SELECT result FROM ai_reviews WHERE kind = 'set_check' AND version_id = $1 ORDER BY id DESC LIMIT 1",
        [set.versionId]
    );
    // Kết quả mẫu không được giữ lại khi đã chuyển sang dùng Gemini thật.
    if (old && !refresh && (!old.result.mock || config.ai.mock)) return res.json({ ...old.result, versionId: set.versionId });

    const { rows: questions } = await pool.query(
        'SELECT id AS "versionQuestionId", position, snapshot FROM version_questions WHERE version_id = $1 ORDER BY position',
        [set.versionId]
    );
    const result = await useAi(req.user, 'check_set', () => checkSet(questions));
    await pool.query("INSERT INTO ai_reviews (kind, user_id, version_id, result) VALUES ('set_check', $1, $2, $3)", [
        req.user.id,
        set.versionId,
        JSON.stringify(result),
    ]);
    res.json({ ...result, versionId: set.versionId });
});

// D3. Chỉ nhận xét, không tự sửa câu.
aiRouter.post('/check-question', teacher, async (req, res) => {
    const question = questionInputSchema.parse(req.body);
    res.json(await useAi(req.user, 'check', () => checkQuestion(question)));
});

const MIN_ANSWERS = 10;

// D5. Tỷ lệ đúng do backend tính, AI chỉ viết lời khuyên.
aiRouter.post('/study-suggestions', requireRole('student'), async (req, res) => {
    const { subjectId } = z.object({ subjectId: z.int().positive() }).parse(req.body);
    const { rows: [subject] } = await pool.query('SELECT name FROM subjects WHERE id = $1', [subjectId]);
    if (!subject) throw new HttpError(404, 'Không tìm thấy môn');
    const topics = (await getTopicResults(req.user.id, subjectId)).filter((topic) => topic.total > 0);
    const answered = topics.reduce((sum, topic) => sum + topic.total, 0);
    if (answered < MIN_ANSWERS) {
        throw new HttpError(409, `Cần ít nhất ${MIN_ANSWERS} câu đã xem đáp án. Bạn làm thêm ${MIN_ANSWERS - answered} câu nhé`);
    }
    res.json(await useAi(req.user, 'suggest', () => suggestStudy({ subjectName: subject.name, topics })));
});