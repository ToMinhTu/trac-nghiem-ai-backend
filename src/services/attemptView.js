import { pool, withTransaction } from '../db.js';
import { HttpError } from '../middleware/errors.js';
import { gradeAttempt, submitAttempt } from './attemptRunner.js';
import { canSeeAnswers } from './grading.js';
import { hideAnswers } from './snapshot.js';

// Người xem được: sinh viên làm bài, hoặc giáo viên đã giao bài. Người khác nhận 404.
async function findAttempt(attemptId, user) {
    const { rows: [attempt] } = await pool.query(
        `SELECT t.id, t.assignment_id AS "assignmentId", t.student_id AS "studentId", t.attempt_no AS "attemptNo",
       t.expires_at AS "expiresAt", t.submitted_at AS "submittedAt", t.score, a.title,
       t.submit_type AS "submitType", t.answers_viewed_at AS "answersViewedAt",
       COALESCE(a.kind, 'review') AS kind, a.result_release AS "resultRelease", a.closes_at AS "closesAt"
     FROM attempts t LEFT JOIN assignments a ON a.id = t.assignment_id
     WHERE t.id = $1 AND (t.student_id = $2 OR a.teacher_id = $3)`,
        [attemptId, user.id, user.id]
    );
    if (!attempt) throw new HttpError(404, 'Không tìm thấy bài làm');
    return attempt;
}

// Như findAttempt, nhưng lượt đã hết giờ được nộp trước khi trả về.
export async function loadAttempt(attemptId, user) {
    const attempt = await findAttempt(attemptId, user);
    if (attempt.submittedAt || !attempt.expiresAt || attempt.expiresAt > new Date()) return attempt;
    await submitAttempt(attemptId, 'auto');
    return findAttempt(attemptId, user);
}

// Hạn gửi bù đáp án làm lúc mất mạng (QT23). null khi không gửi bù được.
const LATE_WINDOW_MS = 10 * 60_000;
function getLateUntil({ submitType, answersViewedAt, expiresAt }) {
    if (submitType !== 'auto' || answersViewedAt) return null;
    const until = new Date(expiresAt.getTime() + LATE_WINDOW_MS);
    return until > new Date() ? until : null;
}

const secondsLeft = (expiresAt) => (expiresAt ? Math.max(0, Math.ceil((expiresAt.getTime() - Date.now()) / 1000)) : null);

export async function getAttemptView(attemptId, user) {
    const attempt = await loadAttempt(attemptId, user);
    const isOwner = attempt.studentId === user.id;
    const submitted = attempt.submittedAt !== null;
    if (!isOwner && !submitted) throw new HttpError(409, 'Sinh viên chưa nộp bài này');
    const showAnswers = submitted && (!isOwner || canSeeAnswers(attempt));
    if (showAnswers && isOwner && !attempt.answersViewedAt) {
        // Đã xem đáp án thì không gửi bù được nữa.
        await pool.query('UPDATE attempts SET answers_viewed_at = NOW() WHERE id = $1', [attemptId]);
        attempt.answersViewedAt = new Date();
    }

    const { rows } = await pool.query(
        `SELECT aa.version_question_id AS id, aa.option_order AS "optionOrder", aa.selected, aa.is_flagged AS "isFlagged",
       aa.is_correct AS "isCorrect", vq.snapshot
     FROM attempt_answers aa JOIN version_questions vq ON vq.id = aa.version_question_id
     WHERE aa.attempt_id = $1 ORDER BY aa.position`,
        [attemptId]
    );
    const questions = rows.map((row) => {
        const question = {
            versionQuestionId: row.id,
            ...hideAnswers(row.snapshot, row.optionOrder),
            selected: row.selected,
            isFlagged: row.isFlagged,
        };
        if (!showAnswers) return question;
        return {
            ...question,
            correct: row.snapshot.options.filter((option) => option.isCorrect).map((option) => option.key),
            isCorrect: row.isCorrect,
            explanation: row.snapshot.explanation,
        };
    });

    const { id, title, kind, attemptNo } = attempt;
    const view = { id, title, kind, attemptNo, submitted, questions };
    if (!submitted) return { ...view, remainingSeconds: secondsLeft(attempt.expiresAt) };
    return {
        ...view,
        remainingSeconds: 0,
        score: attempt.score,
        submitType: attempt.submitType,
        lateUntil: isOwner ? getLateUntil(attempt) : null,
        answersVisible: showAnswers,
        answersVisibleAt: showAnswers ? null : attempt.closesAt,
    };
}

// Kiểm tra rồi lưu một câu. conn phải ở trong transaction và đã khóa lượt làm.
async function storeAnswer(conn, attemptId, { versionQuestionId, selected, isFlagged }, allowChecked = false) {
    const { rows: [row] } = await conn.query(
        `SELECT vq.snapshot, aa.is_correct AS "isCorrect"
     FROM attempt_answers aa JOIN version_questions vq ON vq.id = aa.version_question_id
     WHERE aa.attempt_id = $1 AND aa.version_question_id = $2`,
        [attemptId, versionQuestionId]
    );
    if (!row) throw new HttpError(404, 'Câu hỏi không thuộc bài này');
    // Lượt luyện câu sai: câu đã báo đúng sai thì không đổi được nữa.
    if (!allowChecked && row.isCorrect !== null) throw new HttpError(409, 'Câu này đã trả lời xong');
    const keys = row.snapshot.options.map((option) => option.key);
    const unique = [...new Set(selected)].sort();
    if (unique.some((key) => !keys.includes(key))) throw new HttpError(400, 'Lựa chọn không có trong câu hỏi');
    if (row.snapshot.type !== 'multiple' && unique.length > 1) throw new HttpError(400, 'Câu này chỉ chọn một đáp án');
    await conn.query(
        `UPDATE attempt_answers SET selected = $1, is_flagged = COALESCE($2, is_flagged)
     WHERE attempt_id = $3 AND version_question_id = $4`,
        [JSON.stringify(unique), isFlagged ?? null, attemptId, versionQuestionId]
    );
}

export async function saveAnswer(attemptId, user, answer) {
    const attempt = await loadAttempt(attemptId, user);
    if (attempt.studentId !== user.id) throw new HttpError(404, 'Không tìm thấy bài làm');
    return withTransaction(async (conn) => {
        // Khóa lượt làm giống submitAttempt, để đáp án không đổi sau khi đã chấm.
        const { rows: [locked] } = await conn.query('SELECT submitted_at AS "submittedAt" FROM attempts WHERE id = $1 FOR UPDATE', [attemptId]);
        if (locked.submittedAt) throw new HttpError(409, 'Lượt làm đã kết thúc');
        await storeAnswer(conn, attemptId, answer);
        return { saved: true, remainingSeconds: secondsLeft(attempt.expiresAt) };
    });
}

// Gửi bù các đáp án làm lúc mất mạng rồi chấm lại, chỉ một lần (F5, QT23).
export async function saveLateAnswers(attemptId, user, answers) {
    const { studentId } = await loadAttempt(attemptId, user); // lượt hết giờ được nộp trước
    if (studentId !== user.id) throw new HttpError(404, 'Không tìm thấy bài làm');
    return withTransaction(async (conn) => {
        const { rows: [attempt] } = await conn.query(
            `SELECT submit_type AS "submitType", answers_viewed_at AS "answersViewedAt", expires_at AS "expiresAt"
       FROM attempts WHERE id = $1 FOR UPDATE`,
            [attemptId]
        );
        if (attempt.submitType !== 'auto') throw new HttpError(409, 'Lượt làm này không gửi bù được');
        if (attempt.answersViewedAt) throw new HttpError(409, 'Bạn đã xem đáp án nên không gửi bù được');
        if (!getLateUntil(attempt)) throw new HttpError(409, 'Đã quá 10 phút kể từ lúc hết giờ');

        // Bài đã được chấm một lần nên câu nào cũng có kết quả. Vẫn cho ghi đè rồi chấm lại.
        for (const answer of answers) await storeAnswer(conn, attemptId, answer, true);
        const score = await gradeAttempt(conn, attemptId);
        await conn.query("UPDATE attempts SET score = $1, submit_type = 'late_sync' WHERE id = $2", [score, attemptId]);
        return { submitType: 'late_sync', score };
    });
}