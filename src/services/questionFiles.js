import ExcelJS from 'exceljs';
import { pool, withTransaction } from '../db.js';
import { HttpError } from '../middleware/errors.js';
import { namedQuestionSchema, toCompareKey } from './questionInput.js';
import { findOrCreateTopic, insertQuestion, loadCompareKeys } from './questions.js';

const HEADERS = [
    'Loại', 'Nội dung', 'Lựa chọn 1', 'Lựa chọn 2', 'Lựa chọn 3', 'Lựa chọn 4', 'Lựa chọn 5', 'Lựa chọn 6',
    'Đáp án đúng', 'Môn', 'Chủ đề', 'Độ khó', 'Lời giải',
];
const TYPES = { single: 'Một đáp án', multiple: 'Nhiều đáp án', true_false: 'Đúng/sai' };
const LEVELS = { easy: 'Dễ', medium: 'Trung bình', hard: 'Khó' };
const MAX_ROWS = 500;

const toCode = (names, text) =>
    Object.keys(names).find((key) => names[key].toLowerCase() === text.normalize('NFC').toLowerCase());

// Tệp mẫu và tệp xuất dùng chung hàm này, nên tệp vừa xuất nhập lại được ngay (C5).
export async function buildQuestionFile(questions) {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Câu hỏi');
    sheet.addRow(HEADERS).font = { bold: true };
    for (const question of questions) {
        const contents = question.options.map((option) => option.content);
        const correct = question.options.flatMap((option, index) => (option.isCorrect ? [index + 1] : []));
        sheet.addRow([
            TYPES[question.type],
            question.content,
            ...Array.from({ length: 6 }, (_, index) => contents[index] ?? null),
            correct.join(','),
            question.subjectName,
            question.topicName,
            LEVELS[question.difficulty],
            question.explanation,
        ]);
    }
    sheet.columns.forEach((column, index) => {
        column.width = index === 1 || index === 12 ? 50 : 18;
        column.numFmt = '@'; // định dạng chữ, để Excel không hiểu "1,3" là số và không chạy ô bắt đầu bằng "="
    });
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    return Buffer.from(await workbook.xlsx.writeBuffer());
}

export const TEMPLATE_QUESTIONS = [
    {
        type: 'multiple',
        content: 'Những mức nào thuộc kiểm thử phần mềm?',
        options: [
            { content: 'Kiểm thử đơn vị', isCorrect: true },
            { content: 'Kiểm thử tích hợp', isCorrect: true },
            { content: 'Biên dịch mã nguồn', isCorrect: false },
        ],
        subjectName: 'Công nghệ phần mềm',
        topicName: 'Kiểm thử',
        difficulty: 'easy',
        explanation: 'Biên dịch không phải là một mức kiểm thử.',
    },
];

// Ô có thể chứa chữ, số, công thức hoặc chữ nhiều định dạng. Luôn đổi thành chữ.
const readCell = (row, column) => String(row.getCell(column).text ?? '').normalize('NFC').trim();

async function readRows(buffer) {
    const workbook = new ExcelJS.Workbook();
    try {
        await workbook.xlsx.load(buffer);
    } catch {
        throw new HttpError(400, 'Không đọc được tệp. Hãy dùng tệp .xlsx theo mẫu');
    }
    const sheet = workbook.worksheets[0];
    if (!sheet || HEADERS.some((header, index) => readCell(sheet.getRow(1), index + 1) !== header)) {
        throw new HttpError(400, 'Tệp không đúng mẫu. Hãy tải lại tệp mẫu');
    }
    const rows = [];
    sheet.eachRow((row, number) => {
        const cells = HEADERS.map((_, index) => readCell(row, index + 1));
        if (number > 1 && cells.some(Boolean)) rows.push({ rowNumber: number, cells });
    });
    if (rows.length === 0) throw new HttpError(400, 'Tệp chưa có câu hỏi nào');
    if (rows.length > MAX_ROWS) throw new HttpError(400, `Tệp có ${rows.length} dòng, tối đa ${MAX_ROWS} dòng`);
    return rows;
}

function toQuestion(cells) {
    const contents = cells.slice(2, 8);
    const lastUsed = contents.findLastIndex(Boolean);
    const correct = cells[8].split(/[,;\s]+/).filter(Boolean).map(Number);
    const errors = [];
    const type = toCode(TYPES, cells[0]);
    const difficulty = toCode(LEVELS, cells[11]);
    if (!type) errors.push(`Loại phải là: ${Object.values(TYPES).join(', ')}`);
    if (!difficulty) errors.push(`Độ khó phải là: ${Object.values(LEVELS).join(', ')}`);
    if (correct.length === 0 || correct.some((n) => !Number.isInteger(n) || n < 1 || n > lastUsed + 1)) {
        errors.push('Đáp án đúng phải là số thứ tự của lựa chọn, ví dụ 1 hoặc 1,3');
    }
    const question = {
        type,
        content: cells[1],
        options: contents.slice(0, lastUsed + 1).map((content, index) => ({ content, isCorrect: correct.includes(index + 1) })),
        topicName: cells[10],
        difficulty,
        explanation: cells[12] || null,
    };
    if (errors.length === 0) {
        const checked = namedQuestionSchema.safeParse(question);
        if (!checked.success) errors.push(...checked.error.issues.map((issue) => describe(issue)));
    }
    return { question, errors: [...new Set(errors)] };
}

const FIELD_NAMES = { content: 'Nội dung', options: 'Lựa chọn', topicName: 'Chủ đề', explanation: 'Lời giải' };
const describe = ({ path, message }) => `${FIELD_NAMES[path[0]] ?? 'Dữ liệu'}: ${message}`;

// Đọc tệp và kiểm tra từng dòng. Không lưu gì.
export async function previewImport(ownerId, buffer) {
    const rows = await readRows(buffer);
    const { rows: subjects } = await pool.query('SELECT id, name FROM subjects WHERE is_active');
    const subjectIds = new Map(subjects.map((subject) => [subject.name.normalize('NFC').toLowerCase(), subject.id]));
    const existing = await loadCompareKeys(pool, ownerId);
    const seen = new Set();
    return rows.map(({ rowNumber, cells }) => {
        const { question, errors } = toQuestion(cells);
        const subjectName = cells[9];
        const subjectId = subjectIds.get(subjectName.toLowerCase());
        if (!subjectId) errors.push(subjectName ? `Không có môn "${subjectName}"` : 'Môn: Không được để trống');
        const key = toCompareKey(question.content);
        const isDuplicate = existing.has(key) || seen.has(key); // trùng với ngân hàng hoặc với dòng trên
        seen.add(key);
        return { rowNumber, ...question, subjectName, subjectId, isDuplicate, errors };
    });
}

// Kiểm tra lại từ đầu rồi lưu, vì ngân hàng có thể đã đổi sau lúc xem trước.
export async function importQuestions(ownerId, buffer, { skipDuplicates }) {
    const rows = await previewImport(ownerId, buffer);
    const failed = rows.filter((row) => row.errors.length);
    if (failed.length) throw new HttpError(400, `Tệp còn ${failed.length} dòng lỗi, chưa nhập câu nào`, undefined, { rows: failed });
    const chosen = skipDuplicates ? rows.filter((row) => !row.isDuplicate) : rows;
    await withTransaction(async (conn) => {
        for (const row of chosen) {
            const topicId = await findOrCreateTopic(conn, row.subjectId, row.topicName);
            await insertQuestion(conn, ownerId, { ...row, topicId }, 'import');
        }
    });
    return { imported: chosen.length, skipped: rows.length - chosen.length };
}