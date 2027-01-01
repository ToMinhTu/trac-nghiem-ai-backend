import { insert, pool, withTransaction } from '../db.js';
import { HttpError } from '../middleware/errors.js';
import { saveArrangement } from './attemptRunner.js';
import { arrangeQuestions, isAnswerCorrect, shuffle } from './grading.js';
import { findWrongQuestions } from './studyQueries.js';

// Lượt luyện câu sai (F7) là một dòng attempts không có bài giao và không có hạn nộp.

// Gắn môn và chủ đề cho các câu sai, theo tên chủ đề trong bản chụp.
export async function listWrongQuestions(studentId, { subjectId, topicId } = {}) {
    const wrong = await findWrongQuestions(studentId);
    if (wrong.length === 0) return [];
    const { rows } = await pool.query(
        `SELECT vq.id AS "versionQuestionId", s.id AS "subjectId", s.name AS "subjectName", t.id AS "topicId",
       vq.snapshot ->> 'topicName' AS "topicName"
     FROM version_questions vq
     JOIN quiz_set_versions v ON v.id = vq.version_id
     JOIN quiz_sets qs ON qs.id = v.set_id
     JOIN subjects s ON s.id = qs.subject_id
     LEFT JOIN topics t ON t.subject_id = s.id AND t.name = vq.snapshot ->> 'topicName'
     WHERE vq.id = ANY($1)`,
        [wrong.map((item) => item.versionQuestionId)]
    );
    return rows.filter((row) => (!subjectId || row.subjectId === subjectId) && (!topicId || row.topicId === topicId));
}

export async function startReview(studentId, { subjectId, topicId, count }) {
    const wrong = await listWrongQuestions(studentId, { subjectId, topicId });
    if (wrong.length === 0) throw new HttpError(409, 'Bạn không có câu sai nào ở phần này');
    const ids = shuffle(wrong).slice(0, count).map((item) => item.versionQuestionId);
    return withTransaction(async (conn) => {
        const { rows: questions } = await conn.query('SELECT id, snapshot FROM version_questions WHERE id = ANY($1)', [ids]);
        const id = await insert(conn, 'attempts', { student_id: studentId, attempt_no: 1, started_at: new Date() });
        await saveArrangement(conn, id, arrangeQuestions(shuffle(questions), { shuffleOptions: true }));
        return { id, questionCount: questions.length };
    });
}

// Báo đúng sai ngay sau một câu. Mỗi câu chỉ trả lời một lần, lần sau trả lại kết quả cũ.
export async function checkReviewAnswer(attemptId, user, versionQuestionId, selected) {
    return withTransaction(async (conn) => {
        const { rows: [attempt] } = await conn.query(
            `SELECT id, submitted_at AS "submittedAt" FROM attempts
       WHERE id = $1 AND student_id = $2 AND assignment_id IS NULL FOR UPDATE`,
            [attemptId, user.id]
        );
        // Bài thường cũng nhận 404, để không dò được đáp án của bài kiểm tra.
        if (!attempt) throw new HttpError(404, 'Không tìm thấy lượt luyện');
        const { rows: [row] } = await conn.query(
            `SELECT aa.is_correct AS "isCorrect", vq.snapshot
       FROM attempt_answers aa JOIN version_questions vq ON vq.id = aa.version_question_id
       WHERE aa.attempt_id = $1 AND aa.version_question_id = $2`,
            [attemptId, versionQuestionId]
        );
        if (!row) throw new HttpError(404, 'Câu hỏi không thuộc lượt luyện này');

        let { isCorrect } = row;
        if (isCorrect === null) {
            if (attempt.submittedAt) throw new HttpError(409, 'Lượt luyện đã kết thúc');
            const keys = row.snapshot.options.map((option) => option.key);
            const unique = [...new Set(selected)].sort();
            if (unique.length === 0 || unique.some((key) => !keys.includes(key))) throw new HttpError(400, 'Hãy chọn đáp án');
            isCorrect = isAnswerCorrect(row.snapshot, unique);
            await conn.query(
                'UPDATE attempt_answers SET selected = $1, is_correct = $2 WHERE attempt_id = $3 AND version_question_id = $4',
                [JSON.stringify(unique), isCorrect, attemptId, versionQuestionId]
            );
        }
        const correct = row.snapshot.options.filter((option) => option.isCorrect).map((option) => option.key);
        return { isCorrect, correct, explanation: row.snapshot.explanation };
    });
}