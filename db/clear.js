// Xóa sạch dữ liệu trong CSDL, giữ nguyên các bảng. KHÔNG hoàn tác được.
//   npm run db:clear                           CSDL trong .env, phải gõ lại tên CSDL để xác nhận
//   npm run db:clear -- --yes                  bỏ qua câu hỏi, chỉ dùng được với CSDL trên máy cá nhân
//   node --env-file=.env.aiven db/clear.js     CSDL trên Aiven
import { createInterface } from 'node:readline/promises';
import { config } from '../src/config.js';
import { pool, withTransaction } from '../src/db.js';

// schema_migrations ghi các tệp migration đã chạy, mất bảng này thì db:migrate sẽ báo lỗi.
// settings là cấu hình (giới hạn lượt AI), không phải dữ liệu người dùng.
const KEEP = ['schema_migrations', 'settings'];

const { host, database } = config.db;
const isLocal = ['localhost', '127.0.0.1', '::1'].includes(host);

async function countRows() {
    const { rows: tables } = await pool.query(
        `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename <> ALL($1) ORDER BY tablename`,
        [KEEP]
    );
    const result = [];
    for (const { name } of tables) {
        const { rows: [row] } = await pool.query(`SELECT COUNT(*) AS total FROM "${name}"`);
        result.push({ name, total: row.total });
    }
    return result;
}

async function confirm() {
    if (isLocal && process.argv.includes('--yes')) return true;
    // Không có bàn phím (ví dụ chạy tự động) thì không xóa.
    if (!process.stdin.isTTY) return false;
    const input = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await input.question(`Gõ lại tên CSDL (${database}) để xóa, hoặc Enter để hủy: `);
    input.close();
    return answer.trim() === database;
}

async function clear() {
    const tables = await countRows();
    const filled = tables.filter((table) => table.total > 0);
    console.log(`CSDL: ${database} ở ${host}${isLocal ? '' : '  <-- KHÔNG PHẢI MÁY CÁ NHÂN'}`);
    if (filled.length === 0) return console.log('CSDL đã trống, không có gì để xóa');

    for (const { name, total } of filled) console.log(`  ${name}: ${total} dòng`);
    if (!(await confirm())) return console.log('Đã hủy, không xóa gì');

    await withTransaction(async (conn) => {
        // Backend đang giữ bảng quá 10 giây thì báo lỗi, không đợi mãi.
        await conn.query("SET LOCAL lock_timeout = '10s'");
        // Một câu lệnh cho mọi bảng, nên không vướng khóa ngoại. Lỗi thì không bảng nào bị xóa.
        // Không đặt lại id về 1: nếu đặt lại, người còn đăng nhập từ trước sẽ vào nhầm tài khoản mới trùng id.
        await conn.query(`TRUNCATE ${tables.map((table) => `"${table.name}"`).join(', ')}`);
    });
    console.log('Đã xóa sạch dữ liệu. Chạy npm run db:seed-catalog để có lại ngành và môn học');
}

try {
    await clear();
} catch (err) {
    console.error(
        err.code === '55P03' ? 'Có chương trình đang dùng CSDL. Hãy tắt backend rồi chạy lại' : `Không xóa được: ${err.message}`
    );
    process.exitCode = 1;
}
await pool.end();
