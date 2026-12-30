import { HttpError } from '../middleware/errors.js';

// Chặn sau max lần sai trong khoảng uiwndowMs, thời gian chặn là windowMs
// save on memory
// khi restart BE thì count từ đầu
export function createAttemptLimiter({ max, windowMs }) {
    const records = new Map(); // key -> {count, until}

    const read = (key, now) => {
        const record = records.get(key);
        if (record && record.until <= now) records.delete(key);
        return records.get(key);
    };

    return {
        // Gọi trước khi check password hoặc mã
        check(key, now = Date.now()) {
            const record = read(key, now);
            if (!record || record.count < max) return;
            const minutes = Math.ceil((record.until - now) / 60_000);
            throw new HttpError(429, `Bạn đã nhập sai nhiều lần. Hãy thử lại sau ${minutes} phút`);
        },
        // Gọi khi nhập sai
        fail(key, now = Date.now()) {
            // Clear các mục hết hạn
            for (const oldKey of records.keys()) read(oldKey, now);
            const record = records.get(key) ?? { count: 0, until: now + windowMs };
            record.count += 1;
            if (record.count === max) record.until = now + windowMs;
            records.set(key, record);
        },
        // Gọi khi nhập đúng
        reset(key) {
            records.delete(key);
        },
    };
}