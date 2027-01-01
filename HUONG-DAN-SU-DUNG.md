# Hướng dẫn sử dụng và nghiệp vụ: Web trắc nghiệm AI

Tài liệu này mô tả các chức năng trên menu của **giáo viên** và **sinh viên**, kèm quy tắc nghiệp vụ và tình trạng kiểm tra thực tế. Dữ liệu kiểm tra lấy từ môi trường phát triển cục bộ, ngày 01/01/2027.

Tài liệu không thay thế báo cáo tiến độ. Để xem việc nào đã làm, việc nào còn lại, đọc [BAO-CAO-TIEN-DO.md](BAO-CAO-TIEN-DO.md).

## Nội dung

- [1. Chạy hệ thống](#1-chạy-hệ-thống)
- [2. Vai trò và menu](#2-vai-trò-và-menu)
- [3. Giáo viên](#3-giáo-viên)
- [4. Sinh viên](#4-sinh-viên)
- [5. Nghiệp vụ xuyên suốt](#5-nghiệp-vụ-xuyên-suốt)
- [6. Lỗi đã biết khi kiểm tra](#6-lỗi-đã-biết-khi-kiểm-tra)

---

## 1. Chạy hệ thống

Cần ba thành phần: PostgreSQL, backend (cổng 3000), frontend (cổng 5173). Frontend gọi `/api` và được Vite chuyển tiếp sang backend.

```bash
# Backend (thư mục trac-nghiem-ai-backend)
npm run db:migrate
npm run dev

# Frontend (thư mục trac-nghiem-ai-frontend)
npm install
npm run dev
```

Mở `http://localhost:5173`. Kiểm tra backend: `http://localhost:3000/api/health` trả `{"status":"ok"}`.

Tài khoản thử nghiệm trên máy phát triển (mật khẩu xem trong BAO-CAO-TIEN-DO.md, không đưa lên GitHub):

| Vai trò | Email |
| --- | --- |
| Giáo viên | `gv.test@example.com` |
| Sinh viên | `sv2.test@example.com` (ngành Kế toán, đại học, năm 2) |

Trang đăng ký có sẵn. Một số trang chỉ dùng được khi đã đăng nhập, và giao diện bỏ qua trang không có quyền bằng thông báo "Bạn không có quyền dùng chức năng này".

---

## 2. Vai trò và menu

Ngoài giáo viên và sinh viên còn có quản trị viên (menu: Trang chủ, Quản trị, Hồ sơ), không thuộc phạm vi tài liệu này.

### Giáo viên

| Mục | Đường dẫn | Dùng để |
| --- | --- | --- |
| Trang chủ | `/` | Tổng quan, lối tắt |
| Lớp | `/classes` | Tạo lớp, duyệt sinh viên, bài đăng, tài liệu, điểm |
| Câu hỏi | `/questions` | Ngân hàng câu hỏi: thêm, sửa, lọc, nhập/xuất Excel |
| AI | `/generate`, `/ai-quiz` | Sinh câu hỏi từ tài liệu hoặc tìm trên mạng |
| Bộ đề | `/sets` | Tạo bộ đề ôn tập hoặc kiểm tra, quản lý phiên bản |
| Bài giao | `/assignments` | Giao bài kiểm tra cho lớp, xem kết quả, gửi email nhắc |
| Kho đề | `/public-sets` | Đề ôn tập công khai, tài liệu, đóng góp |
| Hồ sơ | `/profile` | Thông tin cá nhân, đổi mật khẩu, mã ôn tập |

### Sinh viên

Khi đăng nhập, sinh viên chọn một trong hai chế độ (đổi được bất cứ lúc nào ở đầu trang):

- **Ôn tập**: đọc tài liệu, làm đề nhiều lần, xem giải thích ngay sau khi nộp.
- **Kiểm tra**: làm bài giáo viên giao cho lớp, có đồng hồ, mỗi bài làm một lần.

| Chế độ | Mục | Đường dẫn | Dùng để |
| --- | --- | --- | --- |
| Ôn tập | Trang chủ | `/` | Xem môn của ngành |
| Ôn tập | Tài liệu | `/library`, `/subjects` | Tài liệu và đề ôn theo bậc, môn, học kì |
| Ôn tập | AI | `/ai-quiz` | Tạo đề bằng AI theo môn |
| Ôn tập | Lớp | `/my-classes` | Xin vào lớp, xem lớp, bài kiểm tra sắp tới |
| Ôn tập | Lịch sử | `/history` | Các lượt đã làm, xem lại |
| Ôn tập | Câu sai | `/review-wrong` | Luyện lại các câu đã sai |
| Ôn tập | Lộ trình | `/learning-path` | Việc nên làm và biểu đồ tiến bộ |
| Kiểm tra | Kiểm tra | `/tests` | Bài giáo viên giao đang mở |
| Kiểm tra | Lớp, Lịch sử | `/my-classes`, `/history` | Như trên |
| Cả hai | Hồ sơ | `/profile` | Thông tin cá nhân, đổi mật khẩu |

---

## 3. Giáo viên

### 3.1. Lớp học (`/classes`)

**Tạo lớp**
1. Bấm **Tạo lớp**, nhập tên, chọn môn, nhập học kì (ví dụ `2026-2027`).
2. Lớp được tạo kèm **mã lớp** (6 ký tự, ví dụ `DD9ZKX`). Sinh viên dùng mã này để xin vào.

**Quản lý lớp** (mở lớp bằng **Mở lớp**)
- **Yêu cầu**: danh sách sinh viên xin vào. Chọn chấp nhận hoặc từ chối, có thể ghi lý do khi từ chối.
- **Thành viên**: tìm theo mã số, họ tên hoặc email. Xóa thành viên không xóa bài làm và điểm cũ.
- **Bài đăng**: thông báo của lớp. Sinh viên chỉ đọc.
- **Tài liệu**: gắn tài liệu từ kho vào lớp. Bỏ tài liệu khỏi lớp không xóa tài liệu gốc.
- **Bảng điểm** và **Tiến độ**: điểm và mức hoàn thành của từng sinh viên.
- **Đổi mã lớp**: tạo mã mới. Thành viên cũ vẫn ở trong lớp.
- **Khóa lớp**: lớp bị khóa không nhận thêm sinh viên.
- **Lưu trữ**: lớp đã lưu trữ không nhận thêm sinh viên.

### 3.2. Câu hỏi (`/questions`)

- **Thêm câu hỏi**: nhập thủ công, có thể kèm ảnh minh họa. Hệ thống kiểm tra đầu vào của câu trước khi lưu.
- **Lọc và tìm**: theo môn, chủ đề, độ khó, loại câu, nguồn (nhập tay, AI, Excel), từ khóa.
- **Sửa, xóa**: xóa nhiều câu cùng lúc.
- **Nhập Excel**: tải tệp mẫu, điền, rồi tải lên. Bước xem trước báo từng dòng lỗi và câu trùng, **chưa lưu gì**. Bước lưu kiểm tra lại từ đầu.
- **Xuất Excel**: xuất theo bộ lọc hiện tại, cùng cột với tệp mẫu.

Quy tắc: câu trùng mặc định không lưu. Có thể bật "cho phép trùng" khi cần.

### 3.3. AI sinh câu hỏi (`/generate`, `/ai-quiz`)

Trang **AI** có hai tab:

**Từ tài liệu của bạn** (`/generate`)
1. Dán văn bản (100 đến 30.000 ký tự) hoặc tải tệp PDF/DOCX (tối đa 10 MB).
2. Chọn môn, số câu (5 đến 20), độ khó.
3. AI trả câu nháp. Xem từng câu, sửa hoặc soạn lại một câu, rồi chọn lưu các câu đã duyệt vào ngân hàng.

Lưu ý: tệp scan (ảnh chụp) chưa đọc được. Nội dung được gửi đến Gemini, không dán dữ liệu cá nhân.

**Tìm trên mạng** (`/ai-quiz`)
1. Chọn bậc học, ngành, môn, số câu, độ khó, có thể trộn đáp án.
2. Nhắn yêu cầu cho AI trong khung chat. AI chạy nền, giao diện hỏi lại trạng thái mỗi 500 ms.
3. Duyệt, thay hoặc xem đáp án từng câu, rồi lưu vào ngân hàng. Câu trùng dùng lại câu cũ.

**Hạn mức**: mỗi người có số lượt AI, trang hiển thị số còn lại (ví dụ "còn 50/50 lượt"). Hết lượt thì không gọi AI thêm được.

**Quy tắc AI**: AI **không tự sửa** câu nào khi soát đề. Câu AI soạn chưa được duyệt thì không vào ngân hàng.

### 3.4. Bộ đề (`/sets`)

Bộ đề là tập câu hỏi dùng để ôn tập hoặc kiểm tra. Có hai loại:

- **Công khai, đề ôn tập**: sinh viên thấy trong Kho ôn tập và làm nhiều lần.
- **Riêng tư, đề kiểm tra**: chỉ dùng để giao bài cho lớp.

**Tạo bộ đề** (`/sets/new`)
- Nhập tên, mô tả, loại đề, thời lượng (phút), ngành và học kì của môn nếu là đề ôn tập.
- Chọn câu bằng một trong hai cách:
  - **Tự chọn** từ ngân hàng.
  - **Chọn tự động** theo bảng: mỗi dòng gồm chủ đề, độ khó, số câu. Nếu thiếu câu, hệ thống báo dòng nào thiếu và không tạo đề.

**Phiên bản**
- Mỗi lần lưu thay đổi câu thì tạo **phiên bản mới**. Sửa tên, mô tả, thời lượng thì không tạo phiên bản.
- Xem lịch sử phiên bản, khôi phục bản cũ (thực chất là chép bản cũ thành phiên bản mới).
- **Bài đã giao giữ phiên bản cũ.** Sửa đề không ảnh hưởng bài đã giao.

**Chia sẻ và sao chép**
- Chia sẻ đề cho giáo viên khác bằng email của họ. Người nhận thấy đề trong tab "Được chia sẻ".
- Sao chép đề: câu được chép vào ngân hàng của người nhận.

**In đề**: in bản có đáp án hoặc không có đáp án.

**Soát đề bằng AI**: AI kiểm tra đề và ghi nhận xét. Nhận xét không tự sửa câu. Nếu muốn áp dụng gợi ý, tạo phiên bản mới. Soát lại mà đề không đổi thì trả kết quả cũ, không tốn lượt.

**Mã ôn tập**: mã chung của giáo viên (ví dụ `CO-LAN`). Sinh viên nhập mã để xem mọi đề ôn tập công khai của giáo viên đó. Cần đặt mã trước khi đặt đề công khai (hệ thống báo lỗi và chỉ rõ chỗ thiếu). Đổi mã thì mã cũ ngừng dùng ngay. Bài kiểm tra **không có mã riêng**.

**Đánh giá sao**: giáo viên khác có thể chấm sao đề ôn tập. Không tự chấm đề của mình.

### 3.5. Bài giao (`/assignments`)

**Giao bài**
1. Bấm **Giao kiểm tra**, chọn bộ đề (loại kiểm tra), chọn lớp.
2. Đặt thời gian mở, giờ đóng, bật hay tắt email nhắc, và xem trước đề của hai sinh viên mẫu (đề được xáo trộn theo từng người, xem trước không lưu gì).
3. Nếu có cảnh báo (ví dụ đề có vấn đề cần xem lại), hệ thống trả cảnh báo và chưa giao bài.

**Sau khi giao**
- Bài có trạng thái (đang mở, sắp mở, đã đóng) và cờ "đã có người làm".
- **Sửa bài**: nếu chưa ai làm, sửa được đầy đủ. Nếu đã có người làm, chỉ đổi được giờ đóng và lúc xem đáp án.
- **Hủy bài**: chỉ khi chưa ai làm.
- **Thi bù** (`/assignments/:id/make-up`): trang giao bài bù. Nghiệp vụ chi tiết chưa kiểm tra.
- **Kết quả**: bảng điểm, thống kê, xem bài làm từng sinh viên, tải Excel, nhờ AI nhận xét lớp, AI soạn đề ôn bù từ phần cả lớp còn yếu.
- **Email nhắc**: trạng thái từng thư (gửi được hay lỗi). Gửi lại chỉ áp dụng cho thư lỗi. Giờ gửi tính theo giờ Việt Nam.

**Xáo trộn**: đề có thể được xáo trộn theo từng sinh viên. Xem trước bằng hai sinh viên mẫu, không lưu gì.

### 3.6. Kho ôn tập (`/public-sets`)

Gồm ba mục:
- **Đề ôn tập**: các bộ đề công khai của mọi giáo viên. Bấm đề để xem câu và làm thử.
- **Tài liệu**: tài liệu ôn gắn đúng ngành, môn, học kì để sinh viên lọc được. Giáo viên thêm tài liệu ở mục **Thêm tài liệu** (`/my-materials/new`).
- **Duyệt đóng góp**: sinh viên và giáo viên gửi đề xuất sửa đề ôn tập. Chi tiết luồng duyệt chưa kiểm tra.

### 3.7. Hồ sơ (`/profile`)

Đầu trang hiện ảnh đại diện, họ tên, email, ngày tham gia và danh sách lớp (lớp đang dạy, chưa lưu trữ).

Hai tab:
- **Hoạt động**: tỷ lệ nộp bài kiểm tra của các lớp, điểm trung bình của sinh viên trong bài kiểm tra, số đề đã công khai trên tổng số đề và số câu hỏi, cùng tỷ lệ nộp từng bài (bấm tên bài để mở).
- **Thông tin tài khoản**: sửa họ tên và năm sinh.
- Đổi mật khẩu: sai mật khẩu hiện tại thì báo lỗi. Sau khi đổi, các máy khác bị đăng xuất ở lần thao tác tiếp theo. Máy đang dùng vẫn giữ phiên.
- Đặt mã ôn tập (xem mục 3.4).

---

## 4. Sinh viên

### 4.1. Đăng ký

Đăng ký cần: họ tên, email, mật khẩu, năm sinh, vai trò. Sinh viên chọn thêm bậc học (cao đẳng, đại học), ngành và năm học.

Năm sinh phải cho tuổi từ 15 đến 100 (hệ thống từ chối tuổi 14 và 101). Đổi ngành ở hồ sơ thì trang chủ đổi môn theo, môn của năm đang học đứng trước.

### 4.2. Trang chủ và chọn chế độ

- Lần đầu đăng nhập, trang chọn chế độ hiện ra: **Ôn tập** hoặc **Kiểm tra**.
- Nếu chưa có bài kiểm tra nào đang chờ, mục Kiểm tra hiện "Chưa có bài nào đang chờ".

### 4.3. Tài liệu (`/library`, `/subjects`)

- **Lọc tài liệu**: tìm theo tên, bậc học, môn, học kì, loại (tài liệu hoặc đề ôn).
- **Xem theo môn**: chọn ngành, rồi chọn môn. Môn của ngành hiện theo năm và học kì.
- Sinh viên mở được tài liệu của mọi ngành và học kì.
- Bấm **Làm đề** để làm đề ôn. Đề ôn làm được nhiều lần, xem giải thích ngay sau khi nộp.

### 4.4. AI tạo đề (`/ai-quiz`)

- Chọn môn (theo ngành của sinh viên), số câu, độ khó, rồi bấm **Tạo đề**. Hoặc nhắn yêu cầu cho AI.
- Hạn mức hằng ngày (ví dụ "còn 16/20 lượt AI").
- Sinh viên **không** nhận đáp án khi chưa được xem theo quy định của đề.
- Lưu đề AI thành bài tập: chưa làm được (báo lỗi 503).

### 4.5. Lớp của tôi (`/my-classes`)

**Xin vào lớp**
1. Bấm **Xin vào lớp bằng mã**, nhập mã giáo viên cho.
2. Nhập họ tên và mã số sinh viên, gửi yêu cầu. Yêu cầu có trạng thái chờ duyệt.
3. Có thể **hủy** yêu cầu đang chờ.
4. Nếu bị từ chối, trang hiện lý do. Có thể gửi lại.

**Trong lớp** (mở lớp)
- Thông báo, tài liệu của lớp (chỉ đọc).
- Bài giao: xem trạng thái, thời gian mở và đóng.
- Điểm của riêng mình.
- Rời lớp: điểm và bài đã làm vẫn giữ.

Sinh viên chỉ thấy lớp mình đã vào. Không thấy mã lớp và email của bạn cùng lớp.

**Lịch kiểm tra sắp tới**: hiện bài sắp mở kèm giờ đóng và giờ gửi email nhắc.

### 4.6. Kiểm tra (`/tests`)

Chỉ có ở chế độ Kiểm tra. Trang liệt kê bài đang mở của các lớp đã vào.

**Làm bài**
1. Bấm **Bắt đầu**. Đồng hồ chạy theo thời lượng của bài.
2. Trả lời từng câu. Bài được lưu tự động khi đang làm.
3. Bấm **Nộp bài** để kết thúc. Hết giờ thì hệ thống tự nộp.

**Quy tắc kiểm tra**
- Mỗi bài làm **một lần**.
- Nếu còn lượt dở và chưa hết giờ, mở lại sẽ tiếp tục lượt đó.
- Sau khi nộp hoặc hết giờ, không sửa đáp án được nữa.
- Nộp lại không báo lỗi.
- Nếu mở lượt làm sau giờ đóng, hệ thống tự nộp và ghi nhận.
- Gửi bù đáp án: chỉ trả lỗi khi lượt đã đóng. Luồng gửi bù thực tế chưa kiểm tra.

Sinh viên không có mã riêng cho bài kiểm tra. Vào bài từ trang lớp.

### 4.7. Lịch sử làm bài (`/history`, `/attempts/:id`)

- Danh sách các lượt đã làm, lọc theo loại (ôn tập, kiểm tra) và theo lớp (kể cả "tự ôn, không thuộc lớp").
- Mỗi lượt có: tên bài, loại, thời điểm bắt đầu, thời gian làm, cách nộp (bạn nộp hay hết giờ), điểm.
- **Xem lại**: mở kết quả, đáp án đúng và sai, các lượt đã nộp. Chỉ xem được đáp án khi giáo viên cho phép xem.

### 4.8. Luyện câu sai (`/review-wrong`)

- Gồm các câu bạn trả lời sai ở **lần gần nhất** và đã được xem đáp án.
- Lọc theo môn, chủ đề, số câu (5 đến 30).
- Không giới hạn thời gian.
- **Kết quả luyện không tính vào bảng điểm** và không ghi vào lịch sử thi.

### 4.9. Lộ trình học (`/learning-path`)

- Tính từ các câu đã làm và đã được xem đáp án.
- **Việc nên làm**: gợi ý chủ đề cần ôn trước.
- **Biểu đồ tiến bộ**: thay đổi điểm theo thời gian.

### 4.10. Hồ sơ (`/profile`)

Đầu trang hiện họ tên, bậc học, ngành, năm học, mã số sinh viên, email, ngày tham gia và danh sách lớp đã vào.

Hai tab:
- **Kết quả học**: tiến độ môn của năm đang học (nếu môn đã có tài liệu), tỷ lệ trả lời đúng, điểm trung bình, danh sách bài đã làm (lọc theo loại), mức nắm vững theo chủ đề, và số câu làm trong 7 ngày gần nhất.
  - Điểm và đáp án chỉ hiện khi bài cho phép xem. Bài chưa đến lúc xem hiện "Chưa đến lúc xem kết quả".
  - Bài ôn tập đang mở có nút "Làm lại".
- **Thông tin tài khoản**: sửa họ tên, năm sinh, mã số sinh viên, bậc học, ngành, năm học, trường (sinh viên).
- Đổi mật khẩu (xem mục 3.7).

---

## 5. Nghiệp vụ xuyên suốt

### 5.1. Luồng từ câu hỏi đến bài kiểm tra

```
Câu hỏi (nhập tay / Excel / AI đã duyệt)
  → Ngân hàng câu hỏi
  → Bộ đề (chọn tay hoặc tự động theo chủ đề và độ khó)
  → Phiên bản đề (mỗi lần đổi câu là một phiên bản)
  → Giao bài cho lớp (gắn phiên bản, giờ mở, giờ đóng)
  → Sinh viên làm bài (lượt làm, chấm điểm)
  → Kết quả lớp, bảng điểm, email nhắc, luyện câu sai
```

Bài đã giao giữ đúng phiên bản đã giao. Sửa đề sau đó không ảnh hưởng bài đang chạy.

### 5.2. Luồng vào lớp

```
Giáo viên tạo lớp → có mã lớp
Sinh viên nhập mã → gửi yêu cầu (họ tên, mã số)
Giáo viên duyệt  → chấp nhận: thành viên mới
                 → từ chối: kèm lý do, sinh viên có thể gửi lại
Giáo viên có thể xóa thành viên; điểm cũ vẫn giữ
```

### 5.3. Ôn tập và kiểm tra khác nhau thế nào

| | Ôn tập | Kiểm tra |
| --- | --- | --- |
| Nguồn đề | Đề công khai, tài liệu, AI | Bài giao cho lớp |
| Số lần làm | Nhiều lần | Một lần |
| Đồng hồ | Không | Có |
| Xem đáp án | Ngay sau khi nộp | Theo thời gian giáo viên đặt |
| Vào bài | Kho ôn tập, Tài liệu, mã ôn tập | Trang lớp và `/tests` |
| Tính điểm lớp | Không | Có |

### 5.4. Đề ôn công khai và mã ôn tập

- Giáo viên đặt mã ôn tập trước khi công khai đề.
- Sinh viên nhập mã để xem mọi đề công khai của giáo viên đó.
- Đổi mã: mã cũ ngừng dùng ngay.

### 5.5. Hạn mức AI

- Mỗi người có số lượt AI trong ngày (hiển thị trên trang).
- Đề đã soát mà không đổi thì trả kết quả cũ, không mất lượt.

---

## 6. Lỗi đã biết khi kiểm tra

Kết quả kiểm tra tự động qua trình duyệt Chrome, chạy trên dữ liệu thử ngày 01/01/2027. Các lỗi dưới đây cần sửa trước khi dùng thật.

| # | Trang | Hiện tượng | Nguyên nhân (đã đọc mã) | Tác động |
| --- | --- | --- | --- | --- |
| 1 | Trang chủ, Hồ sơ của **giáo viên** | Báo "Bạn không có quyền dùng chức năng này". API `/api/me` trả 403 | `reviewRouter.use(requireRole('student'))` chặn mọi `/api/me/*`. **Đã sửa:** guard đặt theo từng route (`src/routes/attempts.js`) | Đã sửa, hồ sơ giáo viên hiển thị. Trang chủ giáo viên chưa kiểm tra lại sau khi sửa |
| 2 | Kho ôn tập (`/public-sets`, `/contributions`) | "Không tìm thấy đường dẫn". API `/api/public-sets` và `/api/contributions` trả 404 | Không có route tương ứng trong `src/routes` | Không mở được kho đề công khai, đóng góp |
| 3 | Hồ sơ của **sinh viên** | Trang lỗi "Cannot read properties of undefined (reading 'length')". Tab thông tin báo "majorId: Phải là số" | **Đã sửa:** `GET /me` thiếu `classes` và `createdAt`; `GET /me/profile-stats` chưa có; `GET /catalog` không có `majorId` thì trả 400 | Đã sửa, cả hai tab Hồ sơ của sinh viên hiển thị. Phải khởi động lại backend để nhận thay đổi |
| 4 | Tài liệu (`/subjects`) | "Không tìm thấy đường dẫn". `/api/course-terms?...` trả 404 | Không có route `course-terms` (trang chi tiết môn `/course-terms/:id` cũng chưa có) | Không xem theo môn được |
| 5 | Lộ trình học | "Không tìm thấy đường dẫn". `/api/me/learning-path` trả 404 | Chưa có endpoint | Không xem được lộ trình |
| 6 | Mọi trang của sinh viên | `GET /api/me/doing-attempt` trả 404 trên mọi trang | Không có route `doing-attempt` trong `src/routes` | Chưa rõ tác động. Cần kiểm tra luồng làm dở |

Các mục trên đã được đối chiếu với danh sách "Việc còn lại" trong BAO-CAO-TIEN-DO.md (mục B2, B4, B5, B7, B8). Riêng lỗi số 1 và 3 chưa có trong báo cáo, cần bổ sung.

Chưa kiểm tra thao tác ghi dữ liệu (tạo lớp, giao bài, làm bài, nộp bài) trên trình duyệt trong lần này. Chế độ Kiểm tra của sinh viên cũng chưa được bấm vào. Các luồng ghi dữ liệu đã kiểm tra qua API ở báo cáo tiến độ.
