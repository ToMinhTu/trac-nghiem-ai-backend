import { isDeepStrictEqual } from 'node:util';
import { createFilter, insert, insertMany, pool, withTransaction } from '../db.js';
import { HttpError } from '../middleware/errors.js';
import { notify } from './notifications.js';
import { findPublicSet, hasSubmitted } from './publicSets.js';
import { listVersionQuestions } from './sets.js';
import { toSnapshot } from './snapshot.js';

// Gửi đóng góp cho một đề công khai (E9). changes đã qua kiểm tra bằng Zod.
export async function createContribution(user, setId, { baseVersionId, note, changes }) {
    const set = await findPublicSet(setId);
    if (set.ownerId === user.id) throw new HttpError(409, 'Đây là đề của bạn, hãy sửa trực tiếp');
    if (user.role === 'student' && !(await hasSubmitted(set.assignmentId, user.id))) {
        throw new HttpError(403, 'Bạn cần nộp ít nhất một lượt trước khi gửi đóng góp');
    }
    if (set.currentVersionId !== baseVersionId) throw new HttpError(409, 'Đề đã có bản mới hơn. Hãy tải lại trang');

    const questions = await listVersionQuestions(baseVersionId);
    const byId = new Map(questions.map((item) => [item.versionQuestionId, item]));
    const targets = changes.filter((change) => change.type !== 'add').map((change) => change.versionQuestionId);
    if (targets.some((id) => !byId.has(id))) throw new HttpError(400, 'Có câu không thuộc phiên bản này');
    if (new Set(targets).size !== targets.length) throw new HttpError(400, 'Mỗi câu chỉ có một thay đổi');
    const count = (type) => changes.filter((change) => change.type === type).length;
    if (questions.length + count('add') - count('delete') < 1) throw new HttpError(400, 'Đề phải còn ít nhất 1 câu');

    const rows = changes.map(({ type, versionQuestionId = null, question }) => {
        // Bản cũ lấy từ CSDL, không tin dữ liệu người gửi.
        const old = byId.get(versionQuestionId)?.snapshot ?? null;
        const next = question ? toSnapshot(question) : null;
        if (type === 'edit' && isDeepStrictEqual(old, next)) throw new HttpError(400, 'Có câu sửa nhưng không khác gì câu cũ');
        return [versionQuestionId, type, old && JSON.stringify(old), next && JSON.stringify(next)];
    });

    return withTransaction(async (conn) => {
        const id = await insert(conn, 'set_contributions', {
            set_id: setId,
            base_version_id: baseVersionId,
            contributor_id: user.id,
            note,
        });
        await insertMany(
            conn,
            'contribution_changes',
            ['contribution_id', 'version_question_id', 'type', 'old_snapshot', 'new_snapshot'],
            rows.map((row) => [id, ...row])
        );
        await notify(conn, [set.ownerId], {
            eventKey: `contribution-new:${id}`,
            title: `Có đóng góp mới cho đề: ${set.title}`,
            link: `/contributions/${id}`,
        });
        return id;
    });
}

const LIST_SQL = `SELECT c.id, c.set_id AS "setId", s.title AS "setTitle", c.note, c.status, c.owner_reply AS "ownerReply",
    c.created_at AS "createdAt", c.reviewed_at AS "reviewedAt", c.contributor_id AS "senderId",
    u.full_name AS "senderName", u.role AS "senderRole", s.owner_id AS "ownerId",
    s.current_version_id AS "currentVersionId", s.kind = 'practice' AND s.deleted_at IS NULL AS "isPublic"
  FROM set_contributions c JOIN quiz_sets s ON s.id = c.set_id JOIN users u ON u.id = c.contributor_id`;

// Gắn các thay đổi vào từng đóng góp. Người xem không nhận email hoặc mã số sinh viên của người gửi.
async function attachChanges(rows, user) {
    if (rows.length === 0) return [];
    const { rows: changes } = await pool.query(
        `SELECT ch.id, ch.contribution_id AS "contributionId", ch.type, ch.version_question_id AS "versionQuestionId",
       vq.position, vq.question_id AS "questionId", ch.old_snapshot AS "oldSnapshot", ch.new_snapshot AS "newSnapshot",
       ch.final_snapshot AS "finalSnapshot", ch.decision
     FROM contribution_changes ch LEFT JOIN version_questions vq ON vq.id = ch.version_question_id
     WHERE ch.contribution_id = ANY($1) ORDER BY ch.id`,
        [rows.map((row) => row.id)]
    );
    const { rows: current } = await pool.query(
        'SELECT id, version_id AS "versionId", question_id AS "questionId", snapshot FROM version_questions WHERE version_id = ANY($1)',
        [rows.map((row) => row.currentVersionId)]
    );
    return rows.map(({ senderId, ownerId, currentVersionId, isPublic, ...row }) => ({
        ...row,
        sender: { fullName: row.senderName, role: row.senderRole },
        canReview: ownerId === user.id && row.status === 'pending',
        changes: changes
            .filter((change) => change.contributionId === row.id)
            .map(({ contributionId, questionId, ...change }) => {
                if (change.type === 'add') return { ...change, isOutdated: false };
                const now = current.find(
                    (item) => item.versionId === currentVersionId && (item.id === change.versionQuestionId || (questionId && item.questionId === questionId))
                );
                // Chủ đề đã sửa hoặc bỏ câu này sau khi đóng góp được gửi.
                const isOutdated = row.status === 'pending' && !isDeepStrictEqual(now?.snapshot, change.oldSnapshot);
                return isOutdated ? { ...change, isOutdated, currentSnapshot: now?.snapshot ?? null } : { ...change, isOutdated };
            }),
    }));
}

// box: received (đề của mình) hoặc sent (mình gửi). setId: tab Đóng góp của một đề công khai.
export async function listContributions(user, { box, setId, status }) {
    const filter = createFilter(['c.set_id = ?', setId], ['c.status = ?', status]);
    const me = filter.param(user.id);
    // Sinh viên luôn chỉ thấy đóng góp của chính mình.
    let scope = `c.contributor_id = ${me}`;
    if (user.role === 'teacher') {
        if (setId) scope = `(s.owner_id = ${me} OR c.contributor_id = ${me} OR (s.kind = 'practice' AND s.deleted_at IS NULL))`;
        else if (box === 'received') scope = `s.owner_id = ${me}`;
    }
    const { rows } = await pool.query(`${LIST_SQL} WHERE ${filter.where()} AND ${scope} ORDER BY c.id DESC LIMIT 100`, filter.params);
    return attachChanges(rows, user);
}

export async function findContribution(id, user) {
    const { rows } = await pool.query(`${LIST_SQL} WHERE c.id = $1`, [id]);
    const [row] = rows;
    const canSee = row && (row.senderId === user.id || row.ownerId === user.id || (user.role === 'teacher' && row.isPublic));
    if (!canSee) throw new HttpError(404, 'Không tìm thấy đóng góp');
    return (await attachChanges(rows, user))[0];
}