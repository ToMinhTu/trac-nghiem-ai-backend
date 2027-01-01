import { pool } from '../db.js';

// Tiến độ các học kì (I2). Tính khi đọc, không lưu phần trăm.
export async function getProgress(userId, courseTermIds) {
    if (courseTermIds.length === 0) return new Map();
    const { rows } = await pool.query(
        `SELECT ct.id,
       (SELECT COUNT(*) FROM study_materials m WHERE m.course_term_id = ct.id AND m.deleted_at IS NULL) AS materials,
       (SELECT COUNT(*) FROM study_materials m JOIN material_progress p ON p.material_id = m.id AND p.user_id = $1
        WHERE m.course_term_id = ct.id AND m.deleted_at IS NULL) AS "materialsDone",
       (SELECT COUNT(*) FROM quiz_sets s
        WHERE s.course_term_id = ct.id AND s.kind = 'practice' AND s.deleted_at IS NULL) AS sets,
       (SELECT COUNT(DISTINCT s.id) FROM quiz_sets s
        JOIN assignments a ON a.practice_set_id = s.id
        JOIN attempts t ON t.assignment_id = a.id AND t.student_id = $2 AND t.submitted_at IS NOT NULL
        WHERE s.course_term_id = ct.id AND s.kind = 'practice' AND s.deleted_at IS NULL) AS "setsDone"
     FROM course_terms ct WHERE ct.id = ANY($3)`,
        [userId, userId, courseTermIds]
    );
    return new Map(rows.map((r) => [r.id, { done: r.materialsDone + r.setsDone, total: r.materials + r.sets }]));
}

// Các câu có kết quả gần nhất là sai và đã được xem đáp án (F7).
export async function findWrongQuestions(studentId) {
    const { rows } = await pool.query(
        `SELECT "versionQuestionId", snapshot FROM (
       SELECT aa.version_question_id AS "versionQuestionId", vq.snapshot, aa.is_correct,
         ROW_NUMBER() OVER (
           PARTITION BY COALESCE(vq.question_id, -vq.id) ORDER BY t.submitted_at DESC, t.id DESC
         ) AS recency
       FROM attempts t
       JOIN attempt_answers aa ON aa.attempt_id = t.id
       JOIN version_questions vq ON vq.id = aa.version_question_id
       LEFT JOIN assignments a ON a.id = t.assignment_id
       WHERE t.student_id = $1 AND t.submitted_at IS NOT NULL
         AND (a.id IS NULL OR a.result_release = 'submit' OR a.closes_at <= NOW())
     ) latest WHERE recency = 1 AND NOT is_correct`,
        [studentId]
    );
    return rows;
}

// Tỷ lệ đúng theo chương trong một môn, chỉ tính câu đã được xem đáp án (G3).
export async function getTopicResults(studentId, subjectId) {
    const { rows } = await pool.query(
        `SELECT tp.id AS "topicId", tp.name, COALESCE(done.correct, 0) AS correct, COALESCE(done.total, 0) AS total
     FROM topics tp
     LEFT JOIN (
       SELECT (vq.snapshot ->> 'topicName') COLLATE vi_ci AS name,
         COUNT(*) FILTER (WHERE aa.is_correct) AS correct, COUNT(*) AS total
       FROM attempts t
       JOIN attempt_answers aa ON aa.attempt_id = t.id
       JOIN version_questions vq ON vq.id = aa.version_question_id
       JOIN quiz_set_versions v ON v.id = vq.version_id
       JOIN quiz_sets s ON s.id = v.set_id
       LEFT JOIN assignments a ON a.id = t.assignment_id
       WHERE t.student_id = $1 AND s.subject_id = $2 AND t.submitted_at IS NOT NULL
         AND (a.id IS NULL OR a.result_release = 'submit' OR a.closes_at <= NOW())
       GROUP BY 1
     ) done ON done.name = tp.name
     WHERE tp.subject_id = $3 AND tp.is_active ORDER BY tp.id`,
        [studentId, subjectId, subjectId]
    );
    return rows.map((row) => ({ ...row, percent: row.total ? Math.round((row.correct / row.total) * 100) : null }));
}

// Chương dưới 80% đứng trước, yếu nhất ở đầu. Tiếp theo là chương chưa có kết quả, cuối cùng là chương đã chắc.
export function sortForPath(topics) {
    const group = ({ percent }) => (percent === null ? 1 : percent < 80 ? 0 : 2);
    return topics.toSorted((a, b) => group(a) - group(b) || (group(a) === 0 ? a.percent - b.percent : 0));
}