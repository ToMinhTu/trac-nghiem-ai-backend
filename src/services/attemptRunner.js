import { createFilter, insert, insertMany, pool, withTransaction } from '../db.js';
import { HttpError } from '../middleware/errors.js';
import { arrangeQuestions, getDeadline, isAnswerCorrect, toScore } from './grading.js';

// Bắt đầu lượt mới, hoặc trả id lượt chưa nộp để làm tiếp.
export async function startAttempt(assignmentId, studentId) {
    // Nộp trước các lượt đã hết giờ của sinh viên này, để bước dưới thấy đúng trạng thái.
    await submitExpired({ studentId });

    return withTransaction(async (conn) => {
        // Khóa dòng của sinh viên: hai yêu cầu bắt đầu cùng lúc phải chạy lần lượt (T3).
        await conn.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [studentId]);
        const { rows: [assignment] } = await conn.query(
            `SELECT a.id, a.version_id AS "versionId", a.kind, a.opens_at AS "opensAt", a.closes_at AS "closesAt",
         a.duration_minutes AS "durationMinutes", a.shuffle_questions AS "shuffleQuestions", a.shuffle_options AS "shuffleOptions"
       FROM assignments a
       LEFT JOIN quiz_sets s ON s.id = a.practice_set_id
       LEFT JOIN class_members cm ON cm.class_id = a.class_id AND cm.student_id = $1
       WHERE a.id = $2 AND a.canceled_at IS NULL AND (
         -- Bài giao cho lớp: phải là thành viên.
         (a.practice_set_id IS NULL AND cm.student_id IS NOT NULL)
         -- Đề ôn tập công khai: ai cũng làm được.
         OR (a.kind = 'practice' AND s.kind = 'practice' AND s.deleted_at IS NULL)
         -- Đề AI cá nhân: chỉ người tạo.
         OR (a.kind = 'ai_practice' AND s.owner_id = $3)
       )`,
            [studentId, assignmentId, studentId]
        );
        if (!assignment) throw new HttpError(404, 'Không tìm thấy bài');

        const { rows: [latest] } = await conn.query(
            `SELECT id, attempt_no AS "attemptNo", submitted_at AS "submittedAt" FROM attempts
       WHERE assignment_id = $1 AND student_id = $2 ORDER BY attempt_no DESC LIMIT 1`,
            [assignmentId, studentId]
        );
        if (latest && !latest.submittedAt) return { id: latest.id, created: false };
        if (latest && assignment.kind === 'test') throw new HttpError(409, 'Bạn đã làm bài kiểm tra này');

        const now = new Date();
        if (assignment.opensAt > now) throw new HttpError(409, 'Bài chưa mở');
        if (assignment.closesAt && assignment.closesAt <= now) throw new HttpError(409, 'Bài đã đóng');

        const id = await insert(conn, 'attempts', {
            assignment_id: assignmentId,
            version_id: assignment.versionId,
            student_id: studentId,
            attempt_no: (latest?.attemptNo ?? 0) + 1,
            started_at: now,
            expires_at: getDeadline(now, assignment.durationMinutes, assignment.closesAt),
        });
        const { rows: questions } = await conn.query('SELECT id, snapshot FROM version_questions WHERE version_id = $1 ORDER BY position', [
            assignment.versionId,
        ]);
        // Tạo sẵn mọi dòng đáp án, để tải lại trang vẫn giữ đúng thứ tự đã trộn.
        await saveArrangement(conn, id, arrangeQuestions(questions, assignment));
        return { id, created: true };
    });
}

// arranged: kết quả của arrangeQuestions. Lượt luyện câu sai cũng dùng hàm này.
export async function saveArrangement(conn, attemptId, arranged) {
    await insertMany(
        conn,
        'attempt_answers',
        ['attempt_id', 'version_question_id', 'position', 'option_order', 'selected'],
        arranged.map(({ id, optionOrder }, index) => [attemptId, id, index + 1, JSON.stringify(optionOrder), '[]'])
    );
}

// Chấm từ các đáp án đang lưu. conn phải ở trong transaction và đã khóa lượt làm.
export async function gradeAttempt(conn, attemptId) {
    const { rows: answers } = await conn.query(
        `SELECT aa.version_question_id AS id, aa.selected, vq.snapshot
     FROM attempt_answers aa JOIN version_questions vq ON vq.id = aa.version_question_id
     WHERE aa.attempt_id = $1`,
        [attemptId]
    );
    const correctIds = answers.filter((a) => isAnswerCorrect(a.snapshot, a.selected)).map((a) => a.id);
    await conn.query('UPDATE attempt_answers SET is_correct = (version_question_id = ANY($1)) WHERE attempt_id = $2', [
        correctIds,
        attemptId,
    ]);
    return toScore(correctIds.length, answers.length);
}

// Chấm và nộp. Gọi nhiều lần vẫn trả cùng một điểm. submitType: 'manual' hoặc 'auto'.
export async function submitAttempt(attemptId, submitType) {
    return withTransaction(async (conn) => {
        const { rows: [attempt] } = await conn.query('SELECT submitted_at AS "submittedAt", score FROM attempts WHERE id = $1 FOR UPDATE', [
            attemptId,
        ]);
        if (attempt.submittedAt) return attempt.score;
        const score = await gradeAttempt(conn, attemptId);
        await conn.query(
            `UPDATE attempts SET score = $1, submit_type = $2, submitted_at = LEAST(NOW(), COALESCE(expires_at, NOW()))
       WHERE id = $3`,
            [score, submitType, attemptId]
        );
        return score;
    });
}

// Nộp các lượt đã hết giờ. Không truyền gì thì xét mọi lượt, dùng cho tác vụ nền.
export async function submitExpired({ studentId, assignmentId } = {}) {
    const filter = createFilter(['student_id = ?', studentId], ['assignment_id = ?', assignmentId]);
    const { rows } = await pool.query(
        `SELECT id FROM attempts WHERE submitted_at IS NULL AND expires_at <= NOW() AND ${filter.where()}`,
        filter.params
    );
    for (const { id } of rows) await submitAttempt(id, 'auto');
    return rows.length;
}

// Đóng ngay (F2). Các lượt đang làm được nộp với đáp án đã lưu. Trả false khi không có bài nào của giáo viên này đang mở.
export async function closeAssignment(assignmentId, teacherId) {
    const result = await pool.query(
        `UPDATE assignments SET closes_at = NOW()
     WHERE id = $1 AND teacher_id = $2 AND practice_set_id IS NULL AND canceled_at IS NULL
       AND opens_at <= NOW() AND closes_at > NOW()`,
        [assignmentId, teacherId]
    );
    if (result.rowCount === 0) return false;
    await pool.query(
        'UPDATE attempts SET expires_at = NOW() WHERE assignment_id = $1 AND submitted_at IS NULL AND expires_at > NOW()',
        [assignmentId]
    );
    await submitExpired({ assignmentId });
    return true;
}