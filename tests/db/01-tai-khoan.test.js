import { expect, it } from 'vitest';
import { pool } from '../../src/db.js';
import { api, findTerm, ok, unique } from './helpers.js';

const register = async (changes = {}) => {
    const { majorId } = await findTerm();
    const body = {
        fullName: 'Nguyễn Văn A',
        email: `${unique('dk')}@test.vn`,
        password: 'matkhau123',
        birthYear: 2005,
        role: 'student',
        level: 'university',
        majorId,
        studyYear: 3,
        ...changes,
    };
    return { body, res: await api.post(null, '/auth/register', body) };
};

it('đăng ký rồi dùng được ngay, email không phân biệt hoa thường', async () => {
    const { body, res } = await register();
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ role: 'student', studyYear: 3, birthYear: 2005 });
    expect(JSON.stringify(res.body)).not.toContain('password');
    const again = await register({ email: body.email.toUpperCase() });
    expect(again.res.status).toBe(409);
    expect(again.res.body.fields.email).toBeTruthy();
});

it('không đăng ký được tài khoản quản trị, từ chối năm sinh và ngành sai (T47)', async () => {
    expect((await register({ role: 'admin' })).res.status).toBe(400);
    expect((await register({ birthYear: new Date().getFullYear() - 14 })).res.body.fields.birthYear).toBeTruthy();
    expect((await register({ level: 'college' })).res.body.fields.majorId).toBeTruthy();
    expect((await register({ level: 'college', studyYear: 4 })).res.status).toBe(400);
});

it('đăng nhập sai 5 lần thì bị chặn, kể cả khi sau đó nhập đúng', async () => {
    const { body } = await register();
    await ok(api.post(null, '/auth/login', { email: body.email, password: body.password }));
    for (let i = 0; i < 5; i++) await ok(api.post(null, '/auth/login', { email: body.email, password: 'sai' }), 401);
    await ok(api.post(null, '/auth/login', { email: body.email, password: body.password }), 429);
});

it('khóa tài khoản thì token cũ hết tác dụng ngay (T12)', async () => {
    const { res } = await register();
    await ok(api.get(res.body, '/subjects'));
    await pool.query('UPDATE users SET is_locked = TRUE WHERE id = $1', [res.body.user.id]);
    await ok(api.get(res.body, '/subjects'), 401);
});

it('danh mục có đủ 8 ngành ở mỗi bậc và mở được khi chưa đăng nhập', async () => {
    const majors = await ok(api.get(null, '/catalog/majors'));
    expect(majors.filter((row) => row.level === 'college')).toHaveLength(8);
    expect(majors.filter((row) => row.level === 'university')).toHaveLength(8);
    const { majorId, id } = await findTerm();
    const terms = await ok(api.get(null, `/catalog?majorId=${majorId}`));
    expect(terms.find((row) => row.courseTermId === id).termName).toMatch(/^Năm \d, học kì \d$/);
});

it('chủ đề trùng tên chỉ khác hoa thường thì trả lại chủ đề cũ', async () => {
    const { res } = await register({ role: 'teacher' });
    const { subjectId } = await findTerm();
    const first = await ok(api.post(res.body, '/topics', { subjectId, name: 'Bảo trì' }), 201);
    const second = await ok(api.post(res.body, '/topics', { subjectId, name: 'BẢO TRÌ' }), 201);
    const third = await ok(api.post(res.body, '/topics', { subjectId, name: 'Bao tri' }), 201);
    expect(second.id).toBe(first.id);
    expect(third.id).not.toBe(first.id);
});

it('JSON sai cú pháp và đường dẫn lạ có thông báo tiếng Việt', async () => {
    expect((await api.get(null, '/khong-co')).body.message).toBe('Không tìm thấy đường dẫn');
    const res = await api.post(null, '/auth/login').set('Content-Type', 'application/json').send('{sai');
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('JSON');
});