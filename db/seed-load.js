// Tạo 10.000 câu hỏi để đo tốc độ (giai đoạn 10). Chỉ chạy trên CSDL có tên kết thúc bằng _load.
import { config } from '../src/config.js';
import { pool } from '../src/db.js';

if (!config.db.database.endsWith('_load')) {
    console.error('Hãy đặt DB_NAME=quiz_ai_load trước khi chạy, để không làm đầy CSDL đang dùng');
    process.exitCode = 1;
} else {
    const { rows: [teacher] } = await pool.query("SELECT id FROM users WHERE email = 'gv@demo.vn'");
    if (!teacher) throw new Error('Hãy chạy db:seed-demo trước');
    await pool.query(
        `INSERT INTO questions (owner_id, topic_id, type, content, difficulty, explanation)
     SELECT $1, (ARRAY(SELECT id FROM topics))[1 + n % (SELECT COUNT(*) FROM topics)], 'single', 'Câu đo tốc độ số ' || n,
       (ARRAY['easy', 'medium', 'hard'])[1 + n % 3], 'Lời giải mẫu'
     FROM generate_series(1, 10000) AS n`,
        [teacher.id]
    );
    await pool.query(
        `INSERT INTO question_options (question_id, content, is_correct, position)
     SELECT q.id, 'Lựa chọn ' || p, p = 1, p FROM questions q CROSS JOIN generate_series(1, 4) AS p
     WHERE q.content LIKE 'Câu đo tốc độ số %' ON CONFLICT DO NOTHING`
    );
    await pool.query('ANALYZE');
    console.log('Đã tạo 10.000 câu hỏi');
}
await pool.end();