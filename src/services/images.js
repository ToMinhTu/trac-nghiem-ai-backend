import { randomUUID } from 'node:crypto';
import { pool } from '../db.js';
import { HttpError } from '../middleware/errors.js';

const CONTENT_TYPES = { jpg: 'image/jpeg', png: 'image/png' };

// Nhận loại ảnh theo các byte đầu tệp, không tin vào tên tệp hoặc Content-Type.
export function detectImageType(buffer) {
    if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
    if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
    return null;
}

// Lưu ảnh vào CSDL, vì tệp ghi trên ổ đĩa của Render mất sau mỗi lần khởi động lại.
export async function saveImage(ownerId, buffer) {
    const type = Buffer.isBuffer(buffer) ? detectImageType(buffer) : null;
    if (!type) throw new HttpError(400, 'Chỉ nhận ảnh JPG hoặc PNG');
    const name = `${randomUUID()}.${type}`;
    await pool.query('INSERT INTO question_images (name, owner_id, data) VALUES ($1, $2, $3)', [name, ownerId, buffer]);
    return `/api/images/${name}`;
}

export async function loadImage(name) {
    const { rows: [row] } = await pool.query('SELECT data FROM question_images WHERE name = $1', [name]);
    if (!row) throw new HttpError(404, 'Không tìm thấy ảnh');
    return { data: row.data, contentType: CONTENT_TYPES[name.split('.').at(-1)] };
}