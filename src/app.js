import express from 'express';
import { pool } from './db.js';
import { cors } from './middleware/cors.js';
import { errorHandler, HttpError } from './middleware/errors.js';

export const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1); // Render đứng trước BE một lớp proxy
app.use(cors)
app.use(express.json({ limit: '1mb' }));

app.get("/", (req, res) => {
  res.status(200).json({
    message: "Backend is running!"
  });
});

// Render call api này để check BE sẵn sàng
app.get('/api/health', async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok' });
});

app.use((req, res) => {
  throw new HttpError(404, 'Không tìm thấy đường dẫn');
});

app.use(errorHandler);