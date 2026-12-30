import { expect, it } from 'vitest';
import { createAttemptLimiter } from '../src/services/attemptLimiter.js';

const MINUTE = 60_000;
const create = () => createAttemptLimiter({
    max: 5,
    windowMs: 15 * MINUTE
});

it('Chặn 15 phút sau 5 lần thử sai', () => {
    const limiter = create();
    for (let i = 0; i < 4; i++) limiter.fail('a', 0);
    expect(() => limiter.check('a', 0)).not.toThrow();
    limiter.fail('a', 10 * MINUTE)
    expect(() => limiter.check('a', 24 * MINUTE)).toThrow('Hãy thử lại sau 1 phút');
    expect(() => limiter.check('a', 25 * MINUTE)).not.toThrow();
});

it('Không cộng dồn các lần sai cách nhau quá 15 phút', () => {
    const limiter = create();
    for (let i = 0; i < 4; i++) limiter.fail('a', 0);
    limiter.fail('a', 16 * MINUTE)
    expect(() => limiter.check('a', 16 * MINUTE)).not.toThrow();
});

it('Nhập đúng thì đếm lại, mỗi người đếm riêng', () => {
    const limiter = create();
    for (let i = 0; i < 5; i++) limiter.fail('a', 0);
    expect(() => limiter.check('b', 0)).not.toThrow();
    limiter.reset('a')
    expect(() => limiter.check('a', 0)).not.toThrow();
});