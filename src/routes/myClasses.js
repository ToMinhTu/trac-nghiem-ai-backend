import { Router } from 'express';
import { requireRole } from '../middleware/auth.js';
import { getClassSummary } from '../services/classResults.js';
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
    result.scores = await getMyScores(found.id, req.user.id);
    res.json(result);
});

myClassesRouter.get('/assignments', student, async (req, res) => {
    res.json(await getMyAssignments(req.user.id));
});

// Điểm của chính sinh viên. Lọc ở đây, không gửi cả bảng điểm về cho trình duyệt.
async function getMyScores(classId, studentId) {
    const { tests, students } = await getClassSummary(classId);
    const me = students.find((item) => item.studentId === studentId);
    return {
        average: me.average,
        items: tests
            .filter(({ id }) => me.scores[id])
            .map(({ id, title, answersVisible }) => {
                const { status, attemptId, score, correct, total, minutes } = me.scores[id];
                // Số câu đúng chỉ hiện khi đã được xem đáp án (B5).
                return { assignmentId: id, title, status, attemptId, score, minutes, total, correct: answersVisible ? correct : null };
            }),
    };
}