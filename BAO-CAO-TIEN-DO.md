# Báo cáo tiến trình theo vai trò

Ngày cập nhật: 01/01/2027. Phạm vi: chức năng của vai trò giáo viên và sinh viên, theo từng mục trên menu của mỗi vai trò.

Ghi chú chung:
- Mọi kiểm tra là qua API (proxy `localhost:5173`). Chưa có kiểm tra nào trên trình duyệt, trừ khi ghi rõ.
- Các thay đổi chưa commit. Xem mục "Trạng thái repo" cuối báo cáo.

---

# Phần A. Vai trò giáo viên

Menu giáo viên gồm: Trang chủ, Lớp học, Câu hỏi, Sinh bằng AI, Bộ đề, Bài giao, Kho ôn tập, Hồ sơ.

## A1. Trang chủ

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| Sửa lỗi `reading '0'` ở `TeacherHome.jsx` | Xong (backend) | `GET /me/dashboard` trả sai dạng. Đã viết lại nhánh giáo viên và quản trị trong `src/services/dashboard.js` theo `API-CAN-CO.md`. |

## A2. Lớp học

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| Sửa lỗi `reading 'length'` sau khi tạo lớp | Xong (backend) | Trang lớp đọc `group.assignments`, API không trả trường này. `GET /classes/:id`, `POST /classes`, `PATCH /classes/:id` giờ trả thêm `assignments`. Kiểm tra: tạo lớp trả 201, `GET` trả 200 với `assignments: []`. |
| Duyệt yêu cầu, thành viên, bài đăng, tài liệu, bảng điểm, tiến độ của lớp | Chưa kiểm tra | Endpoint đã có trong `src/routes/classes.js`, chưa thử với dữ liệu thật trong phiên này. |
| Lớp thử nghiệm còn trong CSDL | Cần quyết định | Lớp id 3 "Lớp thử nghiệm" (mã `DD9ZKX`) do kiểm tra tạo. Chưa xóa. |

## A3. Câu hỏi

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| Lưu "5 câu đã duyệt" (`POST /questions`) | Xong (backend) | Câu do AI soạn có `topicName` và `subjectId`, không có `topicId`. Chủ đề chưa có thì tạo mới trong cùng transaction. Kiểm tra: trả 201, câu và chủ đề đã ghi vào CSDL. Câu thử id 15 còn trong CSDL. |
| Câu nhập tay có `topicId` | Không đổi | Vẫn dùng đường cũ. Chưa kiểm tra lại. |
| Bảng `approved_questions` theo mã giáo viên | Xong | Bảng tạm, tạo trực tiếp trong CSDL `quiz_ai`. |

## A4. Sinh bằng AI (trang `/generate`, `/ai-quiz`)

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| Sinh câu hỏi (`POST /ai/generate-questions`) | Xong | Dùng Gemini qua key trong `.env`. Kiểm tra: 5 câu trong khoảng 3-5 giây, `mock: false`. |
| Sửa dạng câu trả về (`topicName`, `quoteFound`, `subjectId`, `explanation`, `missingCount`) | Xong | Nguyên nhân lỗi khi lưu trong `DraftReview`. |
| `GET /ai/quota` | Xong | Trang hiển thị số lượt còn lại. |
| Tải lên PDF/DOCX (`POST /documents`) | Xong một phần | Sửa lỗi đọc thân multipart. Tệp scan vẫn không đọc được. |
| Đọc PDF scan bằng Gemini (OCR) | Chưa xong | Gemini chặn đầu ra sao chép nguyên văn (`RECITATION`). Định đổi sang yêu cầu tóm tắt, mã nằm trong stash, chưa khôi phục. |
| `GET/POST /ai/quiz-sessions`, tin nhắn, duyệt câu, thay câu, xem đáp án | Xong | Chạy nền, frontend hỏi lại mỗi 500 ms. Chat đọc số câu từ lời nhắn, tối đa 20. Kiểm tra bằng tài khoản giáo viên. |
| `POST /ai/quiz-sessions/:id/save` | Xong | Ghi câu đã duyệt vào ngân hàng, câu trùng dùng lại câu cũ. |
| `GET /catalog/course-terms` (ô chọn môn) | Xong | Sửa `term` thành `hk1`/`hk2`. |
| Lỗi `majorId=undefined` khi chọn môn | Xong (frontend) | `AiQuizPage.jsx` và `CourseTermPicker.jsx` đã sửa. |
| Gemini hết hạn mức tìm kiếm web (429) | Xong | Tự soạn lại không tìm kiếm, tin nhắn báo đề không có nguồn. |
| Kiểm tra nguồn trích dẫn (`sourceChecked`) | Chưa làm | Luôn là `false`. |

## A5. Bộ đề (trang `/sets`, `/sets/new`)

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| Lưu bộ đề (`POST /sets`) | Xong (backend) | Nhận `questions: [{id, refresh}]`. |
| `GET /sets?scope=mine` và `scope=shared` | Xong | Trả `{ practiceCode, items }`. |
| Ngân hàng câu hỏi khi soạn bộ đề (`BankPicker`) | Xong | `GET /subjects` có `topics`. |
| Đổi sang "ôn tập, công khai" báo 409 không hiện gì | Xong (frontend + backend) | Backend trả `fields.practiceCode` khi chưa đặt mã ôn tập. `SetForm.jsx` giờ hiện thông báo kèm liên kết đến `/sets`. Kiểm tra qua API, chưa xem trên trình duyệt. |
| Trang `/sets` lỗi `reading 'count'` (StarRating) | Xong (backend) | Thêm bảng `set_ratings` (migration `007`), trả `rating` trong danh sách và chi tiết, thêm `starCounts`, `myStars`, `canReview`, và `PUT /sets/:id/rating`. Giáo viên khác chấm được, tự chấm bị từ chối. |
| "Cần chọn ngành và học kì của môn" khi lưu đề ôn tập | Chưa sửa | Đổi môn nhưng `courseTermId` cũ vẫn giữ. Đề xuất đặt lại về `null` khi đổi môn. Chờ xác nhận. |

## A6. Bài giao

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| Danh sách bài giao | Hưởng lợi từ A5 | `AssignmentEditPage` dùng `GET /sets?scope=mine` và đọc `items`. Chưa kiểm tra lại trên trình duyệt. |

## A7. Kho ôn tập

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| Chấm sao đề ôn tập (giáo viên) | Xong | `PUT /sets/:id/rating`, xem A5. |
| Đóng góp và tài liệu của giáo viên | Chưa kiểm tra | Không sửa trong phiên này. |

## A8. Hồ sơ

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| Đặt mã ôn tập (`PUT /me/practice-code`) | Có endpoint, chưa kiểm tra | Đề ôn tập công khai cần mã này trước khi công khai. Chưa thử đặt mã trong phiên này. |

## Việc còn lại cho giáo viên, theo ưu tiên

1. Sửa "Cần chọn ngành và học kì của môn": đặt lại học kì khi đổi môn trong `SetForm.jsx` (chờ xác nhận).
2. Kiểm tra trên trình duyệt: trang tạo lớp và trang lớp sau khi tạo, nút "Lưu 5 câu đã duyệt", trang `/sets`, biểu mẫu đề ôn tập.
3. OCR bản scan: khôi phục `src/services/ocr.js` từ stash, đổi yêu cầu sang tóm tắt.
4. Kiểm tra các tab của lớp: yêu cầu, thành viên, bài đăng, tài liệu, bảng điểm, tiến độ.
5. Quyết định về dữ liệu thử: câu id 15 và lớp id 3.
6. Hạn mức Gemini: tìm kiếm web đã hết hạn mức. Cần kiểm tra billing để có nguồn trích dẫn.

---

# Phần B. Vai trò sinh viên

Menu sinh viên gồm: Trang chủ, Tài liệu, AI tạo đề, Lớp của tôi, Lịch sử làm bài, Luyện câu sai, Lộ trình học, Hồ sơ. Chế độ kiểm tra có thêm mục Bài kiểm tra.

Mọi kiểm tra dùng tài khoản `sv2.test@example.com` nếu không ghi khác.

## B1. Trang chủ

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| Dashboard sinh viên (`GET /me/dashboard`) | Chưa kiểm tra | Mã backend chưa sửa. Có thể vẫn sai dạng. |

## B2. Tài liệu (trang `/library`, các trang con)

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| `GET /library` | Xong | Trước đó không có endpoint nên trang báo "Không tìm thấy đường dẫn". Trả tài liệu và đề ôn tập công khai, gom theo môn và học kì. Lọc theo tên, bậc, ngành, môn, học kì, loại. Kiểm tra: 200, lọc đúng. |
| Dữ liệu hiện có | Ít | CSDL có 0 tài liệu và 1 đề ôn tập (Triết học Mác - Lênin). |
| `GET /course-terms/:id` (trang môn) | Chưa làm | Thiếu endpoint, trang `/course-terms/:id` sẽ lỗi. |
| Chấm sao đề ôn tập | Có lỗi | `PUT /sets/:id/rating` chỉ cho `teacher`. Sinh viên sẽ nhận lỗi quyền. |
| `GET /materials/:id`, `PUT /materials/:id/progress` | Chưa kiểm tra | Endpoint đã có từ trước. |

## B3. AI tạo đề (trang `/ai-quiz`)

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| `GET /ai/quota` | Xong | Sinh viên được phép gọi. |
| Chọn môn (`GET /catalog/course-terms`, `majorId`) | Xong | Xem A4. |
| `GET/POST /ai/quiz-sessions`, tin nhắn, duyệt, xem đáp án | Có backend, chưa kiểm tra với sinh viên | Route cho cả giáo viên và sinh viên. Sinh viên không nhận đáp án khi chưa được xem. |
| Lưu đề AI thành bài tập (`POST .../save`) | Chưa làm | Sinh viên nhận 503. |
| Đề AI bạn đã tạo, lộ trình | Chưa làm | Chưa có. |

## B4. Lớp của tôi (trang `/my-classes`)

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| `GET /me/classes`, `/me/class-requests`, `/me/classes/:id`, `/me/assignments` | Chưa kiểm tra | Endpoint đã có. Không sửa trong phiên này. |
| Làm bài của lớp (`POST /attempts`) | Xong | Chỉ cho thành viên lớp. Xem B6. |

## B5. Lịch sử làm bài (trang `/history`, `/attempts/:id`)

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| `GET /attempts/:id` (kết quả, đáp án khi được xem) | Xong | Hiển thị điểm, đáp án, các lượt đã nộp. |
| `GET /attempts` (danh sách lịch sử) | Chưa làm | Trang `/history` sẽ lỗi. |

## B6. Bài kiểm tra và làm bài (trang `/tests/:id`)

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| `POST /attempts` (nút "Bắt đầu") | Xong | Trước đó không có route. Bài lớp chỉ cho thành viên. Bài kiểm tra làm một lần. Bài ôn tập làm lại được. Còn lượt dở chưa hết giờ thì trả lại lượt đó. |
| `PUT /attempts/:id/answers` | Xong | Sau khi nộp hoặc hết giờ trả 409. |
| `POST /attempts/:id/submit` | Xong | Nộp lại không báo lỗi. |
| Hết giờ tự nộp | Xong | Xử lý khi mở lượt làm sau giờ. |
| `POST /attempts/:id/late-answers` | Xong (đơn giản) | Chỉ trả 409 khi lượt đã đóng. Luồng gửi bù chưa kiểm tra thực tế. |
| `POST /attempts/:id/questions/:qid/explain` | Xong | AI giải thích câu sai, chỉ khi đã nộp và được xem đáp án. Đã gọi AI thật 1 lần, lần hai lấy từ cache. |
| Kiểm tra trên trình duyệt | Chưa làm | Mọi kiểm tra chỉ qua API. |

## B7. Luyện câu sai (trang `/review-wrong`)

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| `POST /me/review-attempts`, `POST .../check` | Chưa làm | Trang sẽ lỗi. |

## B8. Lộ trình học (trang `/learning-path`)

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| Endpoint lộ trình và tiến bộ | Chưa làm | Không có route trong backend. |

## B9. Hồ sơ (trang `/profile`)

| Việc | Trạng thái | Ghi chú |
|---|---|---|
| `GET /me`, `PATCH /me` | Chưa kiểm tra | Endpoint đã có. |

## Việc còn lại cho sinh viên, theo ưu tiên

1. Cho sinh viên chấm sao đề ôn tập: `PUT /sets/:id/rating` thêm quyền `student`.
2. Lịch sử làm bài: `GET /attempts` danh sách.
3. Luyện câu sai: `POST /me/review-attempts` và `check`.
4. Trang chi tiết môn: `GET /course-terms/:id`.
5. Lộ trình học: chưa có endpoint.
6. Dashboard sinh viên: kiểm tra và sửa nếu sai dạng.
7. Lưu đề AI thành bài tập cho sinh viên: hiện trả 503.
8. Kiểm tra trên trình duyệt: Tài liệu, AI tạo đề, Bắt đầu và làm bài, Giải thích, Hồ sơ, Lớp của tôi.

---

# Trạng thái repo

- Backend: nhánh `ton`. Có commit `1516942` (đã đẩy lên `origin/ton`) và commit `fd3eb1b` "update tien độ" mà tôi không tạo. Chưa commit: `BAO-CAO-TIEN-DO.md`, `src/app.js`, `src/routes/sets.js`, `src/services/sets.js`, `src/routes/attempts.js` (mới), `src/routes/library.js` (mới), `db/migrations/007-danh-gia-bo-de.sql` (mới).
- Frontend: nhánh `ton`, commit `46af38b` đã đẩy lên `origin/ton`. Chưa commit: `src/components/sets/SetForm.jsx`.
- Migration đã chạy trên CSDL cục bộ: `006-ai-quiz-session.sql`, `007-danh-gia-bo-de.sql`.
- Nhánh `ton` cũ (`69f0fff`, có commit `51aeff1` chứa `.env`) được giữ tại `ton-backup-2027-01-01` trên máy. Không đẩy lên GitHub.

---

# Tài khoản thử nghiệm (CSDL cục bộ)

Chỉ dùng trên máy phát triển. Không đưa lên GitHub.

| Vai trò | Email | Mật khẩu | Ghi chú |
|---|---|---|---|
| Giáo viên | gv.test@example.com | GiaoVien@2027 | Đã đăng nhập thành công |
| Giáo viên | gv2.test@example.com | GiaoVien2@2027 | Đã đăng nhập thành công |
| Giáo viên | gvtest@example.com | Teacher@123 | Chủ đề đề ôn tập và bộ đề của kiểm tra, đã đăng nhập thành công |
| Sinh viên | sv.test@example.com | SinhVien@2027 | Ngành Công nghệ thông tin, đại học, năm 1, mã SV2027001 |
| Sinh viên | sv2.test@example.com | SinhVien2@2027 | Đã đăng nhập thành công |
