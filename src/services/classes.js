import { pool } from '../db.js';
import { HttpError } from '../middleware/errors.js';

// Các cột trả cho giáo viên. Sinh viên không nhận joinCode, nên dùng toStudentClass ở dưới.
const CLASS_SQL = `SELECT c.id, c.name, c.subject_id AS "subjectId", s.name AS "subjectName", c.term_name AS "termName",
    c.join_code AS "joinCode", c.is_locked AS "isLocked", c.is_archived AS "isArchived",
    c.teacher_id AS "teacherId", u.full_name AS "teacherName",
    (SELECT COUNT(*) FROM class_members m WHERE m.class_id = c.id) AS "memberCount",
    (SELECT COUNT(*) FROM class_requests r WHERE r.class_id = c.id AND r.status = 'pending') AS "pendingCount"
  FROM classes c JOIN subjects s ON s.id = c.subject_id JOIN users u ON u.id = c.teacher_id`;

export const toStudentClass = ({ id, name, subjectId, subjectName, termName, teacherName, isArchived }) => ({
    id,
    name,
    subjectId,
    subjectName,
    termName,
    teacherName,
    isArchived,
});

export async function listTeacherClasses(teacherId) {
    const { rows } = await pool.query(`${CLASS_SQL} WHERE c.teacher_id = $1 ORDER BY c.is_archived, c.id DESC`, [teacherId]);
    return rows;
}

export async function listStudentClasses(studentId) {
    const { rows } = await pool.query(
        `${CLASS_SQL} JOIN class_members me ON me.class_id = c.id AND me.student_id = $1 ORDER BY c.is_archived, me.joined_at DESC`,
        [studentId]
    );
    return rows.map(toStudentClass);
}

// Lớp của chính giáo viên. Lớp của người khác: 404, để không lộ lớp đó có tồn tại.
export async function findOwnClass(classId, teacherId) {
    const { rows: [row] } = await pool.query(`${CLASS_SQL} WHERE c.id = $1 AND c.teacher_id = $2`, [classId, teacherId]);
    if (!row) throw new HttpError(404, 'Không tìm thấy lớp');
    return row;
}

// Giáo viên của lớp hoặc thành viên đã được nhận.
export async function findVisibleClass(classId, user) {
    if (user.role === 'teacher') return findOwnClass(classId, user.id);
    const { rows: [row] } = await pool.query(
        `${CLASS_SQL} JOIN class_members me ON me.class_id = c.id AND me.student_id = $1 WHERE c.id = $2`,
        [user.id, classId]
    );
    if (!row) throw new HttpError(404, 'Không tìm thấy lớp');
    return toStudentClass(row);
}

export async function getMemberIds(db, classId) {
    const { rows } = await db.query('SELECT student_id AS id FROM class_members WHERE class_id = $1', [classId]);
    return rows.map((row) => row.id);
}

export async function listPosts(classId) {
    const { rows } = await pool.query(
        'SELECT id, content, created_at AS "createdAt" FROM class_posts WHERE class_id = $1 ORDER BY id DESC',
        [classId]
    );
    return rows;
}

// Giáo viên thấy số người đã đọc, sinh viên thấy mình đã đọc chưa.
export async function listClassMaterials(classId, user) {
    const { rows } = await pool.query(
        `SELECT m.id, m.title, t.name AS "topicName", m.read_minutes AS "readMinutes", c.added_at AS "addedAt",
       (SELECT COUNT(*) FROM material_progress p JOIN class_members cm ON cm.student_id = p.user_id AND cm.class_id = c.class_id
        WHERE p.material_id = m.id) AS "readCount",
       EXISTS (SELECT 1 FROM material_progress p WHERE p.material_id = m.id AND p.user_id = $1) AS "isDone"
     FROM class_materials c
     JOIN study_materials m ON m.id = c.material_id AND m.deleted_at IS NULL
     JOIN topics t ON t.id = m.topic_id
     WHERE c.class_id = $2 ORDER BY c.added_at DESC, m.id DESC`,
        [user.id, classId]
    );
    return rows.map(({ readCount, isDone, ...row }) =>
        user.role === 'teacher' ? { ...row, readCount } : { ...row, isDone }
    );
}