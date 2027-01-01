import nodemailer from 'nodemailer';
import { config } from '../config.js';

const { from, brevoApiKey, smtp } = config.mail;

// Gửi một thư. Lỗi của cả dịch vụ (sai khóa, hết lượt, mất mạng) có code 'EMAIL_SERVICE' hoặc mã lỗi SMTP.
export async function sendMail(mail) {
    // Tài khoản mẫu @demo.vn không phải hộp thư của nhóm, nên không bao giờ gửi thật.
    const isDemo = mail.to.endsWith('@demo.vn');
    if (brevoApiKey && !isDemo) return sendByBrevo(mail);
    if (smtp.host && !isDemo) return sendBySmtp(mail);
    // Chưa cấu hình thì in ra màn hình, để cả nhóm thử được mà không gửi thật.
    console.log(`[email mẫu] đến ${mail.to}: ${mail.subject}\n${mail.text}`);
}

// Gói miễn phí của Render chặn các cổng SMTP, nên khi triển khai phải gửi qua HTTPS bằng API của Brevo.
async function sendByBrevo({ to, subject, text }) {
    let response;
    try {
        response = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: { 'api-key': brevoApiKey, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                sender: { name: 'Ôn tập trắc nghiệm', email: from },
                to: [{ email: to }],
                subject,
                textContent: text,
                htmlContent: toHtml(text),
            }),
            signal: AbortSignal.timeout(15_000),
        });
    } catch (err) {
        throw serviceError(err.message);
    }
    if (response.ok) return;
    const { code, message } = await response.json().catch(() => ({}));
    // Địa chỉ người nhận sai thì chỉ thư đó lỗi. Các lỗi còn lại là của dịch vụ, nên dừng cả đợt.
    if (response.status === 400 && code === 'invalid_parameter') throw new Error(message);
    throw serviceError(`Brevo trả ${response.status} ${code ?? ''} ${message ?? ''}`);
}

const serviceError = (message) => Object.assign(new Error(message), { code: 'EMAIL_SERVICE' });

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const toHtml = (text) => `<p>${text.replace(/[&<>]/g, (char) => ESCAPES[char]).replaceAll('\n', '<br>')}</p>`;

let transport;

// Dùng khi chạy trên máy cá nhân hoặc máy chủ không chặn SMTP.
async function sendBySmtp({ to, subject, text }) {
    transport ??= nodemailer.createTransport({ host: smtp.host, port: smtp.port, secure: smtp.port === 465, auth: smtp.auth });
    await transport.sendMail({ from, to, subject, text });
}