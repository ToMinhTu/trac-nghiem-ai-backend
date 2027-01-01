import { app } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';
import { startJobs } from './services/backgroundJobs.js';

// 0.0.0.0: nhận kết nối từ bên ngoài. Render yêu cầu như vậy.
const server = app.listen(config.port, '0.0.0.0', () => console.log(`Backend chạy ở cổng ${config.port}`));
startJobs();

// Render gửi SIGTERM trước khi tắt bản cũ. Trả lời xong các yêu cầu đang chạy rồi mới dừng.
process.on('SIGTERM', () => {
    server.close(async () => {
        await pool.end();
        process.exit(0);
    });
});