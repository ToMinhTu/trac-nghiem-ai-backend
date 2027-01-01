import { insert, pool, withTransaction } from '../db.js';
import { HttpError } from '../middleware/errors.js';
import { reserveAi, runReserved } from './aiGuard.js';
import { generateByTopics } from './aiQuestions.js';
import { stripAccents } from './common.js';
import { shuffle } from './grading.js';
import { toCompareKey } from './questionInput.js';
import { attachOptions } from './questions.js';
import {
    addMessage,
    addSessionQuestions,
    claimSession,
    finishSession,
    listSessionQuestions,
    replaceSessionQuestion,
    runInBackground,
    toAiSnapshot,
} from './quizSessions.js';
import { toSnapshot } from './snapshot.js';

const MIN_SUBMISSIONS = 5;

// Lấy câu cho đề ôn bù từ ngân hàng của giáo viên (D10). Câu đã có trong bài kiểm tra không được dùng lại.
// Trả các câu lấy được và số câu còn thiếu để nhờ AI soạn thêm.
export async function pickBankQuestions(db, { teacherId, topicIds, count, versionId }) {
    const { rows: used } = await db.query('SELECT question_id AS "questionId", snapshot FROM version_questions WHERE version_id = $1', [
        versionId,
    ]);
    const usedIds = new Set(used.map((row) => row.questionId));
    const usedContents = new Set(used.map((row) => toCompareKey(row.snapshot.content)));
    const { rows } = await db.query(
        `SELECT q.id, q.type, q.content, q.image_path AS "imagePath", q.explanation, q.difficulty, t.name AS "topicName"
     FROM questions q JOIN topics t ON t.id = q.topic_id
     WHERE q.owner_id = $1 AND q.topic_id = ANY($2) AND q.deleted_at IS NULL`,
        [teacherId, topicIds]
    );
    const available = rows.filter((row) => !usedIds.has(row.id) && !usedContents.has(toCompareKey(row.content)));
    const picked = await attachOptions(db, shuffle(available).slice(0, count));
    return {
        items: picked.map((question) => ({ questionId: question.id, snapshot: toSnapshot(question) })),
        missing: count - picked.length,
    };
}

// Bài kiểm tra làm căn cứ: phải của giáo viên này và có đủ bài nộp.
async function findTest(assignmentId, teacherId) {
    const { rows: [test] } = await pool.query(
        `SELECT a.id, a.version_id AS "versionId", s.subject_id AS "subjectId", sub.name AS "subjectName",
       s.course_term_id AS "courseTermId",
       (SELECT COUNT(DISTINCT t.student_id) FROM attempts t
        WHERE t.assignment_id = a.id AND t.submitted_at IS NOT NULL) AS "submittedCount"
     FROM assignments a
     JOIN quiz_set_versions v ON v.id = a.version_id
     JOIN quiz_sets s ON s.id = v.set_id
     JOIN subjects sub ON sub.id = s.subject_id
     WHERE a.id = $1 AND a.teacher_id = $2 AND a.kind = 'test' AND a.canceled_at IS NULL`,
        [assignmentId, teacherId]
    );
    if (!test) throw new HttpError(404, 'Không tìm thấy bài kiểm tra');
    return test;
}

// Nội dung các câu không được soạn lại: câu trong bài kiểm tra và câu đang có trong đề ôn bù.
async function getUsedContents(versionId, sessionId) {
    const { rows } = await pool.query(
        `SELECT snapshot ->> 'content' AS content FROM version_questions WHERE version_id = $1
     UNION ALL SELECT content ->> 'content' FROM ai_quiz_questions WHERE session_id = $2`,
        [versionId, sessionId]
    );
    return rows.map((row) => row.content);
}

// Soạn đề ôn bù (D10). Lấy câu trong ngân hàng trước, thiếu mới nhờ AI.
export async function startMakeup(user, { assignmentId, topicIds, questionCount }) {
    const test = await findTest(assignmentId, user.id);
    if (test.submittedCount < MIN_SUBMISSIONS) {
        throw new HttpError(409, `Cần ít nhất ${MIN_SUBMISSIONS} bài nộp, hiện có ${test.submittedCount}`);
    }
    const { rows: topics } = await pool.query('SELECT id, name FROM topics WHERE id = ANY($1) AND subject_id = $2', [topicIds, test.subjectId]);
    if (topics.length !== topicIds.length) throw new HttpError(400, 'Có chương không thuộc môn này', { topicIds: 'Chọn lại chương' });

    const { items, missing } = await pickBankQuestions(pool, {
        teacherId: user.id,
        topicIds,
        count: questionCount,
        versionId: test.versionId,
    });
    // Đủ câu thì không gọi AI và không mất lượt.
    const usageId = missing > 0 ? await reserveAi(user, 'makeup') : null;
    const sessionId = await withTransaction(async (conn) => {
        const id = await insert(conn, 'ai_quiz_sessions', {
            user_id: user.id,
            kind: 'makeup',
            course_term_id: test.courseTermId,
            source_assignment_id: test.id,
            question_count: questionCount,
            status: missing > 0 ? 'running' : 'ready',
        });
        await addSessionQuestions(conn, id, items);
        return id;
    });
    if (missing === 0) return { id: sessionId, status: 'ready' };

    // Không await: API trả lời ngay, việc soạn chạy tiếp ở phía sau.
    runInBackground(sessionId, async () => {
        const result = await runReserved(usageId, async () =>
            generateByTopics({
                subjectName: test.subjectName,
                topics: topics.map((topic) => topic.name),
                count: missing,
                usedContents: await getUsedContents(test.versionId, sessionId),
            })
        );
        await addSessionQuestions(pool, sessionId, result.questions.map((question) => ({ snapshot: toAiSnapshot(question) })));
        await pool.query('UPDATE ai_quiz_sessions SET is_mock = $1 WHERE id = $2', [result.mock, sessionId]);
        if (result.missing) await addMessage(pool, sessionId, 'assistant', `Còn thiếu ${result.missing} câu so với yêu cầu.`);
    });
    return { id: sessionId, status: 'running' };
}

// Nút Đổi câu khác ở trang đề ôn bù gửi lệnh "đổi câu 3". Tìm trong ngân hàng trước, hết câu mới nhờ AI.
export async function changeMakeupQuestion(user, session, text) {
    const position = Number(stripAccents(text).match(/^\s*(?:doi|thay) cau (\d+)\s*$/)?.[1]);
    if (!position) throw new HttpError(400, 'Hãy gõ theo mẫu: đổi câu 3');
    const questions = await listSessionQuestions(session.id);
    const old = questions.find((question) => question.position === position);
    if (!old) throw new HttpError(400, `Đề đang có ${questions.length} câu`);
    const test = await findTest(session.sourceAssignmentId, user.id);
    const { rows: topics } = await pool.query('SELECT id FROM topics WHERE subject_id = $1 AND name = $2', [
        test.subjectId,
        old.snapshot.topicName,
    ]);

    const { items } = await pickBankQuestions(pool, {
        teacherId: user.id,
        topicIds: topics.map((topic) => topic.id),
        count: 200,
        versionId: test.versionId,
    });
    const used = new Set(questions.map((question) => question.questionId));
    const fromBank = items.find((item) => !used.has(item.questionId));

    await claimSession(session.id);
    let usageId = null;
    try {
        await addMessage(pool, session.id, 'user', text);
        if (fromBank) {
            await replaceSessionQuestion(pool, old.id, fromBank);
            await addMessage(pool, session.id, 'assistant', `Đã đổi câu ${position} bằng một câu trong ngân hàng.`);
        } else usageId = await reserveAi(user, 'makeup');
    } finally {
        // Đổi xong, hoặc không giữ được lượt AI, thì trả yêu cầu về trạng thái sẵn sàng.
        if (!usageId) await finishSession(session.id);
    }
    if (fromBank) return { id: session.id, status: 'ready' };

    runInBackground(session.id, async () => {
        const { questions: [question] } = await runReserved(usageId, async () =>
            generateByTopics({
                subjectName: test.subjectName,
                topics: [old.snapshot.topicName],
                count: 1,
                usedContents: await getUsedContents(test.versionId, session.id),
            })
        );
        await replaceSessionQuestion(pool, old.id, { snapshot: toAiSnapshot(question) });
        await addMessage(pool, session.id, 'assistant', `Đã soạn câu ${position} mới.`);
    });
    return { id: session.id, status: 'running' };
}