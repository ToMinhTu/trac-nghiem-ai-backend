// Gọi Gemini thật bằng GEMINI_API_KEY trong .env, không cần CSDL và không phụ thuộc AI_MOCK.
//   npm run ai:check  soạn 5 câu rồi in ra màn hình
//   npm run ai:eval   soạn 30 câu từ 3 tài liệu rồi ghi bảng chấm điểm vào ai-eval/ket-qua
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { config } from '../src/config.js';
import { generateFromText } from '../src/services/aiQuestions.js';

const documentsDir = new URL('../ai-eval/tai-lieu/', import.meta.url);
const resultsDir = new URL('../ai-eval/ket-qua/', import.meta.url);
const names = (await readdir(documentsDir)).filter((name) => name.endsWith('.txt')).sort();

async function generate(name, count, difficulty) {
    const text = await readFile(new URL(name, documentsDir), 'utf8');
    const { data } = await generateFromText({ text, count, types: ['single', 'true_false'], difficulty }, { mock: false });
    return data.questions;
}

const formatQuestion = (question, number) =>
    [
        `### Câu ${number}. ${question.content}`,
        '',
        ...question.options.map((option) => `- ${option.content}${option.isCorrect ? ' **(đáp án)**' : ''}`),
        '',
        `Lời giải: ${question.explanation}`,
    ].join('\n');

async function check() {
    const questions = await generate(names[0], 5, 'easy');
    console.log(questions.map((question, index) => formatQuestion(question, index + 1)).join('\n\n'));
    console.log(`\nĐẠT: đã gọi được ${config.ai.model}.`);
}

async function evaluate() {
    const all = [];
    for (const name of names) {
        console.log(`Đang soạn 10 câu từ ${name}...`);
        all.push(...(await generate(name, 10, 'medium')));
    }
    const rows = all.map((question, index) => `| ${index + 1} | ${question.sourceFound ? 'Đạt' : 'Không'} | | | | |`);
    const content = `# Đánh giá câu hỏi AI

- Mô hình: ${config.ai.model}
- Thay đổi trong prompt so với lần trước:

Cột "Trích dẫn" do máy kiểm tra. Các cột trống do người chấm ghi Đạt hoặc Không.

| Câu | Trích dẫn | Đáp án đúng | Không trùng ý | Đúng độ khó | Ghi chú |
| --- | --- | --- | --- | --- | --- |
${rows.join('\n')}

${all.map((question, index) => formatQuestion(question, index + 1)).join('\n\n')}
`;
    await mkdir(resultsDir, { recursive: true });
    const fileName = `${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}.md`;
    await writeFile(new URL(fileName, resultsDir), content);
    console.log(`Đã ghi ${all.length} câu vào ai-eval/ket-qua/${fileName}`);
}

try {
    await (process.argv[2] === 'full' ? evaluate() : check());
} catch (err) {
    console.error(`KHÔNG ĐẠT: ${err.message}`);
    process.exitCode = 1;
}