import { defineConfig } from 'vitest/config';

// Tests of what doesn't need a screen: the store's rules, settings and lists. They run in Node
// with a few stand-ins for the browser (src/test/browser.ts).
export default defineConfig({
  test: { include: ['src/**/*.test.ts'], setupFiles: ['src/test/browser.ts'] },
});
