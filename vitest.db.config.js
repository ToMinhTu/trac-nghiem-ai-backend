import { defineConfig } from 'vitest/config';

// Luôn dùng CSDL riêng, không đụng vào dữ liệu trong quiz_ai. Không gửi email thật, không gọi Gemini.
const env = {
    DB_NAME: 'quiz_ai_test',
    AI_MOCK: 'true',
    BREVO_API_KEY: '',
    SMTP_HOST: '',
    JOBS_SECRET: '1bc8dd0e8588c5811b313a867e5598a489e7eef32495bc83a4f79d60fdf69054e999dbe7ee7366bb633c4c4248a1a775',
    REQUIRE_VERIFIED_EMAIL: 'false',
};
Object.assign(process.env, env);

export default defineConfig({
    test: {
        include: ['tests/db/*.test.js'],
        globalSetup: './tests/db/setup.js',
        env,
        fileParallelism: false, // các tệp dùng chung một CSDL nên chạy lần lượt
        testTimeout: 20_000,
        hookTimeout: 30_000,
    },
});