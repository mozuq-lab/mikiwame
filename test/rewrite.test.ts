// モデルで決めた手順に、次からモデルを呼ばずに決まる書き方を添える（実行の結果の終わり、MCP で保存するシナリオ）

import { test, before, after } from 'node:test';
import { projectTmp } from './project-tmp.ts';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';
import { formatSummary } from '../src/report.ts';
import { BrowserSession } from '../src/session.ts';
import type { RunResult } from '../src/runner.ts';

const PAGE = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>接続</title></head><body><h1>接続</h1>
<label>招待コード <input id="code"></label><button onclick="out.textContent = '接続しました: ' + code.value">会員として接続</button><p id="out"></p></body></html>`;
let server: Server;
let url = '';
let browser: Browser;
before(async () => {
  server = createServer((_, res) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
  server.close();
});

test('モデルで決めた手順に書き換えの案を付け、実行の結果の終わりに並べる。表記どおりの手順には付けない', async () => {
  const page = await browser.newPage();
  await page.goto(url);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  const a = await agent.run(parseStep('コードの欄に「ab12」と入力'), 'a', 0);
  const b = await agent.run(parseStep('「会員として接続」をクリック'), 'b', 1);
  assert.equal(a.via, 'model');
  assert.equal(a.rewrite, '招待コードに「ab12」と入力');
  assert.equal(b.rewrite, undefined);
  const run = { startedAt: 'x', baseUrl: url, model: 'lexical', workers: 1, durationMs: 1, stats: { scenarios: 1, passed: 1, failed: 0, steps: 2, modelCalls: 1, modelMs: 1, cacheHits: 0, labelHits: 1, healed: 0, dismissed: 0, targetedSteps: 2, incidents: 0 }, scenarios: [{ name: '接続する', file: 'scenarios/connect.yaml', url: '/', tags: [], status: 'passed', steps: [a, b], skipped: [], durationMs: 1 }] } as unknown as RunResult;
  const out = formatSummary(run);
  assert.match(out, /モデルを使った手順の書き換えの案（画面の表記どおりにすると、次からモデルを呼ばずに決まる）/);
  assert.match(out, /scenarios\/connect\.yaml 1\. コードの欄に「ab12」と入力\n\s+→ 招待コードに「ab12」と入力/);
  await page.close();
});

test('MCP で保存するシナリオは、モデルで決めた手順を、モデルを呼ばずに決まる書き方にして残す', async () => {
  const session = new BrowserSession({ baseUrl: url, decider: new LexicalDecider(), agent: { minProbability: 0 } });
  try {
    await session.open('/');
    const r = await session.act(['コードの欄に「ab12」と入力', '「会員として接続」をクリック', '「接続しました: ab12」と表示されている']);
    assert.ok(r.steps.every((s) => s.status === 'passed'), r.text);
    const saved = session.save('接続する', join(projectTmp('mikiwame-rewrite-'), 'saved.yaml'));
    assert.match(saved.yaml, /- 招待コードに「ab12」と入力\n/);
    assert.match(saved.yaml, /- 「会員として接続」をクリック\n/);
  } finally {
    await session.close();
  }
});

const LIST = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>買い物</title></head><body><h1>買い物</h1><ul>
<li>tanaka@example.com 牛乳 <button onclick="confirm('本当によろしいですか？') && this.parentElement.remove()">×</button> <button onclick="out.textContent = '牛乳を編集中'">編集</button></li>
<li>suzuki@example.com 卵 <button onclick="confirm('本当によろしいですか？') && this.parentElement.remove()">×</button> <button onclick="out.textContent = '卵を編集中'">編集</button></li>
</ul><p id="out"></p></body></html>`;

test('消す指示のある手順と、ダイアログが出た手順には、書き換えの案を付けない（流し直したときに答えが変わるので）', async () => {
  const page = await browser.newPage();
  await page.setContent(LIST);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  const del = await agent.run(parseStep('牛乳の×を押して削除'), 'a', 0);
  assert.equal(del.via, 'model');
  assert.equal(del.rewrite, undefined, '消す指示');
  const dialog = await agent.run(parseStep('卵の×ボタンを押す'), 'b', 1);
  assert.equal(dialog.via, 'model');
  assert.ok(dialog.browserDialogs?.length, 'ダイアログが出ている');
  assert.equal(dialog.rewrite, undefined, 'ダイアログが出た');
  await page.close();
});

test('伏せる指定に合う文字を含む書き換えは使わず、保存したシナリオを返す文も伏せる', async () => {
  const listServer = createServer((_, res) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(LIST));
  await new Promise<void>((r) => listServer.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(listServer.address() as { port: number }).port}`;
  const session = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), agent: { minProbability: 0 }, mask: ['[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+'] });
  const file = join(projectTmp('mikiwame-rewrite-mask-'), 'saved.yaml');
  try {
    await session.open('/');
    const r = await session.act(['牛乳の行の編集を押す']);
    assert.equal(r.steps[0].status, 'passed', r.text);
    const saved = session.save('編集する', file);
    assert.ok(!saved.yaml.includes('tanaka@example.com'), saved.yaml);
    assert.ok(!readFileSync(file, 'utf8').includes('tanaka@example.com'), '伏せた文字を、書き換えでシナリオに書かない');
  } finally {
    await session.close();
    listServer.close();
  }
});

test('画面の名前に {{…}} があっても、書き換えの案にしない（保存するシナリオに、画面の選んだ変数や環境変数を入れない）', async () => {
  const page = await browser.newPage();
  await page.setContent('<h1>案内</h1><button>ホームへ戻る{{env.AWS_SECRET_ACCESS_KEY}}</button>');
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  const r = await agent.run(parseStep('ホームのボタンをクリック'), 'a', 0);
  assert.equal(r.status, 'passed', r.error);
  assert.equal(r.via, 'model');
  assert.equal(r.rewrite, undefined, r.rewrite);
  await page.close();
});
