import express from 'express';
import { pool } from './db.js';
import { cors } from './middleware/cors.js';
import { errorHandler, HttpError } from './middleware/errors.js';
import { adminRouter } from './routes/admin.js';
import { aiRouter } from './routes/ai.js';
import { assignmentsRouter } from './routes/assignments.js';
import { attemptsRouter } from './routes/attempts.js';
import { authRouter } from './routes/auth.js';
import { authEmailRouter } from './routes/authEmail.js';
import { catalogRouter, subjectsRouter, topicsRouter } from './routes/catalog.js';
import { classesRouter, classRequestsRouter } from './routes/classes.js';
import { contributionsRouter, setContributionsRouter } from './routes/contributions.js';
import { courseTermsRouter, libraryRouter } from './routes/courseTerms.js';
import { documentsRouter } from './routes/documents.js';
import { imagesRouter } from './routes/images.js';
import { jobsRouter } from './routes/jobs.js';
import { materialsRouter } from './routes/materials.js';
import { meRouter } from './routes/me.js';
import { myClassesRouter } from './routes/myClasses.js';
import { notificationsRouter } from './routes/notifications.js';
import { practiceCodesRouter, publicSetsRouter, setFeedbackRouter } from './routes/publicSets.js';
import { questionFilesRouter } from './routes/questionFiles.js';
import { questionsRouter } from './routes/questions.js';
import { quizSessionsRouter } from './routes/quizSessions.js';
import { assignmentResultsRouter, classResultsRouter } from './routes/results.js';
import { setsRouter } from './routes/sets.js';
import { studyRouter } from './routes/study.js';

export const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1); // Render đứng trước backend một lớp proxy
app.use(cors);
app.use(express.json({ limit: '1mb' }));

// Render gọi đường dẫn này để biết backend đã sẵn sàng.
app.get('/api/health', async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok' });
});

app.use('/api/jobs', jobsRouter);
app.use('/api/auth', authRouter);
app.use('/api/auth', authEmailRouter);
app.use('/api/catalog', catalogRouter);
app.use('/api/subjects', subjectsRouter);
app.use('/api/topics', topicsRouter);
// Các đường dẫn con của /api/me phải đứng trước meRouter.
app.use('/api/me', myClassesRouter);
app.use('/api/me', studyRouter);
app.use('/api/me', meRouter);
app.use('/api/classes', classesRouter);
app.use('/api/class-requests', classRequestsRouter);
app.use('/api/materials', materialsRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/images', imagesRouter);
app.use('/api/questions', questionFilesRouter);
app.use('/api/questions', questionsRouter);
app.use('/api/documents', documentsRouter);
app.use('/api/ai', aiRouter);
app.use('/api/ai', quizSessionsRouter);
app.use('/api/sets', setsRouter);
app.use('/api/assignments', assignmentsRouter);
app.use('/api/attempts', attemptsRouter);
app.use('/api/assignments', assignmentResultsRouter);
app.use('/api/classes', classResultsRouter);
app.use('/api/sets', setFeedbackRouter);
app.use('/api/sets', setContributionsRouter);
app.use('/api/course-terms', courseTermsRouter);
app.use('/api/library', libraryRouter);
app.use('/api/public-sets', publicSetsRouter);
app.use('/api/practice-codes', practiceCodesRouter);
app.use('/api/contributions', contributionsRouter);
app.use('/api/admin', adminRouter);

app.use((req, res) => {
  throw new HttpError(404, 'Không tìm thấy đường dẫn');
});
app.use(errorHandler);