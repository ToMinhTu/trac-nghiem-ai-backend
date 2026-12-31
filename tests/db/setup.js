import pg from 'pg';
import { config } from '../../src/config.js';

// Tạo lại CSDL kiểm thử từ đầu trước mỗi lần chạy.
export default async function setup() {
    const { database } = config.db;
    if (!database.endsWith('_test')) throw new Error('Chỉ được chạy kiểm thử trên CSDL có tên kết thúc bằng _test');
    const client = new pg.Client({ ...config.db, database: process.env.DB_ADMIN_NAME ?? 'postgres' });
    await client.connect();
    await client.query(`DROP DATABASE IF EXISTS ${pg.escapeIdentifier(database)} WITH (FORCE)`);
    await client.end();
    const { migrate } = await import('../../db/migrator.js');
    await migrate();
    await import('../../db/seed-catalog.js');
}