import { configDefaults, defineConfig } from 'vitest/config';
import { existsSync } from 'fs';
import path from 'path';
import { LeftOut } from './src/testLeftOut';

// over 4 gib each, so run last and serially.
const large = ['largeFiles', 'zip'].map(name => `src/lib/rizin/__tests__/${name}.test.ts`);
// docs/port is not in every checkout.
const without = existsSync('docs/port') ? [] : ['src/lib/__tests__/findings.test.ts'];

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['src/testSetup.ts'],
    reporters: ['default', new LeftOut()],
    // engine starts take seconds on busy machines.
    testTimeout: 30000,
    projects: [
      { extends: true, test: { name: 'unit', include: ['src/**/*.test.ts'], exclude: [...configDefaults.exclude, ...large, ...without] } },
      { extends: true, test: { name: 'large', include: large, fileParallelism: false, sequence: { groupOrder: 1 } } },
    ],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
