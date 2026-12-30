// 実行結果の要約（summary.json）。失敗の原因を探す手がかりと、弱い合格を拾えるか

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failureOf } from '../src/record.ts';
import type { StepRecord } from '../src/record.ts';
import { DeciderError, DeciderTimeoutError, DeciderUnreachableError } from '../src/decider.ts';
import type { RunResult, ScenarioResult } from '../src/runner.ts';
import { computeStats } from '../src/runner.ts';
import { parseStep } from '../src/steps.ts';
import { buildSummary } from '../src/summary.ts';
import { formatScenario, formatSummary, writeReports } from '../src/report.ts';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const rec = (index: number, text: string, extra: Partial<StepRecord> = {}): StepRecord => ({
  index, text, kind: parseStep(text).kind, step: parseStep(text), status: 'passed', via: 'direct', modelCalls: 0, modelMs: 0, totalMs: 1, url: '/cart', ...extra,
});

const failed: ScenarioResult = {
  name: 'カートから削除する', file: 'scenarios/03-cart.yaml', url: '/', tags: [], status: 'failed', durationMs: 1, skipped: ['「削除しました」と表示されている'],
  steps: [
    rec(0, 'カートを開く', { via: 'model', probability: 0.95, chosen: 'リンク「カート (2)」' }),
    rec(1, 'URLが「/cart」を含む'),
    rec(2, '撥水トートバッグを削除する', { via: 'model', probability: 0.59, chosen: '数値入力欄「数量」', alternatives: [{ desc: 'ボタン「取り消す」', p: 0.28 }] }),
    rec(3, '数量を更新する', { via: 'cache', chosen: 'ボタン「再計算」' }),
    rec(4, 'クーポンを使う', { via: 'model', probability: 0.92, healed: true, chosen: 'ボタン「クーポンを使う」', alternatives: [{ desc: 'ボタン「再計算」', p: 0.05 }] }),
    rec(5, '確認: 撥水トートバッグはカートから削除されている', { via: 'model', verdict: 0.1, status: 'failed', failure: 'judged-false', error: '画面が条件を満たしていない（確率 0.10）' }),
  ],
  screenshot: 'screens/x.png',
  failedScreen: { url: '/cart', title: 'カート', lines: ['ボタン「取り消す」 ／ 周辺: 撥水トートバッグ'] },
};
const passed: ScenarioResult = {
  name: 'ログインする', file: 'scenarios/04-account.yaml', url: '/', tags: [], status: 'passed', durationMs: 1, skipped: [],
  steps: [
    rec(0, 'ログインボタンを押す', { via: 'model', probability: 0.797, chosen: 'ボタン「ログイン」' }),
    rec(1, '確認: マイページが表示されている', { via: 'model', verdict: 0.7 }),
    rec(2, 'マイページを開く', { via: 'model', probability: 0.95 }),
    rec(3, '並び順をクリック', { via: 'model', probability: 0.9, warnings: ['クリックと解釈した手順が選択欄に当たった'] }),
  ],
};
const run: RunResult = { startedAt: '2026-12-18T00:00:00Z', baseUrl: 'http://x', model: 'm', workers: 1, durationMs: 10, scenarios: [failed, passed], stats: computeStats([failed, passed]) };

test('失敗した手順と、その原因を探す手がかりをまとめる', () => {
  const s = buildSummary(run);
  assert.equal(s.ok, false);
  assert.equal(s.failures.length, 1);
  const f = s.failures[0];
  assert.equal(f.file, 'scenarios/03-cart.yaml');
  assert.equal(f.step.number, 6);
  assert.equal(f.step.failure, 'judged-false');
  assert.equal(f.screen?.lines[0], 'ボタン「取り消す」 ／ 周辺: 撥水トートバッグ');
  assert.equal(f.skipped, 1);
});

test('最後に通った検証より後で、確率が低い・キャッシュで特定した手順を疑わしい手順として挙げる', () => {
  const [f] = buildSummary(run).failures;
  assert.deepEqual(f.suspects.map((x) => x.number), [3, 4, 5]);
  assert.match(f.suspects[0].why.join(), /59%/);
  assert.match(f.suspects[1].why.join(), /キャッシュ/);
  assert.match(f.suspects[2].why.join(), /自己修復/);
  // 次点の候補は、確率の低い手順にだけ添える（確信して選んだ手順まで並べると長くなる）
  assert.equal(f.suspects[0].candidates?.[1].desc, 'ボタン「取り消す」');
  assert.equal(f.suspects[2].candidates, undefined);
});

test('確率0.8未満で通った手順と、警告の付いた手順を弱い合格として挙げる', () => {
  const weak = buildSummary(run).weakPasses.filter((w) => w.scenario === 'ログインする');
  assert.deepEqual(weak.map((w) => w.number), [1, 2, 4]);
  // 0.797 を「80%」と四捨五入すると、しきい値の0.8を超えて見える
  assert.match(weak[0].why[0], /79%/);
});

test('通った手順の警告を、端末の出力とHTMLレポートに出す', () => {
  const text = formatScenario(passed, false);
  assert.match(text, /クリックと解釈した手順が選択欄に当たった/);
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-report-'));
  try {
    const { html } = writeReports(run, dir);
    assert.match(readFileSync(html, 'utf8'), /クリックと解釈した手順が選択欄に当たった/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('確率が足りずに止めた手順のヒントは、エラー文と同じ百分率で書く', () => {
  const sc: ScenarioResult = {
    name: 'x', file: 'x.yaml', url: '/', tags: [], status: 'failed', durationMs: 1, skipped: [],
    steps: [rec(0, '数量を更新する', { via: 'model', status: 'failed', failure: 'low-confidence', probability: 0.426, chosen: 'ボタン「再計算」', error: '操作する要素を確信をもって特定できない（最有力でも 43%: ボタン「再計算」）' })],
  };
  const r: RunResult = { ...run, scenarios: [sc], stats: computeStats([sc]) };
  assert.match(buildSummary(r).failures[0].hint, /43%/);
});

test('要素が閉じた欄の中にあって止めた手順のヒントは、先にその欄を開くよう案内する', () => {
  for (const failure of ['low-confidence', 'no-element'] as const) {
    const sc: ScenarioResult = {
      name: 'x', file: 'x.yaml', url: '/', tags: [], status: 'failed', durationMs: 1, skipped: [],
      steps: [rec(0, '「ご注文の流れ」をクリック', { via: 'model', status: 'failed', failure, hiddenTarget: true, probability: 0.46, chosen: 'リンク「フリー入稿」', error: '操作する要素を確信をもって特定できない（最有力でも 46%: リンク「フリー入稿」）。「ご注文の流れ」は画面の中にあるが、閉じた欄（メニュー・タブ・折りたたみなど）の中にあって見えていない。先にその欄を開く手順を入れる' })],
    };
    const r: RunResult = { ...run, scenarios: [sc], stats: computeStats([sc]) };
    assert.match(buildSummary(r).failures[0].hint, /^要素は閉じた欄の中にある/, failure);
  }
});

test('モデルの失敗を、つながらない場合と答えが返らない場合に分け、後者では doctor を案内する', () => {
  assert.equal(failureOf(new DeciderUnreachableError('x')), 'model-unreachable');
  assert.equal(failureOf(new DeciderTimeoutError('x')), 'model-timeout');
  assert.equal(failureOf(new DeciderError('m: HTTP 500 x', 500)), 'other');
  const sc: ScenarioResult = {
    name: 'x', file: 'x.yaml', url: '/', tags: [], status: 'failed', durationMs: 1, skipped: [],
    steps: [rec(0, '「保存」をクリック', { status: 'failed', failure: 'model-timeout', error: 'd3:4b が 30 秒以内に答えません' })],
  };
  assert.match(buildSummary({ ...run, scenarios: [sc], stats: computeStats([sc]) }).failures[0].hint, /メモリ.*mikiwame doctor/);
});

// ── 2段目のモデルが答えなかった実行 ──

const NOTE = '2段目のモデル（d3:4b）が答えなかったので、1段目の答えで進めた';
/** 確率が足りずに止まった手順だけのシナリオ */
const lowConfidence = (warnings?: string[]): ScenarioResult => ({
  name: 'x', file: 'x.yaml', url: '/', tags: [], status: 'failed', durationMs: 1, skipped: [],
  steps: [rec(0, '数量を更新する', { via: 'model', status: 'failed', failure: 'low-confidence', probability: 0.426, chosen: 'ボタン「再計算」', error: '操作する要素を確信をもって特定できない（最有力でも 43%: ボタン「再計算」）', ...(warnings ? { warnings } : {}) })],
});
const runOf = (sc: ScenarioResult, extra: Partial<RunResult> = {}): RunResult => ({ ...run, scenarios: [sc], stats: computeStats([sc]), ...extra });
const TROUBLE = { stage: 2, model: 'd3:4b', unanswered: 2, notAsked: 3, off: true };

test('失敗した手順に付いた注意は、要約の失敗の欄にも載せる（注意がなければ、欄そのものを足さない）', () => {
  assert.deepEqual(buildSummary(runOf(lowConfidence([NOTE]))).failures[0].step.warnings, [NOTE]);
  assert.equal('warnings' in buildSummary(runOf(lowConfidence())).failures[0].step, false);
});

test('2段目が答えなかった手順が確率不足で止まったら、ヒントは、書き直しより先に doctor を案内する', () => {
  const h = buildSummary(runOf(lowConfidence([NOTE]), { modelTroubles: [TROUBLE] })).failures[0].hint;
  assert.match(h, /^2段目のモデル（d3:4b）が答えていない（warnings）。手順を書き直す前に、mikiwame doctor で確かめ、直してから流し直す。それでも同じなら: 最有力は ボタン「再計算」（43%）/);
});

test('自然文の検証と「該当なし」で止まった手順でも、同じく doctor を先に案内する', () => {
  for (const failure of ['judged-false', 'no-element'] as const) {
    const sc = lowConfidence([NOTE]);
    sc.steps[0].failure = failure;
    assert.match(buildSummary(runOf(sc, { modelTroubles: [TROUBLE] })).failures[0].hint, /^2段目のモデル（d3:4b）が答えていない（warnings）/, failure);
  }
});

test('答えなかった段があっても、その注意が付いていない手順のヒントは変えない', () => {
  const plain = buildSummary(runOf(lowConfidence())).failures[0].hint;
  assert.equal(buildSummary(runOf(lowConfidence(), { modelTroubles: [TROUBLE] })).failures[0].hint, plain);
  assert.equal(buildSummary(runOf(lowConfidence(['クリックと解釈した手順が選択欄に当たった']), { modelTroubles: [TROUBLE] })).failures[0].hint, plain);
  // 画面の文字やURLで決まる失敗は、モデルと関係がない
  const sc = lowConfidence([NOTE]);
  sc.steps[0].failure = 'text-missing';
  assert.doesNotMatch(buildSummary(runOf(sc, { modelTroubles: [TROUBLE] })).failures[0].hint, /doctor/);
});

test('答えなかった段があった実行では、要約の notes・端末の集計・HTML に1行ずつ出す', () => {
  const r = runOf(lowConfidence([NOTE]), { modelTroubles: [TROUBLE] });
  const line = '2段目のモデル（d3:4b）が2回答えなかったので、途中から呼ぶのをやめた（そのあと、1段目の答えだけで進めた問いが3回）。mikiwame doctor で確かめる';
  assert.deepEqual(buildSummary(r).notes, [line]);
  assert.ok(formatSummary(r).split('\n').includes(`⚠ ${line}`), formatSummary(r));
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-report-'));
  try {
    assert.ok(readFileSync(writeReports(r, dir).html, 'utf8').includes(`<div class="warn">⚠ ${line}</div>`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('答えなかった段がなければ、要約に notes を足さず、端末の集計にも HTML にも行を足さない', () => {
  assert.equal('notes' in buildSummary(run), false);
  assert.doesNotMatch(formatSummary(run), /段目のモデル/);
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-report-'));
  try {
    const html = readFileSync(writeReports(run, dir).html, 'utf8');
    assert.doesNotMatch(html, /段目のモデル/);
    // 集計のタイルとシナリオの間に、空の行も足さない（何も起きなければ、出力は1文字も増やさない）
    assert.ok(html.includes('</div>\n</div>\n\n<details class="sc"'), html.slice(html.indexOf('閉じたポップアップ'), html.indexOf('<details') + 20));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('操作できなかった失敗では、error の「理由:」を読み、重なっている案内やポップアップを先に閉じるよう案内する', () => {
  const sc: ScenarioResult = {
    name: 'x', file: 'x.yaml', url: '/', tags: [], status: 'failed', durationMs: 1, skipped: [],
    steps: [rec(0, '「登録する」をクリック', { status: 'failed', failure: 'action-failed', error: 'locator.click: Timeout 3000ms exceeded. 理由: ほかの要素が上に重なっている: <div class="veil">' })],
  };
  const h = buildSummary({ ...run, scenarios: [sc], stats: computeStats([sc]) }).failures[0].hint;
  assert.match(h, /「理由:」を読む/);
  assert.match(h, /操作できない状態（モーダルの裏など）/);
  assert.match(h, /前に出ている案内やポップアップを閉じる/);
});

test('モデルに判定させた値の確かめ（欄が見つからない「…が「2」になっている」）も、確率が低ければ弱い合格として挙げ、HTML に確率を出す', () => {
  const value: RunResult = { ...run, scenarios: [{ ...run.scenarios[0], status: 'passed', error: undefined, steps: [rec(0, '「数量」が「2」になっている', { via: 'model', verdict: 0.55 })] }] };
  assert.deepEqual(buildSummary(value).weakPasses.map((w) => w.why), [['判定の確率 55%']]);
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-report-'));
  try {
    assert.match(readFileSync(writeReports(value, dir).html, 'utf8'), /判定 55%/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
