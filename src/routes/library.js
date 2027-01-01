import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { idSchema, optional, toLike } from '../services/common.js';

export const libraryRouter = Router();

const filterSchema = z.object({
    search: optional(z.string().trim().max(100)),
    level: optional(z.enum(['college', 'university'])),
    majorId: optional(idSchema),
    subject: optional(z.string().trim().max(200)),
    term: optional(z.enum(['hk1', 'hk2'])),
    type: optional(z.enum(['material', 'set'])),
});

// Thêm điều kiện lọc vào câu SQL. Giá trị luôn đi qua $n.
function filterSql(filters, titleColumn, params) {
    const parts = [];
    const add = (sql, value) => {
        params.push(value);
        parts.push(`${sql} $${params.length}`);
    };
    if (filters.search) add(`${titleColumn} ILIKE`, toLike(filters.search));
    if (filters.level) add('mj.level =', filters.level);
    if (filters.majorId) add('ct.major_id =', filters.majorId);
    if (filters.subject) add('s.name =', filters.subject);
    if (filters.term) add("('hk' || ct.term_no) =", filters.term);
    return parts.map((part) => ` AND ${part}`).join('');
}

const COURSE_JOIN = `JOIN course_terms ct ON ct.id = COURSE_REF
  JOIN subjects s ON s.id = ct.subject_id
  JOIN majors mj ON mj.id = ct.major_id`;

// Tài liệu: mọi tài liệu chưa xóa. Sinh viên thấy được tất cả ngành và học kì (theo yêu cầu thư viện ôn tập).
async function findMaterials(studentId, filters) {
    const params = [studentId];
    const where = filterSql(filters, 'm.title', params);
    const { rows } = await pool.query(
        `SELECT m.id, m.title, m.read_minutes AS "readMinutes", ct.id AS "courseTermId", s.name AS "subjectName",
       mj.level, mj.id AS "majorId", mj.name AS "majorName", ct.year_no AS "studyYear", ct.term_no AS "termNo",
       EXISTS (SELECT 1 FROM material_progress p WHERE p.material_id = m.id AND p.user_id = $1) AS "isRead"
     FROM study_materials m
     ${COURSE_JOIN.replace('COURSE_REF', 'm.course_term_id')}
     WHERE m.deleted_at IS NULL${where}`,
        params
    );
    return rows.map(({ termNo, ...row }) => ({ ...row, term: `hk${termNo}`, kind: 'material' }));
}

// Đề ôn tập công khai. id là mã bài giao (assignments.id) để vào làm bài.
async function findSets(studentId, filters) {
    const params = [studentId];
    const where = filterSql(filters, 's2.title', params);
    const { rows } = await pool.query(
        `SELECT pa.id, s2.title, pa.duration_minutes AS "durationMinutes", s2.course_term_id AS "courseTermId",
       s.name AS "subjectName", mj.level, mj.id AS "majorId", mj.name AS "majorName",
       ct.year_no AS "studyYear", ct.term_no AS "termNo",
       (SELECT COUNT(*) FROM version_questions vq WHERE vq.version_id = s2.current_version_id) AS "questionCount",
       (SELECT json_build_object('count', COUNT(*), 'average', COALESCE(ROUND(AVG(r.stars), 2), 0))
          FROM set_ratings r WHERE r.set_id = s2.id) AS rating,
       (SELECT MAX(t.score) FROM attempts t WHERE t.assignment_id = pa.id AND t.student_id = $1 AND t.submitted_at IS NOT NULL) AS "bestScore",
       (SELECT COUNT(*) FROM attempts t WHERE t.assignment_id = pa.id AND t.student_id = $1 AND t.submitted_at IS NOT NULL) AS "submittedCount",
       (SELECT t.id FROM attempts t WHERE t.assignment_id = pa.id AND t.student_id = $1 AND t.submitted_at IS NULL
          ORDER BY t.id DESC LIMIT 1) AS "doingAttemptId"
     FROM quiz_sets s2
     JOIN assignments pa ON pa.practice_set_id = s2.id AND pa.canceled_at IS NULL
     ${COURSE_JOIN.replace('COURSE_REF', 's2.course_term_id')}
     WHERE s2.kind = 'practice' AND s2.deleted_at IS NULL${where}`,
        params
    );
    return rows.map(({ termNo, ...row }) => ({ ...row, term: `hk${termNo}`, kind: 'set' }));
}

// Các bậc và ngành của môn đã lọc, để chọn môn trong bộ lọc.
async function findSubjectNames(filters) {
    const params = [];
    const where = filterSql({ level: filters.level, majorId: filters.majorId }, 'ct.id::text', params);
    const { rows } = await pool.query(
        `SELECT DISTINCT s.name FROM course_terms ct
     JOIN subjects s ON s.id = ct.subject_id
     JOIN majors mj ON mj.id = ct.major_id
     WHERE (EXISTS (SELECT 1 FROM study_materials m WHERE m.course_term_id = ct.id AND m.deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM quiz_sets q WHERE q.course_term_id = ct.id AND q.kind = 'practice' AND q.deleted_at IS NULL))${where}
     ORDER BY s.name`,
        params
    );
    return rows.map((row) => row.name);
}

// Gom tài liệu và đề ôn theo môn và học kì. Mỗi nhóm là một course term.
libraryRouter.get('/', requireRole('teacher', 'student'), async (req, res) => {
    const filters = filterSchema.parse(req.query);
    const [materials, sets, subjectNames] = await Promise.all([
        filters.type === 'set' ? [] : findMaterials(req.user.id, filters),
        filters.type === 'material' ? [] : findSets(req.user.id, filters),
        findSubjectNames(filters),
    ]);

    const groups = new Map();
    const groupOf = (row) => {
        if (!groups.has(row.courseTermId)) {
            groups.set(row.courseTermId, {
                courseTerm: {
                    id: row.courseTermId,
                    subjectName: row.subjectName,
                    level: row.level,
                    majorId: row.majorId,
                    majorName: row.majorName,
                    studyYear: row.studyYear,
                    term: row.term,
                },
                materials: [],
                sets: [],
            });
        }
        return groups.get(row.courseTermId);
    };
    for (const { kind, ...row } of materials) {
        const { isRead, readMinutes, id, title } = row;
        groupOf(row).materials.push({ id, title, readMinutes, isRead });
    }
    for (const { kind, ...row } of sets) {
        const { id, title, questionCount, durationMinutes, rating, bestScore, doingAttemptId, submittedCount } = row;
        groupOf(row).sets.push({ id, title, questionCount, durationMinutes, rating, bestScore, doingAttemptId, submittedCount });
    }

    const list = [...groups.values()].sort((a, b) => a.courseTerm.subjectName.localeCompare(b.courseTerm.subjectName, 'vi'));
    const total = materials.length + sets.length;
    res.json({ total, subjectNames, groups: list });
});
