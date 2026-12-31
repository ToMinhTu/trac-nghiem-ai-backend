import express, { Router } from 'express';
import { z } from 'zod';
import { insert, pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { readDocument } from '../services/documents.js';

export const documentsRouter = Router();

const querySchema = z.object({ fileName: z.string().trim().min(1).max(255).default('Tài liệu') });
const readFile = express.raw({ type: () => true, limit: '10mb' });

// Tên tệp gửi trên đường dẫn: POST /api/documents?fileName=chuong1.pdf
documentsRouter.post('/', requireRole('teacher'), readFile, async (req, res) => {
    const { fileName } = querySchema.parse(req.query);
    const text = await readDocument(req.body);
    const id = await insert(pool, 'documents', { owner_id: req.user.id, file_name: fileName, text_content: text });
    res.status(201).json({ id, fileName, text });
});