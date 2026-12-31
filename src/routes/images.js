import { Router } from 'express';
import { z } from 'zod';
import { loadImage } from '../services/images.js';

export const imagesRouter = Router();

const nameSchema = z.string().regex(/^[0-9a-f-]{36}\.(jpg|png)$/, 'Tên ảnh không hợp lệ');

// Không kiểm tra đăng nhập, vì thẻ <img> không gửi được token. Tên ảnh ngẫu nhiên nên không đoán được.
imagesRouter.get('/:name', async (req, res) => {
    const { data, contentType } = await loadImage(nameSchema.parse(req.params.name));
    res.set({
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
        // Ảnh không bao giờ đổi nội dung, nên trình duyệt giữ lại một năm để đỡ hỏi CSDL.
        'Cache-Control': 'public, max-age=31536000, immutable',
        // Cho phép trang web ở tên miền khác hiện ảnh.
        'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    res.send(data);
});