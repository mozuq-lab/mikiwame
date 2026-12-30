// 拾ったページの異常（JavaScript のエラーと500番台の応答）を、端末・HTML・要約に出す。--strict では失敗にする。
// 小さなサイトをブラウザで操作して確かめる（意思決定モデルの代わりに字句一致を使うので Ollama は不要）

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StepRecord } from '../src/record.ts';
import { LexicalDecider } from '../src/decider.ts';
import { formatScenario, formatSummary, writeReports } from '../src/report.ts';
import { addLateIncidents, closeIncidents, computeStats, runScenarios } from '../src/runner.ts';
import type { RunResult, ScenarioResult } from '../src/runner.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { parseStep } from '../src/steps.ts';
import { buildSummary } from '../src/summary.ts';
import { tinySite } from './helpers/tiny-site.ts';
import type { TinySite } from './helpers/tiny-site.ts';

let site: TinySite;
let dir: string;
before(async () => {
  site = await tinySite();
  dir = mkdtempSync(join(tmpdir(), 'mikiwame-incidents-'));
});
after(async () => {
  await site.close();
  rmSync(dir, { recursive: true, force: true });
});

const SC = 'name: 500が起きても進む\nurl: /\nsteps:\n  - 「500を起こす」をクリック\n  - 「何もしない」をクリック\n';
const NOISY = 'name: 開くときに500\nurl: /noisy\nsteps:\n  - 「何もしない」をクリック\n';
const go = (yaml: string, strict = false) =>
  runScenarios(parseScenarioDocs(yaml, 'inline.yaml'), { baseUrl: site.url, decider: new LexicalDecider(), workers: 1, headed: false, cookies: {}, reportDir: dir, screenshots: false, trace: false, agent: { minProbability: 0 }, strict });

const rec = (index: number, text: string, extra: Partial<StepRecord> = {}): StepRecord => ({
  index, text, kind: parseStep(text).kind, step: parseStep(text), status: 'passed', via: 'direct', modelCalls: 0, modelMs: 0, totalMs: 1, url: '/', ...extra,
});
const scenario = (steps: StepRecord[], extra: Partial<ScenarioResult> = {}): ScenarioResult => ({ name: '保存する', file: 'a.yaml', url: '/', tags: [], status: 'passed', steps, skipped: [], durationMs: 1, ...extra });
const runOf = (...scenarios: ScenarioResult[]): RunResult => ({ startedAt: '2026-12-19T00:00:00.000Z', baseUrl: 'http://localhost', model: 'lexical', workers: 1, durationMs: 1, scenarios, stats: computeStats(scenarios) });

test('既定では、異常が起きた手順も通り、端末・HTML・要約に出る', async () => {
  const run = await go(SC);
  assert.equal(run.scenarios[0].status, 'passed');
  assert.equal(run.stats.incidents, 1);
  assert.match(formatScenario(run.scenarios[0], false), /^ {8}⚠ HTTP 500: GET \/api\/fail$/m);
  assert.match(formatSummary(run), /ページの異常 1 件（JavaScript のエラーと500番台の応答。--strict で失敗にできる）/);
  assert.match(readFileSync(writeReports(run, dir).html, 'utf8'), /<div class="warn">⚠ HTTP 500: GET \/api\/fail<\/div>/);
  const s = buildSummary(run);
  assert.equal(s.ok, true);
  assert.deepEqual(s.weakPasses.map((w) => [w.number, w.why]), [[1, ['HTTP 500: GET /api/fail']]]);
});

test('--strict では、異常が起きた手順を失敗にし、残りは実行しない', async () => {
  const run = await go(SC, true);
  const [sc] = run.scenarios;
  assert.equal(sc.status, 'failed');
  assert.equal(sc.steps[0].failure, 'page-error');
  assert.equal(sc.steps[0].error, 'この手順の実行中に、ページで異常が起きた（--strict）: HTTP 500: GET /api/fail');
  assert.equal(sc.error, '1. 「500を起こす」をクリック: この手順の実行中に、ページで異常が起きた（--strict）: HTTP 500: GET /api/fail');
  assert.deepEqual(sc.skipped, ['「何もしない」をクリック']);
  const s = buildSummary(run);
  const [f] = s.failures;
  assert.deepEqual(f.step.incidents, ['HTTP 500: GET /api/fail']);
  assert.match(f.hint, /アプリの不具合か/);
  assert.deepEqual(s.weakPasses, []);
  // すでに --strict で失敗にしているので、集計の行では --strict を勧めない
  assert.match(formatSummary(run), /ページの異常 1 件（JavaScript のエラーと500番台の応答）/);
});

test('画面を開く間の異常は、シナリオに1回だけ付き、最初の手順には付かない', async () => {
  const run = await go(NOISY);
  const [sc] = run.scenarios;
  assert.equal(sc.status, 'passed');
  assert.deepEqual(sc.loadIncidents, { lines: ['HTTP 500: GET /api/fail'], count: 1 });
  assert.ok(!('incidents' in sc.steps[0]));
  assert.equal(run.stats.incidents, 1);
  assert.match(formatScenario(sc, false), /^ {3}⚠ 画面を開く間: HTTP 500: GET \/api\/fail$/m);
  assert.match(readFileSync(writeReports(run, dir).html, 'utf8'), /<div class="warn">⚠ 画面を開く間: HTTP 500: GET \/api\/fail<\/div>/);
  assert.deepEqual(buildSummary(run).weakPasses.map((w) => [w.number, w.text, w.why]), [[0, '（画面を開く間）', ['HTTP 500: GET /api/fail']]]);
});

test('--strict では、画面を開く間の異常で、手順を実行せずに失敗にする', async () => {
  const run = await go(NOISY, true);
  const [sc] = run.scenarios;
  assert.equal(sc.status, 'failed');
  assert.equal(sc.steps.length, 0);
  assert.match(sc.error!, /^画面を開く間に、ページで異常が起きた（--strict）: HTTP 500/);
  assert.deepEqual(sc.skipped, ['「何もしない」をクリック']);
  // 要約では、失敗の手がかりに異常の行を入れる。同じ行を、弱い合格には重ねて入れない
  const s = buildSummary(run);
  assert.equal(s.ok, false);
  assert.deepEqual(s.weakPasses, []);
  const [f] = s.failures;
  assert.deepEqual([f.step.number, f.step.text, f.step.failure, f.step.incidents, f.skipped], [0, '（画面を開く間）', 'page-error', ['HTTP 500: GET /api/fail'], 1]);
  assert.match(f.hint, /アプリの不具合か/);
});

test('最後の手順のあとに残っていた異常は、最後に実行した手順に足す', () => {
  const steps = [rec(0, '「保存」をクリック'), rec(1, '「閉じる」をクリック', { incidents: { lines: ['a'], count: 1 } })];
  addLateIncidents(steps, { lines: ['HTTP 500: GET /api/fail'], count: 1 });
  assert.ok(!('incidents' in steps[0]));
  assert.deepEqual(steps[1].incidents, { lines: ['a', 'HTTP 500: GET /api/fail'], count: 2 });
  addLateIncidents(steps, undefined);
  assert.equal(steps[1].incidents?.count, 2);
  addLateIncidents([], { lines: ['x'], count: 1 });
});

test('--strict では、最後の手順のあとに残っていた異常でも、通っていたその手順とシナリオを失敗にする', () => {
  const late = { lines: ['HTTP 500: GET /api/fail'], count: 1 };
  const strict = scenario([rec(0, '「保存」をクリック'), rec(1, '「閉じる」をクリック')]);
  closeIncidents(strict, late, true);
  assert.equal(strict.steps[0].status, 'passed');
  assert.deepEqual([strict.steps[1].status, strict.steps[1].failure], ['failed', 'page-error']);
  assert.deepEqual([strict.status, strict.error], ['failed', '2. 「閉じる」をクリック: この手順の実行中に、ページで異常が起きた（--strict）: HTTP 500: GET /api/fail']);

  // 既定では、足すだけで、失敗にしない
  const loose = scenario([rec(0, '「保存」をクリック')]);
  closeIncidents(loose, late, false);
  assert.deepEqual([loose.status, loose.steps[0].status, loose.steps[0].incidents], ['passed', 'passed', late]);

  // ほかの理由ですでに失敗しているシナリオでは、その理由を書き換えない
  const broken = scenario([rec(0, '「保存」をクリック')], { status: 'failed', error: 'ページが閉じられた' });
  closeIncidents(broken, late, true);
  assert.deepEqual([broken.error, broken.steps[0].status, broken.steps[0].incidents], ['ページが閉じられた', 'passed', late]);

  // 何も残っていなければ、何も変えない
  const clean = scenario([rec(0, '「保存」をクリック')]);
  closeIncidents(clean, undefined, true);
  assert.deepEqual([clean.status, 'incidents' in clean.steps[0]], ['passed', false]);
});

test('手順を1つも実行していなければ、残っていた異常は、画面を開く間のものとして残す', () => {
  // 画面を開く途中で止まった（時間切れなど）ときに、それまでに起きていた500番台を落とさない
  const late = { lines: ['HTTP 500: GET /api/me'], count: 1 };
  const failed = scenario([], { status: 'failed', error: 'page.goto: Timeout 30000ms exceeded.' });
  closeIncidents(failed, late, true);
  assert.deepEqual([failed.loadIncidents, failed.error], [late, 'page.goto: Timeout 30000ms exceeded.']);
  const s = buildSummary(runOf(failed));
  assert.deepEqual(s.weakPasses.map((w) => [w.number, w.why]), [[0, ['HTTP 500: GET /api/me']]]);
  assert.deepEqual([s.failures[0].step.text, s.failures[0].step.failure, s.failures[0].hint], ['（手順の前）', undefined, '']);
  // すでに画面を開く間のものがあれば、まとめる
  const both = scenario([], { loadIncidents: { lines: ['a'], count: 1 } });
  closeIncidents(both, late, false);
  assert.deepEqual(both.loadIncidents, { lines: ['a', 'HTTP 500: GET /api/me'], count: 2 });
});

test('エラーの文と同じく、異常の文に入った環境変数の値は {{env.NAME}} に戻す', async () => {
  process.env.MIKIWAME_TEST_TOKEN = 'tok-8f3a91c2';
  try {
    const run = await go('name: 秘密の値\nurl: /\nsteps:\n  - /?token={{env.MIKIWAME_TEST_TOKEN}} を開く\n  - 「検索する」をクリック\n', true);
    const [sc] = run.scenarios;
    assert.deepEqual(sc.steps[1].incidents?.lines, ['HTTP 500: GET /api/fail?token={{env.MIKIWAME_TEST_TOKEN}}']);
    assert.equal(sc.steps[1].error, 'この手順の実行中に、ページで異常が起きた（--strict）: HTTP 500: GET /api/fail?token={{env.MIKIWAME_TEST_TOKEN}}');
    // 端末の出力と、要約の失敗した手順にも、値そのものは出ない
    assert.doesNotMatch(formatScenario(sc, true) + JSON.stringify(buildSummary(run).failures[0].step), /tok-8f3a91c2/);
  } finally {
    delete process.env.MIKIWAME_TEST_TOKEN;
  }
});

test('ほかの理由で失敗した手順に異常が付いていたら、失敗の種類はそのままで、要約に異常の行を入れる', async () => {
  // 「遅れて500」は、押してから1.5秒後に500が返る。次の手順が文字を待っている間（3秒まで）に起きる
  const run = await go('name: 文字が出ない\nurl: /\nsteps:\n  - 「遅れて500」をクリック\n  - 「保存しました」と表示されている\n', true);
  const [sc] = run.scenarios;
  assert.deepEqual([sc.steps[0].status, sc.steps[1].status, sc.steps[1].failure], ['passed', 'failed', 'text-missing']);
  const [f] = buildSummary(run).failures;
  assert.deepEqual(f.step.incidents, ['HTTP 500: GET /api/fail']);
  assert.match(f.hint, /画面にその文字がない/);
  assert.match(formatScenario(sc, false), /^ {8}⚠ HTTP 500: GET \/api\/fail$/m);
});

test('失敗した手順の手前で起きた異常は、要約の疑わしい手順に入る（要素を選ばない手順でも）', () => {
  const sc = scenario([
    rec(0, '「保存」をクリック', { via: 'model', probability: 0.95, chosen: 'ボタン「保存」', incidents: { lines: ['HTTP 500: POST /api/save'], count: 1 } }),
    rec(1, 'Enterキーを押す', { incidents: { lines: ['JavaScript のエラー: x is not defined'], count: 1 } }),
    rec(2, '「保存しました」と表示されている', { status: 'failed', failure: 'text-missing', error: '「保存しました」が画面にない' }),
  ], { status: 'failed' });
  const [f] = buildSummary(runOf(sc)).failures;
  assert.deepEqual(f.suspects.map((s) => [s.number, s.why]), [[1, ['HTTP 500: POST /api/save']], [2, ['JavaScript のエラー: x is not defined']]]);
});

test('ページの異常の件数は、手順のものと、画面を開く間のものの合計（まとめた回数も数える）', () => {
  const sc = scenario([rec(0, '「保存」をクリック', { incidents: { lines: ['HTTP 500: POST /api/save（3回）'], count: 3 } })], { loadIncidents: { lines: ['a', 'b'], count: 2 } });
  assert.equal(computeStats([sc, scenario([rec(0, '「閉じる」をクリック')])]).incidents, 5);
});

test('何も起きなければ、端末の出力に ⚠ も集計の行も出ない', async () => {
  const run = await go('name: 何も起きない\nurl: /\nsteps:\n  - 「何もしない」をクリック\n');
  assert.equal(run.stats.incidents, 0);
  assert.doesNotMatch(formatScenario(run.scenarios[0], true) + formatSummary(run), /⚠|ページの異常/);
  assert.doesNotMatch(readFileSync(writeReports(run, dir).html, 'utf8'), /⚠/);
  assert.ok(!('loadIncidents' in run.scenarios[0]));
  assert.deepEqual(buildSummary(run).weakPasses, []);
});
