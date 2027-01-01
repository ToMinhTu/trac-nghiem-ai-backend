// Tạo tài khoản, lớp, câu hỏi, bộ đề, bài giao và bài làm mẫu. Chạy sau db:migrate và db:seed-catalog.
import bcrypt from 'bcryptjs';
import { insert, insertMany, pool, withTransaction } from '../src/db.js';
import { createAssignment } from '../src/services/assignments.js';
import { startAttempt, submitAttempt } from '../src/services/attemptRunner.js';
import { findOrCreateTopic, insertQuestion } from '../src/services/questions.js';
import { createSet } from '../src/services/sets.js';
import { ACCOUNTS, DATABASE_QUESTIONS, SOFTWARE_QUESTIONS } from './demo-data.js';

const PASSWORD = process.env.DEMO_PASSWORD || 'demo1234';
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const fromNow = (ms) => new Date(Date.now() + ms);

const { rows: [existing] } = await pool.query("SELECT id FROM users WHERE email = 'gv@demo.vn'");
if (existing) console.log('Đã có dữ liệu mẫu, không tạo thêm');
else await seed();
await pool.end();

async function findTerm(subjectName, level) {
    const { rows: [term] } = await pool.query(
        `SELECT ct.id, ct.subject_id AS "subjectId", ct.major_id AS "majorId"
     FROM course_terms ct JOIN subjects s ON s.id = ct.subject_id JOIN majors m ON m.id = ct.major_id
     WHERE s.name = $1 AND m.level = $2 AND m.name = 'Công nghệ thông tin'`,
        [subjectName, level]
    );
    if (!term) throw new Error('Chưa có danh mục. Hãy chạy npm run db:seed-catalog trước');
    return term;
}

async function createAccounts(majors) {
    const passwordHash = await bcrypt.hash(PASSWORD, 10);
    const ids = {};
    for (const account of ACCOUNTS) {
        const { key, fullName, email, role, studentCode = null, studyYear = null, practiceCode = null } = account;
        const level = role === 'student' ? (account.level ?? 'university') : null;
        ids[key] = await insert(pool, 'users', {
            full_name: fullName,
            email,
            password_hash: passwordHash,
            role,
            email_verified_at: new Date(),
            birth_year: account.birthYear ?? (role === 'student' ? 2005 : null),
            practice_code: practiceCode,
            student_code: studentCode,
            level,
            major_id: level && majors[level],
            study_year: studyYear,
        });
    }
    return ids;
}

// Trả { k1: 12, k2: 13, ... } để chọn câu theo mã khi tạo bộ đề.
async function createQuestions(ownerId, subjectId, questions) {
    return withTransaction(async (conn) => {
        const ids = {};
        for (const [key, type, topicName, difficulty, content, options, correct, explanation] of questions) {
            ids[key] = await insertQuestion(conn, ownerId, {
                topicId: await findOrCreateTopic(conn, subjectId, topicName),
                type,
                content,
                difficulty,
                explanation,
                options: options.map((text, index) => ({ content: text, isCorrect: correct.includes(index) })),
            });
        }
        return ids;
    });
}

// Cho một sinh viên làm bài bằng đúng các hàm của trang web. isWrong(chủ đề, vị trí) cho biết câu nào cố ý chọn sai.
async function answerAndSubmit(assignmentId, studentId, isWrong) {
    const { id } = await startAttempt(assignmentId, studentId);
    const { rows } = await pool.query(
        `SELECT vq.id, vq.snapshot FROM attempt_answers aa JOIN version_questions vq ON vq.id = aa.version_question_id
     WHERE aa.attempt_id = $1 ORDER BY vq.position`,
        [id]
    );
    for (const [index, { id: questionId, snapshot }] of rows.entries()) {
        const wrong = isWrong(snapshot.topicName, index);
        const selected = snapshot.options.filter((option) => option.isCorrect !== wrong).map((option) => option.key);
        const keys = snapshot.type === 'multiple' ? selected : selected.slice(0, 1);
        await pool.query('UPDATE attempt_answers SET selected = $1 WHERE attempt_id = $2 AND version_question_id = $3', [
            JSON.stringify(keys),
            id,
            questionId,
        ]);
    }
    await submitAttempt(id, 'manual');
    return id;
}

async function seed() {
    const software = await findTerm('Công nghệ phần mềm', 'university');
    const database = await findTerm('Cơ sở dữ liệu', 'college');
    const ids = await createAccounts({ university: software.majorId, college: database.majorId });

    // Lớp có mã cố định, để tài liệu và phần trình diễn dùng được.
    const classId = await insert(pool, 'classes', {
        teacher_id: ids.gv,
        subject_id: software.subjectId,
        name: 'CNPM K21 nhóm 2',
        term_name: 'Học kì 1, 2026-2027',
        join_code: 'H4TW9X',
    });
    const members = ['sv', 'bao', 'chi', 'duy', 'han', 'khoa'].map((key) => ids[key]);
    await insertMany(pool, 'class_members', ['class_id', 'student_id', 'joined_at'], members.map((id) => [classId, id, fromNow(-20 * DAY)]));

    const q = await createQuestions(ids.gv, software.subjectId, SOFTWARE_QUESTIONS);
    const d = await createQuestions(ids.gv2, database.subjectId, DATABASE_QUESTIONS);
    const common = { subjectId: software.subjectId, courseTermId: software.id, description: '', durationMinutes: 20, classId: null };
    const midterm = await createSet(ids.gv, { ...common, kind: 'test', title: 'Tổng hợp chương 1 đến 3', questionIds: [q.q1, q.q2, q.q3, q.y1, q.y2, q.y4, q.m1, q.m2, q.m3] });
    const testing = await createSet(ids.gv, { ...common, kind: 'test', title: 'Kiểm thử phần mềm', questionIds: [q.k1, q.k2, q.k3, q.k4, q.k5] });

    const assignment = {
        classId,
        kind: 'test',
        durationMinutes: 20,
        shuffleQuestions: true,
        shuffleOptions: true,
        resultRelease: 'close',
        sendReminder: false,
        confirmWarnings: true,
    };
    // Bài đã đóng, đủ 5 bài nộp và yếu rõ ở chương Mô hình hóa, để trình diễn AI nhận xét lớp và đề ôn bù. Khoa không làm nên ghi Vắng.
    const closed = await createAssignment(ids.gv, { ...assignment, setId: midterm, title: 'Kiểm tra chương 1 đến 3', opensAt: fromNow(-1000), closesAt: fromNow(HOUR) });
    const wrongCounts = { sv: 1, bao: 2, chi: 3, duy: 3, han: 0 };
    for (const [key, count] of Object.entries(wrongCounts)) {
        await answerAndSubmit(closed.id, ids[key], (topic, index) => (topic === 'Mô hình hóa' ? index - 6 < count : count === 3 && index === 1));
    }
    // Lùi mọi mốc giờ về 4 ngày trước.
    await pool.query(`UPDATE assignments SET opens_at = $1, closes_at = $2 WHERE id = $3`, [fromNow(-4 * DAY), fromNow(-3 * DAY), closed.id]);
    await pool.query(
        `UPDATE attempts SET started_at = $1::timestamptz, submitted_at = $1::timestamptz + INTERVAL '9 minutes',
       expires_at = $1::timestamptz + INTERVAL '20 minutes' WHERE assignment_id = $2`,
        [fromNow(-4 * DAY + HOUR), closed.id]
    );

    // Bài đang mở và bài sắp mở.
    await createAssignment(ids.gv, { ...assignment, setId: testing, title: 'Kiểm tra chương 4: Kiểm thử', opensAt: fromNow(-HOUR), closesAt: fromNow(26 * HOUR) });
    await createAssignment(ids.gv, { ...assignment, setId: midterm, title: 'Kiểm tra cuối kì', opensAt: fromNow(3 * DAY), closesAt: fromNow(4 * DAY), sendReminder: true });

    // Đề ôn tập công khai. Câu trong đề không nằm trong bài kiểm tra nào chưa đóng (QT12).
    await createSet(ids.gv, { ...common, kind: 'practice', title: 'Thu thập và mô hình hóa yêu cầu', questionIds: [q.y3, q.m4, q.m5], classId });
    await createSet(ids.gv2, { ...common, subjectId: database.subjectId, courseTermId: database.id, kind: 'practice', title: 'Ôn tập SQL cơ bản', questionIds: Object.values(d) });

    console.log(`Đã tạo dữ liệu mẫu. Đăng nhập bằng ${ACCOUNTS.map((account) => account.email).slice(0, 5).join(', ')} hoặc admin@demo.vn, mật khẩu ${PASSWORD}`);
}