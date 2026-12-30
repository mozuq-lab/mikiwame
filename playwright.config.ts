// mikiwame export で書き出したテスト（exported/）を Playwright Test で動かすための設定
//   MIKIWAME_BASE_URL=http://127.0.0.1:4173 npx playwright test
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'exported',
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: process.env.MIKIWAME_BASE_URL ?? 'http://127.0.0.1:4173',
    locale: 'ja-JP',
    viewport: { width: 1280, height: 900 },
  },
});
