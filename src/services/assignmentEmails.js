import { insertMany } from '../db.js';
import { getMemberIds } from './classes.js';

const DAY = 24 * 3600_000;

async function insertEmails(conn, assignmentId, studentIds, { type, eventKey, sendAt }) {
    // UNIQUE (assignment_id, student_id, event_key) giữ cho mỗi lịch mở bài chỉ có một thư nhắc.
    await insertMany(
        conn,
        'assignment_emails',
        ['assignment_id', 'student_id', 'type', 'event_key', 'send_at'],
        studentIds.map((studentId) => [assignmentId, studentId, type, eventKey, sendAt]),
        { skipDuplicates: true }
    );
}

// Tạo thư nhắc: trước giờ mở 24 giờ, hoặc gửi ngay nếu còn chưa đầy 24 giờ (G5).
export async function scheduleReminders(conn, assignment, studentIds) {
    const { id, opensAt } = assignment;
    await insertEmails(conn, id, studentIds, {
        type: 'reminder',
        eventKey: `reminder:${opensAt.toISOString()}`,
        sendAt: new Date(Math.max(opensAt.getTime() - DAY, Date.now())),
    });
}

// Dùng khi sinh viên được nhận vào lớp: tạo thư nhắc cho mọi bài chưa đóng.
export async function scheduleForNewMembers(conn, classId, studentIds) {
    const { rows: assignments } = await conn.query(
        `SELECT id, opens_at AS "opensAt" FROM assignments
     WHERE class_id = $1 AND send_reminder AND canceled_at IS NULL AND closes_at > NOW()`,
        [classId]
    );
    for (const assignment of assignments) await scheduleReminders(conn, assignment, studentIds);
}

// Dùng khi đổi giờ. assignment chứa giờ mới; opensAtChanged cho biết giờ mở có đổi không.
export async function announceChange(conn, assignment, { opensAtChanged }) {
    const studentIds = await getMemberIds(conn, assignment.classId);
    await insertEmails(conn, assignment.id, studentIds, {
        type: 'changed',
        eventKey: `changed:${new Date().toISOString()}`,
        sendAt: new Date(),
    });
    if (!opensAtChanged) return;
    await conn.query("DELETE FROM assignment_emails WHERE assignment_id = $1 AND type = 'reminder' AND status = 'pending'", [
        assignment.id,
    ]);
    // Còn hơn 24 giờ mới cần nhắc lại. Nếu không, thư báo đổi giờ vừa tạo đã có giờ mới.
    if (assignment.opensAt.getTime() - DAY > Date.now()) await scheduleReminders(conn, assignment, studentIds);
}

export async function announceCancel(conn, assignment) {
    await conn.query("UPDATE assignment_emails SET status = 'skipped' WHERE assignment_id = $1 AND status = 'pending'", [
        assignment.id,
    ]);
    await insertEmails(conn, assignment.id, await getMemberIds(conn, assignment.classId), {
        type: 'canceled',
        eventKey: 'canceled',
        sendAt: new Date(),
    });
}