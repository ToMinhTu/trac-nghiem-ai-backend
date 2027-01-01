import { describe, expect, it } from 'vitest';
import { decideAttempt, gradeAttempt, isExpired } from '../src/services/attempts.js';

const submitted = { attemptNo: 1, submittedAt: new Date() };
const inProgress = { attemptNo: 1, submittedAt: null };

describe('decideAttempt', () => {
  it('tạo lượt đầu tiên cho cả hai loại đề', () => {
    expect(decideAttempt('test', undefined)).toEqual({ action: 'create', attemptNo: 1 });
    expect(decideAttempt('practice', undefined)).toEqual({ action: 'create', attemptNo: 1 });
  });

  it('cho làm tiếp bài chưa nộp', () => {
    expect(decideAttempt('test', inProgress)).toEqual({ action: 'resume', attemptNo: 1 });
    expect(decideAttempt('practice', inProgress)).toEqual({ action: 'resume', attemptNo: 1 });
  });

  it('từ chối làm lại đề kiểm tra', () => {
    expect(decideAttempt('test', submitted)).toEqual({ action: 'reject' });
  });

  it('cho làm lại đề ôn tập', () => {
    expect(decideAttempt('practice', submitted)).toEqual({ action: 'create', attemptNo: 2 });
  });
});

describe('gradeAttempt', () => {
  const questions = [
    { id: 1, correctOption: 'A' },
    { id: 2, correctOption: 'B' },
    { id: 3, correctOption: 'C' },
  ];

  it('tính điểm thang 10 và làm tròn hai chữ số', () => {
    expect(gradeAttempt(questions, { 1: 'A', 2: 'B', 3: 'D' }).score).toBe(6.67);
    expect(gradeAttempt(questions, { 1: 'A', 2: 'B', 3: 'C' }).score).toBe(10);
  });

  it('coi câu bỏ trống là sai', () => {
    const { score, results } = gradeAttempt(questions, {});
    expect(score).toBe(0);
    expect(results[0]).toEqual({ questionId: 1, selectedOption: null, isCorrect: false });
  });
});

it('hết giờ đúng tại thời điểm kết thúc', () => {
  const start = new Date('2026-01-01T00:00:00Z');
  expect(isExpired(start, 15, new Date('2026-01-01T00:14:59Z'))).toBe(false);
  expect(isExpired(start, 15, new Date('2026-01-01T00:15:00Z'))).toBe(true);
});
