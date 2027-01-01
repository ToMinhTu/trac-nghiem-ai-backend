import { pool } from '../db.js';
import { getTopicResults, sortForPath } from './studyQueries.js';
import { listWrongQuestions } from './reviewAttempts.js';

const GOOD_PERCENT = 80;

const toWeakest = ({ topicId, name, correct, total }) => ({ topicId, name, wrong: total - correct, total });

// Chương hay sai nhất: chương đứng đầu lộ trình nếu tỷ lệ đúng dưới 80%, không có thì trả null.
function findWeakest(topics) {
    const [first] = sortForPath(topics);
    return first && first.percent !== null && first.percent < GOOD_PERCENT ? toWeakest(first) : null;
}

// Lộ trình của một môn (G3). Mỗi chương có tối đa ba việc: đọc tài liệu, luyện câu sai, làm đề ôn.
export async function getLearningPath(studentId, subjectId) {
    const topics = await getTopicResults(studentId, subjectId);
    const wrong = await listWrongQuestions(studentId, { subjectId });
    const { rows: materials } = await pool.query(
        `SELECT m.id AS "materialId", m.title, m.topic_id AS "topicId", p.user_id IS NOT NULL AS "isDone"
     FROM study_materials m JOIN course_terms ct ON ct.id = m.course_term_id
     LEFT JOIN material_progress p ON p.material_id = m.id AND p.user_id = $1
     WHERE ct.subject_id = $2 AND m.deleted_at IS NULL ORDER BY m.id`,
        [studentId, subjectId]
    );
    // Số câu của từng chương trong mỗi đề ôn công khai.
    const { rows: sets } = await pool.query(
        `SELECT a.id AS "assignmentId", s.title, vq.snapshot ->> 'topicName' AS "topicName", COUNT(*) AS questions,
       EXISTS (SELECT 1 FROM attempts t
         WHERE t.assignment_id = a.id AND t.student_id = $1 AND t.submitted_at IS NOT NULL) AS "isDone"
     FROM quiz_sets s
     JOIN assignments a ON a.practice_set_id = s.id
     JOIN version_questions vq ON vq.version_id = s.current_version_id
     WHERE s.subject_id = $2 AND s.kind = 'practice' AND s.deleted_at IS NULL
     GROUP BY a.id, s.title, vq.snapshot ->> 'topicName' ORDER BY questions DESC, a.id`,
        [studentId, subjectId]
    );

    const toTasks = ({ topicId, name }) => {
        const ofTopic = materials.filter((item) => item.topicId === topicId);
        const material = ofTopic.find((item) => !item.isDone) ?? ofTopic.at(-1);
        const count = wrong.filter((item) => item.topicId === topicId).length;
        const set = sets.find((item) => item.topicName.toLowerCase() === name.toLowerCase());
        return [
            material && { type: 'material', materialId: material.materialId, title: material.title, isDone: material.isDone },
            count > 0 && { type: 'wrong_questions', topicId, count },
            set
                ? { type: 'practice_set', assignmentId: set.assignmentId, title: set.title, isDone: set.isDone }
                : { type: 'ai_quiz', topicId, questionCount: 5 },
        ].filter(Boolean);
    };
    return {
        weakest: findWeakest(topics),
        answeredCount: topics.reduce((sum, topic) => sum + topic.total, 0),
        topics: sortForPath(topics).map((topic) => ({ ...topic, tasks: toTasks(topic) })),
    };
}

// Các môn sinh viên đã có bài làm, để chọn môn trên trang lộ trình và trang chủ.
export async function listStudiedSubjects(studentId) {
    const { rows } = await pool.query(
        `SELECT DISTINCT s.id AS "subjectId", s.name AS "subjectName" FROM attempts t
     JOIN quiz_set_versions v ON v.id = t.version_id JOIN quiz_sets qs ON qs.id = v.set_id JOIN subjects s ON s.id = qs.subject_id
     WHERE t.student_id = $1 AND t.submitted_at IS NOT NULL ORDER BY s.name`,
        [studentId]
    );
    return rows;
}

// Trang chủ: chương hay sai nhất trong mọi môn đã học.
export async function getWeakestTopic(studentId) {
    const found = [];
    for (const subject of await listStudiedSubjects(studentId)) {
        const weakest = findWeakest(await getTopicResults(studentId, subject.subjectId));
        if (weakest) found.push({ ...subject, ...weakest });
    }
    found.sort((a, b) => b.wrong / b.total - a.wrong / a.total);
    return found[0] ?? null;
}