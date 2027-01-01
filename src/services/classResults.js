import { pool } from '../db.js';

const roundScore = (value) => Math.round(value * 100) / 100;
export const average = (scores) =>
    scores.length ? roundScore(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null;

// Danh sách phải có mặt trong bảng điểm: thành viên hiện tại, và người đã rời lớp nhưng từng làm bài.
// Sinh viên vào lớp sau khi bài đã đóng thì không tính là Vắng.
async function getPeople(assignment) {
    const { rows } = await pool.query(
        `SELECT u.id AS "studentId", u.student_code AS "studentCode", u.full_name AS "fullName", u.email
     FROM users u
     WHERE u.id IN (SELECT student_id FROM class_members WHERE class_id = $1 AND joined_at < $2)
        OR u.id IN (SELECT student_id FROM attempts WHERE assignment_id = $3)
     ORDER BY u.student_code, u.id`,
        [assignment.classId, assignment.closesAt, assignment.id]
    );
    return rows;
}

function toResult(person, attempts, assignment) {
    const submitted = attempts.filter((attempt) => attempt.submittedAt);
    // Bài kiểm tra chỉ có một lượt. Bài ôn tập lấy lượt có điểm cao nhất.
    const best = submitted.toSorted((a, b) => b.score - a.score)[0];
    const base = { ...person, attemptCount: attempts.length };
    if (best) {
        return {
            ...base,
            status: best.submitType === 'manual' ? 'submitted' : best.submitType,
            attemptId: best.id,
            score: best.score,
            correct: best.correct,
            total: best.total,
            minutes: Math.ceil(Math.max(0, best.submittedAt - best.startedAt) / 60_000),
            submittedAt: best.submittedAt,
        };
    }
    let status = 'not_started';
    if (attempts.length) status = 'doing';
    else if (assignment.kind === 'test' && assignment.closesAt <= new Date()) status = 'absent';
    return { ...base, status, attemptId: null, score: null, correct: null, total: null, minutes: null, submittedAt: null };
}

// Bảng điểm của một bài (G1). assignment: { id, classId, kind, closesAt }.
export async function getAssignmentResults(assignment) {
    const { rows: attempts } = await pool.query(
        `SELECT t.id, t.student_id AS "studentId", t.started_at AS "startedAt", t.submitted_at AS "submittedAt",
       t.submit_type AS "submitType", t.score, COUNT(*) FILTER (WHERE aa.is_correct) AS correct, COUNT(*) AS total
     FROM attempts t JOIN attempt_answers aa ON aa.attempt_id = t.id
     WHERE t.assignment_id = $1 GROUP BY t.id`,
        [assignment.id]
    );
    const people = await getPeople(assignment);
    return people.map((person) => toResult(person, attempts.filter((row) => row.studentId === person.studentId), assignment));
}

// Bảng tổng kết của lớp: điểm từng bài kiểm tra và điểm trung bình (QT24).
export async function getClassSummary(classId) {
    const { rows: tests } = await pool.query(
        `SELECT id, class_id AS "classId", title, kind, closes_at AS "closesAt", result_release AS "resultRelease" FROM assignments
     WHERE class_id = $1 AND kind = 'test' AND canceled_at IS NULL AND opens_at <= NOW() ORDER BY opens_at, id`,
        [classId]
    );
    const students = new Map();
    const { rows: members } = await pool.query(
        `SELECT u.id AS "studentId", u.student_code AS "studentCode", u.full_name AS "fullName", u.email
     FROM class_members cm JOIN users u ON u.id = cm.student_id WHERE cm.class_id = $1 ORDER BY u.student_code, u.id`,
        [classId]
    );
    for (const member of members) students.set(member.studentId, { ...member, scores: {} });
    for (const test of tests) {
        for (const { studentId, studentCode, fullName, email, ...result } of await getAssignmentResults(test)) {
            if (!students.has(studentId)) students.set(studentId, { studentId, studentCode, fullName, email, scores: {} });
            const { score, status, attemptId, correct, total, minutes } = result;
            students.get(studentId).scores[test.id] = { score, status, attemptId, correct, total, minutes };
        }
    }
    return {
        tests: tests.map(({ id, title, closesAt, resultRelease }) => ({
            id,
            title,
            answersVisible: resultRelease === 'submit' || closesAt <= new Date(),
        })),
        students: [...students.values()].map((student) => {
            const scores = Object.values(student.scores).map((item) => item.score);
            // Bài Vắng có score là null nên không bị tính là 0.
            return { ...student, average: average(scores.filter((score) => score !== null)) };
        }),
    };
}

// Theo dõi tiến độ lớp (B6). Số liệu bài làm lấy từ bảng tổng kết, để luôn khớp với G1.
export async function getClassProgress(classId) {
    const { students } = await getClassSummary(classId);
    const { rows: materials } = await pool.query(
        `SELECT cm.student_id AS "studentId", COUNT(m.id) AS total, COUNT(p.material_id) AS done
     FROM class_members cm
     LEFT JOIN class_materials c ON c.class_id = cm.class_id
     LEFT JOIN study_materials m ON m.id = c.material_id AND m.deleted_at IS NULL
     LEFT JOIN material_progress p ON p.material_id = m.id AND p.user_id = cm.student_id
     WHERE cm.class_id = $1 GROUP BY cm.student_id`,
        [classId]
    );
    return materials.map(({ studentId, total, done }) => {
        const { scores, ...student } = students.find((item) => item.studentId === studentId);
        const items = Object.values(scores);
        const testsDone = items.filter((item) => item.score !== null).length;
        const needs = [];
        if (testsDone < items.length) needs.push('missing_test');
        if (student.average !== null && student.average < 5) needs.push('low_score');
        if (done < total) needs.push('unread_material');
        return { ...student, testsDone, testsTotal: items.length, materialsDone: done, materialsTotal: total, needs };
    });
}