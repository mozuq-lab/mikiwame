// Claude が計画し mikiwame が操作する形（mikiwame mcp）と、Claude が1操作ずつ動かす形を、デモサイトの会員登録で比べる。
//
// - mikiwame：BrowserSession に、Claude が実際に渡した手順のまとまり（トップ → ログイン → 新規会員登録 → 入力と登録）を
//   そのまま流し、Claude に返る文字数・時間・モデル呼び出しを数える。保存したシナリオを Claude なしで流し直す時間も測る。
// - 1操作ずつ：同じ画面で、Playwright MCP が Claude に渡すのと同じ形式のスナップショット（ariaSnapshot の mode: 'ai'）の文字数を数える。
//
//   node bench/session.ts [--model strands-decider>d3:4b]

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { startDemoServer } from '../demo-app/server.ts';
import { createDecider } from '../src/decider.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { runScenarios } from '../src/runner.ts';
import { BrowserSession } from '../src/session.ts';
import { lockOrExit } from './lock.ts';

const { values: a } = parseArgs({ options: { model: { type: 'string' } } });
const model = a.model ?? process.env.MIKIWAME_MODEL ?? 'strands-decider>d3:4b';
lockOrExit(`MCP のセッションの計測（bench/session.ts ${model}）`);

// Claude（わたし）がデモサイトで実際に渡した手順。画面を読むたびに、その画面でする手順をまとめて渡した
const PLAN: { screen: string; steps: string[] }[] = [
  { screen: 'トップ', steps: ['ヘッダーの「ログイン」をクリック'] },
  { screen: 'ログイン', steps: ['「新規会員登録」をクリック'] },
  {
    screen: '新規会員登録',
    steps: ['お名前に「佐藤 花子」と入力', 'メールアドレスに「{{random.email}}」と入力', 'パスワード（8文字以上）に「komorebi2026」と入力', 'パスワード（確認用）に「komorebi2026」と入力', '利用規約に同意するにチェックを入れる', '「登録する」をクリック', '確認: 会員登録が完了している'],
  },
];

const demo = await startDemoServer(0);
const dir = mkdtempSync(join(tmpdir(), 'mikiwame-bench-session-'));
const cacheFile = join(dir, 'locators.json');
const decider = createDecider(model);
await decider.warmup?.();

try {
  // ── mikiwame：Claude に返る文字数（画面の説明と手順の結果）
  const session = new BrowserSession({ baseUrl: demo.url, decider, cacheFile });
  const rows: { call: string; chars: number; ms: number; calls: number }[] = [];
  let t = performance.now();
  const top = await session.open('/');
  rows.push({ call: 'open_page トップ', chars: top.length, ms: performance.now() - t, calls: 0 });
  for (const p of PLAN) {
    const r = await session.act(p.steps);
    rows.push({ call: `run_steps ${p.screen}（${p.steps.length}手順）`, chars: r.text.length, ms: r.ms, calls: r.modelCalls });
  }
  const file = join(dir, 'signup.yaml');
  session.save('トップページから会員登録する', file);
  await session.close();

  // ── 1操作ずつ：同じ画面の、Playwright MCP 形式のスナップショット
  const browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'ja-JP' });
  const snaps: { screen: string; chars: number }[] = [];
  const snap = async (screen: string) => snaps.push({ screen, chars: (await page.ariaSnapshot({ mode: 'ai' })).length });
  await page.goto(demo.url);
  await snap('トップ');
  await page.getByRole('button', { name: '必要なもののみ許可' }).click();
  await page.getByRole('link', { name: 'ログイン' }).click();
  await page.waitForURL(/\/login/);
  await snap('ログイン');
  await page.getByRole('link', { name: '新規会員登録' }).click();
  await page.waitForURL(/\/signup/);
  await snap('新規会員登録');
  await page.getByRole('textbox', { name: 'お名前' }).fill('佐藤 花子');
  await page.getByRole('textbox', { name: 'メールアドレス' }).fill(`bench-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'パスワード（8文字以上）' }).fill('komorebi2026');
  await page.getByRole('textbox', { name: 'パスワード（確認用）' }).fill('komorebi2026');
  await page.getByRole('checkbox', { name: '利用規約に同意する' }).check();
  await page.getByRole('button', { name: '登録する' }).click();
  await page.waitForURL(/\/mypage/);
  await snap('マイページ');
  await browser.close();

  // ── 保存したシナリオを Claude なしで流し直す
  const replays: { ms: number; calls: number; hits: number; targeted: number; ok: boolean }[] = [];
  for (let i = 0; i < 2; i++) {
    const run = await runScenarios(parseScenarioDocs(readFileSync(file, 'utf8'), file), {
      baseUrl: demo.url, decider, workers: 1, headed: false, agent: {}, cookies: {}, cacheFile, reportDir: join(dir, `r${i}`), screenshots: false, trace: false,
    });
    replays.push({ ms: run.durationMs, calls: run.stats.modelCalls, hits: run.stats.cacheHits, targeted: run.stats.targetedSteps, ok: run.stats.failed === 0 });
  }

  const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
  console.log(`# Claude が計画し mikiwame が操作する形と、1操作ずつの比較（デモサイトの会員登録、モデル ${decider.name}）\n`);
  console.log('| mikiwame の呼び出し | Claude に返る文字数 | 時間 | モデル呼び出し |\n|---|---|---|---|');
  for (const r of rows) console.log(`| ${r.call} | ${r.chars} | ${(r.ms / 1000).toFixed(1)}秒 | ${r.calls} |`);
  console.log(`| 合計（${rows.length}回） | ${sum(rows.map((r) => r.chars))} | ${(sum(rows.map((r) => r.ms)) / 1000).toFixed(1)}秒 | ${sum(rows.map((r) => r.calls))} |\n`);
  console.log('| 画面 | Playwright MCP 形式のスナップショット |\n|---|---|');
  for (const s of snaps) console.log(`| ${s.screen} | ${s.chars} |`);
  console.log(`| 合計（${snaps.length}画面） | ${sum(snaps.map((s) => s.chars))} |\n`);
  for (const [i, r] of replays.entries()) console.log(`流し直し ${i + 1} 回目: ${r.ok ? '成功' : '失敗'}・${(r.ms / 1000).toFixed(1)}秒・モデル呼び出し ${r.calls} 回・キャッシュで特定 ${r.hits}/${r.targeted}`);
} finally {
  await demo.close();
  rmSync(dir, { recursive: true, force: true });
}
