import { defineConfig } from 'vitest/config';
// 密码哈希用生产强度；受限机器上允许合理耗时，避免并发工作进程挤占 CPU。
export default defineConfig({ test: { include: ['test/**/*.test.mjs'], maxWorkers: 2, testTimeout: 15000, hookTimeout: 15000 } });
