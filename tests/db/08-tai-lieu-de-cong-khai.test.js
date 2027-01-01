import { beforeAll, expect, it } from 'vitest';
import { pool } from '../../src/db.js';
import { api, createQuestions, createSet, createTopic, createUser, doTest, findTerm, makeQuestion, ok, unique } from './helpers.js';

let teacher;
let other;
let topic;
let code;
beforeAll(async () => {
    teacher = await createUser('teacher');
    other = await createUser('teacher');
    topic = await createTopic(teacher);
    code = unique('ON-');
    await ok(api.put(teacher, '/me/practice-code', { code }));
});

const publish = async (count = 3) => createSet(teacher, await createQuestions(teacher, topic.id, count), { kind: 'practice' });
const findPublic = (user, id) => ok(api.get(user, `/public-sets/${id}`));

// Đề nghị thêm, sửa, xóa: ba loại thay đổi cho ba câu của đề.
async function contribute(user, set, types = ['edit', 'delete', 'add'], status = 201) {
    const { questions } = await ok(api.get(teacher, `/sets/${set.id}`));
    const { topicId, ...question } = makeQuestion(null);
    const changes = types.map((type, index) => ({
        type,
        ...(type !== 'add' && { versionQuestionId: questions[index].versionQuestionId }),
        ...(type !== 'delete' && { question: { ...question, content: unique('Đóng góp '), topicName: topic.name } }),
    }));
    return ok(api.post(user, `/sets/${set.id}/contributions`, { baseVersionId: set.currentVersionId, note: 'Lý do', changes }), status);
}

const review = (user, contribution, decide) =>
    api.post(user, `/contributions/${contribution.id}/review`, {
        reply: 'Cảm ơn',
        decisions: Object.fromEntries(contribution.changes.map((change, index) => [change.id, { decision: decide(index) ? 'accepted' : 'rejected' }])),
    });

it('tiến độ môn học: 2 trên 3 tài liệu và 1 trên 2 đề (T22, T23)', async () => {
    const { rows: [other16] } = await pool.query(
        `SELECT ct.id, ct.subject_id AS "subjectId" FROM course_terms ct JOIN majors m ON m.id = ct.major_id WHERE m.name = 'Kế toán' AND m.level = 'university' LIMIT 1`
    );
    const mine = await ok(api.post(teacher, '/topics', { subjectId: other16.subjectId, name: unique('Chương ') }), 201);
    const materials = [];
    for (let i = 0; i < 3; i++) {
        const body = { courseTermId: other16.id, topicId: mine.id, title: unique('Tài liệu '), body: 'Nội dung tài liệu '.repeat(20) };
        materials.push(await ok(api.post(teacher, '/materials', body), 201));
    }
    const sets = [];
    for (let i = 0; i < 2; i++) sets.push(await createSet(teacher, await createQuestions(teacher, mine.id, 1), { kind: 'practice', subjectId: other16.subjectId, courseTermId: other16.id }));

    const student = await createUser('student'); // ngành Công nghệ thông tin vẫn đọc được tài liệu Kế toán
    for (const { id } of materials.slice(0, 2)) await ok(api.put(student, `/materials/${id}/progress`, { isDone: true }));
    const { assignmentId } = await findPublic(student, sets[0].id);
    for (let i = 0; i < 2; i++) await doTest(student, assignmentId, 1);
    const load = async () => (await ok(api.get(student, `/course-terms/${other16.id}`))).progress;
    expect(await load()).toMatchObject({ done: 3, total: 5 });
    await ok(api.delete(teacher, `/materials/${materials[0].id}`), 204);
    expect(await load()).toMatchObject({ done: 2, total: 4 });
});

it('thư viện và mã ôn tập chỉ có đề ôn tập (T15)', async () => {
    const practice = await publish();
    const test = await createSet(teacher, await createQuestions(teacher, topic.id, 1));
    const student = await createUser('student');
    const listIds = async () => {
        const { items } = await ok(api.get(student, '/library?type=set'));
        const { ownerName, sets } = await ok(api.get(student, `/practice-codes/${code.toLowerCase()}`));
        expect(ownerName).toBeTruthy();
        return { library: items.map((item) => item.id), code: sets.map((item) => item.id) };
    };
    const before = await listIds();
    for (const ids of [before.library, before.code]) {
        expect(ids).toContain(practice.id);
        expect(ids).not.toContain(test.id);
    }
    await ok(api.patch(teacher, `/sets/${practice.id}`, { kind: 'test' }));
    const after = await listIds();
    expect([...after.library, ...after.code]).not.toContain(practice.id);
    await ok(api.get(student, `/public-sets/${practice.id}`), 404);
    await ok(api.get(student, '/practice-codes/KHONG-CO'), 404);
});

it('sinh viên chỉ thấy đáp án, chấm sao, nhận xét sau khi nộp một lượt (T16, T17)', async () => {
    const set = await publish();
    const student = await createUser('student');
    const before = await findPublic(student, set.id);
    expect(before).toMatchObject({ canReview: false, canComment: false, averageStars: null });
    expect(JSON.stringify(before)).not.toMatch(/isCorrect|bí mật/);
    await ok(api.put(student, `/sets/${set.id}/rating`, { stars: 5 }), 409);
    await ok(api.post(student, `/sets/${set.id}/comments`, { content: 'Hay' }), 409);
    await doTest(student, before.assignmentId, 3);
    expect((await findPublic(student, set.id)).questions[0].options[0]).toHaveProperty('isCorrect');
    await ok(api.put(student, `/sets/${set.id}/rating`, { stars: 5 }));
    expect(await ok(api.put(student, `/sets/${set.id}/rating`, { stars: 3 }))).toEqual({ averageStars: 3, raterCount: 1, myStars: 3 });
    await ok(api.put(teacher, `/sets/${set.id}/rating`, { stars: 5 }), 409);
    const comment = await ok(api.post(student, `/sets/${set.id}/comments`, { content: '<script>x</script>' }), 201);
    expect((await ok(api.get(teacher, `/sets/${set.id}/comments`))).items[0].content).toBe('<script>x</script>');
    await ok(api.delete(other, `/sets/${set.id}/comments/${comment.id}`), 404);
    await ok(api.delete(student, `/sets/${set.id}/comments/${comment.id}`), 204);
});

it('đề có ít người chấm không đứng trên đề có nhiều người chấm điểm cao', async () => {
    const [few, many] = [await publish(1), await publish(1)];
    await ok(api.put(other, `/sets/${few.id}/rating`, { stars: 5 }));
    for (let i = 0; i < 10; i++) await ok(api.put(await createUser('teacher'), `/sets/${many.id}/rating`, { stars: i < 8 ? 5 : 4 }));
    const ids = (await ok(api.get(other, '/public-sets?sort=rating'))).map((set) => set.id);
    expect(ids.indexOf(many.id)).toBeLessThan(ids.indexOf(few.id));
    for (const sort of ['attempts', 'newest']) await ok(api.get(other, `/public-sets?sort=${sort}`));
    await ok(api.get(other, '/public-sets?sort=id;DROP'), 400);
});

it('đóng góp: từ chối hết, nhận một phần, không duyệt hai lần (T18, T19, T20)', async () => {
    const set = await publish();
    const first = await contribute(other, set);
    expect(first).toMatchObject({ status: 'pending', canReview: false });
    await ok(review(other, first, () => true), 404);
    const missing = await api.post(teacher, `/contributions/${first.id}/review`, { decisions: { [first.changes[0].id]: { decision: 'accepted' } } });
    expect(missing.body.message).toBe('Còn 2 thay đổi chưa quyết định');
    expect(await ok(review(teacher, first, () => false))).toEqual({ status: 'rejected', resultVersionId: null });
    expect((await ok(api.get(teacher, `/sets/${set.id}`))).currentVersionId).toBe(set.currentVersionId);

    const second = await contribute(other, set);
    const results = await Promise.all([1, 2].map(() => review(teacher, second, (index) => index === 0)));
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const versions = await ok(api.get(teacher, `/sets/${set.id}/versions`));
    expect(versions).toHaveLength(2);
    const now = await ok(api.get(teacher, `/sets/${set.id}`));
    expect(now.questions).toHaveLength(3);
    expect(now.questions[0].snapshot.content).toBe(second.changes[0].newSnapshot.content);
    expect((await ok(api.get(other, `/contributions/${second.id}`))).status).toBe('partial');
});

it('hai đóng góp cho cùng một phiên bản: duyệt lần lượt vẫn đúng câu', async () => {
    const set = await publish();
    const [a, b] = [await contribute(other, set, ['delete']), await contribute(await createUser('teacher'), set, ['edit', 'edit'])];
    await ok(review(teacher, a, () => true));
    await ok(review(teacher, b, () => true), 409); // câu 1 vừa bị bỏ
    const seen = await ok(api.get(teacher, `/contributions/${b.id}`));
    expect(seen.changes.map((change) => change.isOutdated)).toEqual([true, false]);
    await ok(review(teacher, b, (index) => index === 1));
    const { questions } = await ok(api.get(teacher, `/sets/${set.id}`));
    expect(questions.map((question) => question.snapshot.content)).toContain(b.changes[1].newSnapshot.content);
    expect(questions).toHaveLength(2);
});

it('không nhận hết đề nghị xóa làm đề trống', async () => {
    const set = await publish(2);
    await contribute(other, set, ['delete', 'delete'], 400);
    const contributions = [await contribute(other, set, ['delete']), await contribute(other, set, ['delete', 'add'])];
    expect(contributions).toHaveLength(2);
});

it('sinh viên gửi đóng góp sau khi nộp, không thấy đóng góp của người khác (T46)', async () => {
    const set = await publish();
    await contribute(other, set, ['delete']);
    const student = await createUser('student');
    await contribute(student, set, ['edit'], 403);
    await doTest(student, (await findPublic(student, set.id)).assignmentId, 1);
    const sent = await contribute(student, set, ['edit']);
    for (const query of ['box=received', `setId=${set.id}`]) {
        expect((await ok(api.get(student, `/contributions?${query}`))).map((row) => row.id)).toEqual([sent.id]);
    }
    const received = await ok(api.get(teacher, `/contributions?setId=${set.id}`));
    expect(received).toHaveLength(2);
    expect(received[0].sender.role).toBe('student');
});

it('môn học của ngành và bộ lọc thư viện', async () => {
    const { majorId, subjectId } = await findTerm();
    const student = await createUser('student');
    const terms = await ok(api.get(student, `/course-terms?majorId=${majorId}`));
    expect(terms.every((row) => row.progress && row.termName)).toBe(true);
    const { items } = await ok(api.get(student, `/library?subjectId=${subjectId}&level=university&yearNo=3&keyword=${encodeURIComponent('bộ đề')}`));
    expect(items.every((item) => item.type === 'set')).toBe(true);
});