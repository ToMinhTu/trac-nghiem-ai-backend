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
### 4.2. Danh muc đăng nhập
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
#### 4.2.5. Kiểm thử:
- vitest.db.config.js
- tests/db/setup.js
- tests/db/helpers.js
- tests/db/01-tai-khoan.test.js
- `npm run test:db`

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

