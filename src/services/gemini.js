import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { config } from '../config.js';
import { HttpError } from '../middleware/errors.js';

const TIME_LIMIT = 60_000;
let client;

async function callGemini(prompt, schema, signal) {
    if (!config.ai.apiKey) throw new HttpError(503, 'Chưa cấu hình GEMINI_API_KEY');
    client ??= new GoogleGenAI({ apiKey: config.ai.apiKey });
    const { text, usageMetadata: usage } = await client.models.generateContent({
        model: config.ai.model,
        contents: prompt,
        config: {
            abortSignal: signal,
            // Không dùng responseFormat: @google/genai 3.12 bỏ qua trường này khi gọi Gemini API.
            responseMimeType: 'application/json',
            responseJsonSchema: z.toJSONSchema(schema),
        },
    });
    return {
        text,
        inputTokens: usage?.promptTokenCount ?? 0,
        outputTokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
    };
}

function toHttpError(err) {
    if (err instanceof HttpError) return err;
    console.error('Gemini lỗi:', err.message);
    if (err.status === 429) return new HttpError(503, 'AI đã hết lượt gọi. Hãy thử lại sau.');
    if (err.status === 402) return new HttpError(503, 'AI đang tạm ngừng. Hãy báo quản trị viên.');
    return new HttpError(502, 'Không gọi được AI. Hãy thử lại.');
}

// Trả { data, inputTokens, outputTokens }. Hai lần gọi dùng chung giới hạn 60 giây.
// check(data) trả kết quả đã lọc, hoặc null nếu cần gọi lại.
export async function askAI(prompt, schema, { call = callGemini, check = (data) => data } = {}) {
    const signal = AbortSignal.timeout(TIME_LIMIT);
    const total = { inputTokens: 0, outputTokens: 0 };
    for (let attempt = 1; attempt <= 2; attempt++) {
        let answer;
        try {
            answer = await call(prompt, schema, signal);
        } catch (err) {
            throw toHttpError(err);
        }
        total.inputTokens += answer.inputTokens;
        total.outputTokens += answer.outputTokens;
        try {
            const data = check(schema.parse(JSON.parse(answer.text)));
            if (data !== null) return { data, ...total };
        } catch (err) {
            if (!(err instanceof SyntaxError || err instanceof z.ZodError)) throw err;
        }
        console.error(`AI trả dữ liệu không hợp lệ (lần ${attempt})`);
    }
    throw new HttpError(502, 'AI trả về dữ liệu không hợp lệ. Hãy thử lại.');
}

// Đặt dữ liệu không tin cậy vào prompt. Bỏ thẻ cùng tên để nội dung không tự đóng thẻ.
export function wrapData(tag, value) {
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    return `<${tag}>\n${text.replace(new RegExp(`</?${tag}>`, 'gi'), '')}\n</${tag}>`;
}

async function callGoogleSearch(prompt, signal) {
    if (!config.ai.apiKey) throw new HttpError(503, 'Chưa cấu hình GEMINI_API_KEY');
    client ??= new GoogleGenAI({ apiKey: config.ai.apiKey });
    return client.models.generateContent({
        model: config.ai.model,
        contents: prompt,
        config: { abortSignal: signal, tools: [{ googleSearch: {} }] },
    });
}

// Nhờ Gemini tìm trên Google rồi tóm tắt. sources là các trang Google thật sự trả về, không phải do AI tự kể.
export async function searchGoogle(prompt, { call = callGoogleSearch } = {}) {
    let response;
    try {
        response = await call(prompt, AbortSignal.timeout(TIME_LIMIT));
    } catch (err) {
        throw toHttpError(err);
    }
    const { text, candidates, usageMetadata: usage } = response;
    const grounding = candidates?.[0]?.groundingMetadata;
    const pages = (grounding?.groundingChunks ?? [])
        .map((chunk) => chunk.web)
        .filter((web) => /^https?:\/\//.test(web?.uri ?? '') && web.uri.length <= 1000)
        .map((web) => ({ url: web.uri, title: (web.title || web.uri).slice(0, 300) }));
    return {
        text: text ?? '',
        sources: [...new Map(pages.map((page) => [page.url, page])).values()],
        searchHtml: grounding?.searchEntryPoint?.renderedContent ?? null,
        inputTokens: usage?.promptTokenCount ?? 0,
        outputTokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
    };
}