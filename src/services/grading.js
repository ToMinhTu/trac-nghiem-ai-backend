// Các hàm tính toán khi làm bài. Không dùng CSDL nên kiểm thử được riêng.

// Đúng khi chọn đủ và chỉ chọn các đáp án đúng (QT3).
export function isAnswerCorrect(snapshot, selected) {
    const correct = snapshot.options.filter((option) => option.isCorrect).map((option) => option.key);
    return selected.length === correct.length && correct.every((key) => selected.includes(key));
}

// Thang 10, làm tròn hai chữ số (QT2).
export function toScore(correctCount, total) {
    return Math.round((correctCount / total) * 1000) / 100;
}

// Hạn nộp là mốc đến trước giữa lúc hết thời lượng và giờ đóng bài (QT4).
export function getDeadline(startedAt, durationMinutes, closesAt) {
    const byDuration = startedAt.getTime() + durationMinutes * 60_000;
    return new Date(closesAt ? Math.min(byDuration, closesAt.getTime()) : byDuration);
}

export function canSeeAnswers({ submittedAt, resultRelease, closesAt }, now = new Date()) {
    if (!submittedAt) return false;
    // Lượt luyện câu sai không thuộc bài nào, nên resultRelease là null.
    if (resultRelease !== 'close') return true;
    return closesAt <= now;
}

export function shuffle(items) {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
}

// Các lựa chọn dạng "Tất cả đều đúng", "Cả a và b", "Không có đáp án nào đúng".
const LAST_OPTION = /^(tất cả( các)? (đều|đáp án|phương án|ý|câu)|cả (hai|ba|bốn|[a-f])(\s|$)|không (có )?(đáp án|phương án|ý|câu) nào)/i;

// Trả thứ tự các khóa lựa chọn, ví dụ ['c', 'a', 'b', 'd'] (QT26).
export function shuffleOptions({ type, options }) {
    if (type === 'true_false') return options.map((option) => option.key);
    const isLast = (option) => LAST_OPTION.test(option.content.normalize('NFC'));
    return [...shuffle(options.filter((option) => !isLast(option))), ...options.filter(isLast)].map((option) => option.key);
}

// Xếp câu và lựa chọn cho một lượt làm. Dùng khi bắt đầu làm bài và khi giáo viên bấm Xem thử.
export function arrangeQuestions(questions, { shuffleQuestions, shuffleOptions: canShuffleOptions }) {
    const ordered = shuffleQuestions ? shuffle(questions) : questions;
    return ordered.map((question) => ({
        ...question,
        optionOrder: canShuffleOptions
            ? shuffleOptions(question.snapshot)
            : question.snapshot.options.map((option) => option.key),
    }));
}