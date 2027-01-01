import { pool } from '../db.js';
import { listWrongQuestions } from '../routes/attempts.js';
import { startOfVietnamDay } from './aiGuard.js';
import { getCurrentCourse, getNextMaterial } from './profileStats.js';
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
    return Number(row.total);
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

// Trang chủ giáo viên, đúng dạng TeacherDashboard trong API-CAN-CO.md.
// Chưa có bảng đóng góp và đề ôn bù nên hai ô đó trả 0 và null.
async function getTeacherDashboard(id) {
    const [questionCount, setCount, classCount, requests, openAssignments] = await Promise.all([
        count('SELECT COUNT(*) AS total FROM questions WHERE owner_id = $1 AND deleted_at IS NULL', [id]),
        count('SELECT COUNT(*) AS total FROM quiz_sets WHERE owner_id = $1 AND deleted_at IS NULL', [id]),
        count('SELECT COUNT(*) AS total FROM classes WHERE teacher_id = $1 AND is_archived = FALSE', [id]),
        pool.query(
            `SELECT r.class_id AS "classId", COUNT(*) OVER () AS total
         FROM class_requests r JOIN classes c ON c.id = r.class_id
         WHERE c.teacher_id = $1 AND c.is_archived = FALSE AND r.status = 'pending'
         ORDER BY c.id LIMIT 1`,
            [id]
        ),
        pool.query(
            `SELECT a.id, a.title, c.name AS "className",
              (SELECT COUNT(*) FROM class_members m WHERE m.class_id = c.id) AS "memberCount",
              (SELECT COUNT(DISTINCT t.student_id) FROM attempts t WHERE t.assignment_id = a.id AND t.submitted_at IS NOT NULL) AS "submittedCount",
              a.closes_at AS "closesAt"
         FROM assignments a JOIN classes c ON c.id = a.class_id
         WHERE c.teacher_id = $1 AND c.is_archived = FALSE AND a.canceled_at IS NULL
           AND a.opens_at <= NOW() AND (a.closes_at IS NULL OR a.closes_at > NOW())
         ORDER BY a.closes_at ASC NULLS LAST, a.id`,
            [id]
        ),
    ]);
    const firstRequest = requests.rows[0];
    return {
        questionCount,
        setCount,
        classCount,
        pendingContributionCount: 0,
        joinRequestCount: firstRequest ? Number(firstRequest.total) : 0,
        joinRequestClassId: firstRequest?.classId ?? null,
        makeupAssignmentId: null,
        openAssignments: openAssignments.rows.map((row) => ({
            ...row,
            memberCount: Number(row.memberCount),
            submittedCount: Number(row.submittedCount),
        })),
    };
}

// Trang chủ quản trị viên, đúng dạng AdminDashboard. Số lượt AI tính theo ngày giờ Việt Nam.
async function getAdminDashboard() {
    const today = startOfVietnamDay();
    const [userCount, lockedCount, inactiveSubjectCount, ai] = await Promise.all([
        count('SELECT COUNT(*) AS total FROM users', []),
        count('SELECT COUNT(*) AS total FROM users WHERE is_locked = TRUE', []),
        count('SELECT COUNT(*) AS total FROM subjects WHERE is_active = FALSE', []),
        pool.query(
            `SELECT COUNT(*) AS "aiCallCount", COUNT(*) FILTER (WHERE status = 'error') AS "aiErrorCount"
         FROM ai_usage WHERE created_at >= $1`,
            [today]
        ),
    ]);
    return {
        userCount,
        lockedCount,
        inactiveSubjectCount,
        aiCallCount: Number(ai.rows[0].aiCallCount),
        aiErrorCount: Number(ai.rows[0].aiErrorCount),
    };
}

// Bài kiểm tra của lớp: đang mở, sắp mở, và ba kết quả gần nhất (theo TestDashboard trong API-CAN-CO.md).
async function getTestDashboard(studentId) {
    const { open, upcoming } = await getMyAssignments(studentId);
    const { rows: attempts } = await pool.query(
        `SELECT t.id AS "attemptId", t.assignment_id AS "assignmentId", t.submitted_at AS "submittedAt", t.score, a.title
     FROM attempts t JOIN assignments a ON a.id = t.assignment_id
     WHERE t.student_id = $1 AND a.kind = 'test' ORDER BY t.id DESC`,
        [studentId]
    );
    // Mỗi bài lấy lượt mới nhất
    const latest = new Map();
    for (const row of attempts) if (!latest.has(row.assignmentId)) latest.set(row.assignmentId, row);
    const withStatus = (test) => {
        const attempt = latest.get(test.id);
        const attemptStatus = !attempt ? 'none' : attempt.submittedAt ? 'submitted' : 'doing';
        return { ...test, attemptId: attempt?.attemptId ?? null, attemptStatus };
    };
    const openTests = open.map(withStatus);
    const upcomingTests = upcoming.map(withStatus);
    const recentResults = attempts
        .filter((row) => row.submittedAt)
        .slice(0, 3)
        .map(({ attemptId, title, submittedAt, score }) => ({ attemptId, title, submittedAt, score }));
    return {
        waitingTestCount: openTests.filter((test) => test.attemptStatus !== 'submitted').length,
        openTests,
        upcomingTests,
        recentResults,
    };
}

// Lượt ôn đang làm dở (không phải bài kiểm tra), hoặc null. Lượt đã hết giờ không tính.
async function getDoingPractice(studentId) {
    const { rows } = await pool.query(
        `SELECT t.id AS "attemptId", COALESCE(a.title, 'Luyện câu sai') AS title
     FROM attempts t LEFT JOIN assignments a ON a.id = t.assignment_id
     WHERE t.student_id = $1 AND t.submitted_at IS NULL AND (a.id IS NULL OR a.kind <> 'test')
       AND (t.expires_at IS NULL OR t.expires_at > NOW())
     ORDER BY t.started_at DESC LIMIT 1`,
        [studentId]
    );
    return rows[0] ?? null;
}

// Lượt đã nộp gần nhất có điểm và đã được hiện. Không có thì null.
async function getLastResult(studentId) {
    const { rows } = await pool.query(
        `SELECT t.id AS "attemptId", COALESCE(a.title, 'Luyện câu sai') AS title,
            t.score::float AS score, t.submitted_at AS "submittedAt"
     FROM attempts t LEFT JOIN assignments a ON a.id = t.assignment_id
     WHERE t.student_id = $1 AND t.submitted_at IS NOT NULL AND t.score IS NOT NULL
       AND (t.assignment_id IS NULL OR a.result_release = 'submit' OR a.closes_at <= NOW())
     ORDER BY t.submitted_at DESC LIMIT 1`,
        [studentId]
    );
    return rows[0] ?? null;
}

// Các ô số liệu và việc nên làm của trang chủ ôn tập, đúng PracticeDashboard trong API-CAN-CO.md.
function getPracticeTasks(id) {
    return {
        course: () => getCurrentCourse(id),
        nextItem: async () => {
            const course = await getCurrentCourse(id);
            return course ? getNextMaterial(id, course.courseTermId) : null;
        },
        doing: () => getDoingPractice(id),
        lastResult: () => getLastResult(id),
        doneCount: () => count('SELECT COUNT(*) AS total FROM attempts WHERE student_id = $1 AND submitted_at IS NOT NULL', [id]),
        wrongCount: async () => (await listWrongQuestions(id)).length,
        waitingTestCount: async () => (await getTestDashboard(id)).waitingTestCount,
        // Chưa có bảng đóng góp, nên luôn là 0
        sentContributionCount: () => 0,
    };
}

function getStudentTasks(id, mode) {
    const common = {
        hasClass: () => hasClass(id),
        hasPendingRequest: async () => {
            const { rows } = await pool.query("SELECT 1 FROM class_requests WHERE student_id = $1 AND status = 'pending' LIMIT 1", [id]);
            return rows.length > 0;
        },
    };
    if (mode === 'test') return { ...common, tests: () => getTestDashboard(id) };
    return {
        ...common,
        subjects: () => getSubjects(id),
        ...getPracticeTasks(id),
    };
}

const NO_TESTS = { waitingTestCount: 0, openTests: [], upcomingTests: [], recentResults: [] };

export async function getDashboard(user, mode) {
    if (user.role === 'teacher') return getTeacherDashboard(user.id);
    if (user.role === 'admin') return getAdminDashboard();
    const data = await collect(getStudentTasks(user.id, mode));
    if (mode !== 'test') return data;
    // Các trường của TestDashboard nằm ở mức trên cùng, không lồng trong ô tests
    const { tests, ...rest } = data;
    return { ...rest, ...(tests ?? NO_TESTS) };
}
