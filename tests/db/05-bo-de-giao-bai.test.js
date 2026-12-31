import { beforeAll, expect, it } from 'vitest';
import { pool } from '../../src/db.js';
import { api, createClass, createQuestions, createSet, createTopic, createUser, findTerm, giveTest, hours, makeQuestion, ok, unique } from './helpers.js';

let teacher;
let other;
let student;
let topic;
let questionIds;

beforeAll(async () => {
    teacher = await createUser('teacher');
    other = await createUser('teacher');
    student = await createUser('student');
    topic = await createTopic(teacher);
    questionIds = await createQuestions(teacher, topic.id, 3);
});

const getEmails = async (assignmentId) =>
    (await pool.query('SELECT type, status, send_at AS "sendAt" FROM assignment_emails WHERE assignment_id = $1 ORDER BY id', [assignmentId])).rows;

it('sửa câu trong ngân hàng không làm đổi phiên bản cũ (QT6)', async () => {
    const [id] = await createQuestions(teacher, topic.id, 1);
    const set = await createSet(teacher, [id, questionIds[0]]);
    await ok(api.put(teacher, `/questions/${id}`, makeQuestion(topic.id, { content: 'Đã sửa trong ngân hàng' })));
    const old = await ok(api.get(teacher, `/sets/${set.id}`));
    expect(old.questions[0].snapshot.content).not.toBe('Đã sửa trong ngân hàng');
    const body = { questionIds: [id, questionIds[0]], refreshQuestionIds: [id], baseVersionId: set.currentVersionId };
    const next = await ok(api.post(teacher, `/sets/${set.id}/versions`, body), 201);
    expect(next.versionNo).toBe(2);
    await ok(api.post(teacher, `/sets/${set.id}/versions`, body), 409); // người khác đã lưu bản mới hơn
    expect((await ok(api.get(teacher, `/sets/${set.id}`))).questions[0].snapshot.content).toBe('Đã sửa trong ngân hàng');
    const first = await ok(api.get(teacher, `/sets/${set.id}/versions/${set.currentVersionId}`));
    expect(first.questions[0].snapshot.content).toBe(old.questions[0].snapshot.content);
    const restored = await ok(api.post(teacher, `/sets/${set.id}/restore`, { versionId: set.currentVersionId, baseVersionId: next.versionId }), 201);
    expect(restored.versionNo).toBe(3);
    expect(await ok(api.get(teacher, `/sets/${set.id}/versions`))).toHaveLength(3);
});

it('bài đã giao giữ phiên bản cũ khi bộ đề đổi (T6)', async () => {
    const found = await createClass(teacher, [student]);
    const set = await createSet(teacher, questionIds);
    const test = await giveTest(teacher, found.id, set.id);
    await ok(api.post(teacher, `/sets/${set.id}/versions`, { questionIds: questionIds.slice(0, 1), baseVersionId: set.currentVersionId }), 201);
    expect(await ok(api.get(teacher, `/assignments/${test.id}`))).toMatchObject({ versionId: set.currentVersionId, questionCount: 3 });
});

it('chia sẻ: người nhận xem và sao chép được, không sửa được', async () => {
    const set = await createSet(teacher, questionIds);
    await ok(api.get(other, `/sets/${set.id}`), 404);
    await ok(api.post(teacher, `/sets/${set.id}/shares`, { email: other.email }), 201);
    await ok(api.post(teacher, `/sets/${set.id}/shares`, { email: other.email }), 409);
    await ok(api.post(teacher, `/sets/${set.id}/shares`, { email: student.email }), 404);
    expect((await ok(api.get(other, '/sets?shared=true'))).map((row) => row.id)).toContain(set.id);
    await ok(api.patch(other, `/sets/${set.id}`, { title: 'x' }), 404);
    await ok(api.delete(other, `/sets/${set.id}`), 404);
    await ok(api.post(other, `/sets/${set.id}/versions`, { questionIds, baseVersionId: set.currentVersionId }), 404);
    const copy = await ok(api.post(other, `/sets/${set.id}/copy`), 201);
    expect(await ok(api.get(other, `/sets/${copy.id}`))).toMatchObject({ isOwner: true, kind: 'test' });
    await ok(api.delete(teacher, `/sets/${set.id}/shares/${other.id}`), 204);
    await ok(api.get(other, `/sets/${set.id}`), 404);
});

it('chọn câu tự động báo số câu còn thiếu', async () => {
    const { subjectId } = await findTerm();
    const pick = (rows) => api.post(teacher, '/sets/pick-questions', { subjectId, rows });
    expect((await ok(pick([{ topicId: topic.id, difficulty: 'easy', count: 3 }]))).questionIds).toHaveLength(3);
    const res = await pick([{ topicId: topic.id, difficulty: 'hard', count: 4 }]);
    expect(res.status).toBe(409);
    expect(res.body.fields['rows.0']).toBe('Thiếu 4 câu');
});

it('công khai đề: cần mã ôn tập, ngành và học kì; câu đang dùng trong bài chưa đóng thì không được (T13, T24)', async () => {
    const user = await createUser('teacher');
    const mine = await createTopic(user);
    const ids = await createQuestions(user, mine.id, 2);
    const set = await createSet(user, ids);
    const publish = (changes = {}) => api.patch(user, `/sets/${set.id}`, { kind: 'practice', ...changes });
    await ok(publish(), 409); // chưa có mã ôn tập
    await ok(api.put(user, '/me/practice-code', { code: unique('MA-') }));
    expect((await publish({ courseTermId: null })).body.fields.courseTermId).toBeTruthy();
    const found = await createClass(user, [student]);
    const test = await giveTest(user, found.id, set.id);
    await ok(publish(), 409);
    await ok(api.delete(user, `/assignments/${test.id}`), 204);
    expect(await ok(publish())).toMatchObject({ kind: 'practice' });
});

it('mã ôn tập không trùng mã lớp, kể cả khác hoa thường (T14)', async () => {
    const found = await createClass(teacher);
    await ok(api.put(other, '/me/practice-code', { code: found.joinCode.toLowerCase() }), 409);
});

it('giao bài: quyền, cảnh báo và giờ', async () => {
    const set = await createSet(teacher, questionIds);
    const empty = await createClass(teacher);
    const body = { classId: empty.id, setId: set.id, title: 'Bài', opensAt: hours(1), closesAt: hours(3), durationMinutes: 30 };
    const res = await api.post(teacher, '/assignments', body);
    expect(res.status).toBe(409);
    expect(res.body.warnings.length).toBeGreaterThan(0);
    await ok(api.post(teacher, '/assignments', { ...body, confirmWarnings: true }), 201);
    await ok(api.post(teacher, '/assignments', { ...body, closesAt: hours(0.5) }), 400);
    await ok(api.post(other, '/assignments', body), 404);
    const otherClass = await createClass(other);
    await ok(api.post(teacher, '/assignments', { ...body, classId: otherClass.id }), 404);
});

it('thư nhắc: trước 24 giờ, đổi giờ, hủy bài, vào lớp muộn (T34, T35, T36)', async () => {
    const found = await createClass(teacher, [student]);
    const set = await createSet(teacher, questionIds);
    const test = await giveTest(teacher, found.id, set.id, { opensAt: hours(48), closesAt: hours(50) });
    const [reminder] = await getEmails(test.id);
    expect(Math.abs(reminder.sendAt - Date.now() - 24 * 3600_000)).toBeLessThan(5000);

    const urgent = await giveTest(teacher, found.id, set.id, { opensAt: hours(2), closesAt: hours(4) });
    expect((await getEmails(urgent.id))[0].sendAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);

    await ok(api.patch(teacher, `/assignments/${test.id}`, { opensAt: hours(72), closesAt: hours(74) }));
    expect((await getEmails(test.id)).map((row) => row.type)).toEqual(['changed', 'reminder']);

    const late = await createUser('student');
    const request = await ok(api.post(late, '/class-requests', { code: found.joinCode, fullName: 'Vào Muộn', studentCode: '21CN0002' }), 201);
    await ok(api.post(teacher, `/classes/${found.id}/requests/review`, { ids: [request.id], action: 'accept' }));
    expect(await getEmails(test.id)).toHaveLength(3);
    expect(await getEmails(urgent.id)).toHaveLength(2);

    await ok(api.delete(teacher, `/assignments/${test.id}`), 204);
    const statuses = (await getEmails(test.id)).map((row) => `${row.type}:${row.status}`);
    expect(statuses.filter((text) => text === 'canceled:pending')).toHaveLength(2);
    expect(statuses).not.toContain('reminder:pending');
    await ok(api.get(student, `/assignments/${test.id}`), 404);
});

it('bài ôn tập của lớp không có thư', async () => {
    const found = await createClass(teacher, [student]);
    const set = await createSet(teacher, questionIds);
    const practice = await giveTest(teacher, found.id, set.id, { kind: 'practice', opensAt: hours(48), closesAt: hours(50) });
    expect(await getEmails(practice.id)).toEqual([]);
});

it('sinh viên trong lớp thấy bài nhưng không thấy câu hỏi; người ngoài lớp nhận 404', async () => {
    const found = await createClass(teacher, [student]);
    const test = await giveTest(teacher, found.id, (await createSet(teacher, questionIds)).id);
    const view = await ok(api.get(student, `/assignments/${test.id}`));
    expect(view).toMatchObject({ status: 'open', questionCount: 3 });
    expect(view).not.toHaveProperty('questions');
    await ok(api.get(await createUser('student'), `/assignments/${test.id}`), 404);
    const { assignments } = await ok(api.get(student, `/me/classes/${found.id}`));
    expect(assignments.open.map((row) => row.id)).toEqual([test.id]);
});

it('xem trước đề trộn: "Tất cả đều đúng" luôn ở cuối (T39)', async () => {
    const options = ['A', 'B', 'C', 'Tất cả đều đúng'].map((content, index) => ({ content, isCorrect: index === 3 }));
    const set = await createSet(teacher, await createQuestions(teacher, topic.id, 2, { options }));
    for (let i = 0; i < 15; i++) {
        const { students } = await ok(api.post(teacher, '/assignments/preview-shuffle', { setId: set.id, shuffleQuestions: true, shuffleOptions: true }));
        for (const question of students.flat()) expect(question.options.at(-1).content).toBe('Tất cả đều đúng');
    }
});