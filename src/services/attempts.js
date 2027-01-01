// Quyết định khi sinh viên nhập mã đề. latest là lượt gần nhất, hoặc undefined.
export function decideAttempt(examType, latest) {
  if (!latest) return { action: 'create', attemptNo: 1 };
  if (!latest.submittedAt) return { action: 'resume', attemptNo: latest.attemptNo };
  if (examType === 'practice') return { action: 'create', attemptNo: latest.attemptNo + 1 };
  return { action: 'reject' };
}

export function isExpired(startedAt, durationMinutes, now = new Date()) {
  return now.getTime() >= startedAt.getTime() + durationMinutes * 60_000;
}

// questions: [{ id, correctOption }], answers: { [questionId]: 'A' | 'B' | 'C' | 'D' }
export function gradeAttempt(questions, answers) {
  if (questions.length === 0) throw new Error('Đề không có câu hỏi');
  const results = questions.map(({ id, correctOption }) => ({
    questionId: id,
    selectedOption: answers[id] ?? null,
    isCorrect: answers[id] === correctOption,
  }));
  const correct = results.filter((r) => r.isCorrect).length;
  return { score: Math.round((correct / questions.length) * 1000) / 100, results };
}
