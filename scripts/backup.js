// Sao lưu CSDL bằng pg_dump vào thư mục sao-luu, giữ 7 bản mới nhất.
//   npm run db:backup                 sao lưu CSDL trong .env
//   npm run db:backup -- .env.aiven   sao lưu CSDL trong tệp .env.aiven
// pg_dump phải cùng phiên bản chính với máy chủ PostgreSQL, hoặc mới hơn.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

loadEnvFile(process.argv[2] ?? '.env');
const { DB_HOST, DB_PORT = '5432', DB_USER, DB_PASSWORD, DB_NAME, DB_CA_FILE } = process.env;
const KEEP = 7;
const folder = 'sao-luu';
const prefix = `${DB_NAME}-${DB_HOST.split('.')[0]}-`;

mkdirSync(folder, { recursive: true });
const file = `${folder}/${prefix}${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}.dump`;
// Mật khẩu truyền qua biến môi trường, không đặt trên dòng lệnh vì người khác xem được.
const env = { ...process.env, PGPASSWORD: DB_PASSWORD };
if (DB_CA_FILE) Object.assign(env, { PGSSLMODE: 'verify-full', PGSSLROOTCERT: DB_CA_FILE });
const args = ['-h', DB_HOST, '-p', DB_PORT, '-U', DB_USER, '--format=custom', '--no-owner', '--no-privileges', '-f', file, DB_NAME];
const { status, error } = spawnSync('pg_dump.exe', args, { env, stdio: 'inherit' });

if (status !== 0) {
    rmSync(file, { force: true }); // bỏ tệp dở dang
    console.error(error?.code === 'ENOENT' ? 'Không tìm thấy pg_dump. Hãy thêm thư mục bin của PostgreSQL vào PATH.' : 'Sao lưu không thành công');
    process.exitCode = 1;
} else {
    const old = readdirSync(folder).filter((name) => name.startsWith(prefix) && name.endsWith('.dump')).sort().slice(0, -KEEP);
    for (const name of old) rmSync(`${folder}/${name}`);
    console.log(`Đã sao lưu vào ${file}`);
}