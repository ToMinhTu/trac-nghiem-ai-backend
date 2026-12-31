import express from 'express';
import { pool } from './db.js';
import { cors } from './middleware/cors.js';
import { errorHandler, HttpError } from './middleware/errors.js';
import { authRouter } from './routes/auth.js';
import { catalogRouter, subjectsRouter, topicsRouter } from './routes/catalog.js';
import { classesRouter, classRequestsRouter } from './routes/classes.js';
import { materialsRouter } from './routes/materials.js';
import { meRouter } from './routes/me.js';
import { myClassesRouter } from './routes/myClasses.js';
import { notificationsRouter } from './routes/notifications.js';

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

app.use('/api/auth', authRouter);
app.use('/api/catalog', catalogRouter);
app.use('/api/subjects', subjectsRouter);
app.use('/api/topics', topicsRouter);
// Các đường dẫn con của /api/me phải đứng trước meRouter.
app.use('/api/me', myClassesRouter);
app.use('/api/me', meRouter);
app.use('/api/classes', classesRouter);
app.use('/api/class-requests', classRequestsRouter);
app.use('/api/materials', materialsRouter);
app.use('/api/notifications', notificationsRouter);

app.use((req, res) => {
  throw new HttpError(404, 'Không tìm thấy đường dẫn');
});

app.use(errorHandler);