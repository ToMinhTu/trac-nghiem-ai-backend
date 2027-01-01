# Báo cáo tiến trình theo chức năng

Ngày: 01/01/2027. Phạm vi: các việc làm trong phiên này, theo từng mục trên thanh menu.

Ghi chú chung:
- Phần lớn công việc là sửa backend. Frontend chỉ được sửa với hai file, theo cho phép của bạn: `src/pages/AiQuizPage.jsx` và `src/components/CourseTermPicker.jsx`.
- Code đã đẩy lên GitHub, nhánh `ton`. Backend: commit `1516942` trên `origin/ton`. Frontend: commit `46af38b` trên `origin/ton`. Chi tiết ở mục "Trạng thái repo" cuối báo cáo.

---

## 1. Trang chủ

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| Sửa lỗi `Cannot read properties of undefined (reading '0')` ở `TeacherHome.jsx` | Xong (backend) | `GET /me/dashboard` trả sai dạng. Đã viết lại nhánh giáo viên và quản trị trong `src/services/dashboard.js` theo `API-CAN-CO.md`. |
| Dashboard sinh viên | Chưa kiểm tra | Vẫn là dạng cũ, có thể vẫn lỗi trên trang chủ sinh viên. |

## 2. Lớp

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| Sửa lỗi "Cannot read properties of undefined (reading 'length')" sau khi tạo lớp | Xong (backend) | Trang lớp của giáo viên đọc `group.assignments`, nhưng API lớp không trả trường này. `GET /classes/:id`, `POST /classes` và `PATCH /classes/:id` giờ trả thêm `assignments` (danh sách bài của lớp). Đã kiểm tra: tạo lớp trả 201 và `GET` trả 200 với `assignments: []`. Chưa mở lại trang trên trình duyệt. |
| Duyệt yêu cầu, thành viên, bài đăng, tài liệu, bảng điểm, tiến độ của lớp | Chưa kiểm tra | Các endpoint đã có trong `src/routes/classes.js`, chưa thử với dữ liệu thật. |

## 3. Câu hỏi (Sinh câu hỏi từ tài liệu, trang `/generate`)

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| Nhúng Gemini để sinh câu hỏi (`POST /ai/generate-questions`) | Xong | Dùng key trong `.env`. Đã kiểm tra: 5 câu trong khoảng 3-5 giây, `mock: false`. |
| Thêm `GET /ai/quota` | Xong | Trang hiển thị "còn X/Y lượt". |
| Sửa dạng câu trả về cho khớp hợp đồng (`topicName`, `quoteFound`, `subjectId`, `explanation`, `missingCount`) | Xong | Nguyên nhân lỗi `toLowerCase` và `trim` khi lưu trong `DraftReview`. |
| Lỗi "Lỗi máy chủ" khi sinh | Xong | Do PostgreSQL đã dừng. Đã khởi động lại cluster có sẵn, không mất dữ liệu. |
| Tải lên PDF/DOCX (`POST /documents`) | Xong một phần | Sửa lỗi đọc thân multipart (trước đây mọi tệp đều bị từ chối). Tệp scan vẫn không đọc được. |
| Đọc PDF scan bằng Gemini (OCR) | Chưa xong | Gemini chặn đầu ra sao chép nguyên văn (`RECITATION`). Đã định đổi sang yêu cầu tóm tắt, nhưng mã nằm trong stash, chưa khôi phục. |
| Bảng `approved_questions` theo mã giáo viên | Xong | Bảng tạm, tạo trực tiếp trong CSDL `quiz_ai`. Ghi khi lưu câu đã duyệt. |

## 4. AI (trang `/ai-quiz`, "AI tìm trên mạng và tạo đề")

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| `GET /ai/quiz-sessions` | Xong | Danh sách phiên. Phần "đề đã tạo thành bài tập" vẫn để rỗng. |
| `POST /ai/quiz-sessions` (biểu mẫu và chat) | Xong | Chạy nền, frontend hỏi lại mỗi 500 ms. Chat đọc số câu từ lời nhắn, tối đa 20. |
| `GET/POST /ai/quiz-sessions/:id/messages`, `PATCH`, `DELETE`, `PATCH .../questions/:id` | Xong | Gồm duyệt câu, thay câu (soạn lại), ẩn hoặc xem đáp án, duyệt tất cả. Sinh viên không nhận đáp án khi chưa xem. |
| `POST /ai/quiz-sessions/:id/save` | Xong | Ghi câu đã duyệt vào ngân hàng câu hỏi, câu trùng dùng lại câu cũ, trả bản nháp có id thật. Sinh viên: 503, chưa làm. |
| `GET /catalog/course-terms` (ô chọn môn) | Xong | Thêm endpoint. Sửa `term` thành `hk1`/`hk2`. |
| Lỗi `majorId=undefined` khi chọn môn | Xong (frontend) | `AiQuizPage.jsx` chỉ lấy bậc và ngành khi đủ hai trường. `CourseTermPicker.jsx` chọn ngành đầu tiên nếu thiếu. |
| Gemini hết hạn mức tìm kiếm web (429) | Xong (backend) | Tự soạn lại không tìm kiếm, tin nhắn báo rõ đề không có nguồn. |
| Tính năng còn thiếu | Chưa làm | Lưu thành bài tập cho sinh viên; danh sách "Đề AI bạn đã tạo"; lộ trình học, tiến bộ, luyện câu sai; kiểm tra nguồn trích dẫn (`sourceChecked` luôn là `false`). |

## 5. Bộ đề (trang `/sets`, `/sets/new`)

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| Lưu bộ đề từ bản nháp AI | Xong (backend) | `POST /sets` nhận `questions: [{id, refresh}]` theo đặc tả. Trước đó chỉ nhận `questionIds`. |
| `GET /sets?scope=mine` và `scope=shared` | Xong (backend) | Trả `{ practiceCode, items }`. Trước đó trả mảng và bỏ qua `scope`. |
| Ngân hàng câu hỏi khi soạn bộ đề (`BankPicker`) | Xong (backend) | `GET /subjects` thiếu `topics`, làm trang lỗi `reading 'map'`. Giờ mỗi môn có `topics`. |

## 6. Bài giao

Chưa làm việc gì trực tiếp. `AssignmentEditPage` dùng `GET /sets?scope=mine` và đọc `items`, nên đã hưởng lợi từ sửa mục 5, nhưng chưa kiểm tra lại trên trình duyệt.

## 7. Kho đề

Chưa làm việc gì trong phiên này.

## 8. Hồ sơ

Chưa làm việc gì trong phiên này.

---

## Việc còn lại theo ưu tiên

1. Đổi key Gemini trong Google AI Studio. Key đã nằm trong lịch sử git cục bộ (commit `51aeff1`, nhánh backup `ton-backup-2027-01-01`). Các commit này chưa được đẩy lên GitHub.
2. Hạn mức Gemini: tìm kiếm web đã hết hạn mức. Cần kiểm tra billing trong Google AI Studio để có nguồn trích dẫn.
3. OCR bản scan: khôi phục phần OCR (`src/services/ocr.js` chỉ còn trong stash) và đổi yêu cầu sang tóm tắt.
4. Tính năng AI còn thiếu (mục 4), dashboard sinh viên (mục 1), và các trang lớp còn lại (mục 2).
5. Kiểm tra lại trên trình duyệt: trang tạo lớp, trang lớp sau khi tạo, và nút "Lưu 5 câu đã duyệt".
6. Phông chữ: chưa đổi. Cần bạn xác nhận phông muốn dùng vì phải sửa frontend.
7. Tên giáo viên trong CSDL bị lỗi mã hóa ("Gi�o vi�n Th?"). Đây là dữ liệu, không phải lỗi phông. Tài khoản `gvtest@example.com` đã sửa thành "Giáo viên thử nghiệm".
8. Dữ liệu thử còn trong CSDL cục bộ: câu hỏi id 15 và chủ đề "Chủ đề thử nghiệm AI" (từ kiểm tra lưu câu AI), lớp id 3 "Lớp thử nghiệm" (mã `DD9ZKX`). Cần xóa hay giữ tùy bạn.

## Trạng thái repo

- Backend: thư mục làm việc ở nhánh `ton`, đã commit `1516942` trên `origin/ton`. Commit này nằm trên `origin/main` (`e5a56f8`) và không có `.env`, `node_modules/`, hay `BAO-CAO-TIEN-DO.md`. Không có key trong commit.
- Frontend: nhánh `ton`, đã commit `46af38b` (sửa `majorId` ở `AiQuizPage.jsx` và `CourseTermPicker.jsx`) và đã đẩy lên `origin/ton`.
- Nhánh `ton` cũ (`69f0fff`, có commit `51aeff1` chứa `.env`) được giữ tại `ton-backup-2027-01-01` trên máy. Không đẩy lên GitHub.
- `.gitignore` đã có trong commit, gồm `.env`, `.env.*`, `node_modules/`, `*.pem`.
- Migration mới: `db/migrations/006-ai-quiz-session.sql` (đã chạy trên CSDL cục bộ).

---

## Tài khoản thử nghiệm (CSDL cục bộ)

Chỉ dùng trên máy phát triển, không dùng cho môi trường thật. Không đưa lên GitHub.

| Vai trò | Email | Mật khẩu | Ghi chú |
|---|---|---|---|
| Quản trị | admin.test@example.com | Admin@2027 | Tạo bằng `db:create-admin` |
| Giáo viên | gv.test@example.com | GiaoVien@2027 | Đăng ký qua `POST /api/auth/register` |
| Sinh viên | sv.test@example.com | SinhVien@2027 | Ngành Công nghệ thông tin, đại học, năm 1, mã SV2027001 |
| Quản trị 2 | admin2.test@example.com | Admin2@2027 | |
| Giáo viên 2 | gv2.test@example.com | GiaoVien2@2027 | |
| Sinh viên 2 | sv2.test@example.com | SinhVien2@2027 | |

Đã kiểm tra: sáu tài khoản đăng nhập được qua `POST /api/auth/login` và trả đúng vai trò.
