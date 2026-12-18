import { defineConfig } from 'vitest/config';
import { cmsSnapshotPlugin } from './src/lib/cms/vite-snapshot-plugin.ts';

export default defineConfig({
  plugins: [cmsSnapshotPlugin()],
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
