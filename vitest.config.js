import { defineConfig } from 'vitest/config';

// Test hàm tính toán
// Test sử dụng Database vitest.db.config.js 
export default defineConfig({
    test: {
        include: ['tests/*.test.js'],
        env: {
            JWT_SECRET: '12597ae611a1c6e08e313589abfe3fcd39ab0eb281e17041d0de267b26f53d4916b03552ded9ac255b9242c738f0b370',
            AI_MOCK: 'true'
        }
    },
});