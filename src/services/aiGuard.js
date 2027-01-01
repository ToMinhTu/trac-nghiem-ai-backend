import { config } from '../config.js';
import { insert, pool, withTransaction } from '../db.js';
import { HttpError } from '../middleware/errors.js';

const VIETNAM_OFFSET = 7 * 3600_000;
const DAY = 24 * 3600_000;

// Mốc 0 giờ hôm nay theo giờ Việt Nam, trả về dạng Date (UTC).
export function startOfVietnamDay(now = new Date()) {
    return new Date(Math.floor((now.getTime() + VIETNAM_OFFSET) / DAY) * DAY - VIETNAM_OFFSET);
}

// Đang có bài kiểm tra chưa nộp thì khóa mọi chức năng AI (QT19).
async function isTakingTest(conn, studentId) {
    const { rows } = await conn.query(
        `SELECT 1 FROM attempts t JOIN assignments a ON a.id = t.assignment_id
     WHERE t.student_id = $1 AND a.kind = 'test' AND t.submitted_at IS NULL AND t.expires_at > NOW() LIMIT 1`,
        [studentId]
    );
    return rows.length > 0;
}

const TESTING_MESSAGE = 'Bạn đang có bài kiểm tra chưa nộp nên chưa dùng được AI';

// Dùng cho các API AI không trừ lượt, ví dụ tin nhắn trả lời ngay trong khung chat.
export async function blockWhileTesting(req, res, next) {
    if (req.user.role === 'student' && (await isTakingTest(pool, req.user.id))) throw new HttpError(409, TESTING_MESSAGE);
    next();
}

// Kiểm tra rồi giữ trước một lượt AI. Bị từ chối thì không gọi Gemini và không trừ lượt.
export async function reserveAi(user, feature) {
    return withTransaction(async (conn) => {
        // Khóa dòng người dùng, để bấm nhiều lần cùng lúc không vượt giới hạn.
        await conn.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);
        if (user.role === 'student' && (await isTakingTest(conn, user.id))) {
            throw new HttpError(409, TESTING_MESSAGE);
        }

        const { rows: [setting] } = await conn.query('SELECT value FROM settings WHERE name = $1', [`ai_daily_limit_${user.role}`]);
        const { rows: [{ used }] } = await conn.query(
            "SELECT COUNT(*) AS used FROM ai_usage WHERE user_id = $1 AND created_at >= $2 AND status <> 'error'",
            [user.id, startOfVietnamDay()]
        );
        if (used >= Number(setting?.value ?? 0)) {
            throw new HttpError(429, 'Bạn đã hết lượt dùng AI hôm nay. Lượt mới có từ 0 giờ');
        }
        return insert(conn, 'ai_usage', { user_id: user.id, feature, model: config.ai.model });
    });
}

// Chạy work() với lượt đã giữ. work() trả { data, inputTokens, outputTokens }. Lượt bị lỗi không tính vào giới hạn.
export async function runReserved(usageId, work) {
    try {
        const { data, inputTokens = 0, outputTokens = 0 } = await work();
        await pool.query("UPDATE ai_usage SET status = 'ok', input_tokens = $1, output_tokens = $2 WHERE id = $3", [
            inputTokens,
            outputTokens,
            usageId,
        ]);
        return data;
    } catch (err) {
        await pool.query("UPDATE ai_usage SET status = 'error' WHERE id = $1", [usageId]);
        throw err;
    }
}

// Mọi lời gọi AI trả lời ngay đều đi qua hàm này. Việc chạy nền thì gọi riêng reserveAi rồi runReserved.
export async function useAi(user, feature, work) {
    return runReserved(await reserveAi(user, feature), work);
}