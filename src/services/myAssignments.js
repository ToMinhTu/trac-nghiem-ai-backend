import { pool } from '../db.js';

// Bài của các lớp sinh viên đã vào, chia theo đang mở, sắp mở và đã đóng. Không có câu hỏi trong kết quả.
export async function getMyAssignments(studentId, classId = null) {
    const { rows } = await pool.query(
        `SELECT a.id, a.title, a.kind, a.class_id AS "classId", c.name AS "className", a.opens_at AS "opensAt",
       a.closes_at AS "closesAt", a.duration_minutes AS "durationMinutes",
       (SELECT COUNT(*) FROM version_questions vq WHERE vq.version_id = a.version_id) AS "questionCount",
       e.send_at AS "reminderAt",
       CASE WHEN a.opens_at > NOW() THEN 'upcoming' WHEN a.closes_at > NOW() THEN 'open' ELSE 'closed' END AS status,
       a.result_release AS "resultRelease", a.shuffle_questions AS "shuffleQuestions", a.shuffle_options AS "shuffleOptions",
       u.full_name AS "teacherName",
       NULL::int AS "setId", NULL::int AS "courseTermId",
       -- Các số liệu dưới đây tính theo chính sinh viên đang xem
       (SELECT COUNT(*) FROM attempts t WHERE t.assignment_id = a.id AND t.student_id = $1 AND t.submitted_at IS NOT NULL) AS "submittedCount",
       (SELECT t.id FROM attempts t WHERE t.assignment_id = a.id AND t.student_id = $1 AND t.submitted_at IS NULL
         ORDER BY t.id DESC LIMIT 1) AS "doingAttemptId",
       (SELECT t.id FROM attempts t WHERE t.assignment_id = a.id AND t.student_id = $1 AND t.score IS NOT NULL
         ORDER BY t.score DESC, t.id DESC LIMIT 1) AS "bestAttemptId",
       -- Điểm chỉ hiện khi đề cho phép xem kết quả, giống quy tắc ở Hồ sơ
       CASE WHEN a.result_release = 'submit' OR a.closes_at <= NOW() THEN
         (SELECT MAX(t.score)::float FROM attempts t WHERE t.assignment_id = a.id AND t.student_id = $1)
       END AS "bestScore"
     FROM class_members cm
     JOIN assignments a ON a.class_id = cm.class_id AND a.practice_set_id IS NULL AND a.canceled_at IS NULL
     JOIN classes c ON c.id = a.class_id
     JOIN users u ON u.id = c.teacher_id
     LEFT JOIN LATERAL (
       SELECT send_at FROM assignment_emails
       WHERE assignment_id = a.id AND student_id = cm.student_id AND type = 'reminder' ORDER BY id DESC LIMIT 1
     ) e ON TRUE
     WHERE cm.student_id = $1 AND ($2::int IS NULL OR cm.class_id = $2)
     ORDER BY a.closes_at, a.id`,
        [studentId, classId]
    );
    const pick = (status) => rows.filter((row) => row.status === status);
    return {
        open: pick('open'),
        upcoming: pick('upcoming').sort((a, b) => a.opensAt - b.opensAt),
        closed: pick('closed').reverse(), // bài vừa đóng đứng đầu
    };
}

// Đề ôn tập công khai được giáo viên chọn "Hiện trong lớp" (E6).
export async function listClassPracticeSets(classId) {
    const { rows } = await pool.query(
        `SELECT a.id AS "assignmentId", s.id AS "setId", s.title, a.duration_minutes AS "durationMinutes",
       (SELECT COUNT(*) FROM version_questions vq WHERE vq.version_id = s.current_version_id) AS "questionCount"
     FROM assignments a JOIN quiz_sets s ON s.id = a.practice_set_id
     WHERE a.class_id = $1 AND s.kind = 'practice' AND s.deleted_at IS NULL ORDER BY s.id DESC`,
        [classId]
    );
    return rows;
}