import { Router } from 'express';
import { requireRole } from '../middleware/auth.js';
import { findVisibleClass, listClassMaterials, listPosts, listStudentClasses } from '../services/classes.js';
import { parseId } from '../services/common.js';
import { getMyAssignments, listClassPracticeSets } from '../services/myAssignments.js';
import { listMyRequests } from './classes.js';

// Trang Lớp của tôi (B5). Khai báo dưới /api/me trong app.js.
export const myClassesRouter = Router();
const student = requireRole('student');

myClassesRouter.get('/classes', student, async (req, res) => {
    res.json(await listStudentClasses(req.user.id));
});

myClassesRouter.get('/class-requests', student, async (req, res) => {
    res.json(await listMyRequests(req.user.id));
});

myClassesRouter.get('/classes/:id', student, async (req, res) => {
    const found = await findVisibleClass(parseId(req), req.user);
    const [posts, materials] = await Promise.all([listPosts(found.id), listClassMaterials(found.id, req.user)]);
    const result = { ...found, posts, materials };
    result.assignments = await getMyAssignments(req.user.id, found.id);
    result.practiceSets = await listClassPracticeSets(found.id);
    res.json(result);
});

myClassesRouter.get('/assignments', student, async (req, res) => {
    res.json(await getMyAssignments(req.user.id));
});