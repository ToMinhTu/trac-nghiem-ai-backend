import { insert, insertMany } from '../db.js';
import { HttpError } from '../middleware/errors.js';

// Tạo phiên bản mới cho một bộ đề. conn phải ở trong transaction.
// baseVersionId: phiên bản người dùng đang xem khi bấm Lưu; null khi bộ đề vừa được tạo.
// items: [{ questionId, snapshot }] theo đúng thứ tự.
export async function saveVersion(conn, { setId, baseVersionId, items, note = '' }) {
    const { rows: [set] } = await conn.query('SELECT current_version_id AS "currentId" FROM quiz_sets WHERE id = $1 FOR UPDATE', [setId]);
    if (set.currentId !== baseVersionId) {
        throw new HttpError(409, 'Bộ đề đã có bản mới hơn. Hãy tải lại trang');
    }
    const { rows: [{ nextNo }] } = await conn.query(
        'SELECT COALESCE(MAX(version_no), 0) + 1 AS "nextNo" FROM quiz_set_versions WHERE set_id = $1',
        [setId]
    );
    const versionId = await insert(conn, 'quiz_set_versions', { set_id: setId, version_no: nextNo, note });
    await insertMany(
        conn,
        'version_questions',
        ['version_id', 'question_id', 'position', 'snapshot'],
        items.map(({ questionId, snapshot }, index) => [versionId, questionId, index + 1, JSON.stringify(snapshot)])
    );
    await conn.query('UPDATE quiz_sets SET current_version_id = $1 WHERE id = $2', [versionId, setId]);
    // Đề ôn tập luôn dùng phiên bản mới nhất. Bài kiểm tra có practice_set_id trống nên không bị đổi.
    await conn.query('UPDATE assignments SET version_id = $1 WHERE practice_set_id = $2', [versionId, setId]);
    return versionId;
}

// Các câu trong phiên bản đang nằm trong bài kiểm tra chưa đóng (QT12).
export async function findQuestionsInOpenTests(conn, questionIds) {
    const { rows } = await conn.query(
        `SELECT DISTINCT vq.question_id AS "questionId"
     FROM assignments a JOIN version_questions vq ON vq.version_id = a.version_id
     WHERE a.kind = 'test' AND a.canceled_at IS NULL AND a.closes_at > NOW() AND vq.question_id = ANY($1)`,
        [questionIds]
    );
    return rows.map((row) => row.questionId);
}