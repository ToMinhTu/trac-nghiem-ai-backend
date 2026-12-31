import { z } from 'zod';

const MIN_AGE = 15;
const MAX_AGE = 100;
const vietnamYear = new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' });

// Năm sinh, dùng cho đăng ký và hồ sơ . Tính năm hiện tại ở mỗi lần kiểm tra.
export const birthYearSchema = z.int('Hãy nhập năm sinh').refine((year) => {
    const age = Number(vietnamYear.format(new Date())) - year;
    return age >= MIN_AGE && age <= MAX_AGE;
}, `Tuổi phải từ ${MIN_AGE} đến ${MAX_AGE}`);