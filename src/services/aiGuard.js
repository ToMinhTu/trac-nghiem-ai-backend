import { config } from '../config.js';
import { insert, pool, withTransaction } from '../db.js';
import { HttpError } from '../middleware/errors.js';

const VIETNAM_OFFSET = 7 * 3600_000;
const DAY = 24 * 3600_000;

// Mốc 0 giờ hôm nay theo giờ Việt Nam, trả về dạng Date (UTC).
export function startOfVietnamDay(now = new Date()) {
    return new Date(Math.floor((now.getTime() + VIETNAM_OFFSET) / DAY) * DAY - VIETNAM_OFFSET);
}


// Số lượt còn lại hôm nay. Lượt bị lỗi không tính, khớp với reserveAi.
export async function quotaOf(user) {
    const { rows: [setting] } = await pool.query('SELECT value FROM settings WHERE name = $1', [`ai_daily_limit_${user.role}`]);
    const { rows: [{ used }] } = await pool.query(
        "SELECT COUNT(*) AS used FROM ai_usage WHERE user_id = $1 AND created_at >= $2 AND status <> 'error'",
        [user.id, startOfVietnamDay()]
    );
    const limit = Number(setting?.value ?? 0);
    return {
        limit,
        remaining: Math.max(0, limit - Number(used)),
        resetsAt: new Date(startOfVietnamDay().getTime() + DAY).toISOString(),
    };
}

// Kiểm tra rồi giữ trước một lượt AI. Bị từ chối thì không gọi Gemini và không trừ lượt.
export async function reserveAi(user, feature) {
    return withTransaction(async (conn) => {
        // Khóa dòng người dùng, để bấm nhiều lần cùng lúc không vượt giới hạn.
        await conn.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);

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