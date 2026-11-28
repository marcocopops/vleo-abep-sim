/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the static build works from any path (homelab, GitHub Pages).
  base: './',
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    rolldownOptions: {
      onLog(level, log, handler) {
        // rp2040js 1.4.3 dist/esm/utils/time.js uses eval('require')('perf_hooks') as a
        // fallback when `performance` is undefined (old Node). Unreachable in browsers and in
        // Node >= 16. Dependencies are never patched (CLAUDE.md §1), so silence exactly this
        // one warning and nothing else. Recorded in docs/emulator-support.md.
        if (log.code === 'EVAL' && log.id?.includes('/node_modules/rp2040js/dist/esm/utils/time.js')) {
          return;
        }
        handler(level, log);
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
