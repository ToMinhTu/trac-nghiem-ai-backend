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
       u.practice_code AS "practiceCode"
     FROM users u LEFT JOIN majors m ON m.id = u.major_id WHERE u.id = $1`,
        [userId]
    );
    return user;
}