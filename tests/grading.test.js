import { expect, it } from 'vitest';
import { arrangeQuestions, canSeeAnswers, isAnswerCorrect, toScore } from '../src/services/grading.js';

const makeSnapshot = (contents, correct) => ({
    type: 'single',
    options: contents.map((content, index) => ({ key: 'abcdef'[index], content, isCorrect: correct.includes(index) })),
});

it('phải chọn đủ và đúng mọi đáp án (T5)', () => {
    const snapshot = makeSnapshot(['A', 'B', 'C'], [0, 2]);
    expect(isAnswerCorrect(snapshot, ['a', 'c'])).toBe(true);
    for (const selected of [[], ['a'], ['a', 'b'], ['a', 'b', 'c']]) expect(isAnswerCorrect(snapshot, selected)).toBe(false);
});

it('điểm làm tròn hai chữ số', () => {
    expect(toScore(2, 3)).toBe(6.67);
    expect(toScore(0, 5)).toBe(0);
    expect(toScore(5, 5)).toBe(10);
});

it('trộn 30 lần, "Tất cả đều đúng" luôn ở cuối và không mất lựa chọn nào (T39)', () => {
    const questions = [{ id: 1, snapshot: makeSnapshot(['A', 'B', 'Tất cả đều đúng'], [2]) }];
    for (let i = 0; i < 30; i++) {
        const [{ optionOrder }] = arrangeQuestions(questions, { shuffleOptions: true });
        expect(optionOrder.at(-1)).toBe('c');
        expect([...optionOrder].sort()).toEqual(['a', 'b', 'c']);
    }
});

it('chỉ xem đáp án khi đã nộp và đã đến lúc', () => {
    const now = Date.now();
    const attempt = (changes) => ({ submittedAt: new Date(now), resultRelease: 'close', closesAt: new Date(now + 60_000), ...changes });
    expect(canSeeAnswers(attempt())).toBe(false);
    expect(canSeeAnswers(attempt({ closesAt: new Date(now - 1) }))).toBe(true);
    expect(canSeeAnswers(attempt({ resultRelease: 'submit' }))).toBe(true);
    expect(canSeeAnswers(attempt({ resultRelease: 'submit', submittedAt: null }))).toBe(false);
});