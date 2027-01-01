import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { insert, isDuplicate, pool } from '../db.js';
import { createToken, requireRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { sendVerification } from '../services/accountEmails.js';
import { checkMajor, emailSchema, fullNameSchema, passwordSchema, placeSchema } from '../services/accountSchemas.js';
import { createAttemptLimiter } from '../services/attemptLimiter.js';
import { birthYearSchema } from '../services/birthYear.js';
import { getProfile } from '../services/users.js';

export const authRouter = Router();

const LIMIT = { max: 5, windowMs: 15 * 60_000 };
const loginLimiter = createAttemptLimiter(LIMIT);
const passwordLimiter = createAttemptLimiter(LIMIT);

// Chỉ nhận teacher và student. Tài khoản admin tạo bằng lệnh db:create-admin.
const registerSchema = z.object({
    fullName: fullNameSchema,
    email: emailSchema,
    password: passwordSchema,
    birthYear: birthYearSchema,
    role: z.enum(['teacher', 'student']),
});

async function openSession(userId) {
    const { rows: [{ tokenVersion }] } = await pool.query('SELECT token_version AS "tokenVersion" FROM users WHERE id = $1', [userId]);
    const user = await getProfile(userId);
    return { token: createToken({ id: user.id, role: user.role, tokenVersion }), user };
}

authRouter.post('/register', async (req, res) => {
    const data = registerSchema.parse(req.body);
    // Giáo viên gửi kèm bậc hoặc ngành thì bỏ qua.
    const place = data.role === 'student' ? placeSchema.parse(req.body) : null;
    if (place) await checkMajor(place);

    let userId;
    try {
        userId = await insert(pool, 'users', {
            full_name: data.fullName,
            email: data.email,
            password_hash: await bcrypt.hash(data.password, 10),
            role: data.role,
            birth_year: data.birthYear,
            level: place?.level ?? null,
            major_id: place?.majorId ?? null,
            study_year: place?.studyYear ?? null,
        });
    } catch (err) {
        if (isDuplicate(err)) throw new HttpError(409, 'Email đã được sử dụng', { email: 'Email đã được sử dụng' });
        throw err;
    }
    if (config.requireVerifiedEmail) {
        const emailSent = await sendVerification({ id: userId, email: data.email });
        return res.status(201).json({ needsVerification: true, emailSent });
    }
    res.status(201).json({ needsVerification: false, ...(await openSession(userId)) });
});

const loginSchema = z.object({ email: emailSchema, password: z.string().max(200) });

authRouter.post('/login', async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    loginLimiter.check(email);
    const { rows: [user] } = await pool.query(
        `SELECT id, password_hash AS "passwordHash", is_locked AS "isLocked",
       email_verified_at AS "verifiedAt"
     FROM users WHERE email = $1`,
        [email]
    );
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
        loginLimiter.fail(email); // tính cả khi email không tồn tại, để không lộ email nào có tài khoản
        throw new HttpError(401, 'Email hoặc mật khẩu không đúng');
    }
    loginLimiter.reset(email);
    if (user.isLocked) throw new HttpError(403, 'Tài khoản đã bị khóa. Hãy liên hệ quản trị viên');
    if (config.requireVerifiedEmail && !user.verifiedAt) {
        throw new HttpError(403, 'Bạn cần xác nhận email trước khi đăng nhập', undefined, { needsVerification: true });
    }
    res.json(await openSession(user.id));
});

const changePasswordSchema = z.object({ currentPassword: z.string().max(200), newPassword: passwordSchema });

authRouter.post('/change-password', requireRole('teacher', 'student', 'admin'), async (req, res) => {
    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
    passwordLimiter.check(req.user.id);
    const { rows: [user] } = await pool.query('SELECT password_hash AS "passwordHash" FROM users WHERE id = $1', [req.user.id]);
    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
        passwordLimiter.fail(req.user.id);
        // Không trả 401, vì giao diện sẽ tự đăng xuất.
        throw new HttpError(400, 'Mật khẩu hiện tại không đúng', { currentPassword: 'Mật khẩu hiện tại không đúng' });
    }
    passwordLimiter.reset(req.user.id);
    await pool.query('UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2', [
        await bcrypt.hash(newPassword, 10),
        req.user.id,
    ]);
    res.json(await openSession(req.user.id)); // token mới, để máy đang dùng không bị thoát
});