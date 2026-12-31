import { insert, update, withTransaction } from '../db.js';
import { HttpError } from '../middleware/errors.js';
import { announceCancel, announceChange, scheduleReminders } from './assignmentEmails.js';
import { getMemberIds } from './classes.js';
import { notify } from './notifications.js';

const MINUTES = { easy: 1, medium: 1.5, hard: 2.5 };

// Thời gian làm gợi ý, làm tròn lên bội số của 5 (F1).
export function suggestMinutes(difficulties) {
    const total = difficulties.reduce((sum, difficulty) => sum + MINUTES[difficulty], 0);
    return Math.ceil(total / 5) * 5;
}

// Các điều chỉ cảnh báo, giáo viên vẫn được giao.
async function findWarnings(conn, data, versionId, memberCount) {
    const warnings = [];
    if (data.closesAt - data.opensAt < data.durationMinutes * 60_000) {
        warnings.push('Khoảng mở ngắn hơn thời gian làm, sinh viên có thể thiếu giờ');
    }
    if (memberCount === 0) warnings.push('Lớp chưa có sinh viên');
    const { rows: [{ shared }] } = await conn.query(
        `SELECT COUNT(DISTINCT vq.question_id) AS shared
     FROM version_questions vq
     JOIN version_questions pub ON pub.question_id = vq.question_id
     JOIN quiz_sets s ON s.current_version_id = pub.version_id
     WHERE vq.version_id = $1 AND s.kind = 'practice' AND s.deleted_at IS NULL`,
        [versionId]
    );
    if (shared) warnings.push(`Có ${shared} câu đang nằm trong đề ôn tập công khai`);
    return warnings;
}

// Giao bài cho cả lớp (F1). data đã qua kiểm tra bằng Zod, opensAt và closesAt là Date.
// Trả { warnings } khi còn cảnh báo chưa được xác nhận, hoặc { id } khi đã giao.
export async function createAssignment(teacherId, data) {
    return withTransaction(async (conn) => {
        const { rows: [target] } = await conn.query('SELECT id FROM classes WHERE id = $1 AND teacher_id = $2 AND is_archived = FALSE', [
            data.classId,
            teacherId,
        ]);
        if (!target) throw new HttpError(404, 'Không tìm thấy lớp');
        const { rows: [set] } = await conn.query(
            `SELECT current_version_id AS "versionId" FROM quiz_sets
       WHERE id = $1 AND owner_id = $2 AND kind = 'test' AND deleted_at IS NULL`,
            [data.setId, teacherId]
        );
        if (!set) throw new HttpError(404, 'Không tìm thấy bộ đề');

        const memberIds = await getMemberIds(conn, data.classId);
        const warnings = await findWarnings(conn, data, set.versionId, memberIds.length);
        if (warnings.length && !data.confirmWarnings) return { warnings };

        const sendReminder = data.kind === 'test' && data.sendReminder; // bài ôn tập không gửi email
        const id = await insert(conn, 'assignments', {
            version_id: set.versionId,
            teacher_id: teacherId,
            class_id: data.classId,
            title: data.title,
            kind: data.kind,
            opens_at: data.opensAt,
            closes_at: data.closesAt,
            duration_minutes: data.durationMinutes,
            shuffle_questions: data.shuffleQuestions,
            shuffle_options: data.shuffleOptions,
            result_release: data.resultRelease,
            send_reminder: sendReminder,
        });
        if (sendReminder) await scheduleReminders(conn, { id, opensAt: data.opensAt }, memberIds);
        await notify(conn, memberIds, { eventKey: `assignment-new:${id}`, title: `Bài mới: ${data.title}`, link: `/tests/${id}` });
        return { id };
    });
}

async function lockOwnAssignment(conn, assignmentId, teacherId) {
    const { rows: [assignment] } = await conn.query(
        `SELECT id, class_id AS "classId", title, opens_at AS "opensAt", closes_at AS "closesAt", send_reminder AS "sendReminder",
       EXISTS (SELECT 1 FROM attempts t WHERE t.assignment_id = a.id) AS "hasAttempts"
     FROM assignments a
     WHERE id = $1 AND teacher_id = $2 AND practice_set_id IS NULL AND canceled_at IS NULL FOR UPDATE`,
        [assignmentId, teacherId]
    );
    if (!assignment) throw new HttpError(404, 'Không tìm thấy bài');
    return assignment;
}

const ALWAYS_EDITABLE = ['closesAt', 'resultRelease'];
const COLUMNS = {
    title: 'title',
    opensAt: 'opens_at',
    closesAt: 'closes_at',
    durationMinutes: 'duration_minutes',
    shuffleQuestions: 'shuffle_questions',
    shuffleOptions: 'shuffle_options',
    resultRelease: 'result_release',
};

// Sửa bài đã giao (F2). changes chỉ chứa các trường có trong COLUMNS.
export async function updateAssignment(assignmentId, teacherId, changes) {
    await withTransaction(async (conn) => {
        const old = await lockOwnAssignment(conn, assignmentId, teacherId);
        if (old.hasAttempts && Object.keys(changes).some((name) => !ALWAYS_EDITABLE.includes(name))) {
            throw new HttpError(409, 'Đã có sinh viên làm bài, chỉ đổi được giờ đóng và lúc xem đáp án');
        }
        const next = { ...old, ...changes };
        if (next.closesAt <= next.opensAt) throw new HttpError(400, 'Giờ đóng phải sau giờ mở', { closesAt: 'Phải sau giờ mở' });

        const row = Object.fromEntries(Object.entries(changes).map(([name, value]) => [COLUMNS[name], value]));
        await update(conn, 'assignments', assignmentId, row);
        // Hạn nộp của lượt đang làm được tính lại, nhưng không vượt thời gian làm.
        await conn.query(
            `UPDATE attempts t SET expires_at = LEAST(t.started_at + make_interval(mins => a.duration_minutes), a.closes_at)
       FROM assignments a WHERE a.id = t.assignment_id AND a.id = $1 AND t.submitted_at IS NULL`,
            [assignmentId]
        );

        const opensAtChanged = next.opensAt.getTime() !== old.opensAt.getTime();
        if (!opensAtChanged && next.closesAt.getTime() === old.closesAt.getTime()) return;
        if (old.sendReminder) await announceChange(conn, next, { opensAtChanged });
        await notify(conn, await getMemberIds(conn, old.classId), {
            eventKey: `assignment-changed:${assignmentId}:${Date.now()}`,
            title: `Đổi giờ: ${next.title}`,
            link: `/tests/${assignmentId}`,
        });
    });
}

// Hủy bài khi chưa ai làm. Giữ dòng để vẫn gửi được thư báo hủy.
export async function cancelAssignment(assignmentId, teacherId) {
    await withTransaction(async (conn) => {
        const assignment = await lockOwnAssignment(conn, assignmentId, teacherId);
        if (assignment.hasAttempts) throw new HttpError(409, 'Đã có sinh viên làm bài nên không hủy được');
        await conn.query('UPDATE assignments SET canceled_at = NOW() WHERE id = $1', [assignmentId]);
        if (assignment.sendReminder) await announceCancel(conn, assignment);
        await notify(conn, await getMemberIds(conn, assignment.classId), {
            eventKey: `assignment-canceled:${assignmentId}`,
            title: `Đã hủy: ${assignment.title}`,
            link: '/tests',
        });
    });
}