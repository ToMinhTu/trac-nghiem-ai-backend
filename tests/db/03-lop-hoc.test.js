import { expect, it } from 'vitest';
import { pool } from '../../src/db.js';
import { api, createClass, createUser, findTerm, ok } from './helpers.js';

const join = (student, code, studentCode = '21CN0001') =>
    api.post(student, '/class-requests', { code, fullName: 'Tên Thật', studentCode });

it('xin vào lớp, từ chối, gửi lại rồi được nhận (T31, T32)', async () => {
    const teacher = await createUser('teacher');
    const student = await createUser('student');
    const found = await createClass(teacher);
    expect(await ok(api.get(student, `/classes/lookup?code=${found.joinCode.toLowerCase()}`))).toMatchObject({ isMember: false });
    const request = await ok(join(student, found.joinCode), 201);
    expect(request).toMatchObject({ classId: found.id, status: 'pending' });
    await ok(join(student, found.joinCode), 409);
    await ok(api.get(student, `/me/classes/${found.id}`), 404); // chưa được nhận thì chưa xem được lớp

    await ok(api.post(teacher, `/classes/${found.id}/requests/review`, { ids: [request.id], action: 'reject', reason: 'Nhầm lớp' }));
    expect((await ok(api.get(student, '/me/class-requests')))[0]).toMatchObject({ status: 'rejected', reason: 'Nhầm lớp' });
    const again = await ok(join(student, found.joinCode), 201);
    const result = await ok(api.post(teacher, `/classes/${found.id}/requests/review`, { ids: [again.id, 999_999], action: 'accept' }));
    expect(result).toEqual({ accepted: 1, notFound: [999_999] });
    await ok(join(student, found.joinCode), 409);

    const mine = await ok(api.get(student, `/me/classes/${found.id}`));
    expect(mine.name).toBe(found.name);
    expect(mine).not.toHaveProperty('joinCode');
    const { items, unreadCount } = await ok(api.get(student, '/notifications'));
    expect(unreadCount).toBe(2);
    expect(items[0].title).toContain('đã được nhận');
    await ok(api.post(student, '/notifications/read', { ids: [items[0].id] }), 204);
    expect((await ok(api.get(student, '/notifications'))).unreadCount).toBe(1);
    await ok(api.post(student, '/notifications/read', { all: true }), 204);
    expect((await ok(api.get(student, '/notifications'))).unreadCount).toBe(0);
    expect((await ok(api.get(student, '/me'))).studentCode).toBe('21CN0001');
});

it('bấm Nhận hai lần cùng lúc chỉ nhận một lần (T33)', async () => {
    const teacher = await createUser('teacher');
    const student = await createUser('student');
    const found = await createClass(teacher);
    const { id } = await ok(join(student, found.joinCode), 201);
    const review = () => api.post(teacher, `/classes/${found.id}/requests/review`, { ids: [id], action: 'accept' });
    const results = await Promise.all([review(), review()]);
    expect(results.map((res) => res.body.accepted).sort()).toEqual([0, 1]);
    expect(await ok(api.get(teacher, `/classes/${found.id}/members`))).toHaveLength(1);
});

it('lớp khóa mã không nhận yêu cầu, đổi mã thì mã cũ hết dùng', async () => {
    const teacher = await createUser('teacher');
    const student = await createUser('student');
    const found = await createClass(teacher);
    await ok(api.patch(teacher, `/classes/${found.id}`, { isLocked: true }));
    await ok(join(student, found.joinCode), 409);
    const { joinCode } = await ok(api.post(teacher, `/classes/${found.id}/reset-code`));
    await ok(join(student, found.joinCode), 404);
    await ok(api.patch(teacher, `/classes/${found.id}`, { isLocked: false }));
    await ok(join(student, joinCode), 201);
});

it('giáo viên khác không thấy lớp, sinh viên không thấy danh sách thành viên', async () => {
    const [teacher, other] = [await createUser('teacher'), await createUser('teacher')];
    const student = await createUser('student');
    const found = await createClass(teacher, [student]);
    for (const path of ['', '/requests', '/members', '/posts', '/materials']) await ok(api.get(other, `/classes/${found.id}${path}`), 404);
    await ok(api.get(student, `/classes/${found.id}/members`), 403);
    await ok(api.patch(other, `/classes/${found.id}`, { name: 'x' }), 404);
});

it('tìm thành viên không phân biệt hoa thường, ký tự % không khớp mọi người', async () => {
    const teacher = await createUser('teacher');
    const students = [await createUser('student', { full_name: 'Đỗ Khánh Chi' }), await createUser('student', { full_name: 'Bảo' })];
    const found = await createClass(teacher, students);
    const search = (keyword) => ok(api.get(teacher, `/classes/${found.id}/members?keyword=${encodeURIComponent(keyword)}`));
    expect(await search('khánh')).toHaveLength(1);
    expect(await search('%')).toHaveLength(0);
    expect(await search('')).toHaveLength(2);
});

it('thông báo và tài liệu của lớp', async () => {
    const teacher = await createUser('teacher');
    const student = await createUser('student');
    const found = await createClass(teacher, [student]);
    const post = await ok(api.post(teacher, `/classes/${found.id}/posts`, { content: '<b>Nghỉ học</b>' }), 201);
    const { id: courseTermId, subjectId } = await findTerm();
    const topic = await ok(api.post(teacher, '/topics', { subjectId, name: 'Tài liệu' }), 201);
    const body = 'Nội dung tài liệu dùng khi kiểm thử. '.repeat(20);
    const material = await ok(api.post(teacher, '/materials', { courseTermId, topicId: topic.id, title: 'Bài 1', body }), 201);
    await ok(api.post(teacher, `/classes/${found.id}/materials`, { materialId: material.id }), 201);
    await ok(api.put(student, `/materials/${material.id}/progress`, { isDone: true }));
    await ok(api.put(student, `/materials/${material.id}/progress`, { isDone: true }));

    const mine = await ok(api.get(student, `/me/classes/${found.id}`));
    expect(mine.posts[0].content).toBe('<b>Nghỉ học</b>');
    expect(mine.materials[0]).toMatchObject({ id: material.id, isDone: true });
    expect((await ok(api.get(teacher, `/classes/${found.id}/materials`)))[0].readCount).toBe(1);

    const other = await createUser('teacher');
    await ok(api.delete(other, `/materials/${material.id}`), 404);
    await ok(api.delete(teacher, `/classes/${found.id}/posts/${post.id}`), 204);
    await ok(api.delete(teacher, `/classes/${found.id}/materials/${material.id}`), 204);
    await ok(api.get(student, `/materials/${material.id}`)); // tài liệu gốc vẫn còn
});

it('rời lớp và bị bỏ khỏi lớp', async () => {
    const teacher = await createUser('teacher');
    const [a, b] = [await createUser('student'), await createUser('student')];
    const found = await createClass(teacher, [a, b]);
    await ok(api.post(a, `/classes/${found.id}/leave`), 204);
    await ok(api.delete(teacher, `/classes/${found.id}/members/${b.id}`), 204);
    await ok(api.delete(teacher, `/classes/${found.id}/members/${b.id}`), 404);
    expect(await ok(api.get(b, '/me/classes'))).toEqual([]);
    const { rows } = await pool.query('SELECT 1 FROM class_members WHERE class_id = $1', [found.id]);
    expect(rows).toHaveLength(0);
});