import { createHash, randomBytes } from 'node:crypto';
import { HttpError } from '../middleware/errors.js';

const hash = (token) => createHash('sha256').update(token).digest('hex');
const LIFETIME_MS = { verify: 24 * 3600_000, reset: 30 * 60_000 };

// Trả mã gốc để đặt vào liên kết trong email. CSDL chỉ giữ mã băm.
export async function createAuthToken(db, userId, type) {
    const token = randomBytes(32).toString('base64url');
    await db.query('INSERT INTO auth_tokens (user_id, type, token_hash, expires_at) VALUES ($1, $2, $3, $4)', [
        userId,
        type,
        hash(token),
        new Date(Date.now() + LIFETIME_MS[type]),
    ]);
    return token;
}

// Dùng mã đúng một lần. conn phải ở trong transaction cùng với việc đổi mật khẩu hoặc xác nhận email.
export async function useAuthToken(conn, token, type) {
    const { rows: [row] } = await conn.query(
        `SELECT id, user_id AS "userId" FROM auth_tokens
     WHERE token_hash = $1 AND type = $2 AND used_at IS NULL AND expires_at > NOW() FOR UPDATE`,
        [hash(token), type]
    );
    if (!row) throw new HttpError(400, 'Liên kết đã hết hạn hoặc đã được dùng');
    await conn.query('UPDATE auth_tokens SET used_at = NOW() WHERE id = $1', [row.id]);
    return row.userId;
}