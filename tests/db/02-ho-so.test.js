import bcrypt from 'bcryptjs';
import { expect, it } from 'vitest';
import { pool } from '../../src/db.js';
import { api, createUser, findTerm, ok } from './helpers.js';

it('chỉ sửa được các trường cho phép', async () => {
    const student = await createUser('student');
    const updated = await ok(api.patch(student, '/me', { fullName: 'Tên Mới', role: 'admin', email: 'x@y.vn', id: 1 }));
    expect(updated).toMatchObject({ id: student.id, fullName: 'Tên Mới', role: 'student', email: student.email });
    await ok(api.patch(student, '/me', { fullName: '  ' }), 400);
    await ok(api.patch(student, '/me', { birthYear: 1800 }), 400);
});

it('đổi ngành thì trang chủ đổi môn theo', async () => {
    const student = await createUser('student');
    const { rows: [other] } = await pool.query("SELECT id FROM majors WHERE level = 'college' LIMIT 1");
    await ok(api.patch(student, '/me', { majorId: other.id }), 400); // thiếu bậc và năm học
    await ok(api.patch(student, '/me', { level: 'college', majorId: other.id, studyYear: 1 }));
    const { subjects, failed } = await ok(api.get(student, '/me/dashboard?mode=practice'));
    expect(failed).toEqual([]);
    expect(subjects[0].yearNo).toBe(1);
    const { majorId } = await findTerm();
    expect(other.id).not.toBe(majorId);
});

it('trang chủ của ba vai trò không có ô nào lỗi', async () => {
    for (const role of ['teacher', 'student', 'admin']) {
        const user = await createUser(role);
        for (const mode of ['practice', 'test']) expect((await ok(api.get(user, `/me/dashboard?mode=${mode}`))).failed).toEqual([]);
    }
});

it('đổi mật khẩu thì máy khác bị thoát, máy đang dùng nhận token mới', async () => {
    const user = await createUser('student', { password_hash: await bcrypt.hash('matkhau-cu', 4) });
    await ok(api.post(user, '/auth/change-password', { currentPassword: 'sai', newPassword: 'matkhau-moi' }), 400);
    const session = await ok(api.post(user, '/auth/change-password', { currentPassword: 'matkhau-cu', newPassword: 'matkhau-moi' }));
    await ok(api.get(user, '/me'), 401);
    await ok(api.get(session, '/me'));
});