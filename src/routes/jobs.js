import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { config } from '../config.js';
import { HttpError } from '../middleware/errors.js';
import { runJobs } from '../services/backgroundJobs.js';

// cron-job.org gọi API này đều đặn, để backend trên Render không ngủ và email nhắc được gửi đúng giờ.
export const jobsRouter = Router();

function isRightKey(key) {
    const expected = Buffer.from(config.jobsSecret ?? '');
    const given = Buffer.from(key ?? '');
    // So sánh với thời gian không đổi, để không đoán được khóa bằng cách đo thời gian trả lời.
    return expected.length > 0 && given.length === expected.length && timingSafeEqual(given, expected);
}

jobsRouter.post('/run', (req, res) => {
    if (!isRightKey(req.get('x-jobs-key'))) throw new HttpError(404, 'Không tìm thấy đường dẫn');
    // Trả lời ngay rồi mới chạy, vì cron-job.org chỉ chờ 30 giây.
    runJobs().catch((err) => console.error('Tác vụ nền lỗi:', err.message));
    res.status(202).json({ started: true });
});