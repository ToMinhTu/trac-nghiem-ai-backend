import { createFilter, pool, withTransaction } from '../db.js';
import { HttpError } from '../middleware/errors.js';
import { toLike } from './common.js';
import { notify } from './notifications.js';
import { findOrCreateTopic, insertQuestion, updateQuestion } from './questions.js';
import { saveVersion } from './quizSets.js';

const SORTS = {
    // Kéo về mức 3,5 sao khi còn ít người chấm, để đề có một lượt 5 sao không đứng đầu (E7).
    rating: '(COALESCE(r.total, 0) + 3 * 3.5) / (COALESCE(r.raters, 0) + 3) DESC',
    attempts: '"attemptCount" DESC',
    newest: 'v.created_at DESC',
};

export async function listPublicSets({ keyword, subjectId, minStars, ownerId, sort = 'rating' }) {
    const filter = createFilter(
        ['s.title ILIKE ?', keyword && toLike(keyword)],
        ['s.subject_id = ?', subjectId],
        ['s.owner_id = ?', ownerId],
        ['r.stars >= ?', minStars || undefined]
    );
    // minStars = 0 là lọc các đề chưa có đánh giá.
    const unrated = minStars === 0 ? 'AND r.raters IS NULL' : '';

    const { rows } = await pool.query(
        `SELECT s.id, s.title, s.subject_id AS "subjectId", sub.name AS "subjectName", u.full_name AS "ownerName",
       s.course_term_id AS "courseTermId", a.id AS "assignmentId", a.duration_minutes AS "durationMinutes",
       (SELECT COUNT(*) FROM version_questions vq WHERE vq.version_id = s.current_version_id) AS "questionCount",
       (SELECT COUNT(*) FROM attempts t WHERE t.assignment_id = a.id AND t.submitted_at IS NOT NULL) AS "attemptCount",
       ROUND(r.stars, 1) AS "averageStars", COALESCE(r.raters, 0) AS "raterCount"
     FROM quiz_sets s
     JOIN subjects sub ON sub.id = s.subject_id
     JOIN users u ON u.id = s.owner_id
     JOIN quiz_set_versions v ON v.id = s.current_version_id
     JOIN assignments a ON a.practice_set_id = s.id
     LEFT JOIN (SELECT set_id, SUM(stars) AS total, AVG(stars) AS stars, COUNT(*) AS raters FROM set_ratings GROUP BY set_id) r ON r.set_id = s.id
     WHERE s.kind = 'practice' AND s.deleted_at IS NULL ${unrated} AND ${filter.where()}
     ORDER BY ${SORTS[sort]}, s.id DESC`,
        filter.params
    );
    // Dưới 3 người chấm thì giao diện ghi "còn ít đánh giá".
    return rows.map((row) => ({ ...row, fewRatings: row.raterCount < 3 }));
}

// Đề đang công khai. Đề đã chuyển về riêng tư hoặc đã xóa: 404.
export async function findPublicSet(setId, db = pool) {
    const { rows: [set] } = await db.query(
        `SELECT s.id, s.title, s.description, s.subject_id AS "subjectId", sub.name AS "subjectName", s.owner_id AS "ownerId",
       u.full_name AS "ownerName", s.course_term_id AS "courseTermId", s.current_version_id AS "currentVersionId",
       v.version_no AS "versionNo", a.id AS "assignmentId", a.duration_minutes AS "durationMinutes"
     FROM quiz_sets s
     JOIN subjects sub ON sub.id = s.subject_id
     JOIN users u ON u.id = s.owner_id
     JOIN quiz_set_versions v ON v.id = s.current_version_id
     JOIN assignments a ON a.practice_set_id = s.id
     WHERE s.id = $1 AND s.kind = 'practice' AND s.deleted_at IS NULL`,
        [setId]
    );
    if (!set) throw new HttpError(404, 'Không tìm thấy đề ôn tập');
    return set;
}

// Sinh viên phải nộp ít nhất một lượt mới xem được đáp án, chấm sao, nhận xét và gửi đóng góp (QT14, T46).
export async function hasSubmitted(assignmentId, studentId) {
    const { rows } = await pool.query(
        'SELECT 1 FROM attempts WHERE assignment_id = $1 AND student_id = $2 AND submitted_at IS NOT NULL LIMIT 1',
        [assignmentId, studentId]
    );
    return rows.length > 0;
}

export async function getRating(setId) {
    const { rows: [row] } = await pool.query(
        'SELECT ROUND(AVG(stars), 1) AS "averageStars", COUNT(*) AS "raterCount" FROM set_ratings WHERE set_id = $1',
        [setId]
    );
    return row;
}

// Ghi câu đã nhận vào ngân hàng của chủ bộ đề. Trả về id câu hỏi.
async function saveToBank(conn, { ownerId, subjectId, questionId, snapshot }) {
    const question = { ...snapshot, topicId: await findOrCreateTopic(conn, subjectId, snapshot.topicName) };
    const { rows: [bank] } = await conn.query('SELECT id FROM questions WHERE id = $1 AND deleted_at IS NULL', [questionId]);
    if (!bank) return insertQuestion(conn, ownerId, question); // câu mới, hoặc câu gốc đã bị xóa khỏi ngân hàng
    await updateQuestion(conn, ownerId, questionId, question);
    return questionId;
}

// Duyệt đóng góp (E10). decisions: { [changeId]: { decision: 'accepted' | 'rejected', finalSnapshot? } }
export async function reviewContribution({ contributionId, ownerId, decisions, reply = '' }) {
    return withTransaction(async (conn) => {
        const { rows: [contribution] } = await conn.query(
            `SELECT c.id, c.set_id AS "setId", c.status, c.contributor_id AS "contributorId", s.title,
         s.subject_id AS "subjectId", s.current_version_id AS "currentVersionId", u.full_name AS "contributorName"
       FROM set_contributions c JOIN quiz_sets s ON s.id = c.set_id JOIN users u ON u.id = c.contributor_id
       WHERE c.id = $1 AND s.owner_id = $2 FOR UPDATE OF c`,
            [contributionId, ownerId]
        );
        if (!contribution) throw new HttpError(404, 'Không tìm thấy đóng góp');
        if (contribution.status !== 'pending') throw new HttpError(409, 'Đóng góp này đã được xử lý');

        const { rows: changes } = await conn.query(
            `SELECT ch.id, ch.type, ch.new_snapshot AS "newSnapshot", vq.question_id AS "questionId", vq.id AS "versionQuestionId"
       FROM contribution_changes ch LEFT JOIN version_questions vq ON vq.id = ch.version_question_id
       WHERE ch.contribution_id = $1`,
            [contributionId]
        );
        const undecided = changes.filter((change) => !decisions[change.id]).length;
        if (undecided) throw new HttpError(409, `Còn ${undecided} thay đổi chưa quyết định`);

        const accepted = changes.filter((change) => decisions[change.id].decision === 'accepted');
        let resultVersionId = null;
        if (accepted.length) {
            const { rows: current } = await conn.query(
                'SELECT id, question_id AS "questionId", snapshot FROM version_questions WHERE version_id = $1 ORDER BY position',
                [contribution.currentVersionId]
            );
            let items = current.map((row) => ({ ...row }));
            for (const change of accepted) {
                const snapshot = decisions[change.id].finalSnapshot ?? change.newSnapshot;
                // Đề có thể đã có phiên bản mới, nên tìm câu theo question_id thay vì theo id của phiên bản cũ.
                const target = items.find(
                    (item) => item.id === change.versionQuestionId || (change.questionId && item.questionId === change.questionId)
                );
                if (change.type !== 'add' && !target) throw new HttpError(409, 'Có câu không còn trong đề. Hãy từ chối thay đổi đó');
                const bank = { ownerId, subjectId: contribution.subjectId, snapshot };
                if (change.type === 'add') items.push({ questionId: await saveToBank(conn, { ...bank, questionId: null }), snapshot });
                if (change.type === 'edit') {
                    target.snapshot = snapshot;
                    target.questionId = await saveToBank(conn, { ...bank, questionId: target.questionId });
                }
                if (change.type === 'delete') items = items.filter((item) => item !== target);
            }
            if (items.length === 0) throw new HttpError(409, 'Đề phải còn ít nhất 1 câu');
            resultVersionId = await saveVersion(conn, {
                setId: contribution.setId,
                baseVersionId: contribution.currentVersionId,
                items,
                note: `Đóng góp của ${contribution.contributorName}`,
            });
        }

        for (const change of changes) {
            const { decision, finalSnapshot } = decisions[change.id];
            await conn.query('UPDATE contribution_changes SET decision = $1, final_snapshot = $2 WHERE id = $3', [
                decision,
                finalSnapshot ? JSON.stringify(finalSnapshot) : null,
                change.id,
            ]);
        }
        const status = accepted.length === 0 ? 'rejected' : accepted.length === changes.length ? 'accepted' : 'partial';
        await conn.query(
            'UPDATE set_contributions SET status = $1, owner_reply = $2, result_version_id = $3, reviewed_at = NOW() WHERE id = $4',
            [status, reply, resultVersionId, contributionId]
        );
        await notify(conn, [contribution.contributorId], {
            eventKey: `contribution-reviewed:${contributionId}`,
            title: `Đóng góp của bạn đã được xem: ${contribution.title}`,
            link: `/contributions/${contributionId}`,
        });
        return { status, resultVersionId };
    });
}