import { pool } from '../db.js';
import { startOfVietnamDay } from './aiGuard.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const round = (value) => Math.round(value);
const percentOf = (done, total) => (total ? round((done / total) * 100) : 0);

// Môn của năm đang học đứng trước, chỉ lấy môn đã có tài liệu. Không có thì trả null.
export async function getCurrentCourse(studentId) {
    const { rows } = await pool.query(
        `SELECT ct.id AS "courseTermId", s.name AS "subjectName",
          (SELECT COUNT(*) FROM study_materials m WHERE m.course_term_id = ct.id AND m.deleted_at IS NULL) AS total,
          (SELECT COUNT(*) FROM study_materials m JOIN material_progress p ON p.material_id = m.id AND p.user_id = $1
            WHERE m.course_term_id = ct.id AND m.deleted_at IS NULL) AS done
     FROM users u JOIN course_terms ct ON ct.major_id = u.major_id
     JOIN subjects s ON s.id = ct.subject_id AND s.is_active
     WHERE u.id = $1 AND EXISTS (SELECT 1 FROM study_materials m WHERE m.course_term_id = ct.id AND m.deleted_at IS NULL)
     ORDER BY (ct.year_no = u.study_year) DESC, ct.year_no, ct.term_no, ct.id
     LIMIT 1`,
        [studentId]
    );
    const row = rows[0];
    return row ? { courseTermId: row.courseTermId, subjectName: row.subjectName, done: Number(row.done), total: Number(row.total) } : null;
}

// Bài tài liệu đầu tiên chưa đọc của môn. Không còn bài nào thì trả null.
export async function getNextMaterial(studentId, courseTermId) {
    const { rows } = await pool.query(
        `SELECT m.id, m.title, ct.year_no AS "studyYear", 'hk' || ct.term_no AS term
     FROM study_materials m JOIN course_terms ct ON ct.id = m.course_term_id
     WHERE m.course_term_id = $2 AND m.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM material_progress p WHERE p.material_id = m.id AND p.user_id = $1)
     ORDER BY m.id LIMIT 1`,
        [studentId, courseTermId]
    );
    const row = rows[0];
    return row ? { type: 'material', id: row.id, title: row.title, term: row.term, studyYear: row.studyYear } : null;
}

// Số liệu trang Hồ sơ của sinh viên, đúng dạng StudentStats trong API-CAN-CO.md.
// Kết quả và đáp án chỉ hiện khi đề cho phép (result_release = 'submit' hoặc đã đóng).
// Lượt luyện câu sai (không thuộc bài nào) luôn hiện.
async function getStudentStats(studentId) {
    const [attempts, answers, course] = await Promise.all([
        pool.query(
            `SELECT t.id AS "attemptId", t.assignment_id AS "assignmentId", t.submitted_at AS "submittedAt",
              t.score::float AS score, a.title, a.kind,
              (t.assignment_id IS NULL OR a.result_release = 'submit' OR a.closes_at <= NOW()) AS "isVisible",
              (a.kind = 'practice' AND a.canceled_at IS NULL AND a.opens_at <= NOW()
                AND (a.closes_at IS NULL OR a.closes_at > NOW())) AS "canRetry",
              (SELECT COUNT(*) FROM attempt_answers x WHERE x.attempt_id = t.id) AS "questionCount"
         FROM attempts t LEFT JOIN assignments a ON a.id = t.assignment_id
         WHERE t.student_id = $1 AND t.submitted_at IS NOT NULL
         ORDER BY t.submitted_at DESC, t.id DESC`,
            [studentId]
        ),
        pool.query(
            `SELECT aa.attempt_id AS "attemptId", aa.is_correct AS "isCorrect", vq.snapshot->>'topicName' AS "topicName"
         FROM attempt_answers aa
         JOIN version_questions vq ON vq.id = aa.version_question_id
         WHERE aa.attempt_id IN (SELECT id FROM attempts WHERE student_id = $1 AND submitted_at IS NOT NULL)
           AND aa.is_correct IS NOT NULL`,
            [studentId]
        ),
        getCurrentCourse(studentId),
    ]);

    const visible = new Set(attempts.rows.filter((row) => row.isVisible).map((row) => row.attemptId));
    const shownAnswers = answers.rows.filter((row) => visible.has(row.attemptId));

    // Mức nắm vững theo chủ đề
    const byTopic = new Map();
    for (const { topicName, isCorrect } of shownAnswers) {
        const name = topicName ?? '';
        const topic = byTopic.get(name) ?? { topicName: name, correct: 0, total: 0 };
        topic.total += 1;
        if (isCorrect) topic.correct += 1;
        byTopic.set(name, topic);
    }
    const topics = [...byTopic.values()]
        .map((topic) => ({ ...topic, percent: percentOf(topic.correct, topic.total) }))
        .sort((a, b) => a.percent - b.percent || a.topicName.localeCompare(b.topicName, 'vi'));

    // Một dòng cho mỗi bài giao. Điểm lấy lượt cao nhất.
    const byAssignment = new Map();
    for (const row of attempts.rows) {
        if (row.assignmentId === null) continue;
        const group = byAssignment.get(row.assignmentId) ?? { rows: [] };
        group.rows.push(row);
        byAssignment.set(row.assignmentId, group);
    }
    const results = [...byAssignment.values()].map(({ rows }) => {
        const best = rows.reduce((a, b) => ((b.score ?? -1) > (a.score ?? -1) ? b : a));
        const isShown = visible.has(best.attemptId);
        return {
            assignmentId: best.assignmentId,
            title: best.title,
            kind: best.kind,
            attemptId: best.attemptId,
            score: isShown && best.score !== null ? best.score : null,
            attemptCount: rows.length,
            submittedAt: rows[0].submittedAt,
            canRetry: best.kind === 'practice' && best.canRetry === true,
        };
    });
    results.sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt));

    // Điểm trung bình tính trên các lượt đã có điểm và được hiện
    const scored = attempts.rows.filter((row) => visible.has(row.attemptId) && row.score !== null);
    const average = scored.length ? scored.reduce((sum, row) => sum + row.score, 0) / scored.length : null;

    // 7 ngày gần nhất theo giờ Việt Nam, đếm số câu đã làm
    const today = startOfVietnamDay().getTime();
    const days = Array.from({ length: 7 }, (_, i) => {
        const from = today - (6 - i) * DAY_MS;
        const count = attempts.rows
            .filter((row) => {
                const at = new Date(row.submittedAt).getTime();
                return at >= from && at < from + DAY_MS;
            })
            .reduce((sum, row) => sum + Number(row.questionCount), 0);
        return { date: new Date(from).toISOString(), count };
    });

    return {
        course,
        correctCount: shownAnswers.filter((row) => row.isCorrect).length,
        answeredCount: shownAnswers.length,
        average,
        attemptCount: scored.length,
        results,
        topics,
        days,
    };
}

// Số liệu trang Hồ sơ của giáo viên, đúng dạng TeacherStats trong API-CAN-CO.md.
async function getTeacherStats(teacherId) {
    const [tests, scores, sets, questions] = await Promise.all([
        pool.query(
            `SELECT a.id AS "assignmentId", a.title,
              (SELECT COUNT(*) FROM class_members m WHERE m.class_id = a.class_id) AS total,
              (SELECT COUNT(DISTINCT t.student_id) FROM attempts t WHERE t.assignment_id = a.id AND t.submitted_at IS NOT NULL) AS done
         FROM assignments a JOIN classes c ON c.id = a.class_id
         WHERE c.teacher_id = $1 AND a.kind = 'test' AND a.canceled_at IS NULL AND a.opens_at <= NOW()
         ORDER BY a.id`,
            [teacherId]
        ),
        pool.query(
            `SELECT COUNT(t.score) AS "scoreCount", AVG(t.score)::float AS average
         FROM attempts t JOIN assignments a ON a.id = t.assignment_id JOIN classes c ON c.id = a.class_id
         WHERE c.teacher_id = $1 AND a.kind = 'test' AND t.submitted_at IS NOT NULL`,
            [teacherId]
        ),
        pool.query(
            `SELECT COUNT(*) AS "setCount", COUNT(*) FILTER (WHERE kind = 'practice') AS "publicSetCount"
         FROM quiz_sets WHERE owner_id = $1 AND deleted_at IS NULL`,
            [teacherId]
        ),
        pool.query('SELECT COUNT(*) AS total FROM questions WHERE owner_id = $1 AND deleted_at IS NULL', [teacherId]),
    ]);

    const list = tests.rows.map((row) => ({ assignmentId: row.assignmentId, title: row.title, done: Number(row.done), total: Number(row.total) }));
    return {
        done: list.reduce((sum, t) => sum + t.done, 0),
        total: list.reduce((sum, t) => sum + t.total, 0),
        average: scores.rows[0].average,
        scoreCount: Number(scores.rows[0].scoreCount),
        publicSetCount: Number(sets.rows[0].publicSetCount),
        setCount: Number(sets.rows[0].setCount),
        questionCount: Number(questions.rows[0].total),
        tests: list,
    };
}

export function getProfileStats(user) {
    return user.role === 'teacher' ? getTeacherStats(user.id) : getStudentStats(user.id);
}
