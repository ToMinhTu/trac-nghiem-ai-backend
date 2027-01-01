import { pool } from '../db.js';

const percent = (correct, total) => Math.round((correct / total) * 100);

// Số liệu dùng chung cho G2, D9 và D10. Mỗi sinh viên chỉ tính lượt đầu tiên.
// versionId: phiên bản cần tính. Đề ôn tập công khai truyền phiên bản hiện tại.
export async function getAssignmentStats(assignmentId, versionId) {
    const { rows } = await pool.query(
        `SELECT t.id AS "attemptId", t.score, aa.version_question_id AS "versionQuestionId", aa.selected,
       aa.is_correct AS "isCorrect", vq.position, vq.snapshot, tp.id AS "topicId"
     FROM attempts t
     JOIN attempt_answers aa ON aa.attempt_id = t.id
     JOIN version_questions vq ON vq.id = aa.version_question_id
     JOIN quiz_set_versions v ON v.id = vq.version_id
     JOIN quiz_sets s ON s.id = v.set_id
     LEFT JOIN topics tp ON tp.subject_id = s.subject_id
       AND tp.name = vq.snapshot ->> 'topicName'
     WHERE t.assignment_id = $1 AND t.version_id = $2 AND t.submitted_at IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM attempts earlier
         WHERE earlier.assignment_id = t.assignment_id AND earlier.student_id = t.student_id
           AND earlier.version_id = t.version_id AND earlier.submitted_at IS NOT NULL
           AND earlier.attempt_no < t.attempt_no)
     ORDER BY vq.position`,
        [assignmentId, versionId]
    );

    const scores = new Map(rows.map((row) => [row.attemptId, row.score]));
    const questions = new Map();
    const topics = new Map();
    for (const { versionQuestionId, position, snapshot, topicId, selected, isCorrect } of rows) {
        if (!questions.has(versionQuestionId)) {
            const optionCounts = Object.fromEntries(snapshot.options.map((option) => [option.key, 0]));
            const { content, topicName } = snapshot;
            questions.set(versionQuestionId, { versionQuestionId, position, content, topicName, correct: 0, total: 0, optionCounts });
        }
        if (!topics.has(snapshot.topicName)) topics.set(snapshot.topicName, { topicId, name: snapshot.topicName, correct: 0, total: 0 });
        const question = questions.get(versionQuestionId);
        for (const key of selected) question.optionCounts[key] += 1;
        for (const item of [question, topics.get(snapshot.topicName)]) {
            item.total += 1;
            if (isCorrect) item.correct += 1;
        }
    }
    const withPercent = (item) => ({ ...item, percent: percent(item.correct, item.total) });
    return {
        submittedCount: scores.size,
        isEnoughData: scores.size >= 5,
        scores: [...scores.values()],
        topics: [...topics.values()].map(withPercent).sort((a, b) => a.percent - b.percent),
        questions: [...questions.values()].map(withPercent).map((item) => ({ ...item, needsReview: item.percent < 30 })),
    };
}