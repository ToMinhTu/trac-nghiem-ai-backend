import { config } from '../config.js';
import { pool } from '../db.js';
import { sendMail } from './mailer.js';

const BATCH_SIZE = 50;
const MAX_TRIES = 3;
const RETRY_MINUTES = 5;
// Lỗi của dịch vụ email, không phải của một địa chỉ: dừng cả đợt và không tính là một lần thử.
const SERVICE_ERRORS = ['EMAIL_SERVICE', 'ECONNECTION', 'ESOCKET', 'ETIMEDOUT', 'EDNS', 'EAUTH'];

const formatTime = new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
});

export function buildEmail({ type, title, className, opensAt, closesAt, durationMinutes, assignmentId }) {
    if (type === 'canceled') {
        return { subject: `Đã hủy bài kiểm tra: ${title}`, text: `Giáo viên đã hủy bài "${title}" của lớp ${className}.` };
    }
    return {
        subject: type === 'changed' ? `Đổi giờ kiểm tra: ${title}` : `Nhắc kiểm tra: ${title}`,
        text: [
            `Bài: ${title}`,
            `Lớp: ${className}`,
            `Giờ mở: ${formatTime.format(opensAt)}`,
            `Giờ đóng: ${formatTime.format(closesAt)}`,
            `Thời gian làm: ${durationMinutes} phút`,
            `Vào bài từ trang lớp: ${config.appUrl}/tests/${assignmentId}`,
        ].join('\n'),
    };
}

// Gửi các thư đã đến giờ. Tham số send chỉ dùng để thay hàm gửi khi kiểm thử.
export async function sendDueEmails(send = sendMail) {
    // Thư nhắc không còn cần: bài đã đóng, hoặc sinh viên đã rời lớp.
    await pool.query(
        `UPDATE assignment_emails e SET status = 'skipped' FROM assignments a
     WHERE a.id = e.assignment_id AND e.status = 'pending' AND (
       (e.type <> 'canceled' AND a.closes_at <= NOW())
       OR NOT EXISTS (SELECT 1 FROM class_members cm WHERE cm.class_id = a.class_id AND cm.student_id = e.student_id))`
    );
    const { rows: emails } = await pool.query(
        `SELECT e.id, e.type, e.retry_count AS "retryCount", u.email, a.id AS "assignmentId", a.title, c.name AS "className",
       a.opens_at AS "opensAt", a.closes_at AS "closesAt", a.duration_minutes AS "durationMinutes"
     FROM assignment_emails e
     JOIN assignments a ON a.id = e.assignment_id
     JOIN classes c ON c.id = a.class_id
     JOIN users u ON u.id = e.student_id
     WHERE e.status = 'pending' AND e.send_at <= NOW() ORDER BY e.send_at, e.id LIMIT $1`,
        [BATCH_SIZE]
    );
    for (const email of emails) {
        try {
            await send({ to: email.email, ...buildEmail(email) });
            await pool.query("UPDATE assignment_emails SET status = 'sent', sent_at = NOW(), error = NULL WHERE id = $1", [email.id]);
        } catch (err) {
            if (SERVICE_ERRORS.includes(err.code)) {
                console.error('Dịch vụ email chưa dùng được:', err.code);
                return;
            }
            const tries = email.retryCount + 1;
            await pool.query(
                `UPDATE assignment_emails SET status = $1, retry_count = $2, error = $3, send_at = NOW() + make_interval(mins => $4) WHERE id = $5`,
                [tries >= MAX_TRIES ? 'failed' : 'pending', tries, err.message.slice(0, 300), RETRY_MINUTES, email.id]
            );
        }
    }
}