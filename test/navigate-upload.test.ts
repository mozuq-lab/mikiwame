// 前の画面に戻る・読み込み直す・ファイルを選んで送る手順

import { test, before, after } from 'node:test';
import { projectTmp } from './project-tmp.ts';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';
import { scenarioCode } from '../src/export.ts';
import type { ScenarioResult } from '../src/runner.ts';

const html = (body: string) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;
let loads = 0;
const PAGES: Record<string, () => string> = {
  '/': () => html(`<h1>一覧</h1><a href="/detail">詳細</a><p>読み込み ${++loads} 回目</p>`),
  '/detail': () => html('<h1>詳細の画面</h1><a href="/">一覧へ</a>'),
  '/upload': () => html(`<h1>写真を送る</h1>
<label class="pick" style="display:inline-block;padding:8px;border:1px solid">写真を選ぶ<input type="file" id="f" style="display:none" onchange="out.textContent = '選んだファイル: ' + this.files[0].name"></label>
<label>添付ファイル <input type="file" onchange="out2.textContent = '添付: ' + this.files[0].name"></label>
<button type="button" onclick="g.click()">書類を選ぶ</button><input type="file" id="g" hidden onchange="out3.textContent = '書類: ' + this.files[0].name">
<p id="out"></p><p id="out2"></p><p id="out3"></p>`),
};

let browser: Browser;
let server: Server;
let base = '';
let dir = '';
before(async () => {
  browser = await chromium.launch();
  server = createServer((req, res) => {
    const page = PAGES[(req.url ?? '/').split('?')[0]];
    if (!page) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page());
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  dir = projectTmp('mikiwame-upload-');
  writeFileSync(join(dir, 'photo.png'), 'x');
});
after(async () => {
  await browser.close();
  server.close();
});

test('戻る・読み込み直す・ファイルを送る手順を読む', () => {
  assert.deepEqual(parseStep('前の画面に戻る'), { kind: 'back', text: '前の画面に戻る' });
  assert.deepEqual(parseStep('ブラウザの戻るボタンを押す'), { kind: 'back', text: 'ブラウザの戻るボタンを押す' });
  assert.deepEqual(parseStep('go back'), { kind: 'back', text: 'go back' });
  assert.deepEqual(parseStep('画面を読み込み直す'), { kind: 'reload', text: '画面を読み込み直す' });
  assert.deepEqual(parseStep('再読み込みする'), { kind: 'reload', text: '再読み込みする' });
  assert.deepEqual(parseStep('reload the page'), { kind: 'reload', text: 'reload the page' });
  assert.deepEqual(parseStep('「写真を選ぶ」で「fixtures/photo.png」をアップロードする'), { kind: 'upload', text: '「写真を選ぶ」で「fixtures/photo.png」をアップロードする', target: '「写真を選ぶ」', value: 'fixtures/photo.png' });
  assert.deepEqual(parseStep('添付ファイルに「a.pdf」を添付する'), { kind: 'upload', text: '添付ファイルに「a.pdf」を添付する', target: '添付ファイル', value: 'a.pdf' });
  assert.deepEqual(parseStep('upload "a.pdf" to Attachment'), { kind: 'upload', text: 'upload "a.pdf" to Attachment', target: 'Attachment', value: 'a.pdf' });
});

test('前の画面に戻り、画面を読み込み直す', async () => {
  const page = await browser.newPage();
  await page.goto(`${base}/`);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  const go = (t: string, i: number) => agent.run(parseStep(t), t, i);
  await go('「詳細」をクリック', 0);
  assert.equal(new URL(page.url()).pathname, '/detail');
  assert.equal((await go('前の画面に戻る', 1)).status, 'passed');
  assert.equal(new URL(page.url()).pathname, '/');
  const before = await page.textContent('p');
  assert.equal((await go('画面を読み込み直す', 2)).status, 'passed');
  assert.notEqual(await page.textContent('p'), before);
  await page.goto(`${base}/detail`);
  const fresh = await browser.newPage();
  await fresh.goto(`${base}/detail`);
  const lone = await new Agent(fresh, { decider: new LexicalDecider(), minProbability: 0 }).run(parseStep('前の画面に戻る'), '前の画面に戻る', 0);
  assert.equal(lone.status, 'failed');
  assert.match(lone.error ?? '', /戻る先の画面がない/);
  await page.close();
  await fresh.close();
});

test('ファイルを選ぶボタン（中に隠れたファイルの欄がある）でも、ファイルの欄でも、ファイルを選んで送る', async () => {
  const page = await browser.newPage();
  await page.goto(`${base}/upload`);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  const file = join(dir, 'photo.png');
  const a = await agent.run(parseStep(`「写真を選ぶ」で「${file}」をアップロードする`), 'x', 0);
  assert.equal(a.status, 'passed', a.error);
  assert.equal(await page.textContent('#out'), '選んだファイル: photo.png');
  const b = await agent.run(parseStep(`添付ファイルに「${file}」を添付する`), 'y', 1);
  assert.equal(b.status, 'passed', b.error);
  assert.equal(await page.textContent('#out2'), '添付: photo.png');
  // ファイルの欄を隠し、ボタンの処理で選ぶ画面を開くもの
  const c = await agent.run(parseStep(`「書類を選ぶ」で「${file}」をアップロードする`), 'w', 2);
  assert.equal(c.status, 'passed', c.error);
  assert.equal(await page.textContent('#out3'), '書類: photo.png');
  const missing = await agent.run(parseStep('「写真を選ぶ」で「ない.png」をアップロードする'), 'z', 3);
  assert.equal(missing.status, 'failed');
  assert.match(missing.error ?? '', /送るファイルがない: .*ない\.png/);
  const sc: ScenarioResult = { name: '送る', file: 'x.yaml', url: '/upload', tags: [], status: 'passed', steps: [a, c], skipped: [], durationMs: 0 };
  const code = scenarioCode(sc);
  // ファイルの欄（隠れていても）には、そのまま入れる。ボタンは、押して開いたファイルの選択に入れる
  assert.match(code, /await page\.getByLabel\('写真を選ぶ'[^\n]*\.setInputFiles\('[^']*photo\.png'\);/);
  assert.match(code, /const chooser3 = page\.waitForEvent\('filechooser'\);\n {2}await page\.[^\n]*\.click\(\);\n {2}await \(await chooser3\)\.setFiles\('[^']*photo\.png'\);/);
  await page.close();
});

test('ファイルを選ぶボタンが押せないときは、手順を失敗にするだけで、処理を落とさない', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (e: unknown) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  const page = await browser.newPage();
  try {
    // ボタンの上に、押せない膜が重なっている
    await page.setContent(`<button type="button" onclick="f.click()">書類を選ぶ</button><input type="file" id="f" hidden>
<div style="position:fixed;inset:0;background:rgba(0,0,0,.01)"></div>`);
    const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0, actionTimeout: 800 });
    const r = await agent.run(parseStep(`「書類を選ぶ」で「${join(dir, 'photo.png')}」をアップロードする`), 'a', 0);
    assert.equal(r.status, 'failed');
    await new Promise((res) => setTimeout(res, 1500));
    assert.deepEqual(unhandled.map(String), []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    await page.close();
  }
});
