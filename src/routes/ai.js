import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { useAi } from '../services/aiGuard.js';
import { generateFromText } from '../services/aiQuestions.js';
import { loadCompareKeys } from '../services/questions.js';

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