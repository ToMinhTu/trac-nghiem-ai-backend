import { createFilter, insert, insertMany, update } from '../db.js';
import { HttpError } from '../middleware/errors.js';
import { toLike } from './common.js';
import { toCompareKey } from './questionInput.js';
import { toSnapshot } from './snapshot.js';

// conn: kết nối đang ở trong transaction, để câu hỏi và lựa chọn được lưu cùng nhau.
export async function insertQuestion(conn, ownerId, question, source = 'manual', sourceUrl = null) {
    const id = await insert(conn, 'questions', {
        owner_id: ownerId,
        topic_id: question.topicId,
        type: question.type,
        content: question.content,
        image_path: question.imagePath ?? null,
        difficulty: question.difficulty,
        explanation: question.explanation || null,
        source,
        source_url: sourceUrl,
    });
    await saveOptions(conn, id, question.options);
    return id;
}

export async function saveOptions(conn, questionId, options) {
    await conn.query('DELETE FROM question_options WHERE question_id = $1', [questionId]);
    const rows = options.map((option, index) => [questionId, option.content, option.isCorrect, index + 1]);
    await insertMany(conn, 'question_options', ['question_id', 'content', 'is_correct', 'position'], rows);
}

// Gắn lựa chọn vào danh sách câu bằng một truy vấn, thay vì mỗi câu một truy vấn.
export async function attachOptions(db, questions) {
    if (questions.length === 0) return [];
    const { rows } = await db.query(
        `SELECT question_id AS "questionId", content, is_correct AS "isCorrect"
     FROM question_options WHERE question_id = ANY($1) ORDER BY question_id, position`,
        [questions.map((question) => question.id)]
    );
    return questions.map((question) => ({
        ...question,
        options: rows
            .filter((row) => row.questionId === question.id)
            .map(({ content, isCorrect }) => ({ content, isCorrect })),
    }));
}

const PAGE_SIZE = 20;

// pageSize: 20 câu mỗi trang. Khi xuất Excel, truyền số lớn hơn để lấy mọi câu khớp bộ lọc.
export async function searchQuestions(db, ownerId, filter, pageSize = PAGE_SIZE) {
    const conditions = createFilter(
        ['q.owner_id = ?', ownerId],
        ['t.subject_id = ?', filter.subjectId],
        ['q.topic_id = ?', filter.topicId],
        ['q.difficulty = ?', filter.difficulty],
        ['q.type = ?', filter.type],
        ['q.source = ?', filter.source],
        ['q.content ILIKE ?', filter.keyword && toLike(filter.keyword)]
    );
    const from = `FROM questions q JOIN topics t ON t.id = q.topic_id JOIN subjects s ON s.id = t.subject_id
     WHERE q.deleted_at IS NULL AND ${conditions.where()}`;
    const { rows: [{ total }] } = await db.query(`SELECT COUNT(*) AS total ${from}`, conditions.params);
    const limit = conditions.param(pageSize);
    const offset = conditions.param(((filter.page ?? 1) - 1) * pageSize);
    const { rows } = await db.query(
        `SELECT q.id, q.type, q.content, q.image_path AS "imagePath", q.difficulty, q.explanation, q.source,
       q.source_url AS "sourceUrl", q.topic_id AS "topicId", t.name AS "topicName", t.subject_id AS "subjectId",
       s.name AS "subjectName", (SELECT COUNT(DISTINCT st.id) FROM version_questions vq JOIN quiz_sets st ON st.current_version_id = vq.version_id
        WHERE vq.question_id = q.id AND st.deleted_at IS NULL) AS "usedInSets"
     ${from} ORDER BY q.id DESC LIMIT ${limit} OFFSET ${offset}`,
        conditions.params
    );
    return { items: await attachOptions(db, rows), total, pageSize };
}

// Lấy bản chụp của các câu theo đúng thứ tự questionIds. Thiếu câu nào thì trả câu đó trong missing.
export async function loadSnapshots(conn, ownerId, questionIds) {
    const { rows } = await conn.query(
        `SELECT q.id, q.type, q.content, q.image_path AS "imagePath", q.explanation, q.difficulty, t.name AS "topicName"
     FROM questions q JOIN topics t ON t.id = q.topic_id
     WHERE q.id = ANY($1) AND q.owner_id = $2 AND q.deleted_at IS NULL`,
        [questionIds, ownerId]
    );
    const byId = new Map((await attachOptions(conn, rows)).map((question) => [question.id, question]));
    return {
        missing: questionIds.filter((id) => !byId.has(id)),
        items: questionIds.filter((id) => byId.has(id)).map((id) => ({ questionId: id, snapshot: toSnapshot(byId.get(id)) })),
    };
}

// Câu đang có trong ngân hàng, để tìm câu trùng. Trả Map: nội dung đã chuẩn hóa -> id câu.
export async function loadCompareKeys(db, ownerId) {
    const { rows } = await db.query('SELECT id, content FROM questions WHERE owner_id = $1 AND deleted_at IS NULL ORDER BY id', [
        ownerId,
    ]);
    return new Map(rows.map((row) => [toCompareKey(row.content), row.id]));
}

// Mọi chủ đề phải có thật và đang dùng.
export async function checkTopics(db, topicIds) {
    const unique = [...new Set(topicIds)];
    const { rows } = await db.query('SELECT id FROM topics WHERE id = ANY($1) AND is_active', [unique]);
    if (rows.length < unique.length) throw new HttpError(400, 'Chủ đề không tồn tại', { topicId: 'Chủ đề không tồn tại' });
}

// Tìm chủ đề theo tên trong một môn, chưa có thì tạo.
export async function findOrCreateTopic(conn, subjectId, name) {
    await conn.query('INSERT INTO topics (subject_id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [subjectId, name]);
    const { rows: [topic] } = await conn.query('SELECT id FROM topics WHERE subject_id = $1 AND name = $2', [subjectId, name]);
    return topic.id;
}

// Sửa một câu của chính giáo viên. Các bộ đề giữ bản chụp riêng nên không đổi theo (QT6).
export async function updateQuestion(conn, ownerId, questionId, question) {
    const { rows: [found] } = await conn.query(
        'SELECT id FROM questions WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL FOR UPDATE',
        [questionId, ownerId]
    );
    if (!found) throw new HttpError(404, 'Không tìm thấy câu hỏi');
    await update(conn, 'questions', questionId, {
        topic_id: question.topicId,
        type: question.type,
        content: question.content,
        image_path: question.imagePath ?? null,
        difficulty: question.difficulty,
        explanation: question.explanation || null,
        updated_at: new Date(),
    });
    await saveOptions(conn, questionId, question.options);
}