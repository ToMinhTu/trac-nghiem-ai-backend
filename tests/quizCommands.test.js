import { expect, it } from 'vitest';
import { parseCommand } from '../src/services/quizCommands.js';

const TERMS = [
    { courseTermId: 1, subjectName: 'Công nghệ phần mềm' },
    { courseTermId: 2, subjectName: 'Cơ sở dữ liệu' },
    { courseTermId: 3, subjectName: 'Lập trình' },
    { courseTermId: 4, subjectName: 'Lập trình web' },
];

it.each([
    ['10 câu hỏi môn CNPM', { action: 'create', count: 10, courseTermId: 1, difficulty: null, topic: null }],
    ['5 cau de mon csdl', { action: 'create', count: 5, courseTermId: 2, difficulty: 'easy' }],
    ['8 câu khó về chương Kiểm thử môn công nghệ phần mềm', { action: 'create', count: 8, courseTermId: 1, difficulty: 'hard', topic: 'Kiểm thử' }],
    ['6 cau kho lap trinh web', { action: 'create', count: 6, courseTermId: 4, difficulty: 'hard' }],
    ['tạo đề môn cơ sở dữ liệu', { action: 'create', count: null, courseTermId: 2, difficulty: null }],
    ['10 câu đề toán 10 hk1', { action: 'school' }],
    ['đổi câu 3', { action: 'replace', position: 3 }],
    ['bo cau so 2', { action: 'remove', position: 2 }],
    ['giải thích câu 4', { action: 'explain', position: 4 }],
    ['thêm 5 câu dễ', { action: 'add', count: 5, difficulty: 'easy' }],
    ['khó hơn', { action: 'harder' }],
    ['dễ hơn', { action: 'easier' }],
    ['hôm nay trời đẹp', { action: 'unknown' }],
])('%s', (text, expected) => {
    expect(parseCommand(text, TERMS)).toMatchObject(expected);
});