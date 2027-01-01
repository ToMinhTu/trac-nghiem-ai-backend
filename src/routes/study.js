import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../middleware/auth.js';
import { idSchema, optional } from '../services/common.js';
import { getLearningPath } from '../services/learningPath.js';
import { getStudentStats, getStudyProgress, getTeacherStats } from '../services/profileStats.js';
import { listWrongQuestions, startReview } from '../services/reviewAttempts.js';

// Luyện câu sai, lộ trình và tiến bộ. Khai báo dưới /api/me.
export const studyRouter = Router();
const student = requireRole('student');

// ---------- Luyện câu sai (F7) ----------

const wrongFilter = z.object({ subjectId: optional(idSchema), topicId: optional(idSchema) });

// Chỉ trả số câu theo môn và chủ đề, không trả nội dung câu.
studyRouter.get('/wrong-questions', student, async (req, res) => {
    const items = await listWrongQuestions(req.user.id, wrongFilter.parse(req.query));
    const groups = new Map();
    for (const { subjectId, subjectName, topicId, topicName } of items) {
        const key = `${subjectId}:${topicId ?? topicName}`;
        if (!groups.has(key)) groups.set(key, { subjectId, subjectName, topicId, topicName, count: 0 });
        groups.get(key).count += 1;
    }
    res.json({ total: items.length, groups: [...groups.values()] });
});

const reviewSchema = z.object({
    subjectId: z.int().positive().nullish(),
    topicId: z.int().positive().nullish(),
    count: z.int().min(5).max(30).default(10),
});

studyRouter.post('/review-attempts', student, async (req, res) => {
    res.status(201).json(await startReview(req.user.id, reviewSchema.parse(req.body)));
});

// ---------- Lộ trình và tiến bộ (G3) ----------

studyRouter.get('/learning-path', student, async (req, res) => {
    const { subjectId } = z.object({ subjectId: idSchema }).parse(req.query);
    res.json(await getLearningPath(req.user.id, subjectId));
});

const progressQuery = z.object({
    subjectId: idSchema,
    days: z.enum(['7', '30', '90']).default('30').transform(Number),
});

studyRouter.get('/progress', student, async (req, res) => {
    res.json(await getStudyProgress(req.user.id, progressQuery.parse(req.query)));
});

// ---------- Tab Kết quả học của hồ sơ (A4) ----------

studyRouter.get('/profile-stats', requireRole('teacher', 'student'), async (req, res) => {
    const load = req.user.role === 'teacher' ? getTeacherStats : getStudentStats;
    res.json(await load(req.user.id));
});