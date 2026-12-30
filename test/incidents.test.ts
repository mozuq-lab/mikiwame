// 実行中に起きたページの異常（JavaScript のエラーと500番台の応答）を、手順の記録に付ける。
// 前半はまとめ方の単体テスト、後半は小さなサイトをブラウザで操作して確かめる（Ollama 不要）

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { IncidentLog, httpErrorText, jsErrorText, mergeIncidents } from '../src/incidents.ts';
import { parseStep } from '../src/steps.ts';
import type { Step } from '../src/steps.ts';
import { tinySite } from './helpers/tiny-site.ts';
import type { TinySite } from './helpers/tiny-site.ts';

test('同じ文はまとめ、1件は200字まで。取り出したものは、もう返さない', () => {
  const log = new IncidentLog();
  log.add('HTTP 500: GET /a');
  log.add('HTTP 500: GET /a');
  log.add('JavaScript のエラー: ' + 'x'.repeat(300) + '\n  at foo');
  const t = log.take()!;
  assert.equal(t.count, 3);
  assert.equal(t.lines[0], 'HTTP 500: GET /a（2回）');
  assert.equal(t.lines[1].length, 200);
  assert.ok(!t.lines[1].includes('\n'));
  assert.equal(log.take(), undefined);
});

test('同じ500が100回と、ほかに3種類あっても、3行を超えない', () => {
  const log = new IncidentLog();
  for (let i = 0; i < 100; i++) log.add('HTTP 500: GET /a');
  log.add('b');
  log.add('c');
  log.add('d');
  assert.deepEqual(log.take(), { lines: ['HTTP 500: GET /a（100回）', 'b', 'ほかにもある（全部で 103 件）'], count: 103 });
});

test('まとめた回数を付けても、1行は200字を超えない', () => {
  const log = new IncidentLog();
  log.add('y'.repeat(300));
  log.add('y'.repeat(300));
  const [line] = log.take()!.lines;
  assert.equal(line.length, 200);
  assert.match(line, /…（2回）$/);
});

test('文がすべて違う異常が大量に起きても、3行にまとまり、回数は数え続ける', () => {
  const log = new IncidentLog();
  for (let i = 0; i < 1000; i++) log.add(`HTTP 500: GET /poll?t=${i}`);
  const t = log.take()!;
  assert.equal(t.count, 1000);
  assert.deepEqual(t.lines, ['HTTP 500: GET /poll?t=0', 'HTTP 500: GET /poll?t=1', 'ほかにもある（全部で 1000 件）']);
});

test('2つの記録をまとめても、3行を超えない', () => {
  assert.deepEqual(mergeIncidents({ lines: ['a', 'b'], count: 2 }, { lines: ['c', 'd'], count: 5 }), { lines: ['a', 'b', 'ほかにもある（全部で 7 件）'], count: 7 });
  assert.deepEqual(mergeIncidents(undefined, { lines: ['c'], count: 1 }), { lines: ['c'], count: 1 });
  assert.deepEqual(mergeIncidents({ lines: ['a'], count: 1 }, undefined), { lines: ['a'], count: 1 });
  assert.equal(mergeIncidents(undefined, undefined), undefined);
});

test('500番台の応答は、同じサイトならパスだけ、別のサイトならホストも書く', () => {
  assert.equal(httpErrorText(500, 'POST', 'http://127.0.0.1:4196/api/reports?x=1', 'http://127.0.0.1:4196/tasks'), 'HTTP 500: POST /api/reports?x=1');
  assert.equal(httpErrorText(503, 'GET', 'https://api.example.com/v1/me', 'http://localhost:3000/'), 'HTTP 503: GET https://api.example.com/v1/me');
});

test('JavaScript のエラーは、1行目だけを書く', () => {
  assert.equal(jsErrorText('TypeError: x is not a function\n    at foo'), 'JavaScript のエラー: TypeError: x is not a function');
});

// ── ここから、ブラウザで確かめる ──

let browser: Browser;
let site: TinySite;
before(async () => {
  browser = await chromium.launch();
  site = await tinySite();
});
after(async () => {
  await browser.close();
  await site.close();
});

/** 小さなサイトを開く。Agent は、画面を開く前に作る（開く間に起きた異常も拾うため） */
async function open(path = '/', block?: RegExp) {
  const context = await browser.newContext();
  if (block) await context.route(block, (r) => r.abort());
  const page = await context.newPage();
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0, useCache: false, noulThreshold: 0 });
  await page.goto(site.url + path);
  let n = 0;
  return { page, agent, run: (text: string) => agent.run(parseStep(text), text, n++), close: () => context.close() };
}

test('手順の実行中に起きた500番台の応答は、その手順に付く', async () => {
  const s = await open();
  try {
    const rec = await s.run('「500を起こす」をクリック');
    assert.equal(rec.status, 'passed');
    assert.deepEqual(rec.incidents, { lines: ['HTTP 500: GET /api/fail'], count: 1 });
  } finally {
    await s.close();
  }
});

test('捕まえられなかった JavaScript のエラーも付く', async () => {
  const s = await open();
  try {
    assert.deepEqual((await s.run('「エラーを投げる」をクリック')).incidents, { lines: ['JavaScript のエラー: 壊れた'], count: 1 });
  } finally {
    await s.close();
  }
});

test('画面そのものが500で返ったときも拾う', async () => {
  const s = await open();
  try {
    assert.deepEqual((await s.run('「壊れたページ」をクリック')).incidents?.lines, ['HTTP 500: GET /broken']);
  } finally {
    await s.close();
  }
});

test('400番台の応答と console.error は拾わない。何も起きなければ、記録に何も足さない', async () => {
  const s = await open();
  try {
    assert.ok(!('incidents' in (await s.run('「404と出力」をクリック'))));
    assert.ok(!('incidents' in (await s.run('「何もしない」をクリック'))));
  } finally {
    await s.close();
  }
});

test('止めた通信（--block）は、500番台としても、JavaScript のエラーとしても拾わない', async () => {
  // ページは fetch の失敗を catch していないので、「Failed to fetch」が捕まえられないエラーとして届く
  const s = await open('/', /\/ads\//);
  try {
    assert.ok(!('incidents' in (await s.run('「広告を読む」をクリック'))));
    assert.ok(!('incidents' in (await s.run('「何もしない」をクリック'))));
  } finally {
    await s.close();
  }
});

test('止めた通信が原因の JavaScript のエラーは、fetch 以外の形（部品の読み込み、同期の通信）でも拾わない', async () => {
  // どちらも、エラーの文に止めた通信の URL が入る（「Failed to fetch dynamically imported module: http://…/ads/mod.js」など）
  const s = await open('/ads-page', /\/ads\//);
  try {
    assert.ok(!('incidents' in (await s.run('「広告の部品を読む」をクリック'))));
    assert.ok(!('incidents' in (await s.run('「広告を同期で読む」をクリック'))));
    // 通信と関係のないエラーは、止めた通信があっても拾う
    assert.deepEqual((await s.run('「エラーを投げる」をクリック')).incidents?.lines, ['JavaScript のエラー: 壊れた']);
  } finally {
    await s.close();
  }
});

test('止めていなければ、部品の読み込みの失敗は JavaScript のエラーとして拾う', async () => {
  const s = await open('/ads-page');
  try {
    const rec = await s.run('「広告の部品を読む」をクリック');
    assert.match(rec.incidents?.lines[0] ?? '', /^JavaScript のエラー: .*\/ads\/mod\.js/);
  } finally {
    await s.close();
  }
});

test('止めていなければ、同じ通信の500番台を拾う', async () => {
  const s = await open();
  try {
    assert.deepEqual((await s.run('「広告を読む」をクリック')).incidents?.lines, ['HTTP 500: GET /ads/fail']);
  } finally {
    await s.close();
  }
});

test('手順のあとで遅れて起きたものは、次の手順に付く', async () => {
  const s = await open();
  try {
    const late = s.page.waitForResponse('**/api/fail');
    assert.ok(!('incidents' in (await s.run('「遅れて500」をクリック'))));
    await late;
    assert.deepEqual((await s.run('「何もしない」をクリック')).incidents?.lines, ['HTTP 500: GET /api/fail']);
  } finally {
    await s.close();
  }
});

test('画面を開く間に起きたものは、手順の前に取り出せる', async () => {
  const s = await open('/noisy');
  try {
    assert.deepEqual(s.agent.takeIncidents(), { lines: ['HTTP 500: GET /api/fail'], count: 1 });
    assert.ok(!('incidents' in (await s.run('「何もしない」をクリック'))));
  } finally {
    await s.close();
  }
});

test('最初に開いた画面そのものが500のときも、同じサイトとして、パスだけを書く', async () => {
  const s = await open('/broken');
  try {
    assert.deepEqual(s.agent.takeIncidents(), { lines: ['HTTP 500: GET /broken'], count: 1 });
  } finally {
    await s.close();
  }
});

test('新しいタブで開いた画面そのものが500のときも、その手順に付く', async () => {
  // 新しいタブの最初の応答は、タブが開いたという通知より前に届くので、通信を聞くだけでは拾えない
  const s = await open();
  try {
    const rec = await s.run('「壊れた別タブ」をクリック');
    assert.equal(rec.openedTab, true);
    assert.deepEqual(rec.incidents, { lines: ['HTTP 500: GET /broken'], count: 1 });
  } finally {
    await s.close();
  }
});

test('新しいタブに移ったあとも拾う', async () => {
  const s = await open();
  try {
    assert.equal((await s.run('「新しいタブ」をクリック')).openedTab, true);
    assert.deepEqual((await s.run('「エラーを投げる」をクリック')).incidents?.lines, ['JavaScript のエラー: 壊れた']);
  } finally {
    await s.close();
  }
});

test('まとめて判定する検証では、先頭の記録に付く', async () => {
  const s = await open();
  try {
    const got = s.page.waitForResponse('**/api/fail');
    await s.page.evaluate(() => void fetch('/api/fail'));
    await got;
    const steps = ['確認: ボタンがある', '確認: 見出しがある'].map((t, i) => ({ step: parseStep(t) as Extract<Step, { kind: 'expect' }>, index: i }));
    const recs = await s.agent.runExpectations(steps);
    assert.deepEqual(recs[0].incidents?.lines, ['HTTP 500: GET /api/fail']);
    assert.ok(!('incidents' in recs[1]));
  } finally {
    await s.close();
  }
});

test('1つだけの検証（確認:）の手順でも、起きた異常は1回だけ付く', async () => {
  const s = await open();
  try {
    const got = s.page.waitForResponse('**/api/fail');
    await s.page.evaluate(() => void fetch('/api/fail'));
    await got;
    assert.deepEqual((await s.run('確認: ボタンがある')).incidents, { lines: ['HTTP 500: GET /api/fail'], count: 1 });
    assert.ok(!('incidents' in (await s.run('「何もしない」をクリック'))));
  } finally {
    await s.close();
  }
});

test('2つの記録を1つにするとき、同じ異常は1行にまとめ、回数を足す', () => {
  assert.deepEqual(mergeIncidents({ lines: ['a', 'b（2回）'], count: 3 }, { lines: ['b（3回）', 'a'], count: 4 }), { lines: ['a（2回）', 'b（5回）'], count: 7 });
});
