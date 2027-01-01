import { z } from 'zod';

export const idSchema = z.coerce.number().int().positive();

// Đọc id trên đường dẫn, ví dụ parseId(req) hoặc parseId(req, 'postId').
export const parseId = (req, name = 'id') => idSchema.parse(req.params[name]);

// Bộ lọc trên đường dẫn: ?topicId= (để trống) được coi như không gửi.
export const optional = (schema) => z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

export const pageSchema = optional(z.coerce.number().int().min(1).max(100_000)).transform((page) => page ?? 1);

export const queryBoolean = z.enum(['true', 'false']).transform((value) => value === 'true');

// Tìm gần đúng bằng LIKE. Thêm \ trước %, _ để người dùng tìm được đúng các ký tự này.
export const toLike = (keyword) => `%${keyword.replace(/[\\%_]/g, '\\$&')}%`;

// 'Đổi câu 3' thành 'doi cau 3'. Độ dài không đổi, nên vị trí trong hai chuỗi khớp nhau.
export const stripAccents = (text) =>
    Array.from(text.normalize('NFC').toLowerCase(), (char) => (char === 'đ' ? 'd' : char.normalize('NFD')[0])).join('');