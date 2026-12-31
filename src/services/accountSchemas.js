import { z } from 'zod';
import { pool } from '../db.js';
import { HttpError } from '../middleware/errors.js';

const YEARS = { college: 3, university: 4 };

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email('Email không đúng định dạng').max(190));

// bcrypt chỉ dùng 72 byte đầu của mật khẩu.
export const passwordSchema = z
    .string()
    .min(8, 'Mật khẩu cần ít nhất 8 ký tự')
    .refine((value) => Buffer.byteLength(value) <= 72, 'Mật khẩu quá dài');

export const fullNameSchema = z.string().trim().min(1, 'Cần nhập họ tên').max(100);

export const studentCodeSchema = z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9.-]{4,20}$/, 'Mã số sinh viên dài 4-20 ký tự, gồm chữ, số, dấu chấm và gạch ngang');

// Nơi học của sinh viên, dùng khi đăng ký và khi sửa hồ sơ.
export const placeSchema = z
    .object({
        level: z.enum(['college', 'university']),
        majorId: z.int().positive(),
        studyYear: z.int().min(1).max(4),
    })
    .refine(({ level, studyYear }) => studyYear <= YEARS[level], {
        path: ['studyYear'],
        message: 'Cao đẳng có 3 năm, đại học có 4 năm',
    });

// Ngành phải có trong danh mục và thuộc đúng bậc đã chọn.
export async function checkMajor({ level, majorId }) {
    const { rows: [major] } = await pool.query('SELECT id FROM majors WHERE id = $1 AND level = $2 AND is_active', [majorId, level]);
    if (!major) throw new HttpError(400, 'Ngành không thuộc bậc đã chọn', { majorId: 'Ngành không thuộc bậc đã chọn' });
}