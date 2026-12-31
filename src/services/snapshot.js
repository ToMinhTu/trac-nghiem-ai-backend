// Bản chụp câu hỏi lưu trong version_questions. Không đổi sau khi lưu.
// question: { type, content, imagePath, explanation, difficulty, topicName,
//             options: [{ content, isCorrect }] } với options đã xếp đúng thứ tự.
export function toSnapshot(question) {
    const { type, content, imagePath = null, explanation = null, difficulty, topicName } = question;
    return {
        type,
        content,
        imagePath,
        explanation,
        difficulty,
        topicName,
        // Mã a, b, c... đi theo lựa chọn suốt đời của phiên bản, kể cả khi trộn thứ tự.
        options: question.options.map((option, index) => ({
            key: 'abcdef'[index],
            content: option.content,
            isCorrect: Boolean(option.isCorrect),
        })),
    };
}

// Dùng khi sinh viên chưa được xem đáp án. optionOrder: ['c', 'a', 'b'].
export function hideAnswers(snapshot, optionOrder = snapshot.options.map((option) => option.key)) {
    const { type, content, imagePath } = snapshot;
    const byKey = Object.fromEntries(snapshot.options.map((option) => [option.key, option]));
    return { type, content, imagePath, options: optionOrder.map((key) => ({ key, content: byKey[key].content })) };
}