import { beforeAll, expect, it } from 'vitest';
import { pool } from '../../src/db.js';
import { runJobs } from '../../src/services/backgroundJobs.js';
import { sendDueEmails } from '../../src/services/emailSender.js';
import { api, closeInPast, createClass, createQuestions, createSet, createTopic, createUser, doTest, giveTest, hours, ok } from './helpers.js';

let teacher;
let student;
let found;
let set;

beforeAll(async () => {
    teacher = await createUser('teacher');
    student = await createUser('student');
    found = await createClass(teacher, [student]);
    const topic = await createTopic(teacher);
    set = await createSet(teacher, await createQuestions(teacher, topic.id, 3));
});

const start = async (user, assignmentId) => (await ok(api.post(user, '/attempts', { assignmentId }), 201)).id;
const expire = (id, minutesAgo) =>
    pool.query(`UPDATE attempts SET started_at = NOW() - INTERVAL '2 hours', expires_at = NOW() - make_interval(mins => $1) WHERE id = $2`, [minutesAgo, id]);

it('bài kiểm tra chỉ làm một lần, bài ôn tập làm nhiều lần (T1, T2)', async () => {
    const test = await giveTest(teacher, found.id, set.id);
    await doTest(student, test.id, 3);
    await ok(api.post(student, '/attempts', { assignmentId: test.id }), 409);
    const practice = await giveTest(teacher, found.id, set.id, { kind: 'practice' });
    const first = await doTest(student, practice.id, 1);
    const second = await doTest(student, practice.id, 3);
    expect(second.id).not.toBe(first.id);
    expect((await ok(api.get(student, `/assignments/${practice.id}`))).attempts).toHaveLength(2);
});

it('bấm bắt đầu 6 lần cùng lúc chỉ có một lượt (T3)', async () => {
    const test = await giveTest(teacher, found.id, set.id);
    const results = await Promise.all(Array.from({ length: 6 }, () => api.post(student, '/attempts', { assignmentId: test.id })));
    expect(new Set(results.map((res) => res.body.id)).size).toBe(1);
    expect(results.filter((res) => res.status === 201)).toHaveLength(1);
});

it('hết giờ thì tác vụ nền tự nộp (T4)', async () => {
    const test = await giveTest(teacher, found.id, set.id);
    const id = await start(student, test.id);
    await expire(id, 1);
    await runJobs();
    const { rows: [attempt] } = await pool.query('SELECT score, submit_type AS "submitType" FROM attempts WHERE id = $1', [id]);
    expect(attempt).toEqual({ score: 0, submitType: 'auto' });
});

it('đáp án không lộ khi đang làm và trước khi bài đóng (T7)', async () => {
    const student = await createUser('student'); // bạn này không có bài nào khác đang làm, nên dùng được AI
    const found = await createClass(teacher, [student]);
    const test = await giveTest(teacher, found.id, set.id);
    const id = await start(student, test.id);
    const doing = await ok(api.get(student, `/attempts/${id}`));
    for (const word of ['isCorrect', '"correct"', 'explanation', 'bí mật']) expect(JSON.stringify(doing)).not.toContain(word);
    expect(doing.remainingSeconds).toBeGreaterThan(29 * 60);
    await ok(api.post(student, `/attempts/${id}/submit`));
    const submitted = await ok(api.get(student, `/attempts/${id}`));
    expect(submitted).toMatchObject({ submitted: true, score: 0, answersVisible: false });
    expect(JSON.stringify(submitted)).not.toContain('bí mật');
    await ok(api.post(student, `/attempts/${id}/questions/${doing.questions[0].versionQuestionId}/explain`), 409);
    await closeInPast(test.id);
    const visible = await ok(api.get(student, `/attempts/${id}`));
    expect(visible.questions[0]).toMatchObject({ isCorrect: false, explanation: 'Lời giải bí mật' });
    const { explanation } = await ok(api.post(student, `/attempts/${id}/questions/${doing.questions[0].versionQuestionId}/explain`));
    expect(explanation).toBeTruthy();
});

it('người khác không mở được bài làm (T8)', async () => {
    const test = await giveTest(teacher, found.id, set.id);
    const { id } = await doTest(student, test.id, 2);
    await ok(api.get(await createUser('student'), `/attempts/${id}`), 404);
    await ok(api.get(await createUser('teacher'), `/attempts/${id}`), 404);
    expect((await ok(api.get(teacher, `/attempts/${id}`))).score).toBe(6.67);
});

it('câu nhiều đáp án phải chọn đủ (T5), khóa lạ bị từ chối', async () => {
    const topic = await createTopic(teacher);
    const options = ['A', 'B', 'C'].map((content, index) => ({ content, isCorrect: index < 2 }));
    const ids = [...(await createQuestions(teacher, topic.id, 1, { type: 'multiple', options })), ...(await createQuestions(teacher, topic.id, 1))];
    const test = await giveTest(teacher, found.id, (await createSet(teacher, ids)).id);
    const id = await start(student, test.id);
    const { questions: [multiple, single] } = await ok(api.get(student, `/attempts/${id}`));
    const answer = (question, selected, status) => ok(api.put(student, `/attempts/${id}/answers`, { versionQuestionId: question.versionQuestionId, selected }), status);
    await answer(multiple, ['a']);
    await answer(multiple, ['f'], 400);
    await answer(single, ['a', 'b'], 400);
    expect(await ok(api.post(student, `/attempts/${id}/submit`))).toEqual({ score: 0 });
    await answer(multiple, ['a', 'b'], 409); // đã nộp
});

it('gửi bù trong 10 phút thì chấm lại, chỉ một lần (T38)', async () => {
    const prepare = async (minutesAgo) => {
        const test = await giveTest(teacher, found.id, set.id);
        const id = await start(student, test.id);
        const { questions } = await ok(api.get(student, `/attempts/${id}`));
        await expire(id, minutesAgo);
        return { id, answers: questions.map((question) => ({ versionQuestionId: question.versionQuestionId, selected: [question.options.find((option) => option.content === 'Đúng rồi').key] })) };
    };
    const early = await prepare(5);
    expect(await ok(api.post(student, `/attempts/${early.id}/late-answers`, { answers: early.answers }))).toEqual({ submitType: 'late_sync', score: 10 });
    await ok(api.post(student, `/attempts/${early.id}/late-answers`, { answers: early.answers }), 409);
    const late = await prepare(15);
    await ok(api.post(student, `/attempts/${late.id}/late-answers`, { answers: late.answers }), 409);
    const manual = await prepare(-5);
    await ok(api.post(student, `/attempts/${manual.id}/submit`));
    await ok(api.post(student, `/attempts/${manual.id}/late-answers`, { answers: manual.answers }), 409);
});

it('thứ tự câu và lựa chọn giữ nguyên khi tải lại (T39)', async () => {
    const test = await giveTest(teacher, found.id, set.id, { shuffleQuestions: true, shuffleOptions: true });
    const id = await start(student, test.id);
    const load = async () => (await ok(api.get(student, `/attempts/${id}`))).questions.map((question) => [question.versionQuestionId, question.options.map((option) => option.key)]);
    expect(await load()).toEqual(await load());
});

it('gia hạn không vượt thời gian làm; đóng ngay thì chấm mọi lượt', async () => {
    const test = await giveTest(teacher, found.id, set.id, { opensAt: hours(-1), closesAt: hours(0.25), durationMinutes: 30 });
    const id = await start(student, test.id);
    const left = async () => (await ok(api.get(student, `/attempts/${id}`))).remainingSeconds;
    expect(await left()).toBeLessThanOrEqual(15 * 60);
    await ok(api.patch(teacher, `/assignments/${test.id}`, { closesAt: hours(5) }));
    expect(await left()).toBeGreaterThan(29 * 60);
    expect(await left()).toBeLessThanOrEqual(30 * 60);
    await ok(api.patch(teacher, `/assignments/${test.id}`, { durationMinutes: 60 }), 409); // đã có người làm
    expect((await ok(api.post(teacher, `/assignments/${test.id}/close`))).status).toBe('closed');
    expect((await ok(api.get(student, `/attempts/${id}`))).submitted).toBe(true);
});

it('gửi thư: đúng số thư, không gửi trùng, lỗi 3 lần thì dừng, lỗi dịch vụ thì chờ', async () => {
    const other = await createUser('student');
    const group = await createClass(teacher, [student, other]);
    await pool.query("UPDATE assignment_emails SET status = 'skipped' WHERE status = 'pending'"); // bỏ thư của các kiểm thử trước
    const test = await giveTest(teacher, group.id, set.id, { opensAt: hours(2), closesAt: hours(4) });
    const sent = [];
    const send = async (mail) => sent.push(mail.to);
    await sendDueEmails(async () => {
        throw Object.assign(new Error('mất mạng'), { code: 'ESOCKET' });
    });
    await ok(api.post(other, `/classes/${group.id}/leave`), 204);
    await sendDueEmails(send);
    await sendDueEmails(send);
    expect(sent).toEqual([student.email]);
    const emails = await ok(api.get(teacher, `/assignments/${test.id}/emails`));
    expect(emails.map((row) => row.status).sort()).toEqual(['sent', 'skipped']);

    await pool.query("UPDATE assignment_emails SET status = 'pending', send_at = NOW() WHERE assignment_id = $1 AND student_id = $2", [test.id, student.id]);
    for (let i = 0; i < 3; i++) {
        await sendDueEmails(async () => {
            throw new Error('địa chỉ sai');
        });
        await pool.query("UPDATE assignment_emails SET send_at = NOW() WHERE assignment_id = $1", [test.id]);
    }
    const failed = (await ok(api.get(teacher, `/assignments/${test.id}/emails`))).find((row) => row.studentId === student.id);
    expect(failed).toMatchObject({ status: 'failed', error: 'địa chỉ sai' });
    expect(await ok(api.post(teacher, `/assignments/${test.id}/emails/resend`, { all: true }))).toEqual({ queued: 1 });
});

it('lịch sử làm bài lọc được theo loại và lớp', async () => {
    const all = await ok(api.get(student, '/attempts'));
    expect(all.total).toBeGreaterThan(3);
    const practice = await ok(api.get(student, `/attempts?kind=practice&classId=${found.id}`));
    expect(practice.items.every((row) => row.kind === 'practice')).toBe(true);
    expect((await ok(api.get(student, '/attempts?classId=none'))).total).toBe(0);
});

it('chỉ chạy tác vụ nền khi có đúng khóa', async () => {
    await ok(api.post(null, '/jobs/run'), 404);
    await ok(api.post(null, '/jobs/run').set('x-jobs-key', 'sai'), 404);
    await ok(api.post(null, '/jobs/run').set('x-jobs-key', 'khoa-khi-test'), 202);
});