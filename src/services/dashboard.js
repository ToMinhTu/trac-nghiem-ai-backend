import { pool } from '../db.js';
import { startOfVietnamDay } from './aiGuard.js';
import { getWeakestTopic } from './learningPath.js';
import { getPersonalStats } from './profileStats.js';
import { getMyAssignments } from './myAssignments.js';
import { getProgress } from './studyQueries.js';

// Chạy mọi ô số liệu cùng lúc. Ô nào lỗi thì tên ô đó nằm trong failed, các ô khác vẫn hiện (A5).
async function collect(tasks) {
    const names = Object.keys(tasks);
    const results = await Promise.allSettled(names.map((name) => tasks[name]()));
    const data = { failed: [] };
    results.forEach((result, index) => {
        if (result.status === 'fulfilled') data[names[index]] = result.value;
        else {
            console.error(`Trang chủ, ô ${names[index]}:`, result.reason.message);
            data.failed.push(names[index]);
        }
    });
    return data;
}

async function count(sql, params) {
    const { rows: [row] } = await pool.query(sql, params);
    return row.total;
}

// Môn của ngành, môn của năm đang học đứng trước.
async function getSubjects(studentId) {
    const { rows } = await pool.query(
        `SELECT ct.id AS "courseTermId", s.id AS "subjectId", s.name AS "subjectName", ct.category,
       ct.year_no AS "yearNo", ct.term_no AS "termNo"
     FROM users u JOIN course_terms ct ON ct.major_id = u.major_id JOIN subjects s ON s.id = ct.subject_id
     WHERE u.id = $1 AND s.is_active
     ORDER BY ct.year_no = u.study_year DESC, ct.year_no, ct.term_no, ct.id`,
        [studentId]
    );
    const progress = await getProgress(studentId, rows.map((row) => row.courseTermId));
    for (const row of rows) row.progress = progress.get(row.courseTermId);
    return rows;
}

// Bài làm dở, để hiện thanh nhắc kèm giờ còn lại.
async function getUnfinished(studentId) {
    const { rows } = await pool.query(
        `SELECT t.id AS "attemptId", a.title, a.kind, t.expires_at AS "expiresAt"
     FROM attempts t JOIN assignments a ON a.id = t.assignment_id
     WHERE t.student_id = $1 AND t.submitted_at IS NULL AND t.expires_at > NOW() ORDER BY t.expires_at`,
        [studentId]
    );
    return rows.map(({ expiresAt, ...row }) => ({
        ...row,
        remainingSeconds: Math.max(0, Math.ceil((expiresAt.getTime() - Date.now()) / 1000)),
    }));
}

async function getRecentResults(studentId) {
    const { rows } = await pool.query(
        `SELECT t.id AS "attemptId", a.title, c.name AS "className", t.score, t.submitted_at AS "submittedAt"
     FROM attempts t JOIN assignments a ON a.id = t.assignment_id LEFT JOIN classes c ON c.id = a.class_id
     WHERE t.student_id = $1 AND a.kind = 'test' AND t.submitted_at IS NOT NULL ORDER BY t.submitted_at DESC LIMIT 5`,
        [studentId]
    );
    return rows;
}

// Bài đang mở của giáo viên, bài sắp đóng nhất đứng đầu.
async function getOpenAssignments(teacherId) {
    const { rows } = await pool.query(
        `SELECT a.id, a.title, a.kind, c.name AS "className", a.closes_at AS "closesAt",
       (SELECT COUNT(DISTINCT t.student_id) FROM attempts t
        WHERE t.assignment_id = a.id AND t.submitted_at IS NOT NULL) AS "submittedCount",
       (SELECT COUNT(*) FROM class_members cm WHERE cm.class_id = a.class_id) AS "memberCount"
     FROM assignments a JOIN classes c ON c.id = a.class_id
     WHERE a.teacher_id = $1 AND a.practice_set_id IS NULL AND a.canceled_at IS NULL
       AND a.opens_at <= NOW() AND a.closes_at > NOW() ORDER BY a.closes_at`,
        [teacherId]
    );
    const soon = Date.now() + 24 * 3600_000;
    return rows.map((row) => ({ ...row, isClosingSoon: row.closesAt.getTime() <= soon }));
}

// Mục nên học tiếp: tài liệu đầu tiên chưa đọc, ưu tiên môn của năm đang học.
async function getNextMaterial(studentId) {
    const { rows: [row] } = await pool.query(
        `SELECT m.id AS "materialId", m.title, m.read_minutes AS "readMinutes", s.name AS "subjectName", ct.id AS "courseTermId"
     FROM users u
     JOIN course_terms ct ON ct.major_id = u.major_id
     JOIN subjects s ON s.id = ct.subject_id
     JOIN study_materials m ON m.course_term_id = ct.id AND m.deleted_at IS NULL
     LEFT JOIN material_progress p ON p.material_id = m.id AND p.user_id = u.id
     WHERE u.id = $1 AND p.material_id IS NULL
     ORDER BY ct.year_no = u.study_year DESC, ct.year_no, ct.term_no, m.topic_id, m.id LIMIT 1`,
        [studentId]
    );
    return row ?? null;
}

const hasClass = async (studentId) =>
    (await count('SELECT COUNT(*) AS total FROM class_members WHERE student_id = $1', [studentId])) > 0;

function getTeacherTasks(id) {
    return {
        classCount: () => count('SELECT COUNT(*) AS total FROM classes WHERE teacher_id = $1 AND is_archived = FALSE', [id]),
        pendingRequests: () =>
            count(
                `SELECT COUNT(*) AS total FROM class_requests r JOIN classes c ON c.id = r.class_id
         WHERE c.teacher_id = $1 AND r.status = 'pending' AND c.is_archived = FALSE`,
                [id]
            ),
        questionCount: () => count('SELECT COUNT(*) AS total FROM questions WHERE owner_id = $1 AND deleted_at IS NULL', [id]),
        openAssignments: () => getOpenAssignments(id),
        pendingContributions: () =>
            count(
                `SELECT COUNT(*) AS total FROM set_contributions c JOIN quiz_sets s ON s.id = c.set_id
         WHERE s.owner_id = $1 AND s.deleted_at IS NULL AND c.status = 'pending'`,
                [id]
            ),
    };
}

function getStudentTasks(id, mode) {
    const common = {
        hasClass: () => hasClass(id),
        unfinished: () => getUnfinished(id),
    };
    if (mode === 'test') {
        return {
            ...common,
            assignments: async () => {
                const { open, upcoming } = await getMyAssignments(id);
                return { open, upcoming };
            },
            recentResults: () => getRecentResults(id),
        };
    }
    return {
        ...common,
        subjects: () => getSubjects(id),
        nextMaterial: () => getNextMaterial(id),
        weakestTopic: () => getWeakestTopic(id),
        stats: () => getPersonalStats(id),
    };
}

function getAdminTasks() {
    return {
        users: async () => {
            const { rows } = await pool.query('SELECT role, COUNT(*) AS total FROM users GROUP BY role');
            return { teacher: 0, student: 0, admin: 0, ...Object.fromEntries(rows.map((row) => [row.role, row.total])) };
        },
        aiToday: async () => {
            const { rows: [row] } = await pool.query(
                "SELECT COUNT(*) AS calls, COUNT(*) FILTER (WHERE status = 'error') AS errors FROM ai_usage WHERE created_at >= $1",
                [startOfVietnamDay()]
            );
            return row;
        },
    };
}

export function getDashboard(user, mode) {
    if (user.role === 'teacher') return collect(getTeacherTasks(user.id));
    if (user.role === 'admin') return collect(getAdminTasks());
    return collect(getStudentTasks(user.id, mode));
}