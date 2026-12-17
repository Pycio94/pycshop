import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      config: false,
      miniflare: {
        compatibilityDate: '2026-12-16',
        d1Databases: ['DB'],
        bindings: {
          ENVIRONMENT: 'local',
        },
      },
    }),
  ],
  test: {
    include: ['tests/integration/**/*.test.ts'],
  },
});
