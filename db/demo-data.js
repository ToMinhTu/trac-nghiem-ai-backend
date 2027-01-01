// Dữ liệu mẫu, cùng nội dung với bản mô phỏng giao diện. Tên người và điểm đều là dữ liệu giả.

export const ACCOUNTS = [
    { key: 'gv', fullName: 'Nguyễn Hoài Nam', email: 'gv@demo.vn', role: 'teacher', birthYear: 1985, practiceCode: 'NAM2026' },
    { key: 'gv2', fullName: 'Lê Thu Hà', email: 'gv2@demo.vn', role: 'teacher', birthYear: 1988, practiceCode: 'HA-ONTAP' },
    { key: 'sv', fullName: 'Trần Minh An', email: 'sv@demo.vn', role: 'student', studentCode: '21CN0114', studyYear: 3 },
    { key: 'sv2', fullName: 'Lý Gia Huy', email: 'sv2@demo.vn', role: 'student', studentCode: '21CN0184', studyYear: 3 },
    { key: 'cd', fullName: 'Mai Ngọc Trâm', email: 'cd@demo.vn', role: 'student', studentCode: '25CD0113', studyYear: 1, level: 'college' },
    { key: 'bao', fullName: 'Phạm Quốc Bảo', email: 'bao@demo.vn', role: 'student', studentCode: '21CN0135', studyYear: 3 },
    { key: 'chi', fullName: 'Đỗ Khánh Chi', email: 'chi@demo.vn', role: 'student', studentCode: '21CN0142', studyYear: 3 },
    { key: 'duy', fullName: 'Vũ Đức Duy', email: 'duy@demo.vn', role: 'student', studentCode: '21CN0149', studyYear: 3 },
    { key: 'han', fullName: 'Hoàng Gia Hân', email: 'han@demo.vn', role: 'student', studentCode: '21CN0156', studyYear: 3 },
    { key: 'khoa', fullName: 'Bùi Nhật Khoa', email: 'khoa@demo.vn', role: 'student', studentCode: '21CN0163', studyYear: 3 },
    { key: 'admin', fullName: 'Quản trị viên', email: 'admin@demo.vn', role: 'admin' },
];

const TRUE_FALSE = ['Đúng', 'Sai'];

// [mã, loại, chủ đề, độ khó, nội dung, các lựa chọn, vị trí đáp án đúng, lời giải]
export const SOFTWARE_QUESTIONS = [
    ['k1', 'single', 'Kiểm thử', 'easy', 'Kiểm thử hộp đen thiết kế ca kiểm thử dựa trên điều gì?', ['Cấu trúc mã nguồn', 'Đặc tả yêu cầu', 'Số dòng lệnh', 'Kinh nghiệm của khách hàng'], [1], 'Kiểm thử hộp đen không xem mã nguồn, chỉ so đầu vào và đầu ra với đặc tả.'],
    ['k2', 'single', 'Kiểm thử', 'medium', 'Mục đích chính của kiểm thử hồi quy là gì?', ['Bảo đảm thay đổi không làm hỏng chức năng đã chạy đúng', 'Đo tốc độ gõ của người dùng', 'Thu thập yêu cầu mới', 'Thay thế kiểm thử chấp nhận'], [0], 'Sau mỗi thay đổi, các ca kiểm thử cũ được chạy lại để phát hiện lỗi mới phát sinh.'],
    ['k3', 'single', 'Kiểm thử', 'hard', 'Trường tuổi chấp nhận số nguyên từ 18 đến 60. Bộ dữ liệu nào phù hợp nhất với phân tích giá trị biên?', ['20, 30, 40, 50', '18, 25, 35, 45', '17, 18, 60, 61', '1, 39, 40, 100'], [2], 'Phân tích giá trị biên chọn giá trị tại biên và sát ngoài biên: 17, 18, 60 và 61.'],
    ['k4', 'multiple', 'Kiểm thử', 'medium', 'Những mức nào thuộc kiểm thử phần mềm?', ['Kiểm thử đơn vị', 'Kiểm thử tích hợp', 'Kiểm thử hệ thống', 'Kiểm thử mua sắm'], [0, 1, 2], 'Các mức thường gặp là đơn vị, tích hợp, hệ thống và chấp nhận.'],
    ['k5', 'true_false', 'Kiểm thử', 'easy', 'Kiểm thử có thể chứng minh phần mềm không còn lỗi nào.', TRUE_FALSE, [1], 'Kiểm thử cho thấy có lỗi, không chứng minh được là hết lỗi.'],
    ['y1', 'single', 'Yêu cầu', 'easy', 'Yêu cầu nào sau đây là yêu cầu phi chức năng?', ['Sinh viên nộp được bài', 'Trang danh sách phản hồi dưới 1 giây', 'Giáo viên tạo được đề', 'Quản trị viên khóa được tài khoản'], [1], 'Yêu cầu phi chức năng nói về chất lượng như tốc độ, bảo mật, độ tin cậy.'],
    ['y2', 'single', 'Yêu cầu', 'medium', 'Vì sao câu "hệ thống phải chạy nhanh" chưa phải một yêu cầu tốt?', ['Vì quá ngắn', 'Vì không có số đo để kiểm chứng', 'Vì là yêu cầu chức năng', 'Vì chỉ lập trình viên mới hiểu'], [1], 'Yêu cầu tốt phải kiểm chứng được, ví dụ "phản hồi dưới 1 giây".'],
    ['y3', 'multiple', 'Yêu cầu', 'medium', 'Kỹ thuật nào dùng để thu thập yêu cầu?', ['Phỏng vấn', 'Quan sát người dùng', 'Khảo sát', 'Biên dịch mã nguồn'], [0, 1, 2], 'Phỏng vấn, quan sát và khảo sát đều lấy thông tin từ người dùng.'],
    ['y4', 'true_false', 'Yêu cầu', 'easy', 'Khách hàng có thể thay đổi yêu cầu trong khi dự án đang chạy.', TRUE_FALSE, [0], 'Yêu cầu thường thay đổi, vì vậy cần quy trình quản lý thay đổi.'],
    ['m1', 'single', 'Mô hình hóa', 'medium', 'Quan hệ giữa ca sử dụng "Rút tiền" và "Xác thực thẻ" là gì, nếu rút tiền luôn phải xác thực?', ['Extend từ Rút tiền', 'Kế thừa', 'Include từ Rút tiền đến Xác thực thẻ', 'Không có quan hệ'], [2], 'Bước luôn phải thực hiện được mô tả bằng quan hệ include.'],
    ['m2', 'single', 'Mô hình hóa', 'easy', 'Biểu đồ nào mô tả thứ tự các thông điệp giữa các đối tượng?', ['Biểu đồ lớp', 'Biểu đồ tuần tự', 'Biểu đồ triển khai', 'Biểu đồ gói'], [1], 'Biểu đồ tuần tự xếp các thông điệp theo thời gian.'],
    ['m3', 'true_false', 'Mô hình hóa', 'medium', 'Biểu đồ lớp cho thấy thuộc tính và phương thức của lớp.', TRUE_FALSE, [0], 'Mỗi lớp gồm tên, thuộc tính và phương thức.'],
    ['q1', 'single', 'Quy trình', 'easy', 'Mô hình thác nước hợp với dự án nào nhất?', ['Yêu cầu rõ và ít thay đổi', 'Yêu cầu đổi hằng tuần', 'Chưa biết khách hàng là ai', 'Cần bản dùng thử mỗi tuần'], [0], 'Thác nước làm lần lượt từng giai đoạn nên khó quay lại khi yêu cầu đổi.'],
    ['q2', 'single', 'Quy trình', 'medium', 'Trong Scrum, ai sắp thứ tự ưu tiên cho Product Backlog?', ['Scrum Master', 'Product Owner', 'Người kiểm thử', 'Trưởng phòng nhân sự'], [1], 'Product Owner quyết định việc nào làm trước.'],
    ['q3', 'single', 'Quy trình', 'medium', 'Phát biểu nào đúng về Sprint?', ['Có độ dài cố định, không quá một tháng', 'Có buổi rút kinh nghiệm ở cuối', 'Tạo ra một phần sản phẩm dùng được', 'Tất cả đều đúng'], [3], 'Cả ba đặc điểm đều thuộc về Sprint.'],
    // Chưa nằm trong bài kiểm tra nào, để đề ôn bù có câu lấy từ ngân hàng.
    ['m4', 'single', 'Mô hình hóa', 'medium', 'Quan hệ extend giữa hai ca sử dụng dùng khi nào?', ['Khi một bước chỉ xảy ra trong một số trường hợp', 'Khi một bước luôn phải thực hiện', 'Khi hai lớp kế thừa nhau', 'Khi hai tác nhân giống nhau'], [0], 'Extend mô tả phần mở rộng, chỉ thực hiện khi có điều kiện.'],
    ['m5', 'true_false', 'Mô hình hóa', 'easy', 'Tác nhân trong biểu đồ ca sử dụng có thể là một hệ thống khác.', TRUE_FALSE, [0], 'Tác nhân là người hoặc hệ thống bên ngoài tương tác với phần mềm.'],
];

export const DATABASE_QUESTIONS = [
    ['d1', 'single', 'Khóa và quan hệ', 'easy', 'Khóa chính dùng để làm gì?', ['Phân biệt các dòng trong bảng', 'Sắp xếp các cột', 'Mã hóa dữ liệu', 'Sao lưu bảng'], [0], 'Mỗi dòng có một giá trị khóa chính khác nhau.'],
    ['d2', 'single', 'Khóa và quan hệ', 'medium', 'Một lớp có nhiều bài giao. Khóa ngoại nên đặt ở bảng nào?', ['Bảng lớp', 'Bảng bài giao', 'Cả hai bảng', 'Một bảng thứ ba'], [1], 'Trong quan hệ một-nhiều, khóa ngoại nằm ở bảng phía nhiều.'],
    ['d3', 'single', 'Khóa và quan hệ', 'medium', 'Quan hệ nhiều-nhiều giữa Sinh viên và Môn học thường được lưu bằng cách nào?', ['Một cột danh sách', 'Một bảng trung gian chứa hai khóa ngoại', 'Hai khóa chính trong một bảng', 'Không lưu được'], [1], 'Mỗi dòng của bảng trung gian ghi một cặp sinh viên và môn học.'],
    ['d4', 'true_false', 'Khóa và quan hệ', 'easy', 'Khóa chính được phép nhận giá trị NULL.', TRUE_FALSE, [1], 'Khóa chính phải có giá trị và không trùng.'],
    ['d5', 'multiple', 'Truy vấn SQL', 'hard', 'Câu lệnh nào làm thay đổi dữ liệu trong bảng?', ['INSERT', 'UPDATE', 'DELETE', 'SELECT'], [0, 1, 2], 'SELECT chỉ đọc dữ liệu.'],
    ['d6', 'single', 'Truy vấn SQL', 'medium', 'Mệnh đề nào lọc kết quả sau khi đã nhóm bằng GROUP BY?', ['WHERE', 'HAVING', 'ORDER BY', 'LIMIT'], [1], 'WHERE lọc trước khi nhóm, HAVING lọc sau khi nhóm.'],
];