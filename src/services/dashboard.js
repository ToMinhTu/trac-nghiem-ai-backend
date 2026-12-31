import { pool } from '../db.js';
import { getMyAssignments } from './myAssignments.js';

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
    return rows;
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
    };
}

function getStudentTasks(id, mode) {
    const common = {
        hasClass: () => hasClass(id),
    };
    if (mode === 'test') {
        return {
            ...common,
            assignments: async () => {
                const { open, upcoming } = await getMyAssignments(id);
                return { open, upcoming };
            },
        };
    }
    return {
        ...common,
        subjects: () => getSubjects(id),
    };
}

function getAdminTasks() {
    return {
        users: async () => {
            const { rows } = await pool.query('SELECT role, COUNT(*) AS total FROM users GROUP BY role');
            return { teacher: 0, student: 0, admin: 0, ...Object.fromEntries(rows.map((row) => [row.role, row.total])) };
        },
    };
}

export function getDashboard(user, mode) {
    if (user.role === 'teacher') return collect(getTeacherTasks(user.id));
    if (user.role === 'admin') return collect(getAdminTasks());
    return collect(getStudentTasks(user.id, mode));
}