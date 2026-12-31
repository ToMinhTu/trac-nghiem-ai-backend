import { insert, insertMany, update, withTransaction } from '../db.js';
import { HttpError } from '../middleware/errors.js';
import { notify } from './notifications.js';

// Sinh viên xin vào lớp (B2). Trả { id, status }.
export async function requestToJoin(student, { code, fullName, studentCode }) {
    return withTransaction(async (conn) => {
        // Khóa dòng của lớp, để giáo viên không khóa mã hoặc lưu trữ lớp ngay giữa lúc này.
        const { rows: [found] } = await conn.query(
            `SELECT id, name, teacher_id AS "teacherId", is_locked AS "isLocked"
       FROM classes WHERE join_code = $1 AND is_archived = FALSE FOR UPDATE`,
            [code]
        );
        if (!found) throw new HttpError(404, 'Không tìm thấy lớp');
        const { rows: [member] } = await conn.query('SELECT 1 FROM class_members WHERE class_id = $1 AND student_id = $2', [
            found.id,
            student.id,
        ]);
        if (member) throw new HttpError(409, 'Bạn đã ở trong lớp này');
        if (found.isLocked) throw new HttpError(409, 'Lớp đang ngừng nhận sinh viên');

        const { rows: [old] } = await conn.query('SELECT id, status FROM class_requests WHERE class_id = $1 AND student_id = $2', [
            found.id,
            student.id,
        ]);
        if (old?.status === 'pending') throw new HttpError(409, 'Yêu cầu của bạn đang chờ duyệt');
        const row = { full_name: fullName, student_code: studentCode, status: 'pending', reason: null, reviewed_at: null };
        let id = old?.id;
        if (old) await update(conn, 'class_requests', id, { ...row, created_at: new Date() });
        else id = await insert(conn, 'class_requests', { class_id: found.id, student_id: student.id, ...row });
        await notify(conn, [found.teacherId], {
            // Gửi lại là một sự kiện mới, nên khóa có thêm thời gian.
            eventKey: `class-request:${id}:${Date.now()}`,
            title: `${fullName} xin vào lớp ${found.name}`,
            link: `/classes/${found.id}?tab=requests`,
        });
        return { id, status: 'pending' };
    });
}

// Giáo viên duyệt một hoặc nhiều yêu cầu (B3).
// onAccepted(conn, classId, studentIds): giai đoạn 5 truyền hàm tạo email nhắc vào đây.
export async function reviewRequests(teacherId, classId, { ids, action, reason = null }, onAccepted = async () => { }) {
    return withTransaction(async (conn) => {
        const { rows: [found] } = await conn.query('SELECT id, name, is_archived AS "isArchived" FROM classes WHERE id = $1 AND teacher_id = $2', [
            classId,
            teacherId,
        ]);
        if (!found) throw new HttpError(404, 'Không tìm thấy lớp');
        if (found.isArchived) throw new HttpError(409, 'Lớp đã lưu trữ');

        // FOR UPDATE: bấm Nhận hai lần thì lần sau không còn thấy yêu cầu nào đang chờ.
        const { rows: requests } = await conn.query(
            `SELECT id, student_id AS "studentId", student_code AS "studentCode" FROM class_requests
       WHERE class_id = $1 AND id = ANY($2) AND status = 'pending' FOR UPDATE`,
            [classId, ids]
        );
        const accepted = action === 'accept';
        const studentIds = requests.map((request) => request.studentId);
        if (requests.length) {
            await conn.query('UPDATE class_requests SET status = $1, reason = $2, reviewed_at = NOW() WHERE id = ANY($3)', [
                accepted ? 'accepted' : 'rejected',
                accepted ? null : reason,
                requests.map((request) => request.id),
            ]);
        }
        if (accepted && requests.length) {
            const rows = studentIds.map((id) => [classId, id]);
            await insertMany(conn, 'class_members', ['class_id', 'student_id'], rows, { skipDuplicates: true });
            for (const { studentId, studentCode } of requests) {
                await conn.query('UPDATE users SET student_code = $1 WHERE id = $2', [studentCode, studentId]);
            }
            await onAccepted(conn, classId, studentIds);
        }
        for (const { id, studentId } of requests) {
            await notify(conn, [studentId], {
                eventKey: `class-request-reviewed:${id}:${Date.now()}`,
                title: accepted ? `Bạn đã được nhận vào lớp ${found.name}` : `Yêu cầu vào lớp ${found.name} bị từ chối`,
                link: accepted ? `/my-classes/${classId}` : '/my-classes',
            });
        }
        const handled = new Set(requests.map((request) => request.id));
        return { [accepted ? 'accepted' : 'rejected']: requests.length, notFound: ids.filter((id) => !handled.has(id)) };
    });
}