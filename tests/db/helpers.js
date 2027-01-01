import request from 'supertest';
import { expect } from 'vitest';
import { app } from '../../src/app.js';
import { insert, pool } from '../../src/db.js';
import { createToken } from '../../src/middleware/auth.js';

let nextNumber = Date.now() % 1_000_000;
export const unique = (prefix) => `${prefix}${(nextNumber += 1)}`;

// Gọi API: await api.get(user, '/me'), await api.post(user, '/classes', {...}). user là null khi chưa đăng nhập.
const send = (method) => (user, path, body) => {
    const call = request(app)[method](`/api${path}`);
    if (user) call.set('Authorization', `Bearer ${user.token}`);
    return body === undefined ? call : call.send(body);
};
export const api = { get: send('get'), post: send('post'), put: send('put'), patch: send('patch'), delete: send('delete') };

// Gọi API và báo rõ nội dung trả về khi mã trạng thái không như mong đợi.
export async function ok(call, status = 200) {
    const res = await call;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return res.body;
}

export async function findTerm(subjectName = 'Công nghệ phần mềm', level = 'university') {
    const { rows: [term] } = await pool.query(
        `SELECT ct.id, ct.subject_id AS "subjectId", ct.major_id AS "majorId" FROM course_terms ct
     JOIN subjects s ON s.id = ct.subject_id JOIN majors m ON m.id = ct.major_id
     WHERE s.name = $1 AND m.level = $2 AND m.name = 'Công nghệ thông tin'`,
        [subjectName, level]
    );
    return term;
}

// Tạo tài khoản thẳng trong CSDL, để không phải băm mật khẩu nhiều lần.
export async function createUser(role, columns = {}) {
    const email = `${unique(role)}@test.vn`;
    const { majorId } = await findTerm();
    const place = role === 'student' ? { level: 'university', major_id: majorId, study_year: 3 } : {};
    const id = await insert(pool, 'users', { full_name: unique('Người '), email, password_hash: 'x', role, ...place, ...columns });
    return { id, email, role, token: createToken({ id, role, tokenVersion: 0 }) };
}

// Một lớp của teacher với các sinh viên đã được nhận.
export async function createClass(teacher, students = []) {
    const { subjectId } = await findTerm();
    const found = await ok(api.post(teacher, '/classes', { name: unique('Lớp '), subjectId }), 201);
    for (const student of students) {
        await pool.query("INSERT INTO class_members (class_id, student_id, joined_at) VALUES ($1, $2, NOW() - INTERVAL '30 days')", [
            found.id,
            student.id,
        ]);
    }
    return found;
}

export const makeQuestion = (topicId, changes = {}) => ({
    type: 'single',
    content: unique('Câu hỏi '),
    difficulty: 'easy',
    explanation: 'Lời giải bí mật',
    topicId,
    options: ['Đúng rồi', 'Sai một', 'Sai hai', 'Sai ba'].map((content, index) => ({ content, isCorrect: index === 0 })),
    ...changes,
});

export async function createTopic(teacher, name = unique('Chương ')) {
    const { subjectId } = await findTerm();
    return ok(api.post(teacher, '/topics', { subjectId, name }), 201);
}

export async function createQuestions(teacher, topicId, count, changes) {
    const questions = Array.from({ length: count }, () => makeQuestion(topicId, changes));
    return (await ok(api.post(teacher, '/questions', { questions }), 201)).ids;
}

export async function createSet(teacher, questionIds, changes = {}) {
    const term = await findTerm();
    const body = { title: unique('Bộ đề '), subjectId: term.subjectId, courseTermId: term.id, questionIds, ...changes };
    return ok(api.post(teacher, '/sets', body), 201);
}

const HOUR = 3600_000;
export const hours = (count) => new Date(Date.now() + count * HOUR).toISOString();

export async function giveTest(teacher, classId, setId, changes = {}) {
    const body = { classId, setId, title: unique('Bài '), opensAt: hours(-1), closesAt: hours(2), durationMinutes: 30, confirmWarnings: true, ...changes };
    return ok(api.post(teacher, '/assignments', body), 201);
}

// Làm và nộp bài. correctCount câu đầu chọn đúng, các câu sau chọn sai.
export async function doTest(student, assignmentId, correctCount) {
    const { id } = (await api.post(student, '/attempts', { assignmentId })).body;
    const { questions } = await ok(api.get(student, `/attempts/${id}`));
    for (const [index, question] of questions.entries()) {
        const isRight = (option) => option.content === 'Đúng rồi';
        const picked = question.options.find((option) => isRight(option) === index < correctCount);
        await ok(api.put(student, `/attempts/${id}/answers`, { versionQuestionId: question.versionQuestionId, selected: [picked.key] }));
    }
    const { score } = await ok(api.post(student, `/attempts/${id}/submit`));
    return { id, score, questions };
}

// Đóng bài bằng cách lùi giờ đóng, để xem được đáp án và kết quả.
export async function closeInPast(assignmentId) {
    await pool.query(`UPDATE assignments SET opens_at = NOW() - INTERVAL '3 days', closes_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [assignmentId]);
}