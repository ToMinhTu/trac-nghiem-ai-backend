import { readFileSync } from 'node:fs';

const env = process.env;

if (!env.JWT_SECRET) {
  throw new Error('Thiếu JWT_SECRET. Hãy sao chép .env.example thành .env, hoặc thêm biến này trên Render.');
}

export const config = {
  port: Number(env.PORT ?? 3000),
  jwtSecret: env.JWT_SECRET,
  db: {
    host: env.DB_HOST ?? 'localhost',
    port: Number(env.DB_PORT ?? 5432),
    user: env.DB_USER ?? 'postgres',
    password: env.DB_PASSWORD ?? '',
    database: env.DB_NAME ?? 'quiz_ai',
    // Aiven bắt buộc TLS. Có chứng chỉ CA thì backend mới kiểm tra được đúng là máy chủ của Aiven.
    ssl: env.DB_CA_FILE ? { ca: readFileSync(env.DB_CA_FILE, 'utf8') } : undefined,
  },
  appUrl: env.APP_URL || 'http://localhost:5173',
  corsOrigins: (env.CORS_ORIGIN ?? '').split(',').map((origin) => origin.trim()).filter(Boolean),
  jobsSecret: env.JOBS_SECRET,
  requireVerifiedEmail: env.REQUIRE_VERIFIED_EMAIL === 'true',
  mail: {
    from: env.MAIL_FROM,
    brevoApiKey: env.BREVO_API_KEY,
    smtp: {
      host: env.SMTP_HOST,
      port: Number(env.SMTP_PORT || 587),
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
    },
  },
  ai: {
    mock: env.AI_MOCK === 'true',
    apiKey: env.GEMINI_API_KEY,
    model: env.GEMINI_MODEL || 'gemini-3.6-flash',
  },
};