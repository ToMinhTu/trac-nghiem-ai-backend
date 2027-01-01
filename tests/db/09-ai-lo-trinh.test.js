import { beforeAll, expect, it } from 'vitest';
import { pool } from '../../src/db.js';
import { api, closeInPast, createClass, createQuestions, createSet, createTopic, createUser, doTest, findTerm, giveTest, ok } from './helpers.js';

let teacher;
beforeAll(async () => {
    teacher = await createUser('teacher');
});

const countUsage = async (user) => (await pool.query('SELECT COUNT(*) AS n FROM ai_usage WHERE user_id = $1', [user.id])).rows[0].n;

async function waitUntilReady(user, id) {
    for (let i = 0; i < 50; i++) {
        const session = await ok(api.get(user, `/ai/quiz-sessions/${id}`));
        if (session.status !== 'running') return session;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Soạn đề quá lâu');
}

// Gửi tin nhắn đầu tiên khi id là null, các tin sau vào cùng yêu cầu.
async function chat(user, id, content) {
    const result = await ok(api.post(user, id ? `/ai/quiz-sessions/${id}/messages` : '/ai/quiz-sessions', { content }), 202);
    return waitUntilReady(user, result.id);
}

it('khung chat hiểu câu không dấu, từ chối môn phổ thông (T25)', async () => {
    const student = await createUser('student');
    const session = await chat(student, null, '5 cau de mon csdl');
    expect(session).toMatchObject({ status: 'ready', subjectName: 'Cơ sở dữ liệu', questionCount: 5, difficulty: 'easy' });
    expect(session.questions).toHaveLength(5);
    const used = await countUsage(student);
    expect((await chat(student, null, '10 câu đề toán 10')).questions).toEqual([]);
    expect((await chat(student, null, 'hôm nay trời đẹp')).questions).toEqual([]);
    expect(await countUsage(student)).toBe(used);
});

it('chỉnh đề bằng tin nhắn: đổi, bỏ, thêm, hỏi môn', async () => {
    const student = await createUser('student');
    const asked = await chat(student, null, '6 câu khó');
    expect(asked.messages.at(-1).content).toContain('môn nào');
    const first = await chat(student, asked.id, 'môn cnpm');
    expect(first).toMatchObject({ subjectName: 'Công nghệ phần mềm', difficulty: 'hard' });
    expect(first.questions).toHaveLength(6);
    const replaced = await chat(student, asked.id, 'đổi câu 3');
    const contents = (session) => session.questions.map((question) => question.content);
    expect(contents(replaced)[2]).not.toBe(contents(first)[2]);
    expect(contents(replaced).toSpliced(2, 1)).toEqual(contents(first).toSpliced(2, 1));
    expect((await chat(student, asked.id, 'bỏ câu 2')).questions).toHaveLength(5);
    const added = await chat(student, asked.id, 'thêm 3 câu');
    expect(added.questions.map((question) => question.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
});

it('sinh viên không thấy đáp án trước; đề AI cá nhân chỉ người đó làm được (T28)', async () => {
    const [student, other] = [await createUser('student'), await createUser('student')];
    const session = await chat(student, null, '5 câu môn cnpm');
    expect(JSON.stringify(session.questions)).not.toMatch(/isCorrect|explanation/);
    const revealed = await ok(api.get(student, `/ai/quiz-sessions/${session.id}?reveal=${session.questions[1].id}`));
    expect(revealed.questions.filter((question) => 'explanation' in question)).toHaveLength(1);
    await ok(api.get(other, `/ai/quiz-sessions/${session.id}`), 404);
    const { assignmentId } = await ok(api.post(student, `/ai/quiz-sessions/${session.id}/save`), 201);
    expect(await ok(api.post(student, `/ai/quiz-sessions/${session.id}/save`), 201)).toEqual({ assignmentId });
    await ok(api.post(other, '/attempts', { assignmentId }), 404);
    await ok(api.get(other, `/assignments/${assignmentId}`), 404);
    const { id } = await ok(api.post(student, '/attempts', { assignmentId }), 201);
    await ok(api.post(student, `/attempts/${id}/submit`));
    expect((await ok(api.get(student, `/attempts/${id}`))).answersVisible).toBe(true);
});

it('giáo viên duyệt 6 trên 10 câu thì ngân hàng thêm đúng 6 câu (T27)', async () => {
    const { id: courseTermId } = await findTerm();
    const before = (await ok(api.get(teacher, '/questions'))).total;
    const started = await ok(api.post(teacher, '/ai/quiz-sessions', { courseTermId, questionCount: 10, topic: 'Kiểm thử' }), 202);
    const session = await waitUntilReady(teacher, started.id);
    expect(session.questions).toHaveLength(10);
    expect(session.sources.length).toBeGreaterThan(0);
    const path = `/ai/quiz-sessions/${session.id}`;
    for (const { id } of session.questions.slice(0, 6)) await ok(api.patch(teacher, `${path}/questions/${id}`, { isApproved: true }));
    await ok(api.delete(teacher, `${path}/questions/${session.questions[9].id}`));
    const result = await ok(api.post(teacher, `${path}/save`), 201);
    expect(result.questionIds).toHaveLength(6);
    const bank = await ok(api.get(teacher, '/questions'));
    expect(bank.total).toBe(before + 6);
    expect(bank.items[0].source).toBe('ai_web');
});

it('đang làm bài kiểm tra thì mọi API AI bị khóa, không mất lượt (T26)', async () => {
    const student = await createUser('student');
    const session = await chat(student, null, '5 câu môn cnpm');
    const topic = await createTopic(teacher);
    const found = await createClass(teacher, [student]);
    const test = await giveTest(teacher, found.id, (await createSet(teacher, await createQuestions(teacher, topic.id, 2))).id);
    await ok(api.post(student, '/attempts', { assignmentId: test.id }), 201);
    const used = await countUsage(student);
    await ok(api.post(student, '/ai/quiz-sessions', { content: '5 câu môn cnpm' }), 409);
    await ok(api.post(student, `/ai/quiz-sessions/${session.id}/messages`, { content: 'bỏ câu 1' }), 409);
    expect(await countUsage(student)).toBe(used);
});

it('luyện câu sai: báo đúng sai từng câu, làm đúng thì câu ra khỏi danh sách', async () => {
    const student = await createUser('student');
    const topic = await createTopic(teacher);
    const found = await createClass(teacher, [student]);
    const test = await giveTest(teacher, found.id, (await createSet(teacher, await createQuestions(teacher, topic.id, 6))).id);
    const done = await doTest(student, test.id, 1);
    expect((await ok(api.get(student, '/me/wrong-questions'))).total).toBe(0); // bài chưa đóng thì chưa tính
    await ok(api.post(student, `/attempts/${done.id}/questions/${done.questions[0].versionQuestionId}/check`, { selected: ['a'] }), 404);
    await closeInPast(test.id);
    expect(await ok(api.get(student, '/me/wrong-questions'))).toMatchObject({ total: 5, groups: [{ topicId: topic.id, count: 5 }] });

    const review = await ok(api.post(student, '/me/review-attempts', { topicId: topic.id }), 201);
    const { questions } = await ok(api.get(student, `/attempts/${review.id}`));
    expect(JSON.stringify(questions)).not.toContain('isCorrect');
    const answer = (question, content) =>
        ok(api.post(student, `/attempts/${review.id}/questions/${question.versionQuestionId}/check`, { selected: [question.options.find((option) => option.content === content).key] }));
    expect(await answer(questions[0], 'Đúng rồi')).toMatchObject({ isCorrect: true });
    expect(await answer(questions[1], 'Sai một')).toMatchObject({ isCorrect: false });
    expect(await answer(questions[1], 'Đúng rồi')).toMatchObject({ isCorrect: false }); // chỉ trả lời một lần
    await ok(api.post(student, `/attempts/${review.id}/submit`));
    const after = await ok(api.get(student, '/me/wrong-questions'));
    expect(after.total).toBe(4);
    expect((await ok(api.get(student, '/attempts?kind=practice'))).items[0].kind).toBe('review');
});

it('lộ trình xếp chương 10%, 70%, chưa có kết quả, 90% và đổi ngay khi nộp bài', async () => {
    const { rows: [{ id: subjectId }] } = await pool.query("INSERT INTO subjects (name) VALUES ('Môn thử lộ trình') RETURNING id");
    const student = await createUser('student');
    const found = await ok(api.post(teacher, '/classes', { name: 'Lớp lộ trình', subjectId }), 201);
    await pool.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [found.id, student.id]);
    const names = ['Chín mươi', 'Bảy mươi', 'Chưa có', 'Mười'];
    const topics = [];
    for (const name of names) topics.push(await ok(api.post(teacher, '/topics', { subjectId, name }), 201));
    const giveAndDo = async (topic, correct) => {
        const set = await createSet(teacher, await createQuestions(teacher, topic.id, 10), { subjectId, courseTermId: null });
        const test = await giveTest(teacher, found.id, set.id);
        await doTest(student, test.id, correct);
        return test;
    };
    const tests = [await giveAndDo(topics[0], 9), await giveAndDo(topics[1], 7), await giveAndDo(topics[3], 1)];
    const path = `/me/learning-path?subjectId=${subjectId}`;
    expect((await ok(api.get(student, path))).answeredCount).toBe(0); // chưa bài nào đóng
    await ok(api.post(student, '/ai/study-suggestions', { subjectId }), 409);
    for (const test of tests) await closeInPast(test.id);
    const result = await ok(api.get(student, path));
    expect(result.topics.map((topic) => topic.name)).toEqual(['Mười', 'Bảy mươi', 'Chưa có', 'Chín mươi']);
    expect(result.weakest).toMatchObject({ name: 'Mười', wrong: 9, total: 10 });
    expect(result.topics[0].tasks.map((task) => task.type)).toEqual(['wrong_questions', 'ai_quiz']);
    const progress = await ok(api.get(student, `/me/progress?subjectId=${subjectId}&days=7`));
    expect(progress).toMatchObject({ attemptCount: 3, average: 5.67 });
    expect((await ok(api.post(student, '/ai/study-suggestions', { subjectId }))).mock).toBe(true);

    await closeInPast((await giveAndDo(topics[3], 10)).id);
    const { weakest } = await ok(api.get(student, path));
    expect(weakest).toMatchObject({ name: 'Mười', wrong: 9, total: 20 }); // tỷ lệ tính trên cả hai bài
    const stats = await ok(api.get(student, '/me/profile-stats'));
    expect(stats.attemptCount).toBe(4);
    expect(stats.last7Days).toHaveLength(7);
    expect((await ok(api.get(student, '/me/dashboard?mode=practice'))).failed).toEqual([]);
    expect((await ok(api.get(teacher, '/me/profile-stats'))).assignments.length).toBeGreaterThan(0);
});

it('AI soát câu và soát đề, lần soát thứ hai không gọi lại', async () => {
    const topic = await createTopic(teacher);
    const set = await createSet(teacher, await createQuestions(teacher, topic.id, 3));
    const first = await ok(api.post(teacher, '/ai/check-set', { setId: set.id }));
    const used = await countUsage(teacher);
    expect(await ok(api.post(teacher, '/ai/check-set', { setId: set.id }))).toEqual(first);
    expect(await countUsage(teacher)).toBe(used);
    const [question] = (await ok(api.get(teacher, '/questions'))).items;
    const { type, content, difficulty, explanation, topicId, options } = question;
    await ok(api.post(teacher, '/ai/check-question', { type, content, difficulty, explanation, topicId, options }));
});