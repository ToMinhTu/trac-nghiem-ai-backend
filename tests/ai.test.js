import { expect, it } from 'vitest';
import { suggestStudy } from '../src/services/aiAdvice.js';
import { generateByTopics, generateFromText } from '../src/services/aiQuestions.js';
import { checkSet, reviewClass } from '../src/services/aiReview.js';
import { generateFromWeb } from '../src/services/webQuiz.js';

// Kiểm tra cách backend xử lý câu trả lời của AI. Dùng AI giả, không gọi Gemini.

const OPTIONS = ['A1', 'B1', 'C1', 'D1'].map((content, index) => ({ content, isCorrect: index === 0 }));
const createQuestion = (content, changes) => ({
    type: 'single',
    content,
    options: OPTIONS,
    difficulty: 'easy',
    topic: 'Kiểm thử',
    explanation: 'Vì A1 đúng.',
    sourceQuote: 'Kiểm thử hộp đen là kỹ thuật',
    ...changes,
});

// Mỗi lần gọi trả một câu trả lời, hết thì lặp lại câu cuối. Error thì ném ra, chuỗi thì gửi nguyên văn.
function fakeAI(...answers) {
    const call = async (prompt) => {
        const answer = answers[Math.min(call.prompts.length, answers.length - 1)];
        call.prompts.push(prompt);
        if (answer instanceof Error) throw answer;
        return { text: typeof answer === 'string' ? answer : JSON.stringify(answer), inputTokens: 10, outputTokens: 5 };
    };
    call.prompts = [];
    return call;
}

const request = {
    text: 'Kiểm thử hộp đen là kỹ thuật kiểm thử không xem mã nguồn.',
    count: 10,
    types: ['single'],
    difficulty: 'easy',
};
const generate = (call) => generateFromText(request, { mock: false, call });

it('8 câu đúng, 1 câu có hai đáp án, 1 câu trùng: giữ 8, thiếu 2', async () => {
    const good = Array.from({ length: 8 }, (_, index) => createQuestion(`Câu hỏi ${index} là gì?`));
    const bad = createQuestion('Câu sai là gì?', { options: OPTIONS.map((option, index) => ({ ...option, isCorrect: index < 2 })) });
    const { data } = await generate(fakeAI({ questions: [...good, bad, good[0]] }));
    expect(data.questions).toHaveLength(8);
    expect(data.missing).toBe(2);
});

it('trích dẫn không có trong tài liệu thì sourceFound là false', async () => {
    const fake = createQuestion('Câu hai là gì?', { sourceQuote: 'Câu này không có trong tài liệu' });
    const { data } = await generate(fakeAI({ questions: [createQuestion('Câu một là gì?'), fake] }));
    expect(data.questions.map((question) => question.sourceFound)).toEqual([true, false]);
});

it('sai khuôn mẫu một lần thì gọi lại, hai lần thì 502', async () => {
    const call = fakeAI('không phải JSON', { questions: [createQuestion('Câu một là gì?')] });
    expect(await generate(call)).toMatchObject({ inputTokens: 20, outputTokens: 10 });
    expect(call.prompts).toHaveLength(2);
    await expect(generate(fakeAI('không phải JSON'))).rejects.toMatchObject({ status: 502 });
});

it.each([[429, 503], [402, 503], [500, 502]])('Gemini báo lỗi %i thì trả %i', async (status, expected) => {
    await expect(generate(fakeAI(Object.assign(new Error('lỗi giả'), { status })))).rejects.toMatchObject({ status: expected });
});

it('soát đề: bỏ nhận xét về câu không có, bỏ bản sửa sai quy tắc', async () => {
    const questions = [1, 2, 3].map((position) => ({
        versionQuestionId: 100 + position,
        position,
        snapshot: { type: 'single', content: `Câu ${position}`, options: OPTIONS },
    }));
    const issue = { type: 'ambiguous', duplicateOf: null, reason: 'Lý do', suggestion: 'Gợi ý', fixed: null };
    const wrongFix = { type: 'single', content: 'Câu mới?', options: OPTIONS.map((option) => ({ ...option, isCorrect: false })), explanation: '' };
    const call = fakeAI({
        issues: [
            { ...issue, position: 99 },
            { ...issue, position: 2, type: 'duplicate', duplicateOf: 1 },
            { ...issue, position: 3, fixed: wrongFix },
        ],
    });
    const { data } = await checkSet(questions, { mock: false, call });
    expect(data.issues.map(({ versionQuestionId, fixed }) => [versionQuestionId, fixed])).toEqual([[102, null], [103, null]]);
});

const review = (topicName, comment) => {
    const stats = {
        topics: [{ topicId: 1, name: topicName, percent: 42 }],
        questions: [{ versionQuestionId: 201, position: 7, percent: 35, content: 'Nội dung câu', topicName }],
    };
    const answer = { comment, weakTopics: [topicName, 'Chương bịa'], strongTopics: [], reteachPositions: [7, 50] };
    return reviewClass(stats, { mock: false, call: fakeAI(answer) });
};

it('nhận xét lớp: bỏ chương và câu không có thật, số bịa thì 502', async () => {
    const { data } = await review('Kiểm thử', 'Chương Kiểm thử chỉ đúng 42%, nên giảng lại câu 7.');
    expect(data).toMatchObject({ weakTopics: ['Kiểm thử'], reteach: [201] });
    await expect(review('Kiểm thử', 'Có 28 bạn còn yếu.')).rejects.toMatchObject({ status: 502 });
});

it('nhận xét lớp: số trong tên chương không bị coi là số bịa', async () => {
    const { data } = await review('Chương 2: Kiểm thử', 'Lớp yếu nhất ở Chương 2: Kiểm thử, đúng 42%.');
    expect(data.weakTopics).toEqual(['Chương 2: Kiểm thử']);
});

it('gợi ý ôn tập: bỏ chương AI tự nghĩ ra', async () => {
    const topics = [{ topicId: 1, name: 'Kiểm thử', correct: 1, total: 10, percent: 10 }];
    const call = fakeAI({ advice: 'Ôn Kiểm thử trước.', topics: ['Chương bịa', 'Kiểm thử'] });
    const { data } = await suggestStudy({ subjectName: 'Công nghệ phần mềm', topics }, { mock: false, call });
    expect(data.topics).toEqual([{ topicId: 1, name: 'Kiểm thử' }]);
});

it('đề ôn bù: bỏ câu cũ và câu ngoài chương đã chọn', async () => {
    const questions = [createQuestion('Câu cũ là gì?'), createQuestion('Câu mới là gì?'), createQuestion('Câu lạ là gì?', { topic: 'Khác' })];
    const { data } = await generateByTopics(
        { subjectName: 'Công nghệ phần mềm', topics: ['Kiểm thử'], count: 3, usedContents: ['Câu cũ là gì?'] },
        { mock: false, call: fakeAI({ questions }) }
    );
    expect(data.questions.map((question) => question.content)).toEqual(['Câu mới là gì?']);
    expect(data.missing).toBe(2);
});

it('tìm trên mạng: chỉ nhận nguồn Google trả về (T29), không có nguồn thì 502', async () => {
    const web = { subjectName: 'Công nghệ phần mềm', majorName: 'Công nghệ thông tin', topic: null, count: 2, difficulty: 'easy' };
    const search = (chunks) => async () => ({ text: 'Tóm tắt', candidates: [{ groundingMetadata: { groundingChunks: chunks } }] });
    const toWebQuestion = (content, source) => ({ ...createQuestion(content), source });
    const call = fakeAI({ questions: [toWebQuestion('Câu một là gì?', 1), toWebQuestion('Câu hai là gì?', 9)] });
    const page = { web: { uri: 'https://example.com/bai-giang', title: 'Bài giảng' } };
    const { data } = await generateFromWeb(web, { mock: false, call, search: search([page]) });
    expect(data.questions.map((question) => question.source)).toEqual([0, null]);
    await expect(generateFromWeb(web, { mock: false, call, search: search([]) })).rejects.toMatchObject({ status: 502 });
});