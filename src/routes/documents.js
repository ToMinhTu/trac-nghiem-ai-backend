import express, { Router } from 'express';
import { z } from 'zod';
import { insert, pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { useAi } from '../services/aiGuard.js';
import { readDocument } from '../services/documents.js';
import { extractFilePart } from '../services/multipart.js';
import { ocrPdf } from '../services/ocr.js';

export const documentsRouter = Router();

const querySchema = z.object({ fileName: z.string().trim().min(1).max(255).default('Tài liệu') });
const readFile = express.raw({ type: () => true, limit: '10mb' });

// Tên tệp gửi trên đường dẫn: POST /api/documents?fileName=chuong1.pdf
documentsRouter.post('/', requireRole('teacher'), readFile, async (req, res) => {
    const { fileName } = querySchema.parse(req.query);
    // Frontend gửi multipart/form-data (trường "file"); vẫn nhận nội dung thô nếu gửi trực tiếp.
    const isMultipart = /multipart\/form-data/i.test(req.headers['content-type'] ?? '');
    const fileBuffer = isMultipart ? extractFilePart(req.body, req.headers['content-type']) : req.body;
    if (!fileBuffer) throw new HttpError(400, 'Chưa chọn tệp');
    // Bản scan không có lớp chữ thì nhờ AI đọc, tính vào lượt dùng AI như khi sinh câu hỏi.
    const text = await readDocument(fileBuffer, {
        ocr: (buffer) => useAi(req.user, 'generate', () => ocrPdf(buffer)),
    });
    const id = await insert(pool, 'documents', { owner_id: req.user.id, file_name: fileName, text_content: text });
    res.status(201).json({ id, fileName, text });
});
