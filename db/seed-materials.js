// Tạo tài liệu mẫu cho hai môn. Chạy sau db:seed-demo. Chạy lại không tạo trùng.
import { insert, pool } from '../src/db.js';
import { findOrCreateTopic } from '../src/services/questions.js';

// [bậc, môn, email giáo viên, các tài liệu]. Mỗi tài liệu: [chương, tên, số phút đọc, các đoạn, ví dụ].
const CONTENT = [
    ['college', 'Cơ sở dữ liệu', 'gv2@demo.vn', [
        ['Khóa và quan hệ', 'Bảng, khóa chính và khóa ngoại', 8, ['Dữ liệu được lưu trong các bảng. Khóa chính giúp phân biệt từng dòng, nên giá trị không được trùng và không được để trống (NULL).', 'Khóa ngoại là cột tham chiếu đến một dòng của bảng khác. Nhờ khóa ngoại, hệ quản trị ngăn được dữ liệu trỏ đến dòng không tồn tại.'], 'Bảng SinhVien có khóa chính maSV. Bảng Diem có cột maSV là khóa ngoại trỏ về SinhVien.'],
        ['Khóa và quan hệ', 'Các kiểu quan hệ giữa hai bảng', 7, ['Quan hệ một-nhiều: khóa ngoại nằm ở bảng phía nhiều.', 'Quan hệ nhiều-nhiều: cần một bảng trung gian chứa khóa ngoại của cả hai bảng.'], 'Một sinh viên học nhiều môn và một môn có nhiều sinh viên, nên cần bảng DangKy(maSV, maMon).'],
        ['Truy vấn SQL', 'Đọc dữ liệu với SELECT', 8, ['SELECT chọn cột, FROM chọn bảng, WHERE lọc dòng và ORDER BY sắp xếp kết quả.', 'SELECT chỉ đọc dữ liệu, còn INSERT, UPDATE và DELETE làm thay đổi dữ liệu.'], "SELECT hoTen FROM SinhVien WHERE lop = 'K15' ORDER BY hoTen;"],
        ['Truy vấn SQL', 'Nhóm dữ liệu với GROUP BY và HAVING', 9, ['GROUP BY gom các dòng có cùng giá trị thành một nhóm để đếm, tính tổng hoặc tính trung bình.', 'WHERE lọc dòng trước khi nhóm, còn HAVING lọc nhóm sau khi đã tính.'], 'SELECT lop, COUNT(*) FROM SinhVien GROUP BY lop HAVING COUNT(*) > 30;'],
    ]],
    ['university', 'Công nghệ phần mềm', 'gv@demo.vn', [
        ['Yêu cầu', 'Yêu cầu chức năng và phi chức năng', 8, ['Yêu cầu chức năng nói hệ thống làm được việc gì. Yêu cầu phi chức năng nói về chất lượng như tốc độ, bảo mật và độ tin cậy.', 'Một yêu cầu tốt phải kiểm chứng được, vì vậy nên có số đo cụ thể.'], '"Hệ thống phải chạy nhanh" chưa kiểm chứng được. "Trang danh sách phản hồi dưới 1 giây" thì kiểm chứng được.'],
        ['Mô hình hóa', 'Mô hình hóa với UML', 10, ['Biểu đồ ca sử dụng cho biết ai dùng hệ thống để làm gì. Biểu đồ lớp cho biết các lớp, thuộc tính, phương thức và quan hệ.', 'Biểu đồ tuần tự xếp các thông điệp giữa các đối tượng theo thời gian.'], 'Khi "Rút tiền" luôn cần "Xác thực thẻ", ta dùng quan hệ include từ Rút tiền đến Xác thực thẻ.'],
        ['Quy trình', 'Quy trình phát triển phần mềm', 9, ['Mô hình thác nước làm lần lượt từng giai đoạn, hợp với dự án có yêu cầu rõ và ít thay đổi.', 'Scrum chia công việc thành các Sprint không quá một tháng. Cuối mỗi Sprint, nhóm trình bày sản phẩm và rút kinh nghiệm về cách làm việc.'], 'Dự án thay đổi yêu cầu thường xuyên nên chọn cách làm lặp như Scrum thay cho thác nước.'],
        ['Kiểm thử', 'Các mức kiểm thử', 8, ['Kiểm thử đơn vị kiểm tra từng hàm hoặc lớp. Kiểm thử tích hợp kiểm tra cách các phần làm việc cùng nhau.', 'Kiểm thử hệ thống kiểm tra toàn bộ phần mềm theo đặc tả. Kiểm thử chấp nhận do khách hàng thực hiện.'], 'Sau khi sửa lỗi, nhóm chạy lại các ca kiểm thử cũ. Việc này gọi là kiểm thử hồi quy.'],
    ]],
];

let added = 0;
for (const [level, subjectName, email, materials] of CONTENT) {
    const { rows: [term] } = await pool.query(
        `SELECT ct.id, ct.subject_id AS "subjectId", u.id AS "ownerId"
     FROM course_terms ct JOIN subjects s ON s.id = ct.subject_id JOIN majors m ON m.id = ct.major_id, users u
     WHERE s.name = $1 AND m.level = $2 AND m.name = 'Công nghệ thông tin' AND u.email = $3`,
        [subjectName, level, email]
    );
    if (!term) throw new Error('Chưa có danh mục hoặc tài khoản mẫu. Hãy chạy db:seed-catalog và db:seed-demo trước');
    for (const [topicName, title, readMinutes, paragraphs, example] of materials) {
        const { rows: [old] } = await pool.query('SELECT id FROM study_materials WHERE course_term_id = $1 AND title = $2', [term.id, title]);
        if (old) continue;
        await insert(pool, 'study_materials', {
            course_term_id: term.id,
            topic_id: await findOrCreateTopic(pool, term.subjectId, topicName),
            owner_id: term.ownerId,
            title,
            body: paragraphs.join('\n\n'),
            example,
            read_minutes: readMinutes,
        });
        added += 1;
    }
}
console.log(`Đã thêm ${added} tài liệu`);
await pool.end();