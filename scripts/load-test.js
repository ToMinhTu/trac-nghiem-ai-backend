// Đo tốc độ với 50 sinh viên làm bài cùng lúc. Chạy sau db:seed-load, trên cùng CSDL có tên kết thúc bằng _load.
import { once } from 'node:events';
import { app } from '../src/app.js';
import { config } from '../src/config.js';
import { insert, insertMany, pool } from '../src/db.js';
import { createToken } from '../src/middleware/auth.js';
import { createAssignment } from '../src/services/assignments.js';

const STUDENTS = 50;
if (!config.db.database.endsWith('_load')) throw new Error('Hãy đặt DB_NAME=quiz_ai_load trước khi chạy');

const { rows: [teacher] } = await pool.query("SELECT id FROM users WHERE email = 'gv@demo.vn'");
const { rows: [set] } = await pool.query("SELECT id, subject_id FROM quiz_sets WHERE owner_id = $1 AND kind = 'test' ORDER BY id LIMIT 1", [teacher.id]);
const stamp = Date.now();
const classId = await insert(pool, 'classes', {
    teacher_id: teacher.id,
    subject_id: set.subject_id,
    name: 'Lớp đo tốc độ',
    join_code: stamp.toString(36).slice(-6).toUpperCase(),
});
const students = [];
for (let i = 0; i < STUDENTS; i++) {
    students.push(await insert(pool, 'users', { full_name: `Sinh viên ${i}`, email: `load-${stamp}-${i}@demo.vn`, password_hash: 'x', role: 'student' }));
}
await insertMany(pool, 'class_members', ['class_id', 'student_id'], students.map((id) => [classId, id]));
const { id: assignmentId } = await createAssignment(teacher.id, {
    classId, setId: set.id, title: 'Đo tốc độ', kind: 'test', opensAt: new Date(stamp - 1000), closesAt: new Date(stamp + 3600_000),
    durationMinutes: 30, shuffleQuestions: true, shuffleOptions: true, resultRelease: 'close', sendReminder: false, confirmWarnings: true,
});

const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}/api`;
const times = {};

async function call(label, { id, role }, path, method = 'GET', body) {
    const start = performance.now();
    const res = await fetch(base + path, {
        method,
        headers: { authorization: `Bearer ${createToken({ id, role, tokenVersion: 0 })}`, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
    });
    const data = await res.json();
    (times[label] ??= []).push(performance.now() - start);
    if (!res.ok) throw new Error(`${label}: ${res.status} ${data.message}`);
    return data;
}

const owner = { id: teacher.id, role: 'teacher' };
for (let page = 1; page <= 20; page++) await call('Danh sách câu hỏi', owner, `/questions?page=${page}`);
for (let i = 0; i < 20; i++) await call('Tìm câu hỏi', owner, `/questions?keyword=${encodeURIComponent(`số ${i}99`)}`);

await Promise.all(
    students.map(async (id) => {
        const student = { id, role: 'student' };
        const attempt = await call('Bắt đầu làm bài', student, '/attempts', 'POST', { assignmentId });
        const { questions } = await call('Mở bài làm', student, `/attempts/${attempt.id}`);
        for (const question of questions) {
            await call('Lưu một câu', student, `/attempts/${attempt.id}/answers`, 'PUT', {
                versionQuestionId: question.versionQuestionId,
                selected: [question.options[0].key],
            });
        }
        await call('Nộp bài', student, `/attempts/${attempt.id}/submit`, 'POST');
    })
);

console.table(
    Object.entries(times).map(([label, list]) => {
        list.sort((a, b) => a - b);
        return { 'Yêu cầu': label, 'Số lần': list.length, 'Giữa (ms)': Math.round(list[Math.floor(list.length / 2)]), '95% (ms)': Math.round(list[Math.floor(list.length * 0.95)]) };
    })
);
server.close();
await pool.end();