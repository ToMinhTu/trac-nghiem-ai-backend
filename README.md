### Nội dung

- [I. Cấu hình](#I.-Cấu-hình)
- [II. Câu lệnh](#II.-Câu-lệnh)
- [III. Cấu trúc](#III.-Cấu-trúc-backend-quiz-ai)

### I. Cấu hình

```bash
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Mở `.env`, dán chuỗi vừa in vào `JWT_SECRET`, điền thông tin PostgreSQL vào `DB_*`. Trên Windows dùng `copy` thay cho `cp`.
### II. Câu lệnh
- Database: `npm run db:migrate`
- Test: `npm test`
- Run: `npm run dev`

**Kiểm tra:**
- Database: Log hiển thị: `CSDL defaultdb đã ở bản mới nhất`
- Test: `Tests passed`
- Run: mở `http://localhost:3000/api/helath`, thấy `{"status":"ok"}`.

### III. Cấu trúc backend quiz-ai
1. **File cấu hình và kết nối:**
	- src/config.js
	- src/db,js

2. **Công cụ cập nhất CSDL:**
	- db/migrator.js
	- db/migrate,js
	- db/migrations
	- `npm run db:migrate`

3. **Khung Express:**
	- src/middleware/errors.js
	- src/middleware/cors.js
	- src/app.js
	- src/server.js

4. **Giới hạn số lần nhập sai**
	- src/services/attemptLimiter.js
	- tests/attemptLimiter.test.js
	- vitest.config.js
	- `npm test`




