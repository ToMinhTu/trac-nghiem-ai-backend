import { randomInt } from 'node:crypto';
import { withTransaction } from '../db.js';
import { HttpError } from '../middleware/errors.js';

// Bỏ 0, O, 1, I vì dễ nhầm khi gõ.
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function createCode(length = 6) {
    return Array.from({ length }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
}

const CODE_LOCK = 1001; // số tự chọn, chỉ dùng cho khóa này

// Mã ôn tập ở bảng users, mã lớp ở bảng classes. UNIQUE chỉ kiểm tra trong một bảng, nên mọi nơi đặt mã
// phải đi qua hàm này: xếp hàng bằng một khóa chung, kiểm tra cả hai bảng, rồi mới lưu (QT13).
export async function withFreeCode(code, { userId = 0, classId = 0 }, save) {
    return withTransaction(async (conn) => {
        await conn.query('SELECT pg_advisory_xact_lock($1)', [CODE_LOCK]); // tự nhả khi transaction kết thúc
        const { rows: used } = await conn.query(
            `SELECT 1 FROM users WHERE practice_code = $1 AND id <> $2
       UNION ALL SELECT 1 FROM classes WHERE join_code = $1 AND id <> $3`,
            [code, userId, classId]
        );
        if (used.length) throw new HttpError(409, 'Mã này đã được dùng', { code: 'Mã này đã được dùng' });
        return save(conn);
    });
}

// Tạo mã lớp ngẫu nhiên. Trùng thì thử mã khác.
export async function withNewClassCode(save, triesLeft = 5) {
    const code = createCode();
    try {
        return await withFreeCode(code, {}, (conn) => save(conn, code));
    } catch (err) {
        if (err.status !== 409 || triesLeft <= 1) throw err;
        return withNewClassCode(save, triesLeft - 1);
    }
}