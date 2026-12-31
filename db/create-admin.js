// Tạo tài khoản quản trị từ ADMIN_EMAIL và ADMIN_PASSWORD trong .env.
import bcrypt from 'bcryptjs';
import { insert, pool } from '../src/db.js';
import { emailSchema, passwordSchema } from '../src/services/accountSchemas.js';

const email = emailSchema.safeParse(process.env.ADMIN_EMAIL);
const password = passwordSchema.safeParse(process.env.ADMIN_PASSWORD);

if (!email.success || !password.success) {
    console.error('Hãy điền ADMIN_EMAIL và ADMIN_PASSWORD (từ 8 ký tự) trong .env');
    process.exitCode = 1;
} else {
    const { rows: [old] } = await pool.query('SELECT role FROM users WHERE email = $1', [email.data]);
    if (old) console.log(`Email này đã có tài khoản với vai trò ${old.role}, không tạo thêm`);
    else {
        await insert(pool, 'users', {
            full_name: 'Quản trị viên',
            email: email.data,
            password_hash: await bcrypt.hash(password.data, 10),
            role: 'admin',
            email_verified_at: new Date(),
        });
        console.log('Đã tạo tài khoản quản trị');
    }
}
await pool.end();