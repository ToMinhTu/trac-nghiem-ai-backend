import { insert, insertMany, pool, withTransaction } from '../db.js';
import { HttpError } from '../middleware/errors.js';
import { findOrCreateTopic, insertQuestion } from './questions.js';
import { saveVersion } from './quizSets.js';
import { toSnapshot } from './snapshot.js';

// Một yêu cầu soạn đề bằng AI. kind 'makeup' là đề ôn bù (D10), 'web' là tìm trên mạng (D6, D7).
const SESSION_SQL = `SELECT x.id, x.user_id AS "userId", x.kind, x.status, x.is_mock AS mock, x.topic,
    x.course_term_id AS "courseTermId", x.source_assignment_id AS "sourceAssignmentId",
    x.question_count AS "questionCount", x.difficulty, x.quiz_set_id AS "quizSetId",
    x.search_html AS "searchSuggestionHtml", x.created_at AS "createdAt",
    COALESCE(s.id, vs.subject_id) AS "subjectId", COALESCE(s.name, sub.name) AS "subjectName", m.name AS "majorName",
    ct.year_no AS "yearNo", ct.term_no AS "termNo"
  FROM ai_quiz_sessions x
  LEFT JOIN course_terms ct ON ct.id = x.course_term_id
  LEFT JOIN subjects s ON s.id = ct.subject_id
  LEFT JOIN majors m ON m.id = ct.major_id
  LEFT JOIN assignments a ON a.id = x.source_assignment_id
  LEFT JOIN quiz_set_versions v ON v.id = a.version_id
  LEFT JOIN quiz_sets vs ON vs.id = v.set_id
  LEFT JOIN subjects sub ON sub.id = vs.subject_id`;

export async function listSessions(userId) {
    const { rows } = await pool.query(`${SESSION_SQL} WHERE x.user_id = $1 ORDER BY x.id DESC LIMIT 50`, [userId]);
    return rows.map(({ userId: _, searchSuggestionHtml, ...row }) => row);
}

export async function findSession(id, userId, db = pool) {
    const { rows: [row] } = await db.query(`${SESSION_SQL} WHERE x.id = $1 AND x.user_id = $2`, [id, userId]);
    if (!row) throw new HttpError(404, 'Không tìm thấy yêu cầu soạn đề');
    return row;
}

export async function listSessionQuestions(sessionId, db = pool) {
    const { rows } = await db.query(
        `SELECT q.id, q.position, q.content AS snapshot, q.question_id AS "questionId", q.source_checked AS "sourceChecked",
       q.is_approved AS "isApproved", src.id AS "sourceId", src.url, src.title
     FROM ai_quiz_questions q LEFT JOIN ai_quiz_sources src ON src.id = q.source_id
     WHERE q.session_id = $1 ORDER BY q.position`,
        [sessionId]
    );
    return rows;
}

// Câu do AI soạn dùng tên trường topic, còn bản chụp trong CSDL dùng topicName.
export const toAiSnapshot = (question) => toSnapshot({ ...question, topicName: question.topic });

// Thêm câu vào cuối danh sách. items: [{ snapshot, questionId?, sourceId?, sourceChecked? }].
export async function addSessionQuestions(db, sessionId, items) {
    const { rows: [{ last }] } = await db.query(
        'SELECT COALESCE(MAX(position), 0) AS last FROM ai_quiz_questions WHERE session_id = $1',
        [sessionId]
    );
    await insertMany(
        db,
        'ai_quiz_questions',
        ['session_id', 'position', 'content', 'difficulty', 'question_id', 'source_id', 'source_checked'],
        items.map(({ snapshot, questionId = null, sourceId = null, sourceChecked = false }, index) => [
            sessionId,
            last + index + 1,
            JSON.stringify(snapshot),
            snapshot.difficulty,
            questionId,
            sourceId,
            sourceChecked,
        ])
    );
}

// Thay đúng một câu, các câu khác giữ nguyên. Câu mới phải được duyệt lại.
export async function replaceSessionQuestion(db, id, { snapshot, questionId = null, sourceId = null, sourceChecked = false }) {
    await db.query(
        `UPDATE ai_quiz_questions SET content = $1, difficulty = $2, question_id = $3, source_id = $4, source_checked = $5,
       is_approved = FALSE WHERE id = $6`,
        [JSON.stringify(snapshot), snapshot.difficulty, questionId, sourceId, sourceChecked, id]
    );
}

export async function addMessage(db, sessionId, sender, content) {
    await insert(db, 'ai_quiz_messages', { session_id: sessionId, sender, content: content.slice(0, 2000) });
}

// Chuyển sang đang soạn. Hai yêu cầu gửi cùng lúc thì chỉ một yêu cầu được nhận.
export async function claimSession(sessionId) {
    const { rows: [row] } = await pool.query(
        `UPDATE ai_quiz_sessions SET status = 'running', started_at = NOW()
     WHERE id = $1 AND status IN ('ready', 'failed') RETURNING id`,
        [sessionId]
    );
    if (!row) throw new HttpError(409, 'Yêu cầu này đang được soạn hoặc đã tạo đề');
}

// Kết thúc một lần soạn. Lần soạn bị lỗi mà đề chưa có câu nào thì ghi failed, còn lại là ready.
export async function finishSession(sessionId, hasError = false) {
    await pool.query(
        `UPDATE ai_quiz_sessions x SET status =
       CASE WHEN $2 AND NOT EXISTS (SELECT 1 FROM ai_quiz_questions q WHERE q.session_id = x.id) THEN 'failed' ELSE 'ready' END
     WHERE x.id = $1 AND x.status = 'running'`,
        [sessionId, hasError]
    );
}

// Backend khởi động lại khi đang soạn thì yêu cầu bị treo. Tác vụ nền gọi hàm này để dọn.
export async function finishStuckSessions() {
    const { rows } = await pool.query(
        "SELECT id FROM ai_quiz_sessions WHERE status = 'running' AND started_at < NOW() - INTERVAL '5 minutes'"
    );
    for (const { id } of rows) await finishSession(id, true);
}

// Chạy việc soạn sau khi API đã trả lời. Mọi lỗi phải được bắt ở đây, nếu không cả backend sẽ dừng.
export async function runInBackground(sessionId, work) {
    let hasError = false;
    try {
        await work();
    } catch (err) {
        hasError = true;
        if (!(err instanceof HttpError)) console.error('Soạn đề lỗi:', err);
        const message = err instanceof HttpError ? err.message : 'Có lỗi khi soạn đề. Hãy thử lại.';
        await addMessage(pool, sessionId, 'assistant', message).catch(() => { });
    }
    await finishSession(sessionId, hasError).catch((err) => console.error('Không cập nhật được yêu cầu soạn đề:', err.message));
}

// ---------- Xem ----------

// Giáo viên thấy đáp án để duyệt. Sinh viên chỉ thấy đáp án của câu vừa bấm Xem đáp án (revealId).
function toQuestionView({ snapshot, url, title, sourceId, ...row }, showAnswers) {
    const { type, content, imagePath, difficulty, topicName, explanation, options } = snapshot;
    return {
        ...row,
        type,
        content,
        imagePath,
        difficulty,
        topic: topicName,
        source: sourceId ? { id: sourceId, url, title } : null,
        options: options.map(({ key, content: text, isCorrect }) => ({ key, content: text, ...(showAnswers && { isCorrect }) })),
        ...(showAnswers && { explanation }),
    };
}

export async function getSessionView(id, user, revealId) {
    const { userId, yearNo, termNo, ...session } = await findSession(id, user.id);
    const questions = await listSessionQuestions(id);
    const { rows: messages } = await pool.query(
        'SELECT id, sender, content, created_at AS "createdAt" FROM ai_quiz_messages WHERE session_id = $1 ORDER BY id',
        [id]
    );
    const { rows: sources } = await pool.query('SELECT id, url, title FROM ai_quiz_sources WHERE session_id = $1 ORDER BY id', [id]);
    return {
        ...session,
        termName: yearNo ? `Năm ${yearNo}, học kì ${termNo}` : null,
        messages,
        sources,
        questions: questions.map((row) => toQuestionView(row, user.role === 'teacher' || row.id === revealId)),
    };
}

// ---------- Duyệt, sửa, bỏ một câu ----------

async function lockQuestion(conn, { sessionId, questionId, userId }) {
    const { rows: [row] } = await conn.query(
        `SELECT q.id, q.position, q.content AS snapshot, x.status FROM ai_quiz_questions q
     JOIN ai_quiz_sessions x ON x.id = q.session_id
     WHERE q.id = $1 AND x.id = $2 AND x.user_id = $3 FOR UPDATE`,
        [questionId, sessionId, userId]
    );
    if (!row) throw new HttpError(404, 'Không tìm thấy câu hỏi');
    if (row.status !== 'ready') throw new HttpError(409, 'Yêu cầu này đang được soạn hoặc đã tạo đề');
    return row;
}

// question: câu đã sửa, dạng namedQuestionSchema.
export async function updateSessionQuestion(sessionId, questionId, userId, { isApproved, question }) {
    await withTransaction(async (conn) => {
        const row = await lockQuestion(conn, { sessionId, questionId, userId });
        if (question) {
            const snapshot = toSnapshot({ ...question, imagePath: question.imagePath ?? row.snapshot.imagePath });
            // question_id về trống: lưu thành câu mới, không đổi câu gốc trong ngân hàng.
            await conn.query('UPDATE ai_quiz_questions SET content = $1, difficulty = $2, question_id = NULL WHERE id = $3', [
                JSON.stringify(snapshot),
                snapshot.difficulty,
                questionId,
            ]);
        }
        if (isApproved !== undefined) {
            await conn.query('UPDATE ai_quiz_questions SET is_approved = $1 WHERE id = $2', [isApproved, questionId]);
        }
    });
}

export async function removeSessionQuestion(sessionId, questionId, userId) {
    await withTransaction(async (conn) => {
        const { position } = await lockQuestion(conn, { sessionId, questionId, userId });
        await conn.query('DELETE FROM ai_quiz_questions WHERE id = $1', [questionId]);
        await conn.query('UPDATE ai_quiz_questions SET position = position - 1 WHERE session_id = $1 AND position > $2', [
            sessionId,
            position,
        ]);
    });
}

// ---------- Tạo đề ----------

// Lưu câu AI vào ngân hàng của giáo viên. Câu lấy từ ngân hàng thì dùng lại.
async function saveToBank(conn, session, questions, source) {
    const items = [];
    for (const { id, questionId, snapshot, url } of questions) {
        let bankId = questionId;
        if (!bankId) {
            const topicId = await findOrCreateTopic(conn, session.subjectId, snapshot.topicName);
            bankId = await insertQuestion(conn, session.userId, { ...snapshot, topicId }, source, url);
            await conn.query('UPDATE ai_quiz_questions SET question_id = $1 WHERE id = $2', [bankId, id]);
        }
        items.push({ questionId: bankId, snapshot });
    }
    return items;
}

async function createSetFrom(conn, session, { kind, title, items }) {
    const setId = await insert(conn, 'quiz_sets', {
        owner_id: session.userId,
        subject_id: session.subjectId,
        course_term_id: session.courseTermId,
        kind,
        title: title.slice(0, 200),
    });
    const versionId = await saveVersion(conn, { setId, baseVersionId: null, items });
    await conn.query('UPDATE ai_quiz_sessions SET quiz_set_id = $1 WHERE id = $2', [setId, session.id]);
    return { setId, versionId };
}

// Đề ôn bù: thành bộ đề kiểm tra riêng tư, để giao cho lớp ở F1 với loại Ôn tập (D10).
async function saveMakeup(conn, session, questions) {
    const { rows: [test] } = await conn.query('SELECT title FROM assignments WHERE id = $1', [session.sourceAssignmentId]);
    const items = await saveToBank(conn, session, questions, 'ai');
    const { setId } = await createSetFrom(conn, session, { kind: 'test', title: `Ôn bù: ${test.title}`, items });
    return { setId };
}

// Giáo viên: câu đã duyệt vào ngân hàng, giao diện mở trang Soạn bộ đề với các câu này (D6).
async function saveWebForTeacher(conn, session, questions) {
    const items = await saveToBank(conn, session, questions, 'ai_web');
    return { questionIds: items.map((item) => item.questionId) };
}

// Sinh viên: đề AI cá nhân, làm được ngay và chỉ người đó thấy.
async function saveWebForStudent(conn, session, questions) {
    const title = `Đề AI: ${session.topic ? `${session.topic}, ` : ''}${session.subjectName}`;
    const items = questions.map(({ snapshot }) => ({ questionId: null, snapshot }));
    const { setId, versionId } = await createSetFrom(conn, session, { kind: 'ai_practice', title, items });
    const assignmentId = await insert(conn, 'assignments', {
        version_id: versionId,
        practice_set_id: setId,
        title: title.slice(0, 200),
        kind: 'ai_practice',
        duration_minutes: Math.max(5, Math.ceil(questions.length * 1.5)),
        result_release: 'submit',
    });
    return { assignmentId };
}

// Yêu cầu đã tạo đề rồi thì trả lại đúng kết quả cũ, để bấm hai lần không tạo hai đề.
async function getSavedResult(conn, session, user) {
    if (session.kind === 'makeup') return { setId: session.quizSetId };
    if (user.role === 'teacher') {
        const questions = await listSessionQuestions(session.id, conn);
        const saved = questions.filter((item) => item.isApproved && item.questionId);
        return { questionIds: saved.map((item) => item.questionId), courseTermId: session.courseTermId, subjectId: session.subjectId };
    }
    const { rows: [assignment] } = await conn.query('SELECT id FROM assignments WHERE practice_set_id = $1', [session.quizSetId]);
    return { assignmentId: assignment.id };
}

export async function saveSession(sessionId, user) {
    return withTransaction(async (conn) => {
        await conn.query('SELECT id FROM ai_quiz_sessions WHERE id = $1 AND user_id = $2 FOR UPDATE', [sessionId, user.id]);
        const session = await findSession(sessionId, user.id, conn);
        if (session.status === 'saved') return getSavedResult(conn, session, user);
        if (session.status !== 'ready') throw new HttpError(409, 'Đề chưa soạn xong');

        const all = await listSessionQuestions(sessionId, conn);
        // Giáo viên chỉ dùng câu đã duyệt (QT20).
        const questions = user.role === 'teacher' ? all.filter((item) => item.isApproved) : all;
        if (questions.length === 0) {
            throw new HttpError(409, user.role === 'teacher' ? 'Bạn chưa duyệt câu nào' : 'Đề chưa có câu nào');
        }
        await conn.query("UPDATE ai_quiz_sessions SET status = 'saved' WHERE id = $1", [sessionId]);
        if (session.kind === 'makeup') return saveMakeup(conn, session, questions);
        if (user.role === 'student') return saveWebForStudent(conn, session, questions);
        const result = await saveWebForTeacher(conn, session, questions);
        return { ...result, courseTermId: session.courseTermId, subjectId: session.subjectId };
    });
}