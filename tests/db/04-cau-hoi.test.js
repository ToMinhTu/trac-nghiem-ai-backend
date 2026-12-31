import ExcelJS from 'exceljs';
import { expect, it } from 'vitest';
import { pool } from '../../src/db.js';
import { api, createQuestions, createTopic, createUser, findTerm, makeQuestion, ok, unique } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

it('kiểm tra quy định của ba loại câu', async () => {
    const teacher = await createUser('teacher');
    const topic = await createTopic(teacher);
    const save = (changes) => api.post(teacher, '/questions', { questions: [makeQuestion(topic.id, changes)] });
    const options = (flags) => flags.map((isCorrect, index) => ({ content: `Lựa chọn ${index}`, isCorrect }));
    await ok(save({ options: options([true, true, false]) }), 400);
    await ok(save({ type: 'multiple', options: options([true, false, false]) }), 400);
    await ok(save({ type: 'true_false', options: options([true, false, false]) }), 400);
    await ok(save({ type: 'multiple', options: options([true, true, false]) }), 201);
    await ok(save({ topicId: 999_999 }), 400);
    await ok(save({ imagePath: 'https://trang-la.vn/a.png' }), 400);
});

it('câu trùng nội dung thì báo, đồng ý mới lưu; một câu sai thì không lưu câu nào', async () => {
    const teacher = await createUser('teacher');
    const topic = await createTopic(teacher);
    const question = makeQuestion(topic.id);
    await ok(api.post(teacher, '/questions', { questions: [question] }), 201);
    const copy = { ...question, content: `  ${question.content.toUpperCase()} ` };
    const res = await api.post(teacher, '/questions', { questions: [copy] });
    expect(res.status).toBe(409);
    expect(res.body.duplicates).toHaveLength(1);
    await ok(api.post(teacher, '/questions', { questions: [copy], allowDuplicates: true }), 201);
    await ok(api.post(teacher, '/questions', { questions: [makeQuestion(topic.id), makeQuestion(999_999)] }), 400);
    expect((await ok(api.get(teacher, '/questions'))).total).toBe(2);
});

it('lọc, phân trang, sửa, xóa; không thấy câu của người khác', async () => {
    const [teacher, other] = [await createUser('teacher'), await createUser('teacher')];
    const topic = await createTopic(teacher);
    const ids = await createQuestions(teacher, topic.id, 25);
    await createQuestions(teacher, topic.id, 2, { difficulty: 'hard' });
    const page2 = await ok(api.get(teacher, `/questions?topicId=${topic.id}&difficulty=easy&page=2`));
    expect(page2).toMatchObject({ total: 25, pageSize: 20 });
    expect(page2.items).toHaveLength(5);
    expect(page2.items[0].options[0]).toEqual({ content: 'Đúng rồi', isCorrect: true });
    expect((await ok(api.get(other, '/questions'))).total).toBe(0);

    const changed = makeQuestion(topic.id, { content: '100% đúng' });
    await ok(api.put(other, `/questions/${ids[0]}`, changed), 404);
    await ok(api.put(teacher, `/questions/${ids[0]}`, changed));
    expect((await ok(api.get(teacher, `/questions?keyword=${encodeURIComponent('100% Đ')}`))).items[0].id).toBe(ids[0]);
    expect((await ok(api.post(other, '/questions/delete', { ids }))).deleted).toBe(0);
    expect((await ok(api.post(teacher, '/questions/delete', { ids }))).deleted).toBe(25);
});

it('ảnh chỉ nhận JPG, PNG theo nội dung tệp', async () => {
    const teacher = await createUser('teacher');
    const upload = (data) => api.post(teacher, '/questions/images').set('Content-Type', 'image/png').send(data);
    await ok(upload(Buffer.from('<svg></svg>')), 400);
    const { imagePath } = await ok(upload(PNG), 201);
    const res = await api.get(null, imagePath.replace('/api', ''));
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.body.equals(PNG)).toBe(true);
    await ok(api.post(teacher, '/questions/images').set('Content-Type', 'image/png').send(Buffer.alloc(2.5 * 1024 * 1024)), 413);
});

const download = (user, path) => api.get(user, path).buffer().parse((res, done) => {
    const parts = [];
    res.on('data', (part) => parts.push(part));
    res.on('end', () => done(null, Buffer.concat(parts)));
});

it('xuất rồi nhập lại Excel giữ đúng nội dung; một dòng lỗi thì không lưu dòng nào (T9)', async () => {
    const [teacher, other] = [await createUser('teacher'), await createUser('teacher')];
    const topic = await createTopic(teacher);
    await createQuestions(teacher, topic.id, 2, { type: 'multiple', options: ['=1+1', 'B', 'C'].map((content, i) => ({ content, isCorrect: i < 2 })) });
    const file = (await download(teacher, '/questions/export')).body;
    const send = (user, path, data) => api.post(user, path).set('Content-Type', 'application/octet-stream').send(data);

    expect(await ok(send(other, '/questions/import/preview', file))).toMatchObject({ errorCount: 0, duplicateCount: 0 });
    await ok(send(other, '/questions/import', file), 201);
    const [copied] = (await ok(api.get(other, '/questions'))).items;
    expect(copied).toMatchObject({ type: 'multiple', source: 'import', topicName: topic.name });
    expect(copied.options.map((option) => option.content)).toEqual(['=1+1', 'B', 'C']);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(file);
    const sheet = workbook.worksheets[0];
    sheet.getRow(3).getCell(2).value = '';
    sheet.getRow(2).getCell(2).value = unique('Câu mới ');
    const broken = Buffer.from(await workbook.xlsx.writeBuffer());
    expect((await ok(send(other, '/questions/import/preview', broken))).errorCount).toBe(1);
    const res = await send(other, '/questions/import', broken);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await ok(api.get(other, '/questions'))).total).toBe(2);
    await ok(send(other, '/questions/import', Buffer.from('không phải Excel')), 400);
    await ok(download(teacher, '/questions/template'));
});

it('AI giả sinh đúng số câu, tính lượt và chặn khi hết lượt', async () => {
    const teacher = await createUser('teacher');
    const { subjectId } = await findTerm();
    const text = 'Kiểm thử phần mềm giúp phát hiện lỗi. '.repeat(10);
    const generate = (changes) =>
        api.post(teacher, '/ai/generate-questions', { text, subjectId, count: 5, difficulty: 'easy', ...changes });
    await ok(generate({ count: 50 }), 400);
    const result = await ok(generate());
    expect(result).toMatchObject({ mock: true, missing: 0 });
    expect(result.questions).toHaveLength(5);
    const [question] = result.questions;
    const next = await ok(api.post(teacher, '/ai/regenerate-question', { text, question, avoid: [] }));
    expect(next.question.content).not.toBe(question.content);
    const { rows } = await pool.query('SELECT status FROM ai_usage WHERE user_id = $1', [teacher.id]);
    expect(rows.map((row) => row.status)).toEqual(['ok', 'ok']);

    await pool.query("INSERT INTO ai_usage (user_id, feature, model, status) SELECT $1, 'generate', 'x', 'ok' FROM generate_series(1, 48)", [teacher.id]);
    await ok(generate(), 429);
    await ok(api.post(await createUser('student'), '/ai/generate-questions', {}), 403);
});

// Tệp PDF nhỏ nhất có chữ.
function makePdf(text) {
    const stream = `BT /F1 12 Tf 20 100 Td (${text}) Tj ET`;
    return Buffer.from(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 2000 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length ${stream.length}>>stream
${stream}
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF`);
}

it('đọc chữ trong tệp PDF, từ chối tệp khác', async () => {
    const teacher = await createUser('teacher');
    const upload = (name, content) =>
        api.post(teacher, `/documents?fileName=${encodeURIComponent(name)}`).set('Content-Type', 'application/octet-stream').send(content);
    const found = await ok(upload('Bài 1.pdf', makePdf('Software testing finds defects. '.repeat(10))), 201);
    expect(found.fileName).toBe('Bài 1.pdf');
    expect(found.text).toContain('Software testing');
    await ok(upload('a.pdf', Buffer.from('không phải PDF')), 400);
});