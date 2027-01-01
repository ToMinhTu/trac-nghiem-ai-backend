import { GoogleGenAI } from '@google/genai';
import { config } from '../config.js';
import { HttpError } from '../middleware/errors.js';
import { toHttpError } from './gemini.js';

// Bản scan dài có thể cần vài chục giây, nên giới hạn riêng lớn hơn lời gọi sinh câu hỏi.
const OCR_TIME_LIMIT = 180_000;
const PROMPT = 'Đọc toàn bộ chữ trong tài liệu PDF đính kèm (tiếng Việt hoặc tiếng Anh) và trả về nguyên văn nội dung theo đúng thứ tự trang. '
    + 'Chỉ trả về chữ, không thêm lời giải thích, không bình luận. Bỏ qua số trang và hình ảnh không có chữ.';

let client;

// Nhờ Gemini đọc chữ từ PDF scan. Trả { data, inputTokens, outputTokens }, khớp với runReserved.
export async function ocrPdf(buffer) {
    if (!config.ai.apiKey) throw new HttpError(503, 'Chưa cấu hình GEMINI_API_KEY');
    client ??= new GoogleGenAI({ apiKey: config.ai.apiKey });
    try {
        const response = await client.models.generateContent({
            model: config.ai.model,
            contents: [{
                role: 'user',
                parts: [
                    { inlineData: { mimeType: 'application/pdf', data: buffer.toString('base64') } },
                    { text: PROMPT },
                ],
            }],
            config: {
                abortSignal: AbortSignal.timeout(OCR_TIME_LIMIT),
                maxOutputTokens: 65_536,
            },
        });
        const usage = response.usageMetadata;
        return {
            data: response.text ?? '',
            inputTokens: usage?.promptTokenCount ?? 0,
            outputTokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
        };
    } catch (err) {
        throw toHttpError(err);
    }
}
