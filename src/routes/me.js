import { Router } from 'express';
import { z } from 'zod';
import { pool, update } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { checkMajor, fullNameSchema, placeSchema, studentCodeSchema } from '../services/accountSchemas.js';
import { birthYearSchema } from '../services/birthYear.js';
import { getDashboard } from '../services/dashboard.js';
import { getProfile } from '../services/users.js';

export const meRouter = Router();
meRouter.use(requireRole('teacher', 'student', 'admin'));

meRouter.get('/', async (req, res) => {
    res.json(await getProfile(req.user.id));
});

// Chỉ các trường ghi ở đây được sửa. email, role, id gửi kèm sẽ bị Zod bỏ đi.
const baseSchema = z.object({ fullName: fullNameSchema, birthYear: birthYearSchema }).partial();
const studentSchema = baseSchema.extend({
    school: z.string().trim().max(150).nullish(),
    studentCode: studentCodeSchema.optional(),
});
const PLACE_FIELDS = ['level', 'majorId', 'studyYear'];

meRouter.patch('/', async (req, res) => {
    const isStudent = req.user.role === 'student';
    const data = (isStudent ? studentSchema : baseSchema).parse(req.body);
    const columns = {
        full_name: data.fullName,
        birth_year: data.birthYear,
        student_code: data.studentCode,
        school: data.school === undefined ? undefined : data.school || null,
    };
    // Đổi nơi học thì phải gửi đủ bậc, ngành và năm học.
    if (isStudent && PLACE_FIELDS.some((name) => req.body?.[name] !== undefined)) {
        const place = placeSchema.parse(req.body);
        await checkMajor(place);
        Object.assign(columns, { level: place.level, major_id: place.majorId, study_year: place.studyYear });
    }
    const changes = Object.fromEntries(Object.entries(columns).filter(([, value]) => value !== undefined));
    await update(pool, 'users', req.user.id, changes);
    res.json(await getProfile(req.user.id));
});

meRouter.get('/dashboard', async (req, res) => {
    const { mode } = z.object({ mode: z.enum(['practice', 'test']).default('practice') }).parse(req.query);
    res.json(await getDashboard(req.user, mode));
});