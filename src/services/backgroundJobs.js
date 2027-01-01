import { pool } from '../db.js';
import { submitExpired } from './attemptRunner.js';
import { sendDueEmails } from './emailSender.js';
import { notify } from './notifications.js';
import { finishStuckSessions } from './quizSessions.js';

// Chỉ xét sự kiện trong 1 ngày gần nhất. Backend tắt quá lâu thì bỏ qua sự kiện cũ.
const EVENTS = [
    {
        name: 'assignment-closing',
        // Bài mở dưới 24 giờ thì không nhắc, vì sinh viên vừa nhận thông báo bài mới.
        where: `a.closes_at > NOW() AND a.closes_at <= NOW() + INTERVAL '1 day'
      AND a.opens_at <= NOW() AND a.closes_at > a.opens_at + INTERVAL '1 day'`,
        receivers: `SELECT cm.student_id AS id FROM class_members cm
      WHERE cm.class_id = $1 AND NOT EXISTS (
        SELECT 1 FROM attempts t
        WHERE t.assignment_id = $2 AND t.student_id = cm.student_id AND t.submitted_at IS NOT NULL)`,
        params: (a) => [a.classId, a.id],
        title: (a) => `Sắp đóng: ${a.title}`,
        link: (a) => `/tests/${a.id}`,
    },
    {
        name: 'answers-released',
        where: "a.result_release = 'close' AND a.closes_at <= NOW() AND a.closes_at > NOW() - INTERVAL '1 day'",
        receivers: 'SELECT student_id AS id FROM attempts WHERE assignment_id = $1 AND submitted_at IS NOT NULL',
        params: (a) => [a.id],
        title: (a) => `Đã xem được đáp án: ${a.title}`,
        link: () => '/history',
    },
    {
        name: 'assignment-closed',
        where: `a.closes_at <= NOW() AND a.closes_at > NOW() - INTERVAL '1 day'`,
        receivers: 'SELECT teacher_id AS id FROM assignments WHERE id = $1',
        params: (a) => [a.id],
        title: (a) => `Bài đã đóng: ${a.title}`,
        link: (a) => `/assignments/${a.id}`,
    },
];

const JOBS_LOCK = 1002; // số tự chọn, chỉ dùng cho khóa này

// Hẹn giờ trong backend và cron-job.org đều gọi hàm này. Đang có một lượt chạy thì bỏ qua, để không gửi thư hai lần.
export async function runJobs() {
    const conn = await pool.connect();
    try {
        const { rows: [{ locked }] } = await conn.query('SELECT pg_try_advisory_lock($1) AS locked', [JOBS_LOCK]);
        if (!locked) return;
        try {
            await runAll();
        } finally {
            await conn.query('SELECT pg_advisory_unlock($1)', [JOBS_LOCK]);
        }
    } finally {
        conn.release();
    }
}

async function runAll() {
    await submitExpired(); // nộp trước, để người vừa hết giờ cũng nhận thông báo đáp án
    for (const event of EVENTS) {
        const { rows: assignments } = await pool.query(
            `SELECT a.id, a.title, a.class_id AS "classId" FROM assignments a WHERE a.kind = 'test' AND a.canceled_at IS NULL AND ${event.where}`
        );
        for (const assignment of assignments) {
            const { rows: receivers } = await pool.query(event.receivers, event.params(assignment));
            await notify(
                pool,
                receivers.map((receiver) => receiver.id),
                { eventKey: `${event.name}:${assignment.id}`, title: event.title(assignment), link: event.link(assignment) }
            );
        }
    }
    await finishStuckSessions();
    await sendDueEmails();
}

// Chạy xong một lượt mới hẹn lượt sau, để hai lượt không chồng lên nhau.
export async function startJobs(intervalMs = 60_000) {
    try {
        await runJobs();
    } catch (err) {
        console.error('Tác vụ nền lỗi:', err.message);
    }
    setTimeout(startJobs, intervalMs, intervalMs);
}