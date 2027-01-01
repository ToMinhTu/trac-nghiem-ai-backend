import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { sendPasswordReset, sendVerification } from '../services/accountEmails.js';
import { emailSchema, passwordSchema } from '../services/accountSchemas.js';
import { createAttemptLimiter } from '../services/attemptLimiter.js';
import { useAuthToken } from '../services/authTokens.js';

// Xác nhận email và đặt lại mật khẩu (A1, A3). Khai báo dưới /api/auth.
export const authEmailRouter = Router();

const sendLimiter = createAttemptLimiter({ max: 3, windowMs: 60 * 60_000 });
const tokenSchema = z.string().min(20).max(100);

// Mỗi email nhận tối đa 3 thư mỗi giờ, để không ai dùng web để gửi thư rác.
function limitEmails(email) {
    sendLimiter.check(email);
    sendLimiter.fail(email);
}

async function findUser(email) {
    const { rows: [user] } = await pool.query(
        'SELECT id, email, email_verified_at AS "verifiedAt" FROM users WHERE email = $1 AND is_locked = FALSE',
        [email]
    );
    return user;
}

authEmailRouter.post('/verify-email', async (req, res) => {
    const { token } = z.object({ token: tokenSchema }).parse(req.body);
    await withTransaction(async (conn) => {
        const userId = await useAuthToken(conn, token, 'verify');
        await conn.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, NOW()) WHERE id = $1', [userId]);
    });
    res.json({ message: 'Đã xác nhận email. Bạn có thể đăng nhập.' });
});

const SENT = { message: 'Nếu email có tài khoản, bạn sẽ nhận được thư trong vài phút.' };

// Hai API dưới đây trả lời giống nhau dù email có tài khoản hay không.
// Không await việc gửi thư, vì thời gian chờ khác nhau cũng làm lộ email nào có tài khoản.
authEmailRouter.post('/resend-verification', async (req, res) => {
    const { email } = z.object({ email: emailSchema }).parse(req.body);
    limitEmails(email);
    const user = await findUser(email);
    if (user && !user.verifiedAt) sendVerification(user);
    res.json(SENT);
});

authEmailRouter.post('/forgot-password', async (req, res) => {
    const { email } = z.object({ email: emailSchema }).parse(req.body);
    limitEmails(email);
    const user = await findUser(email);
    if (user) sendPasswordReset(user);
    res.json(SENT);
});

authEmailRouter.post('/reset-password', async (req, res) => {
    const { token, newPassword } = z.object({ token: tokenSchema, newPassword: passwordSchema }).parse(req.body);
    const passwordHash = await bcrypt.hash(newPassword, 10);
    // Dùng mã và đổi mật khẩu trong một transaction: đổi mật khẩu lỗi thì mã vẫn còn dùng được.
    await withTransaction(async (conn) => {
        const userId = await useAuthToken(conn, token, 'reset');
        // Người nhận được thư thì chắc chắn là chủ email, nên xác nhận luôn. Tăng token_version để mọi máy khác bị thoát.
        await conn.query(
            `UPDATE users SET password_hash = $1, token_version = token_version + 1,
         email_verified_at = COALESCE(email_verified_at, NOW()) WHERE id = $2`,
            [passwordHash, userId]
        );
    });
    res.json({ message: 'Đã đổi mật khẩu. Bạn có thể đăng nhập.' });
});