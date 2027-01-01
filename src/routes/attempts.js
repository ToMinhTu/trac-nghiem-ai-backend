import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { useAi } from '../services/aiGuard.js';
import { startAttempt, submitAttempt, submitExpired } from '../services/attemptRunner.js';
import { getAttemptView, loadAttempt, saveAnswer, saveLateAnswers } from '../services/attemptView.js';
import { idSchema, optional, pageSchema, parseId } from '../services/common.js';
import { explainAnswer } from '../services/explain.js';
import { canSeeAnswers } from '../services/grading.js';
import { checkReviewAnswer } from '../services/reviewAttempts.js';

export const attemptsRouter = Router();
const student = requireRole('student');

attemptsRouter.post('/', student, async (req, res) => {
    const { assignmentId } = z.object({ assignmentId: z.int().positive() }).parse(req.body);
    const { id, created } = await startAttempt(assignmentId, req.user.id);
    res.status(created ? 201 : 200).json({ id });
});

// ---------- Lịch sử làm bài (F6) ----------

const PAGE_SIZE = 20;
const historySchema = z.object({
    kind: optional(z.enum(['test', 'practice'])),
    classId: optional(z.union([z.literal('none'), idSchema])), // none là phần tự ôn
    page: pageSchema,
});

attemptsRouter.get('/', student, async (req, res) => {
    const { kind, classId, page } = historySchema.parse(req.query);
    await submitExpired({ studentId: req.user.id }); // bài vừa hết giờ cũng có trong lịch sử
    const { rows } = await pool.query(
        `SELECT t.id, t.assignment_id AS "assignmentId", COALESCE(a.title, 'Luyện câu sai') AS title,
       COALESCE(a.kind, 'review') AS kind, a.class_id AS "classId", c.name AS "className",
       a.practice_set_id AS "practiceSetId", t.attempt_no AS "attemptNo", t.started_at AS "startedAt",
       t.submitted_at AS "submittedAt", t.submit_type AS "submitType", t.score,
       a.result_release AS "resultRelease", a.closes_at AS "closesAt",
       (SELECT COUNT(*) FROM attempt_answers aa WHERE aa.attempt_id = t.id) AS total,
       (SELECT COUNT(*) FROM attempt_answers aa WHERE aa.attempt_id = t.id AND aa.is_correct) AS correct,
       COUNT(*) OVER () AS "rowCount"
     FROM attempts t
     LEFT JOIN assignments a ON a.id = t.assignment_id
     LEFT JOIN classes c ON c.id = a.class_id
     WHERE t.student_id = $1 AND t.submitted_at IS NOT NULL
       AND ($2::text IS NULL OR ($2 = 'test' AND a.kind = 'test') OR ($2 = 'practice' AND a.kind IS DISTINCT FROM 'test'))
       AND ($3::int IS NULL OR (a.class_id = $3 AND a.practice_set_id IS NULL))
       AND (NOT $4::boolean OR a.id IS NULL OR a.practice_set_id IS NOT NULL)
     ORDER BY t.submitted_at DESC, t.id DESC LIMIT $5 OFFSET $6`,
        [req.user.id, kind ?? null, classId === 'none' ? null : (classId ?? null), classId === 'none', PAGE_SIZE, (page - 1) * PAGE_SIZE]
    );
    res.json({
        items: rows.map(({ rowCount, resultRelease, correct, ...row }) => {
            const answersVisible = canSeeAnswers({ ...row, resultRelease });
            return {
                ...row,
                minutes: Math.ceil(Math.max(0, row.submittedAt - row.startedAt) / 60_000),
                answersVisible,
                correct: answersVisible ? correct : null, // chưa được xem đáp án thì chỉ có điểm
            };
        }),
        total: rows[0]?.rowCount ?? 0,
        pageSize: PAGE_SIZE,
    });
});

// ---------- Một lượt làm (F3, F4, F5) ----------

attemptsRouter.get('/:id', requireRole('teacher', 'student'), async (req, res) => {
    res.json(await getAttemptView(parseId(req), req.user));
});

const answerSchema = z.object({
    versionQuestionId: z.int().positive(),
    selected: z.array(z.string().regex(/^[a-f]$/)).max(6),
    isFlagged: z.boolean().optional(),
});

attemptsRouter.put('/:id/answers', student, async (req, res) => {
    res.json(await saveAnswer(parseId(req), req.user, answerSchema.parse(req.body)));
});

attemptsRouter.post('/:id/submit', student, async (req, res) => {
    const attempt = await loadAttempt(parseId(req), req.user);
    res.json({ score: await submitAttempt(attempt.id, 'manual') });
});

const lateSchema = z.object({
    answers: z
        .array(answerSchema)
        .min(1)
        .max(100)
        .refine((items) => new Set(items.map((item) => item.versionQuestionId)).size === items.length, 'Có câu bị trùng'),
});

attemptsRouter.post('/:id/late-answers', student, async (req, res) => {
    res.json(await saveLateAnswers(parseId(req), req.user, lateSchema.parse(req.body).answers));
});

// ---------- Từng câu trong lượt làm ----------

// D4: giải thích đáp án. Mỗi câu với cùng lựa chọn chỉ gọi AI một lần cho mọi sinh viên.
attemptsRouter.post('/:id/questions/:questionId/explain', student, async (req, res) => {
    const attempt = await loadAttempt(parseId(req), req.user);
    if (!canSeeAnswers(attempt)) throw new HttpError(409, 'Chưa đến lúc xem đáp án của bài này');
    const { rows: [row] } = await pool.query(
        `SELECT vq.id, vq.snapshot, aa.selected FROM attempt_answers aa JOIN version_questions vq ON vq.id = aa.version_question_id
     WHERE aa.attempt_id = $1 AND vq.id = $2`,
        [attempt.id, parseId(req, 'questionId')]
    );
    if (!row) throw new HttpError(404, 'Câu hỏi không thuộc bài này');

    const selectedKey = row.selected.join(','); // đã xếp theo chữ cái khi lưu
    const { rows: [saved] } = await pool.query(
        'SELECT content FROM ai_explanations WHERE version_question_id = $1 AND selected_key = $2',
        [row.id, selectedKey]
    );
    if (saved) return res.json({ mock: false, explanation: saved.content });

    const result = await useAi(req.user, 'explain', () => explainAnswer(row));
    // Không lưu câu mẫu, để khi bật Gemini sinh viên nhận được lời giải thích thật.
    if (!result.mock) {
        await pool.query(
            'INSERT INTO ai_explanations (version_question_id, selected_key, content) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
            [row.id, selectedKey, result.explanation]
        );
    }
    res.json(result);
});

// F7: xem đúng sai ngay sau mỗi câu, chỉ dùng cho lượt luyện câu sai.
attemptsRouter.post('/:id/questions/:questionId/check', student, async (req, res) => {
    const { selected } = answerSchema.pick({ selected: true }).parse(req.body);
    res.json(await checkReviewAnswer(parseId(req), req.user, parseId(req, 'questionId'), selected));
});