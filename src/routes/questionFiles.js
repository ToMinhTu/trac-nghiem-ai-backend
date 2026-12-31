import express, { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { queryBoolean } from '../services/common.js';
import { buildQuestionFile, importQuestions, previewImport, TEMPLATE_QUESTIONS } from '../services/questionFiles.js';
import { searchQuestions } from '../services/questions.js';
import { questionFilter } from './questions.js';

// Nhập và xuất câu hỏi bằng Excel (C4, C5). Khai báo trước questionsRouter trong app.js.
export const questionFilesRouter = Router();
questionFilesRouter.use(requireRole('teacher'));

const MAX_EXPORT = 10_000;
// type trả về luôn đúng, để nhận tệp dù trình duyệt gửi Content-Type nào.
const readFile = express.raw({ type: () => true, limit: '5mb' });

questionFilesRouter.get('/template', async (req, res) => {
    res.attachment('Mẫu câu hỏi.xlsx').send(await buildQuestionFile(TEMPLATE_QUESTIONS));
});

questionFilesRouter.get('/export', async (req, res) => {
    const filter = questionFilter.parse(req.query);
    const { items } = await searchQuestions(pool, req.user.id, { ...filter, page: 1 }, MAX_EXPORT);
    if (items.length === 0) throw new HttpError(409, 'Không có câu hỏi nào để xuất');
    res.attachment('Câu hỏi.xlsx').send(await buildQuestionFile(items));
});

questionFilesRouter.post('/import/preview', readFile, async (req, res) => {
    const rows = await previewImport(req.user.id, req.body);
    res.json({
        rows,
        errorCount: rows.filter((row) => row.errors.length).length,
        duplicateCount: rows.filter((row) => row.isDuplicate).length,
    });
});

const importQuery = z.object({ skipDuplicates: queryBoolean.default(false) });

questionFilesRouter.post('/import', readFile, async (req, res) => {
    const { skipDuplicates } = importQuery.parse(req.query);
    res.status(201).json(await importQuestions(req.user.id, req.body, { skipDuplicates }));
});