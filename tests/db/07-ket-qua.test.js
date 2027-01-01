import ExcelJS from 'exceljs';
import { beforeAll, expect, it } from 'vitest';
import { pool } from '../../src/db.js';
import { api, closeInPast, createClass, createQuestions, createSet, createTopic, createUser, doTest, giveTest, ok } from './helpers.js';

let teacher;
let topic;
let set;
beforeAll(async () => {
    teacher = await createUser('teacher');
    topic = await createTopic(teacher);
    set = await createSet(teacher, await createQuestions(teacher, topic.id, 5));
});

const createStudents = (count) => Promise.all(Array.from({ length: count }, () => createUser('student')));

async function waitUntilReady(user, id) {
    for (let i = 0; i < 50; i++) {
        const session = await ok(api.get(user, `/ai/quiz-sessions/${id}`));
        if (session.status !== 'running') return session;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Soạn đề quá lâu');
}

it('bảng điểm có đủ sáu trạng thái, điểm trung bình không tính bài vắng (T41)', async () => {
    const [submitted, auto, late, doing, none, gone] = await createStudents(6);
    const found = await createClass(teacher, [submitted, auto, late, doing, none, gone]);
    const test = await giveTest(teacher, found.id, set.id);
    await doTest(submitted, test.id, 4);
    for (const student of [auto, late, gone]) await doTest(student, test.id, 5);
    await pool.query("UPDATE attempts SET submit_type = 'auto' WHERE assignment_id = $1 AND student_id = $2", [test.id, auto.id]);
    await pool.query("UPDATE attempts SET submit_type = 'late_sync' WHERE assignment_id = $1 AND student_id = $2", [test.id, late.id]);
    await ok(api.post(doing, '/attempts', { assignmentId: test.id }), 201);
    await ok(api.post(gone, `/classes/${found.id}/leave`), 204);

    const statusOf = async () => {
        const { results, summary } = await ok(api.get(teacher, `/assignments/${test.id}/results`));
        return { summary, of: (student) => results.find((row) => row.studentId === student.id)?.status };
    };
    const open = await statusOf();
    expect([submitted, auto, late, doing, none, gone].map(open.of)).toEqual(['submitted', 'auto', 'late_sync', 'doing', 'not_started', 'submitted']);
    expect(open.summary).toMatchObject({ submitted: 4, total: 6, highest: 10, lowest: 8, average: 9.5 });

    await closeInPast(test.id);
    expect((await statusOf()).of(none)).toBe('absent');
    const summary = await ok(api.get(teacher, `/classes/${found.id}/results`));
    expect(summary.students.find((row) => row.studentId === none.id)).toMatchObject({ average: null });
    expect(summary.students.find((row) => row.studentId === submitted.id)).toMatchObject({ average: 8 });
    const { scores } = await ok(api.get(none, `/me/classes/${found.id}`));
    expect(scores.items[0].status).toBe('absent');

    const progress = await ok(api.get(teacher, `/classes/${found.id}/progress`));
    expect(progress.find((row) => row.studentId === none.id)).toMatchObject({ testsDone: 0, testsTotal: 1, needs: ['missing_test'] });
    expect(progress.find((row) => row.studentId === submitted.id)).toMatchObject({ testsDone: 1, average: 8, needs: [] });
});

it('bài ôn tập lấy điểm cao nhất và không tính vào trung bình của lớp', async () => {
    const [student] = await createStudents(1);
    const found = await createClass(teacher, [student]);
    const practice = await giveTest(teacher, found.id, set.id, { kind: 'practice' });
    for (const count of [4, 2]) await doTest(student, practice.id, count);
    const { results } = await ok(api.get(teacher, `/assignments/${practice.id}/results`));
    expect(results[0]).toMatchObject({ score: 8, attemptCount: 2 });
    expect(await ok(api.get(teacher, `/classes/${found.id}/results`))).toMatchObject({ tests: [], students: [{ average: null }] });
});

it('sinh viên không xem được bảng điểm và không thấy điểm của bạn (T45)', async () => {
    const [a, b] = [await createUser('student'), await createUser('student', { full_name: 'Bạn Cùng Lớp' })];
    const found = await createClass(teacher, [a, b]);
    const test = await giveTest(teacher, found.id, set.id);
    await doTest(b, test.id, 5);
    for (const path of [`/assignments/${test.id}/results`, `/classes/${found.id}/results`, `/classes/${found.id}/progress`]) await ok(api.get(a, path), 403);
    expect(JSON.stringify(await ok(api.get(a, `/me/classes/${found.id}`)))).not.toContain('Bạn Cùng Lớp');
});

it('tệp Excel đúng tên và khớp điểm trên trang (T40)', async () => {
    const [student] = await createStudents(1);
    const found = await createClass(teacher, [student]);
    const test = await giveTest(teacher, found.id, set.id);
    await doTest(student, test.id, 3);
    const readFile = async (path) => {
        const res = await api.get(teacher, path).buffer().parse((stream, done) => {
            const parts = [];
            stream.on('data', (part) => parts.push(part));
            stream.on('end', () => done(null, Buffer.concat(parts)));
        });
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(res.body);
        return { name: decodeURIComponent(res.headers['content-disposition']), rows: workbook.worksheets[0].getSheetValues() };
    };
    const file = await readFile(`/assignments/${test.id}/export?fileName=${encodeURIComponent('Điểm 15/1: CNPM')}`);
    expect(file.name).toContain('Điểm 15 1 CNPM.xlsx');
    expect(file.rows.at(-1)[4]).toBe(6);
    expect((await readFile(`/classes/${found.id}/results/export`)).rows.at(-1).at(-1)).toBe(6);
});

it('nhắc hai lần trong 24 giờ chỉ có một thông báo', async () => {
    const [student] = await createStudents(1);
    const found = await createClass(teacher, [student]);
    const test = await giveTest(teacher, found.id, set.id);
    expect(await ok(api.post(teacher, `/assignments/${test.id}/remind`))).toEqual({ reminded: [student.id] });
    expect(await ok(api.post(teacher, `/assignments/${test.id}/remind`))).toEqual({ reminded: [] });
    expect(await ok(api.post(teacher, `/classes/${found.id}/remind`, { studentIds: [student.id] }))).toEqual({ reminded: [student.id] });
    expect((await ok(api.get(teacher, `/classes/${found.id}/progress`)))[0].isReminded).toBe(true);
    const { items } = await ok(api.get(student, '/notifications'));
    expect(items.filter((item) => item.title.includes('nhắc'))).toHaveLength(2);
});

it('AI nhận xét lớp cần 5 bài nộp; đề ôn bù chỉ gồm câu đã duyệt (T42, T43)', async () => {
    const students = await createStudents(5);
    const found = await createClass(teacher, students);
    const test = await giveTest(teacher, found.id, set.id);
    for (const student of students.slice(0, 4)) await doTest(student, test.id, 1);
    const usage = async () => (await pool.query('SELECT COUNT(*) AS n FROM ai_usage WHERE user_id = $1', [teacher.id])).rows[0].n;
    const before = await usage();
    await ok(api.post(teacher, `/assignments/${test.id}/ai-review`), 409);
    expect(await usage()).toBe(before);
    await doTest(students[4], test.id, 2);
    const result = await ok(api.post(teacher, `/assignments/${test.id}/ai-review`));
    expect(result).toMatchObject({ mock: true, submittedCount: 5, reviewedCount: 5 });
    expect(result.stats.lowScores).toHaveLength(5);
    expect((await ok(api.get(teacher, `/assignments/${test.id}/ai-review`))).review).toEqual(result.review);
    const stats = await ok(api.get(teacher, `/assignments/${test.id}/stats`));
    expect(stats.distribution.reduce((sum, range) => sum + range.count, 0)).toBe(5);

    // Ngân hàng có 2 câu chưa dùng, AI soạn thêm 6 câu.
    await createQuestions(teacher, topic.id, 2);
    const started = await ok(api.post(teacher, '/ai/makeup-sessions', { assignmentId: test.id, topicIds: [topic.id], questionCount: 8 }), 202);
    const session = await waitUntilReady(teacher, started.id);
    expect(session.questions).toHaveLength(8);
    expect(session.questions.filter((question) => question.questionId)).toHaveLength(2);
    await ok(api.post(teacher, `/ai/quiz-sessions/${session.id}/save`), 409); // chưa duyệt câu nào
    for (const { id } of session.questions.slice(0, 6)) await ok(api.patch(teacher, `/ai/quiz-sessions/${session.id}/questions/${id}`, { isApproved: true }));
    const changed = await ok(api.post(teacher, `/ai/quiz-sessions/${session.id}/messages`, { content: 'đổi câu 8' }), 202);
    const after = await waitUntilReady(teacher, changed.id);
    expect(after.questions[7].content).not.toBe(session.questions[7].content);
    expect(after.questions[0].content).toBe(session.questions[0].content);

    const { setId } = await ok(api.post(teacher, `/ai/quiz-sessions/${session.id}/save`), 201);
    expect(await ok(api.post(teacher, `/ai/quiz-sessions/${session.id}/save`), 201)).toEqual({ setId });
    expect((await ok(api.get(teacher, `/sets/${setId}`))).questions).toHaveLength(6);
    const makeup = await giveTest(teacher, found.id, setId, { kind: 'practice' });
    for (let i = 0; i < 2; i++) {
        const { id } = await ok(api.post(students[0], '/attempts', { assignmentId: makeup.id }), 201);
        await ok(api.post(students[0], `/attempts/${id}/submit`));
    }
});

it('ngân hàng đủ câu thì không gọi AI', async () => {
    const students = await createStudents(5);
    const found = await createClass(teacher, students);
    const mine = await createTopic(teacher);
    const test = await giveTest(teacher, found.id, (await createSet(teacher, await createQuestions(teacher, mine.id, 2))).id);
    for (const student of students) await doTest(student, test.id, 1);
    const spare = await createQuestions(teacher, mine.id, 4);
    const result = await ok(api.post(teacher, '/ai/makeup-sessions', { assignmentId: test.id, topicIds: [mine.id], questionCount: 3 }), 202);
    expect(result.status).toBe('ready');
    const { questions } = await ok(api.get(teacher, `/ai/quiz-sessions/${result.id}`));
    expect(questions.every((question) => spare.includes(question.questionId))).toBe(true);
});