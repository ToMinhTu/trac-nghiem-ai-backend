// Cập nhật cấu trúc CSDL: chạy lần lượt các tệp trong db/migrations chưa từng chạy.
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { config } from '../src/config.js';

const folder = new URL('./migrations/', import.meta.url);
const MIGRATION_LOCK = 1000; // số tự chọn, chỉ dùng cho khóa này

export async function migrate() {
  const db = await connect();
  try {
    // Render có thể chạy bản cũ và bản mới cùng lúc khi triển khai. Khóa này để chỉ một bên cập nhật.
    await db.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    await runFiles(db);
    console.log(`CSDL ${config.db.database} đã ở bản mới nhất`);
  } finally {
    await db.end(); // đóng kết nối thì khóa cũng được nhả
  }
}

async function connect() {
  try {
    return await open(config.db);
  } catch (err) {
    if (err.code !== '3D000') throw err; // 3D000: CSDL chưa có, ví dụ lần chạy đầu trên máy cá nhân
  }
  const server = await open({ ...config.db, database: 'postgres' });
  try {
    const name = pg.escapeIdentifier(config.db.database);
    await server.query(`CREATE DATABASE ${name} ENCODING 'UTF8' TEMPLATE template0`);
  } finally {
    await server.end();
  }
  return open(config.db);
}

async function open(options) {
  const client = new pg.Client(options);
  await client.connect();
  return client;
}

async function runFiles(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name VARCHAR(100) PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  const { rows } = await db.query('SELECT name FROM schema_migrations');
  const applied = new Set(rows.map((row) => row.name));
  const files = (await readdir(folder)).filter((name) => /^\d{3}-.+\.sql$/.test(name)).sort();

  for (const name of files) {
    if (applied.has(name)) continue;
    // Một tệp lỗi giữa chừng thì PostgreSQL hoàn tác cả tệp, sửa xong chạy lại được ngay.
    await db.query('BEGIN');
    try {
      await db.query(await readFile(new URL(name, folder), 'utf8'));
      await db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
      await db.query('COMMIT');
    } catch (err) {
      await db.query('ROLLBACK');
      throw new Error(`Lỗi ở ${name}: ${err.message}`);
    }
    console.log(`Đã chạy ${name}`);
  }
}