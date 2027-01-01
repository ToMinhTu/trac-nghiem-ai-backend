import { pool } from '../db.js';

// Thông tin cần cho mỗi yêu cầu: vai trò, trạng thái khóa và phiên bản token hiện tại.
export async function findSessionUser(userId) {
    const { rows: [user] } = await pool.query(
        'SELECT id, role, is_locked AS "isLocked", token_version AS "tokenVersion" FROM users WHERE id = $1',
        [userId]
    );
    return user;
}

// Hồ sơ của chính người dùng. Không dùng hàm này để trả thông tin người khác, vì có năm sinh.
export async function getProfile(userId) {
    const { rows: [user] } = await pool.query(
        `SELECT u.id, u.full_name AS "fullName", u.email, u.role, u.level, u.major_id AS "majorId", m.name AS "majorName",
       u.study_year AS "studyYear", u.student_code AS "studentCode", u.birth_year AS "birthYear", u.school,
       u.practice_code AS "practiceCode", u.created_at AS "createdAt"
     FROM users u LEFT JOIN majors m ON m.id = u.major_id WHERE u.id = $1`,
        [userId]
    );
    if (!user) return user;
    return { ...user, classes: await getProfileClasses(user) };
}

// Lớp hiển thị ở Hồ sơ: giáo viên là lớp đang dạy, sinh viên là lớp đã vào. Quản trị viên không có.
async function getProfileClasses({ id, role }) {
    if (role === 'teacher') {
        const { rows } = await pool.query(
            'SELECT id, name FROM classes WHERE teacher_id = $1 AND is_archived = FALSE ORDER BY id',
            [id]
        );
        return rows;
    }
    if (role === 'student') {
        const { rows } = await pool.query(
            `SELECT c.id, c.name FROM class_members m JOIN classes c ON c.id = m.class_id
       WHERE m.student_id = $1 ORDER BY c.id`,
            [id]
        );
        return rows;
    }
    return [];
}