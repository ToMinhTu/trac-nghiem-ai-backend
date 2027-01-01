import { config } from '../config.js';
import { pool } from '../db.js';
import { createAuthToken } from './authTokens.js';
import { sendMail } from './mailer.js';

// Liên kết luôn tạo từ APP_URL, không lấy tên miền trong yêu cầu gửi lên vì người khác giả được.
const linkTo = (path, token) => `${config.appUrl}${path}?token=${token}`;

// Trả false khi không gửi được, để tài khoản vẫn được tạo và người dùng bấm gửi lại sau.
export async function sendVerification({ id, email }) {
    try {
        const token = await createAuthToken(pool, id, 'verify');
        await sendMail({
            to: email,
            subject: 'Xác nhận email',
            text: `Bấm vào liên kết để xác nhận email. Liên kết dùng được trong 24 giờ.\n${linkTo('/verify-email', token)}`,
        });
        return true;
    } catch (err) {
        console.error('Không gửi được thư xác nhận:', err.message);
        return false;
    }
}

export async function sendPasswordReset({ id, email }) {
    try {
        const token = await createAuthToken(pool, id, 'reset');
        await sendMail({
            to: email,
            subject: 'Đặt lại mật khẩu',
            text: `Bấm vào liên kết để đặt mật khẩu mới. Liên kết dùng được trong 30 phút.
${linkTo('/reset-password', token)}
Nếu bạn không yêu cầu, hãy bỏ qua thư này.`,
        });
    } catch (err) {
        console.error('Không gửi được thư đặt lại mật khẩu:', err.message);
    }
}