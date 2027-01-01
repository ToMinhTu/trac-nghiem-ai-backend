import { beforeAll, expect, it } from 'vitest';
import { pool, withTransaction } from '../../src/db.js';
import { createAuthToken } from '../../src/services/authTokens.js';
import { api, createQuestions, createTopic, createUser, findTerm, ok, unique } from './helpers.js';

let admin;
beforeAll(async () => {
    admin = await createUser('admin');
});

it('chỉ quản trị viên gọi được các API quản trị', async () => {
    for (const role of ['teacher', 'student']) {
        const user = await createUser(role);
        for (const path of ['/users', '/subjects', '/settings', '/ai-usage?from=2026-12-01&to=2026-12-31']) await ok(api.get(user, `/admin${path}`), 403);
        await ok(api.patch(user, `/admin/users/${admin.id}`, { isLocked: true }), 403);
    }
    await ok(api.get(null, '/admin/users'), 401);
});

it('khóa tài khoản có tác dụng ngay (T12), không tự khóa mình', async () => {
    const student = await createUser('student', { full_name: 'Người Bị Khóa' });
    const { items } = await ok(api.get(admin, `/admin/users?keyword=${encodeURIComponent('bị khóa')}&role=student`));
    expect(items.map((row) => row.id)).toEqual([student.id]);
    expect(JSON.stringify(items)).not.toMatch(/password|birthYear/i);
    await ok(api.patch(admin, `/admin/users/${student.id}`, { isLocked: true }));
    await ok(api.get(student, '/me'), 401);
    await ok(api.patch(admin, `/admin/users/${admin.id}`, { isLocked: true }), 409);
});

it('ngừng dùng một môn: không chọn được nữa nhưng câu hỏi cũ vẫn còn', async () => {
    const subject = await ok(api.post(admin, '/admin/subjects', { name: unique('Môn ') }), 201);
    await ok(api.post(admin, '/admin/subjects', { name: subject.name.toUpperCase() }), 409);
    const topic = await ok(api.post(admin, '/admin/topics', { subjectId: subject.id, name: 'Chương 1' }), 201);
    const teacher = await createUser('teacher');
    await createQuestions(teacher, topic.id, 1);
    await ok(api.patch(admin, `/admin/subjects/${subject.id}`, { isActive: false }));
    expect((await ok(api.get(teacher, '/subjects'))).map((row) => row.id)).not.toContain(subject.id);
    expect((await ok(api.get(teacher, `/questions?subjectId=${subject.id}`))).total).toBe(1);
});

it('đổi giới hạn AI có tác dụng ở lần gọi tiếp theo; thống kê theo ngày', async () => {
    const student = await createUser('student');
    await ok(api.patch(admin, '/admin/settings', { studentDailyLimit: 1 }));
    await ok(api.post(student, '/ai/quiz-sessions', { content: '5 câu môn cnpm' }), 202);
    await ok(api.post(student, '/ai/quiz-sessions', { content: '5 câu môn cnpm' }), 429);
    expect(await ok(api.patch(admin, '/admin/settings', { studentDailyLimit: 20 }))).toMatchObject({ studentDailyLimit: 20 });
    await ok(api.post(student, '/ai/quiz-sessions', { content: '5 câu môn cnpm' }), 202);
    const usage = await ok(api.get(admin, '/admin/ai-usage?from=2026-01-01&to=2099-12-31'));
    expect(usage.find((row) => row.feature === 'web_quiz').calls).toBeGreaterThan(0);
    await ok(api.get(admin, '/admin/ai-usage?from=2026-12-31&to=2026-12-01'), 400);
    const teacher = await createUser('teacher');
    expect((await createTopic(teacher)).id).toBeTruthy();
    expect((await findTerm()).id).toBeTruthy();
});

it('đặt lại mật khẩu: mã dùng một lần, đúng loại, thoát mọi máy', async () => {
    const user = await createUser('student');
    const create = (type) => withTransaction((conn) => createAuthToken(conn, user.id, type));
    const reset = (token) => api.post(null, '/auth/reset-password', { token, newPassword: 'mat-khau-moi' });
    await ok(reset(await create('verify')), 400);
    const token = await create('reset');
    await ok(reset(token));
    await ok(reset(token), 400);
    await ok(api.get(user, '/me'), 401);
    await ok(api.post(null, '/auth/login', { email: user.email, password: 'mat-khau-moi' }));
    const verify = await create('verify');
    await ok(api.post(null, '/auth/verify-email', { token: verify }));
    const { rows } = await pool.query('SELECT token_hash FROM auth_tokens WHERE user_id = $1', [user.id]);
    expect(JSON.stringify(rows)).not.toContain(token); // CSDL chỉ có mã băm
});

it('quên mật khẩu trả lời giống nhau dù email có tài khoản hay không', async () => {
    const user = await createUser('student');
    const results = [];
    for (const email of [user.email, 'khong-co@test.vn']) results.push(await ok(api.post(null, '/auth/forgot-password', { email })));
    expect(results[0]).toEqual(results[1]);
});