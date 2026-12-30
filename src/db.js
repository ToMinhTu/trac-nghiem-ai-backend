import pg from 'pg';
import { config } from './config.js';

// pg trả bigint (COUNT) và numeric (cột điểm) dưới dạng chuỗi.
pg.types.setTypeParser(pg.types.builtins.INT8, Number);
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number);

// Aiven có 20 kết nối, trừ phần giữ cho hệ thống còn khoảng 14.
// Render chạy bản cũ và bản mới cùng lúc, nên mỗi bản chỉ dùng tối đa 5.
export const pool = new pg.Pool({ ...config.db, max: 5, connectionTimeoutMillis: 10_000 });

// Aiven bảo trì thì các kết nối đang rảnh bị ngắt. Không bắt sự kiện này thì backend sẽ dừng.
pool.on('error', (err) => console.error('Mất kết nối CSDL:', err.message));

// Mã lỗi PostgreSQL khi trùng một giá trị UNIQUE.
export const isDuplicate = (err) => err.code === '23505';

// Chạy work(conn) trong một transaction: thành công thì COMMIT, lỗi thì ROLLBACK.
// Mọi câu lệnh bên trong phải dùng conn, không dùng pool.
export async function withTransaction(work) {
  const conn = await pool.connect();
  try {
    await conn.query('BEGIN');
    const result = await work(conn);
    await conn.query('COMMIT');
    return result;
  } catch (err) {
    await conn.query('ROLLBACK').catch(() => {}); // kết nối đã đứt thì không cần hoàn tác
    throw err;
  } finally {
    conn.release();
  }
}

// Ba hàm dưới đây ghép tên bảng và tên cột vào câu SQL.
// Tên phải do mã nguồn tự viết, không lấy từ dữ liệu người dùng gửi lên. Giá trị luôn đi qua $1, $2...

// insert(db, 'classes', { name: 'CNPM', teacher_id: 1 }) trả id của dòng mới.
export async function insert(db, table, row) {
  const names = Object.keys(row);
  const slots = names.map((_, index) => `$${index + 1}`);
  const { rows } = await db.query(
    `INSERT INTO ${table} (${names.join(', ')}) VALUES (${slots.join(', ')}) RETURNING *`,
    Object.values(row)
  );
  return rows[0].id;
}

// Thêm nhiều dòng bằng một câu lệnh. skipDuplicates: dòng trùng UNIQUE thì bỏ qua, không báo lỗi.
export async function insertMany(db, table, names, rows, { skipDuplicates = false } = {}) {
  if (rows.length === 0) return;
  const slots = rows.map((row, i) => `(${row.map((_, j) => `$${i * names.length + j + 1}`).join(', ')})`);
  await db.query(
    `INSERT INTO ${table} (${names.join(', ')}) VALUES ${slots.join(', ')} ${skipDuplicates ? 'ON CONFLICT DO NOTHING' : ''}`,
    rows.flat()
  );
}

// update(db, 'users', id, { school: '...' }) sửa một dòng theo id. changes rỗng thì không làm gì.
export async function update(db, table, id, changes) {
  const names = Object.keys(changes);
  if (names.length === 0) return;
  const sets = names.map((name, index) => `${name} = $${index + 2}`);
  await db.query(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = $1`, [id, ...Object.values(changes)]);
}

// Ghép các điều kiện lọc không bắt buộc. Giá trị undefined thì bỏ qua điều kiện đó.
//   const filter = createFilter(['q.owner_id = ?', ownerId], ['q.type = ?', type]);
//   pool.query(`SELECT ... WHERE ${filter.where()}`, filter.params);
export function createFilter(...first) {
  const conditions = [];
  const params = [];
  const filter = {
    params,
    where: () => (conditions.length ? conditions.join(' AND ') : 'TRUE'),
    // Mọi dấu ? trong một điều kiện nhận cùng một giá trị.
    add(sql, value) {
      if (value === undefined) return;
      params.push(value);
      conditions.push(sql.replaceAll('?', () => `$${params.length}`));
    },
    // Thêm một giá trị ngoài WHERE, ví dụ LIMIT. Trả '$5' để ghép vào câu SQL.
    param(value) {
      params.push(value);
      return `$${params.length}`;
    },
  };
  for (const [sql, value] of first) filter.add(sql, value);
  return filter;
}