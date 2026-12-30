// 書き出したフォルダを、本物の Playwright Test で動かす
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLAYWRIGHT = fileURLToPath(new URL('../../node_modules/@playwright/test/cli.js', import.meta.url));

/** specs のフォルダのテストを、baseURL を相手に動かし、題ごとの結果を返す。config は、テストのフォルダの外（work）に置く */
export function playwright(specs: string, baseURL: string, opts: { work?: string; env?: Record<string, string>; workers?: number; /** テスト1本の時間の上限（ミリ秒） */ timeout?: number; /** 確かめの時間の上限（ミリ秒） */ expectTimeout?: number } = {}): Promise<{ results: Record<string, string>; /** 失敗したテストの理由 */ errors: Record<string, string>; output: string }> {
  const work = opts.work ?? specs;
  mkdirSync(work, { recursive: true });
  const config = join(work, 'playwright.config.ts');
  writeFileSync(config, `export default { testDir: ${JSON.stringify(specs)}, outputDir: ${JSON.stringify(join(work, 'out'))}, reporter: 'json', ${opts.timeout ? `timeout: ${opts.timeout}, ` : ''}workers: ${opts.workers ?? 2}, fullyParallel: true, use: { baseURL: ${JSON.stringify(baseURL)}, actionTimeout: 4000 }, expect: { timeout: ${opts.expectTimeout ?? 1500} } };\n`);
  // node --test の中から動かすと、結果の出し方が変わる印が環境変数で伝わるので、外して渡す
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  return new Promise((resolve) => {
    execFile(process.execPath, [PLAYWRIGHT, 'test', '-c', config], { cwd: work, timeout: 60_000, maxBuffer: 1 << 26, env: { ...env, ...opts.env } }, (_err, stdout, stderr) => {
      const results: Record<string, string> = {};
      const errors: Record<string, string> = {};
      type Suite = { specs?: { title: string; ok: boolean; tests: { results: { status: string; error?: { message?: string } }[] }[] }[]; suites?: Suite[] };
      const walk = (s: Suite) => {
        for (const x of s.specs ?? []) {
          const [first] = x.tests[0].results;
          results[x.title] = first?.status ?? 'none';
          if (first?.error?.message) errors[x.title] = first.error.message.replace(/\u001b\[\d+m/g, '');
        }
        s.suites?.forEach(walk);
      };
      try {
        const report = JSON.parse(stdout) as { suites: Suite[]; errors: { message: string }[] };
        report.suites.forEach(walk);
        resolve({ results, errors, output: [...report.errors.map((e) => e.message), ...[...stdout.matchAll(/"message": "(.*)"/g)].map((m) => m[1])].join('\n') });
      } catch {
        resolve({ results, errors, output: stdout + stderr });
      }
    });
  });
}
