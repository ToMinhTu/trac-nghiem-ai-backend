import { isDeepStrictEqual } from 'node:util';
import { insert, pool, update, withTransaction } from '../db.js';
import { HttpError } from '../middleware/errors.js';
import { findOrCreateTopic, insertQuestion, loadSnapshots, updateQuestion } from './questions.js';
import { findQuestionsInOpenTests, saveVersion } from './quizSets.js';
import { toSnapshot } from './snapshot.js';

const SET_SQL = `SELECT s.id, s.title, s.description, s.kind, s.subject_id AS "subjectId", sub.name AS "subjectName",
    s.course_term_id AS "courseTermId", s.owner_id AS "ownerId", u.full_name AS "ownerName",
    s.current_version_id AS "currentVersionId", v.version_no AS "versionNo", v.version_no AS "versionNumber",
    v.created_at AS "updatedAt",
    s.copied_from_set_id AS "copiedFromSetId", pa.id AS "practiceAssignmentId",
    pa.duration_minutes AS "durationMinutes", pa.class_id AS "classId",
    (SELECT COUNT(*) FROM version_questions vq WHERE vq.version_id = v.id) AS "questionCount",
    (SELECT json_build_object('count', COUNT(*), 'average', COALESCE(ROUND(AVG(r.stars), 2), 0))
       FROM set_ratings r WHERE r.set_id = s.id) AS rating
  FROM quiz_sets s
  JOIN subjects sub ON sub.id = s.subject_id
  JOIN users u ON u.id = s.owner_id
  JOIN quiz_set_versions v ON v.id = s.current_version_id
  LEFT JOIN assignments pa ON pa.practice_set_id = s.id
  WHERE s.deleted_at IS NULL AND s.kind <> 'ai_practice'`;

const IS_SHARED = 'EXISTS (SELECT 1 FROM quiz_set_shares sh WHERE sh.set_id = s.id AND sh.teacher_id = $1)';

// Bộ đề của mình, hoặc bộ đề được chia sẻ với mình khi shared là true.
export async function listSets(teacherId, { shared }) {
    const { rows } = await pool.query(
        `${SET_SQL} AND ${shared ? IS_SHARED : 's.owner_id = $1'} ORDER BY v.created_at DESC, s.id DESC`,
        [teacherId]
    );
    return rows;
}

// Dùng trước mọi việc sửa. Bộ đề của người khác: 404.
export async function findOwnSet(setId, ownerId, db = pool) {
    const { rows: [set] } = await db.query(`${SET_SQL} AND s.id = $1 AND s.owner_id = $2`, [setId, ownerId]);
    if (!set) throw new HttpError(404, 'Không tìm thấy bộ đề');
    return set;
}

// Dùng khi chỉ đọc hoặc sao chép: của mình, được chia sẻ, hoặc đề ôn tập công khai.
export async function findReadableSet(setId, teacherId) {
    const { rows: [set] } = await pool.query(
        `${SET_SQL} AND s.id = $2 AND (s.owner_id = $1 OR s.kind = 'practice' OR ${IS_SHARED})`,
        [teacherId, setId]
    );
    if (!set) throw new HttpError(404, 'Không tìm thấy bộ đề');
    return set;
}

// Các câu của một phiên bản. isChanged: câu trong ngân hàng đã được sửa sau khi lưu phiên bản này.
export async function listVersionQuestions(versionId, db = pool) {
    const { rows } = await db.query(
        `SELECT vq.id AS "versionQuestionId", vq.question_id AS "questionId", vq.position, vq.snapshot,
       q.deleted_at IS NOT NULL AS "isDeleted", COALESCE(q.updated_at > v.created_at, FALSE) AS "isChanged"
     FROM version_questions vq
     JOIN quiz_set_versions v ON v.id = vq.version_id
     LEFT JOIN questions q ON q.id = vq.question_id
     WHERE vq.version_id = $1 ORDER BY vq.position`,
        [versionId]
    );
    return rows;
}

// Lấy bản chụp mới nhất của các câu trong ngân hàng, thiếu câu nào thì báo rõ câu đó.
async function loadItems(conn, ownerId, questionIds) {
    const { missing, items } = await loadSnapshots(conn, ownerId, questionIds);
    if (missing.length) {
        throw new HttpError(409, `Có ${missing.length} câu không còn trong ngân hàng`, undefined, { questionIds: missing });
    }
    return items;
}

async function checkNotInOpenTests(conn, questionIds) {
    const used = await findQuestionsInOpenTests(conn, questionIds);
    if (used.length) {
        throw new HttpError(409, `Có ${used.length} câu đang dùng trong bài kiểm tra chưa đóng`, undefined, { questionIds: used });
    }
}

// Điều kiện để một đề thành đề ôn tập công khai (E6).
async function checkPracticePlace(conn, { ownerId, subjectId, courseTermId, classId }) {
    const { rows: [owner] } = await conn.query('SELECT practice_code AS code FROM users WHERE id = $1', [ownerId]);
    if (!owner.code) throw new HttpError(409, 'Hãy đặt mã ôn tập trước khi công khai đề', { practiceCode: 'Chưa có mã ôn tập' });
    const { rows: [term] } = await conn.query('SELECT id FROM course_terms WHERE id = $1 AND subject_id = $2', [
        courseTermId ?? null,
        subjectId,
    ]);
    if (!term) throw new HttpError(400, 'Cần chọn ngành và học kì của môn', { courseTermId: 'Cần chọn ngành và học kì của môn' });
    if (!classId) return;
    const { rows: [found] } = await conn.query('SELECT id FROM classes WHERE id = $1 AND teacher_id = $2', [classId, ownerId]);
    if (!found) throw new HttpError(404, 'Không tìm thấy lớp');
}

// Mỗi đề ôn tập có đúng một dòng assignments, để sinh viên làm bài bằng cùng một API với bài của lớp.
async function savePracticeAssignment(conn, { setId, ownerId, title, versionId, classId, durationMinutes }) {
    await conn.query(
        `INSERT INTO assignments (practice_set_id, teacher_id, version_id, class_id, title, kind, duration_minutes, result_release)
     VALUES ($1, $2, $3, $4, $5, 'practice', $6, 'submit')
     ON CONFLICT (practice_set_id) DO UPDATE SET
       version_id = EXCLUDED.version_id, class_id = EXCLUDED.class_id, title = EXCLUDED.title,
       duration_minutes = EXCLUDED.duration_minutes`,
        [setId, ownerId, versionId, classId ?? null, title, durationMinutes]
    );
}

export async function createSet(ownerId, data) {
    return withTransaction(async (conn) => {
        const { rows: [subject] } = await conn.query('SELECT id FROM subjects WHERE id = $1 AND is_active', [data.subjectId]);
        if (!subject) throw new HttpError(400, 'Không tìm thấy môn', { subjectId: 'Không tìm thấy môn' });
        const isPractice = data.kind === 'practice';
        if (isPractice) {
            await checkPracticePlace(conn, { ownerId, ...data });
            await checkNotInOpenTests(conn, data.questionIds);
        }
        const items = await loadItems(conn, ownerId, data.questionIds);
        const setId = await insert(conn, 'quiz_sets', {
            owner_id: ownerId,
            subject_id: data.subjectId,
            course_term_id: data.courseTermId ?? null,
            kind: data.kind,
            title: data.title,
            description: data.description,
        });
        const versionId = await saveVersion(conn, { setId, baseVersionId: null, items });
        if (isPractice) await savePracticeAssignment(conn, { ...data, setId, ownerId, versionId });
        return setId;
    });
}

// Sửa tên, mô tả, loại đề và nơi học. Không tạo phiên bản mới.
export async function updateSet(setId, ownerId, changes) {
    await withTransaction(async (conn) => {
        await conn.query('SELECT id FROM quiz_sets WHERE id = $1 FOR UPDATE', [setId]);
        const old = await findOwnSet(setId, ownerId, conn);
        const next = { ...old, durationMinutes: old.durationMinutes ?? 20, ...changes };
        if (next.kind === 'practice') {
            await checkPracticePlace(conn, { ownerId, ...next });
            if (old.kind !== 'practice') {
                const questions = await listVersionQuestions(old.currentVersionId, conn);
                await checkNotInOpenTests(conn, questions.map((item) => item.questionId));
            }
            await savePracticeAssignment(conn, { ...next, setId, ownerId, versionId: old.currentVersionId });
        }
        // Chuyển về đề kiểm tra thì giữ dòng assignments, để các lượt làm cũ vẫn xem được.
        await update(conn, 'quiz_sets', setId, {
            title: next.title,
            description: next.description,
            kind: next.kind,
            course_term_id: next.courseTermId ?? null,
        });
    });
}

// Áp dụng nội dung đã sửa cho một câu của phiên bản, và cập nhật luôn câu gốc trong ngân hàng.
async function applyEdit(conn, { ownerId, subjectId, old, question }) {
    const { rows: [bank] } = await conn.query(
        `SELECT q.id, q.topic_id AS "topicId", t.name AS "topicName" FROM questions q JOIN topics t ON t.id = q.topic_id
     WHERE q.id = $1 AND q.owner_id = $2 AND q.deleted_at IS NULL FOR UPDATE OF q`,
        [old.questionId, ownerId]
    );
    // Bản sửa của AI không có chủ đề, độ khó và ảnh, nên giữ của câu cũ.
    const merged = { ...old.snapshot, ...question };
    let topic = { id: question.topicId, name: old.snapshot.topicName };
    if (question.topicId) {
        const { rows: [found] } = await conn.query('SELECT id, name FROM topics WHERE id = $1 AND subject_id = $2', [question.topicId, subjectId]);
        if (!found) throw new HttpError(400, 'Chủ đề không thuộc môn này', { topicId: 'Chủ đề không thuộc môn này' });
        topic = found;
    } else topic.id = bank?.topicId ?? (await findOrCreateTopic(conn, subjectId, topic.name));

    const next = { ...merged, topicId: topic.id, topicName: topic.name };
    // Câu gốc đã bị xóa thì tạo câu mới.
    if (bank) await updateQuestion(conn, ownerId, bank.id, next);
    const questionId = bank?.id ?? (await insertQuestion(conn, ownerId, next));
    return { questionId, snapshot: toSnapshot(next) };
}

// Lưu phiên bản mới từ danh sách câu (E3).
// refreshQuestionIds: các câu giáo viên bấm Cập nhật để lấy nội dung mới từ ngân hàng.
// edits: các câu sửa ngay trong đề, ví dụ khi bấm Dùng gợi ý của AI.
export async function saveSetQuestions(setId, ownerId, { questionIds, refreshQuestionIds, edits, baseVersionId, note }) {
    return withTransaction(async (conn) => {
        await conn.query('SELECT id FROM quiz_sets WHERE id = $1 FOR UPDATE', [setId]);
        const set = await findOwnSet(setId, ownerId, conn);
        if (set.currentVersionId !== baseVersionId) throw new HttpError(409, 'Bộ đề đã có bản mới hơn. Hãy tải lại trang');
        const current = await listVersionQuestions(set.currentVersionId, conn);
        const byQuestion = new Map(current.map((item) => [item.questionId, item]));

        const needed = questionIds.filter((id) => !byQuestion.has(id) || refreshQuestionIds.includes(id));
        const fresh = new Map((await loadItems(conn, ownerId, needed)).map((item) => [item.questionId, item]));
        const edited = new Map();
        for (const { versionQuestionId, question } of edits) {
            const old = current.find((item) => item.versionQuestionId === versionQuestionId);
            if (!old || !questionIds.includes(old.questionId)) throw new HttpError(400, 'Câu cần sửa không có trong đề');
            edited.set(old.questionId, await applyEdit(conn, { ownerId, subjectId: set.subjectId, old, question }));
        }

        const items = questionIds.map((id) => {
            const { questionId, snapshot } = edited.get(id) ?? fresh.get(id) ?? byQuestion.get(id);
            return { questionId, snapshot };
        });
        const before = current.map(({ questionId, snapshot }) => ({ questionId, snapshot }));
        if (isDeepStrictEqual(items, before)) throw new HttpError(409, 'Không có thay đổi');
        // Câu đã công khai từ trước thì không xét lại, vì F1 đã cảnh báo lúc giao bài.
        if (set.kind === 'practice') await checkNotInOpenTests(conn, questionIds.filter((id) => !byQuestion.has(id)));
        const versionId = await saveVersion(conn, { setId, baseVersionId, items, note });
        return { versionId, versionNo: set.versionNo + 1 };
    });
}

export async function findVersion(setId, versionId) {
    const { rows: [version] } = await pool.query(
        `SELECT id AS "versionId", version_no AS "versionNo", note, created_at AS "createdAt"
     FROM quiz_set_versions WHERE id = $1 AND set_id = $2`,
        [versionId, setId]
    );
    if (!version) throw new HttpError(404, 'Không tìm thấy phiên bản');
    return version;
}

// Khôi phục cũng là tạo phiên bản mới, nên lịch sử không bao giờ mất.
export async function restoreVersion(setId, ownerId, { versionId, baseVersionId }) {
    const set = await findOwnSet(setId, ownerId);
    const old = await findVersion(setId, versionId);
    if (versionId === set.currentVersionId) throw new HttpError(409, 'Đây đang là phiên bản hiện tại');
    return withTransaction(async (conn) => {
        const items = await listVersionQuestions(versionId, conn);
        if (set.kind === 'practice') {
            const current = new Set((await listVersionQuestions(set.currentVersionId, conn)).map((item) => item.questionId));
            await checkNotInOpenTests(conn, items.map((item) => item.questionId).filter((id) => id && !current.has(id)));
        }
        const id = await saveVersion(conn, { setId, baseVersionId, items, note: `Khôi phục phiên bản ${old.versionNo}` });
        return { versionId: id, versionNo: set.versionNo + 1 };
    });
}

// Chép bộ đề và mọi câu vào tài khoản của mình (E4). Bản sao luôn là đề kiểm tra riêng tư.
export async function copySet(setId, teacherId) {
    const source = await findReadableSet(setId, teacherId);
    return withTransaction(async (conn) => {
        const items = [];
        for (const { snapshot } of await listVersionQuestions(source.currentVersionId, conn)) {
            const topicId = await findOrCreateTopic(conn, source.subjectId, snapshot.topicName);
            items.push({ questionId: await insertQuestion(conn, teacherId, { ...snapshot, topicId }), snapshot });
        }
        const id = await insert(conn, 'quiz_sets', {
            owner_id: teacherId,
            subject_id: source.subjectId,
            course_term_id: source.courseTermId,
            kind: 'test',
            title: source.title,
            description: source.description,
            copied_from_set_id: setId,
        });
        await saveVersion(conn, { setId: id, baseVersionId: null, items, note: `Sao chép từ ${source.ownerName}`.slice(0, 200) });
        return id;
    });
}