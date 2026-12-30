import { app } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';

// 0.0.0.0 Nhận kết nối từ bên ngoài
const server = app.listen(config.port, '0.0.0.0', () => console.log(`Backend chạy ở cổng ${config.port}`));

// Render send SIGTERM trước khi shutdown bản cũ
// Trả lời xong các request đang chạy rồi mới stop
process.on('SIGTERM', () => {
    server.close(async () => {
        await pool.end();
        process.exit(0);
    });
});