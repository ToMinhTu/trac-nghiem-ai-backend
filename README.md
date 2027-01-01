# trac-nghiem-ai-backend
Backend cho web trắc nghiệm AI

## Nội dung

- [1. Cấu hình](#1-cấu-hình)
- [2. Câu lệnh](#2-câu-lệnh)
- [3. Danh sách API](#3-danh-sách-api)
- [4. Cấu trúc](#4-cấu-trúc-backend-quiz-ai)
- [5. WSL](#5-cấu-hình-cho-wsl)

## 1. Cấu hình

```bash
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Mở `.env`, dán chuỗi vừa in vào `JWT_SECRET`, điền thông tin PostgreSQL vào `DB_*`. Trên Windows dùng `copy` thay cho `cp`.

Tài khoản Admin demo:
> ADMIN_EMAIL=admin@example.com
> 
> ADMIN_PASSWORD=Admin@123

Chạy `npm run db:seed-demo`. Mọi tài khoản dùng mật khẩu `demo1234`:

| Email | Vai trò |
| --- | --- |
| `gv@demo.vn` | Giáo viên, chủ lớp mẫu mã `H4TW9X`, mã ôn tập `NAM2026` |
| `gv2@demo.vn` | Giáo viên khác, mã ôn tập `HA-ONTAP`, để thử phân quyền và đóng góp |
| `sv@demo.vn` | Sinh viên đại học năm 3, đã vào lớp |
| `sv2@demo.vn` | Sinh viên chưa vào lớp nào |
| `cd@demo.vn` | Sinh viên cao đẳng năm 1 |
| `admin@demo.vn` | Quản trị viên |

Lớp mẫu có một bài đã đóng với 5 bài nộp và yếu rõ ở chương Mô hình hóa, một bài đang mở và một bài sắp mở.

**Trên Aiven, phải đặt mật khẩu khác**, vì ai cũng đoán được `demo1234`, kể cả của tài khoản quản trị. Thêm `DEMO_PASSWORD=<mật khẩu mạnh>` vào `.env.aiven` rồi chạy `node --env-file=.env.aiven db/seed-demo.js`. Thư đến các địa chỉ `@demo.vn` luôn chỉ in ra log, vì đó không phải hộp thư của nhóm.

## 2. Câu lệnh
- Database: `npm run db:migrate`
- Test: `npm test`
- Run: `npm run dev`

**Kiểm tra:**
- Database: Log hiển thị: `CSDL defaultdb đã ở bản mới nhất`
- Test: `Tests passed`
- Run: mở `http://localhost:3000/api/helath`, thấy `{"status":"ok"}`.

## 3. Danh sách API

**Danh mục**

| API                       | Ai dùng              | Trả về                                                                                 |
| ------------------------- | -------------------- | -------------------------------------------------------------------------------------- |
| `GET /catalog/majors`     | Mọi người            | `[{ "id": 9, "level": "university", "name": "Công nghệ thông tin", "years": 4 }]`      |
| `GET /catalog?majorId=9`  | Mọi người            | Các môn của ngành, xếp theo năm và học kì                                              |
| `GET /subjects`           | Đã đăng nhập         | Môn đang dùng                                                                          |
| `GET /topics?subjectId=1` | Giáo viên, sinh viên | Chủ đề của môn                                                                         |
| `POST /topics`            | Giáo viên            | Nhận `{ "subjectId": 1, "name": "Kiểm thử" }`, trả 201. Trùng tên thì trả chủ đề đã có |

> Trang đăng ký cần danh sách ngành khi chưa đăng nhập, nên hai API `/catalog` không dùng `requireRole`.

**Đăng ký và đăng nhập**

| API | Nhận |
| --- | --- |
| `POST /auth/register` | `fullName`, `email`, `password`, `birthYear`, `role`; sinh viên thêm `level`, `majorId`, `studyYear` |
| `POST /auth/login` | `email`, `password` |

> Cả hai trả `{ "token": "...", "user": { "id": 2, "fullName": "...", "role": "student", "majorId": 9, ... } }`.

**Trang chủ và tài khoản**

| API                                                 | Ghi chú                                                                                                                                                                                                                                                                           |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /me`                                           | Hồ sơ của người đang đăng nhập, gồm cả năm sinh                                                                                                                                                                                                                                   |
| `PATCH /me`                                         | Sinh viên: họ tên, năm sinh, trường, mã số, nơi học. Giáo viên, quản trị viên: họ tên và năm sinh                                                                                                                                                                                 |
| `POST /auth/change-password`                        | `{ "currentPassword": "...", "newPassword": "..." }`<br>- Sai mật khẩu hiện tại thì trả 400, **không phải 401**, vì giao diện tự đăng xuất khi nhận 401.<br>- `token_version` tăng 1, nên máy khác bị thoát ở yêu cầu tiếp theo. Máy đang dùng nhận token mới nên không bị thoát. |
| `GET /me/dashboard?mode=practice` hoặc `?mode=test` | Xem trang chủ, trả về danh sách môn của ngành.                                                                                                                                                                                                                                    |
**Lớp học và thông báo**

Thông báo

| API                        | Ghi chú                                                        |
| -------------------------- | -------------------------------------------------------------- |
| `GET /notifications`       | `{ "unreadCount": 3, "items": [...] }`, tối đa 50 mục mới nhất |
| `POST /notifications/read` | Nhận `{ "ids": [1, 2] }` hoặc `{ "all": true }`, trả 204       |
Lớp, xin vào và duyệt

| API                                                                             | Ai dùng                       | Ghi chú                                                 |
| ------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------- |
| `GET, POST /classes`                                                            | Giáo viên                     | Tạo: `{ "name", "subjectId", "termName" }`              |
| `GET, PATCH /classes/:id`                                                       | Giáo viên                     | Sửa `name`, `termName`, `isLocked`, `isArchived`        |
| `POST /classes/:id/reset-code`                                                  | Giáo viên                     | Trả `{ "joinCode": "K7M2QX" }`. Thành viên cũ vẫn còn   |
| `GET /classes/lookup?code=`                                                     | Sinh viên                     | Tên lớp, môn, giáo viên, `isLocked`, `isMember`         |
| `POST /class-requests`                                                          | Sinh viên                     | `{ "code", "fullName", "studentCode" }`, trả 201        |
| `DELETE /class-requests/:id`                                                    | Sinh viên                     | Hủy yêu cầu đang chờ                                    |
| `POST /classes/:id/leave`                                                       | Sinh viên                     | 204                                                     |
| `GET /classes/:id/requests`                                                     | Giáo viên                     | Yêu cầu đang chờ                                        |
| `POST /classes/:id/requests/review`                                             | Giáo viên                     | `{ "ids", "action": "accept" hoặc "reject", "reason" }` |
| `GET /classes/:id/members?keyword=`                                             | Giáo viên                     | Tìm theo mã số, họ tên, email                           |
| `DELETE /classes/:id/members/:userId`                                           | Giáo viên                     | Bài làm và điểm cũ vẫn giữ                              |
| `GET, POST /classes/:id/posts`; `DELETE /classes/:id/posts/:postId`             | Giáo viên; thành viên chỉ đọc | Thông báo của lớp                                       |
| `GET, POST /classes/:id/materials`; `DELETE /classes/:id/materials/:materialId` | Giáo viên; thành viên chỉ đọc | Bỏ khỏi lớp không xóa tài liệu gốc                      |
Tài liệu ôn

| API                           | Ai dùng                                      |
| ----------------------------- | -------------------------------------------- |
| `GET, POST /materials`        | Giáo viên: tài liệu mình đã đăng, đăng mới   |
| `GET /materials/:id`          | Giáo viên, sinh viên. Không xét ngành (QT16) |
| `PUT /materials/:id/progress` | Sinh viên, nhận `{ "isDone": true }`         |
| `DELETE /materials/:id`       | Giáo viên, chỉ ẩn đi                         |
Lớp của tôi

| API                      | Trả                                                                                      |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| `GET /me/classes`        | Các lớp đã vào, **không có** `joinCode`                                                  |
| `GET /me/classes/:id`    | Thông tin lớp, thông báo, tài liệu. Lịch kiểm tra thêm ở giai đoạn 5, điểm ở giai đoạn 7 |
| `GET /me/class-requests` | Yêu cầu đang chờ hoặc bị từ chối, kèm lý do                                              |
| `DELETE /materials/:id`  | Giáo viên, chỉ ẩn đi                                                                     |
**Ngân hàng câu hỏi**

Thêm, sửa, lọc và xoá câu hỏi

| API                      | Nhận                                                                      | Trả                                               |
| ------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------- |
| `GET /questions`         | `subjectId`, `topicId`, `difficulty`, `type`, `source`, `keyword`, `page` | `{ "items": [...], "total": 45, "pageSize": 20 }` |
| `POST /questions`        | `{ "questions": [...], "source": "manual", "allowDuplicates": false }`    | 201 `{ "ids": [12, 13] }`                         |
| `PUT /questions/:id`     | Một câu hỏi                                                               | Câu sau khi sửa                                   |
| `POST /questions/delete` | `{ "ids": [12, 13] }`                                                     | `{ "deleted": 2 }`                                |
| `POST /questions/images` | Nội dung tệp ảnh                                                          | 201 `{ "imagePath": "/api/images/....png" }`      |

Nhập và xuất Excel

| API                              | Ghi chú                                          |
| -------------------------------- | ------------------------------------------------ |
| `GET /questions/template`        | Tệp mẫu có dòng ví dụ                            |
| `POST /questions/import/preview` | Trả từng dòng kèm lỗi và báo trùng. Không lưu gì |
| `POST /questions/import`         | Kiểm tra lại từ đầu rồi mới lưu                  |
| `GET /questions/export`          | Cùng bộ lọc với danh sách, cùng cột với tệp mẫu  |
Đọc tài liệu và sinh câu hỏi bằng AI

| API                                    | Ghi chú                                                                                |
| -------------------------------------- | -------------------------------------------------------------------------------------- |
| `POST /documents?fileName=chuong1.pdf` | Gửi thẳng nội dung tệp PDF hoặc DOCX, tối đa 10 MB. Trả `{ "id", "fileName", "text" }` |
| `POST /ai/generate-questions`          | 5-20 câu từ văn bản 100-30.000 ký tự                                                   |
| `POST /ai/regenerate-question`         | Soạn lại một câu nháp                                                                  |
**Bộ đề và giao bài**

Bộ đề và phiên bản

| API                                 | Nhận                                                                         | Ghi chú                                    |
| ----------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------ |
| `GET /sets`                         | `kind`, `subjectId`, `keyword`, `shared`                                     | `shared=true` trả đề được chia sẻ với mình |
| `POST /sets`                        | Xem ví dụ dưới                                                               | 201, trả bộ đề                             |
| `GET /sets/:id`                     |                                                                              | Kèm câu của phiên bản hiện tại             |
| `PATCH /sets/:id`                   | `title`, `description`, `kind`, `courseTermId`, `durationMinutes`, `classId` | Không tạo phiên bản mới                    |
| `DELETE /sets/:id`                  |                                                                              | Ẩn đi. Bài đã giao vẫn chạy                |
| `GET /sets/:id/versions`            |                                                                              | Mới nhất ở trên                            |
| `POST /sets/:id/versions`           | `questionIds`, `refreshQuestionIds`, `edits`, `baseVersionId`, `note`        | 201 `{ "versionId", "versionNo" }`         |
| `GET /sets/:id/versions/:versionId` |                                                                              | Dùng cho trang in (E5)                     |
| `POST /sets/:id/restore`            | `versionId`, `baseVersionId`                                                 | Chép bản cũ thành phiên bản mới            |
Chọn câu tự động

| API                         | Nhận                                                                               | Ghi chú                                                                                                                                                              |
| --------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /sets/pick-questions` | `{ "subjectId": 5, "rows": [{ "topicId": 3, "difficulty": "easy", "count": 5 }] }` | Thiếu câu thì trả 409 và ghi rõ dòng thiếu ở `fields`, ví dụ `{ "rows.0": "Thiếu 2 câu" }`. API chỉ trả danh sách câu, chưa tạo bộ đề. Mã nằm trong `routes/sets.js` |

Giao, sửa và huỷ bài

| API                                   | Ghi chú                                                                 |
| ------------------------------------- | ----------------------------------------------------------------------- |
| `GET /assignments?classId=4`          | Bài đã giao, kèm `status` và `hasAttempts`                              |
| `POST /assignments`                   | 201 trả bài vừa giao, hoặc 409 kèm `warnings`                           |
| `GET /assignments/:id`                | Giáo viên của bài hoặc thành viên lớp. Sinh viên **không nhận câu hỏi** |
| `PATCH /assignments/:id`              | Đã có người làm thì chỉ đổi được giờ đóng và lúc xem đáp án             |
| `DELETE /assignments/:id`             | Chỉ hủy được khi chưa ai làm                                            |
| `POST /assignments/preview-shuffle`   | Xem thử đề của hai sinh viên mẫu (T39). Không lưu gì                    |
| `GET /assignments/:id/emails`         | Trạng thái từng thư                                                     |
| `POST /assignments/:id/emails/resend` | `{ "ids": [5] }` hoặc `{ "all": true }`, chỉ với thư gửi lỗi            |
| `GET /me/assignments`                 | Bài của các lớp đã vào, chia thành `open`, `upcoming`, `closed`         |
Chia sẻ và sao chép

| API                                  | Ghi chú                                                           |
| ------------------------------------ | ----------------------------------------------------------------- |
| `GET, POST /sets/:id/shares`         | Nhận `{ "email": "..." }` của một giáo viên khác                  |
| `DELETE /sets/:id/shares/:teacherId` | 204                                                               |
| `POST /sets/:id/copy`                | 201, trả id bộ đề mới. Câu được chép vào ngân hàng của người nhận |

Mã ôn tập

| API                     | Nhận                   | Ghi chú                                                                                                           |
| ----------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `PUT /me/practice-code` | `{ "code": "CO-LAN" }` | chỉ dành cho giáo viên. Mã cũ ngừng dùng ngay. Bài kiểm tra **không có mã riêng**, sinh viên vào bài từ trang lớp |
AI soát đề

| API                  | Nhận                               | Ghi chú                                                                                                                                                 |
| -------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /ai/check-set` | `{ "setId": 8, "refresh": false }` | Phiên bản đã soát thì trả lại kết quả cũ, không mất lượt. AI **không** tự sửa câu nào. Dùng gợi ý thì đề có phiên bản mới, bài đã giao giữ phiên bản cũ |

**Làm bài**

Các API làm bài và giải thích đáp án

| API                                                | Nhận                                                                  | Trả                                                 |
| -------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------- |
| `POST /attempts`                                   | `{ "assignmentId": 12 }`                                              | 201, hoặc 200 khi tiếp tục lượt cũ: `{ "id": 125 }` |
| `GET /attempts?kind=test&classId=4&page=1`         | `classId=none` là phần tự ôn                                          | `{ "items", "total", "pageSize" }`                  |
| `GET /attempts/:id`                                |                                                                       | Bài đang làm, hoặc kết quả                          |
| `PUT /attempts/:id/answers`                        | `{ "versionQuestionId": 981, "selected": ["b"], "isFlagged": false }` | `{ "saved": true, "remainingSeconds": 1140 }`       |
| `POST /attempts/:id/submit`                        |                                                                       | `{ "score": 6.67 }`                                 |
| `POST /attempts/:id/late-answers`                  | `{ "answers": [{ "versionQuestionId": 984, "selected": ["a"] }] }`    | `{ "submitType": "late_sync", "score": 8.5 }`       |
| `POST /attempts/:id/questions/:questionId/explain` | `:questionId` là `versionQuestionId`                                  | `{ "mock": false, "explanation": "..." }`           |
| `POST /assignments/:id/close`                      |                                                                       | Đóng ngay, mọi lượt đang làm được nộp               |

## 4. Cấu trúc backend quiz-ai
### 4.1. File cấu hình và kết nối
#### 4.1.1 File cấu hình và kết nối
- src/config.js
- src/db,js
#### 4.1.2. Công cụ cập nhất CSDL
- db/migrator.js
- db/migrate,js
- db/migrations
- `npm run db:migrate`
#### 4.1.3. Khung Express
- src/middleware/errors.js
- src/middleware/cors.js
- src/app.js
- src/server.js
- `npm run dev`
#### 4.1.4. Giới hạn số lần nhập sai
- src/services/attemptLimiter.js
- tests/attemptLimiter.test.js
- vitest.config.js
- `npm test`

**Kết quả:**
- [x] Bốn thành viên chạy được `npm run dev` và thấy `{"status":"ok"}`.
- [x] Trên GitHub không có `.env`, `.env.aiven`, `ca.pem`, `node_modules`.
- [x] `/api/health` trên Render trả `ok`.
- [x] `npm test` đạt.
### 4.2. Danh muc và đăng nhập
#### 4.2.1. Database danh mục:
- db/migrations/001-tai-khoan-danh-muc.sql
- `npm run db:migrate`
- db/catalog-data.js
- db/seed-catalog.js
- `npm run db:seed-catalog`
#### 4.2.2. API danh mục:
- src/service/common.js
- src/routes/catalog.js
#### 4.2.3. Đăng ký và đăng nhập:
- src/services/birthYear.js
- src/services/accountSchemas.js
- src/services/users.js
- src/middleware/auth.js
- src/routes/auth.js
#### 4.2.4. TK quản trị:
- db/create-admin.js
- `npm run db:create-admin`
- Đưa lên Aiven: `node --env-file=.env.aiven db/seed-catalog.js`
- Tài khoản quản trị trên Aiven: thêm `ADMIN_EMAIL` và một mật khẩu **mạnh** vào `.env.aiven`, chạy `node --env-file=.env.aiven db/create-admin.js`, rồi xóa mật khẩu khỏi tệp.
#### 4.2.5. Kiểm thử:
- vitest.db.config.js
- tests/db/setup.js
- tests/db/helpers.js
- tests/db/01-tai-khoan.test.js
- `npm run test:db`

**Kết quả:**
- [x] Đăng ký và đăng nhập được giáo viên, sinh viên; đăng nhập được quản trị viên.
- [x] Sinh viên cao đẳng ngành Công nghệ thông tin: `GET /catalog` trả đúng môn của ngành đó (T21).
- [x] Tuổi 14 và 101 bị từ chối, tuổi 15 và 100 được nhận (T47).
- [x] Đặt `is_locked = TRUE` cho một tài khoản đang đăng nhập, bấm sang trang khác thì bị thoát.
- [x] `npm test` và `npm run test:db` đều đạt.
### 4.3. Trang chủ và Tài khoản
#### 4.3.1. Hồ sơ
- src/routes/me.js
#### 4.3.2. Đổi password
- src/routes/auth.js
#### 4.3.3. Trang chủ
- src/services/dashboard.js
#### 4.3.4. Kiểm thử
- tests/db/02-ho-so.test.js
- `npm run test`
- `npm run test:db`

**Kết quả:**
- [x] Đổi ngành ở hồ sơ thì trang chủ đổi môn theo. Môn của năm đang học đứng trước.
- [x] Đổi mật khẩu ở máy này thì máy kia bị thoát.
- [ ] Màn hình M2 và M3 chạy với backend thật.
- [x] Hai lệnh kiểm thử đều đạt.

### 4.4. Lớp học và thông báo
#### 4.4.1. Bảng
- db/migrations/002-lop-hoc-thong-bao.sql
#### 4.4.2. Mã không trùng nhau
- src/services/codes.js
#### 4.4.3. Thông báo trên web
- src/services/notifications.js
- src/routes/notifications.js
#### 4.4.4. Lớp, xin vào và duyệt
- src/services/classes.js
- src/services/classRequests.js
- src/routes/classes.js
#### 4.4.5. Tài liệu ôn
- src/routes/materials.js
#### 4.4.6. Lớp của tôi
- src/routes/myClasses.js
#### 4.4.7. Trang chủ
- src/services/dashboard.js
#### 4.4.8. Kiểm thử
- tests/db/03-lop-hoc.test.js

**Kết quả:**
- [ ] Hai tài khoản đi trọn luồng: xin vào, từ chối, gửi lại, nhận. Cả hai đều thấy thông báo (T32).
- [ ] Kết quả API của sinh viên không có `joinCode` và email của bạn cùng lớp.
- [ ] Lớp đã lưu trữ không nhận thêm sinh viên.
- [x] Hai lệnh kiểm thử đều đạt.

### 4.5. Ngân hàng câu hỏi
#### 4.5.1. Bảng
- db/migrations/003-cau-hoi.sql
#### 4.5.2. Quy tắc kiểm tra câu hỏi
- src/services/questionInput.js
#### 4.5.3. Thêm, sửa, lọc và xoá câu
- src/services/snapshot.js
- src/services/questions.js
- src/routes/questions.js
#### 4.5.4. Tìm kiếm
#### 4.5.5. Ảnh câu hỏi
- src/services/images.js
- src/routes/images.js
#### 4.5.6. Nhập và xuất Excel
- src/services/questionFiles.js
- src/routes/questionFiles.js
#### 4.5.7. Một cửa cho lời gọi AI
- src/services/aiGuard.js
#### 4.5.8. Đọc tài liệu và sinh câu hỏi bằng AI
- src/services/gemini.js
- src/services/aiQuestions.js
- src/services/documents.js
- src/routes/documents.js
- src/routes/ai.js
- scripts/ai-check.js
#### 4.5.9. Kiểm thử
- tests/db/04-cau-hoi.test.js

**Kết quả:**
- [ ] Thêm được cả ba loại câu từ màn hình M6, kèm ảnh.
- [ ] Triển khai lại Render, ảnh cũ vẫn hiện.
- [ ] Mở tệp xuất bằng Excel thật: tiếng Việt không lỗi, nhập lại được.
- [ ] Câu AI chưa duyệt không có trong ngân hàng.
- [x] Hai lệnh kiểm thử đều đạt.

### 4.6. Bộ đề và giao bài
#### 4.6.1. Bảng
- db/migrations/004-bo-de-bai-giao.sql
- db/migrations/005-bai-lam.sql
#### 4.6.2. Bộ đề và phiên bản
- src/services/questions.js
- src/services/quizSets.js
- src/services/sets.js
- src/routes/sets.js
#### 4.6.3. Chọn câu tự động
- src/services/grading.js
#### 4.6.4. Mã ôn tập
- src/routes/me.js
#### 4.6.5. Loại đề
- src/services/sets.js
#### 4.6.6. Thư nhắc
- src/services/assignmentEmails.js
#### 4.6.7. Giao, sửa và huỷ bài
- src/services/assignments.js
- src/services/myAssignments.js
- src/routes/assignments.js
#### 4.6.8. Chia sẻ và sao chép
- src/routes/sets.js
#### 4.6.9. AI soát đề
- src/services/aiReview.js
- src/routes/ai.js
#### 4.6.10. Cập nhật phần hiện có
- src/routes/classes.js
- src/routes/myClasses.js
- src/services/dashboard.js
- src/app.js
#### 4.6.11. Kiểm thử
- tests/db/helpers.js
- tests/db/05-bo-de-giao-bai.test.js

**Kết quả:**
- [ ] Tạo được đề kiểm tra và đề ôn tập từ màn hình M11.
- [ ] In được bản có đáp án và không có đáp án từ M12.
- [ ] Giao bài cho lớp: sinh viên của lớp thấy bài, sinh viên ngoài lớp không thấy.
- [ ] Tab Email nhắc hiện đúng giờ gửi theo giờ Việt Nam.
- [x] Hai lệnh kiểm thử đều đạt.

### 4.7. Làm bài
#### 4.7.1. Kiểm thử hàm chấm và hàm trộn
- tests/grading.test.js
#### 4.7.2. Bắt đầu, nộp và chấm
- src/services/attemptRunner.js
#### 4.7.3. Xem bài, lưu đáp án và gửi bù
- src/services/attemptView.js
#### 4.7.4. Các API làm bài và giải thích đáp án
- src/services/explain.js
- src/routes/attempts.js
- src/routes/assignments.js
- src/services/aiGuard.js
#### 4.7.5. Gửi email (brevo.com)
- src/services/mailer.js
- src/services/emailSender.js
#### 4.7.6. Tác vụ nền (cron-job.org)
- src/services/backgroundJobs.js
- src/routes/jobs.js
- src/server.js
#### 4.7.7. Nối vào phần đã có và data mẫu
- src/services/myAssignments.js
- src/routes/classes.js
- src/services/dashboard.js
- src/app.js
- db/demo-data.js
- db/seed-demo.js
- `npm run db:seed-demo`
#### 4.7.8. Kiểm thử
- tests/db/helpers.js
- tests/db/06-lam-bai.test.js

**Kết quả:**
- [ ] Đi trọn luồng trên web: giao bài cho lớp, vào bài từ trang lớp, làm, nộp, xem kết quả.
- [ ] T37: tắt mạng bằng công cụ của trình duyệt, chọn vài câu, bật mạng lại: không mất câu nào.
- [ ] Mở tab Network khi đang làm bài: không thấy đáp án (T7).
- [ ] Gửi thử một thư thật từ Render đến hộp thư của chính nhóm, xem cả mục Thư rác.
- [ ] Không mở web trong 30 phút, cronjob vẫn trả 202.
- [ ] Hai lệnh kiểm thử đều đạt.
## 5. Cấu hình cho WSL

### 5.1. Lấy IP của Windows host từ Arch WSL:
```bash
ip route | awk '/default/ {print $3}'
```
> Thay địa chỉ vào DB_HOST

### 5.2. Để mở đúng 1 lượt và chạy được luôn, bạn kiểm tra 3 thứ theo thứ tự sau trên Windows:
#### 5.2.1. Mở cổng 5432 trên Windows Firewall (cho mạng WSL)

Mở **PowerShell với quyền Administrator** và chạy lệnh:
```powershell
New-NetFirewallRule -DisplayName "Allow PostgreSQL from WSL" -Direction Inbound -Protocol TCP -LocalPort 5432 -Action Allow
```
#### 5.2.2. Cho phép PostgreSQL trên Windows nhận kết nối từ ngoài `localhost`

1. Tìm file `postgresql.conf` (thường ở `C:\Program Files\PostgreSQL\<phiên_bản>\data\postgresql.conf`), sửa dòng:
```ini
listen_addresses = '*'
```

2. Tìm file `pg_hba.conf` (cùng thư mục đó), thêm dòng này ở cuối:
```conf
host    all    all    172.16.0.0/12    scram-sha-256
```

3. Mở **Services** (`services.msc`), chuột phải vào dịch vụ `postgresql-...` → **Restart**.

#### 5.2.3. Thử kiểm tra nhanh từ Arch WSL

Chạy lệnh này trong Arch:
```bash
node -e "import('net').then(n => { const s = n.connect(5432, '172.20.16.1'); s.on('connect', () => { console.log('OK'); s.end(); }); s.on('error', e => console.log('ERR:', e.code)); })"
```

