import { z } from 'zod';

const optionSchema = z.object({ content: z.string().trim().min(1).max(500), isCorrect: z.boolean() });

const fields = z.object({
    type: z.enum(['single', 'multiple', 'true_false']),
    content: z.string().trim().min(1).max(2000),
    options: z
        .array(optionSchema)
        .min(2)
        .max(6)
        .refine((options) => new Set(options.map((o) => o.content)).size === options.length, 'Các lựa chọn phải khác nhau'),
    difficulty: z.enum(['easy', 'medium', 'hard']),
    explanation: z.string().trim().max(2000).nullish(),
    // Chỉ nhận ảnh đã tải lên hệ thống, không nhận địa chỉ bất kỳ.
    imagePath: z
        .string()
        .regex(/^\/api\/images\/[0-9a-f-]{36}\.(jpg|png)$/, 'Ảnh không hợp lệ')
        .nullish(),
});

function checkCorrectOptions({ type, options }, ctx) {
    const correct = options.filter((option) => option.isCorrect).length;
    const report = (message) => ctx.addIssue({ code: 'custom', path: ['options'], message });
    if (type === 'multiple' && correct < 2) report('Câu nhiều đáp án cần ít nhất 2 đáp án đúng');
    if (type !== 'multiple' && correct !== 1) report('Cần chọn đúng 1 đáp án');
    if (type === 'true_false' && options.length !== 2) report('Câu đúng/sai phải có đúng 2 lựa chọn');
}

// Quy định ở C1. Dùng cho câu nhập tay và câu sửa trong ngân hàng.
export const questionInputSchema = fields.extend({ topicId: z.number().int().positive() }).superRefine(checkCorrectOptions);

// Cùng quy định, nhưng chủ đề ghi bằng tên. Dùng cho câu AI, câu từ Excel và câu đóng góp.
export const namedQuestionSchema = fields
    .extend({ topicName: z.string().trim().min(1).max(100) })
    .superRefine(checkCorrectOptions);

// Hai câu coi là trùng khi chỉ khác hoa thường hoặc khoảng trắng.
export const toCompareKey = (content) => content.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();