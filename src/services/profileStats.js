import { pool } from '../db.js';
import { startOfVietnamDay } from './aiGuard.js';
import { average } from './classResults.js';
import { canSeeAnswers } from './grading.js';
import { listStudiedSubjects } from './learningPath.js';
import { getProgress, getTopicResults } from './studyQueries.js';

const DAY = 24 * 3600_000;
const LEVELS = { good: 80, pass: 50 }; // phần trăm tối thiểu của mức Tốt và Đạt

const toPercent = (correct, total) => (total ? Math.round((correct / total) * 100) : null);
const toLevel = (percent) => (percent >= LEVELS.good ? 'good' : percent >= LEVELS.pass ? 'pass' : 'review');
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }); // 2027-01-05

// Các bài đã nộp, mới nhất đứng đầu. Chưa đến lúc xem đáp án thì correct, percent, level là null.
export async function listResults(studentId, { subjectId = null, since = new Date(0) } = {}) {
    const { rows } = await pool.query(
        `SELECT t.id AS "attemptId", a.title, a.kind, s.id AS "subjectId", s.name AS "subjectName", t.score,
       t.submitted_at AS "submittedAt", a.result_release AS "resultRelease", a.closes_at AS "closesAt",
       COUNT(*) FILTER (WHERE aa.is_correct) AS correct, COUNT(*) AS total
     FROM attempts t
     JOIN assignments a ON a.id = t.assignment_id
     JOIN quiz_set_versions v ON v.id = t.version_id
     JOIN quiz_sets qs ON qs.id = v.set_id
     JOIN subjects s ON s.id = qs.subject_id
     JOIN attempt_answers aa ON aa.attempt_id = t.id
     WHERE t.student_id = $1 AND t.submitted_at >= $2 AND ($3::int IS NULL OR s.id = $3)
     GROUP BY t.id, a.id, s.id ORDER BY t.submitted_at DESC`,
        [studentId, since, subjectId]
    );
    return rows.map(({ resultRelease, closesAt, correct, ...row }) => {
        const answersVisible = canSeeAnswers({ submittedAt: row.submittedAt, resultRelease, closesAt });
        const percent = answersVisible ? toPercent(correct, row.total) : null;
        return { ...row, answersVisible, correct: answersVisible ? correct : null, percent, level: percent === null ? null : toLevel(percent) };
    });
}

// Tab Biểu đồ tiến bộ (G3).
export async function getStudyProgress(studentId, { subjectId, days }) {
    const results = await listResults(studentId, { subjectId, since: new Date(Date.now() - days * DAY) });
    return {
        attemptCount: results.length,
        average: average(results.map((row) => row.score)),
        scores: results.map(({ attemptId, title, score, submittedAt }) => ({ attemptId, title, score, submittedAt })).reverse(),
        topics: await getTopicResults(studentId, subjectId),
    };
}

// Số câu đã làm trong 7 ngày, theo ngày Việt Nam. Ngày không làm câu nào vẫn có dòng với số 0.
async function countLastDays(studentId) {
    const today = startOfVietnamDay();
    const since = new Date(today.getTime() - 6 * DAY);
    const { rows } = await pool.query(
        `SELECT t.submitted_at AS "submittedAt", COUNT(*) AS questions FROM attempts t
     JOIN attempt_answers aa ON aa.attempt_id = t.id AND aa.selected <> '[]'
     WHERE t.student_id = $1 AND t.submitted_at >= $2 GROUP BY t.id`,
        [studentId, since]
    );
    return Array.from({ length: 7 }, (_, index) => {
        const day = dayFormat.format(new Date(since.getTime() + index * DAY));
        const questions = rows.filter((row) => dayFormat.format(row.submittedAt) === day).reduce((sum, row) => sum + row.questions, 0);
        return { day, questions };
    });
}

// Ô số liệu cá nhân ở trang chủ.
export async function getPersonalStats(studentId) {
    const results = await listResults(studentId);
    const visible = results.filter((row) => row.answersVisible);
    const sum = (key) => visible.reduce((total, row) => total + row[key], 0);
    return {
        attemptCount: results.length,
        average: average(results.map((row) => row.score)),
        correctPercent: toPercent(sum('correct'), sum('total')),
        last7Days: await countLastDays(studentId),
    };
}

// Tab Kết quả học của hồ sơ sinh viên (A4).
export async function getStudentStats(studentId) {
    const { rows: subjects } = await pool.query(
        `SELECT ct.id AS "courseTermId", s.id AS "subjectId", s.name AS "subjectName" FROM users u
     JOIN course_terms ct ON ct.major_id = u.major_id JOIN subjects s ON s.id = ct.subject_id WHERE u.id = $1 ORDER BY ct.id`,
        [studentId]
    );
    const progress = await getProgress(studentId, subjects.map((row) => row.courseTermId));
    const mastery = [];
    for (const { subjectId, subjectName } of await listStudiedSubjects(studentId)) {
        const topics = (await getTopicResults(studentId, subjectId)).filter((topic) => topic.total > 0);
        if (topics.length) mastery.push({ subjectId, subjectName, topics });
    }
    return {
        ...(await getPersonalStats(studentId)),
        // Môn chưa có tài liệu và đề ôn thì không hiện vòng tròn tiến độ.
        subjects: subjects.map((row) => ({ ...row, progress: progress.get(row.courseTermId) })).filter((row) => row.progress.total > 0),
        mastery,
        results: await listResults(studentId),
    };
}

export async function getTeacherStats(teacherId) {
    // Bài kiểm tra: tỷ lệ nộp tính trên sinh viên đang ở trong lớp.
    const { rows: assignments } = await pool.query(
        `SELECT a.id, a.title, c.name AS "className", a.closes_at AS "closesAt",
       (SELECT COUNT(*) FROM class_members m WHERE m.class_id = a.class_id) AS "memberCount",
       (SELECT COUNT(DISTINCT t.student_id) FROM attempts t JOIN class_members m ON m.class_id = a.class_id AND m.student_id = t.student_id
        WHERE t.assignment_id = a.id AND t.submitted_at IS NOT NULL) AS "submittedCount"
     FROM assignments a JOIN classes c ON c.id = a.class_id
     WHERE a.teacher_id = $1 AND a.kind = 'test' AND a.canceled_at IS NULL AND a.opens_at <= NOW() ORDER BY a.opens_at DESC`,
        [teacherId]
    );
    const { rows: scores } = await pool.query(
        `SELECT t.score FROM attempts t JOIN assignments a ON a.id = t.assignment_id
     WHERE a.teacher_id = $1 AND a.kind = 'test' AND t.submitted_at IS NOT NULL`,
        [teacherId]
    );
    const { rows: [{ publicSets }] } = await pool.query(
        `SELECT COUNT(*) AS "publicSets" FROM quiz_sets WHERE owner_id = $1 AND kind = 'practice' AND deleted_at IS NULL`,
        [teacherId]
    );
    const sum = (key) => assignments.reduce((total, row) => total + row[key], 0);
    return {
        submitPercent: toPercent(sum('submittedCount'), sum('memberCount')),
        average: average(scores.map((row) => row.score)),
        publicSets,
        assignments: assignments.map((row) => ({ ...row, submitPercent: toPercent(row.submittedCount, row.memberCount) })),
    };
}