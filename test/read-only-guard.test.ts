// ほかの人も使う公開デモで Claude に動作確認をさせるときの、書き込みを止める仕掛け（bench/detect/read-only.ts）

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'read-only-'));
process.env.READ_ONLY_LOG = join(dir, 'blocked.log');
// 仕掛けは、読み込んだときに Playwright に付く。本番では node --import で、mikiwame より先に読み込む
await import('../bench/detect/read-only.ts');
const { launch, newContext } = await import('../src/browser.ts');
const { OriginGuard } = await import('../src/origins.ts');

const got: string[] = [];
let server: Server;
let url = '';
before(async () => {
  server = createServer((q, r) => {
    got.push(`${q.method} ${q.url}`);
    r.setHeader('content-type', 'text/html');
    r.end(`<title>予定</title><form method="post" action="/save"><button>保存</button></form><button id="f" onclick="fetch('/api', { method: 'DELETE' }).catch(() => {})">削除</button><button id="b" onclick="navigator.sendBeacon('/beacon', 'x')">知らせる</button><a href="/next">次へ</a><a target="_blank" href="/tab">別のタブ</a>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(dir, { recursive: true, force: true });
});

test('読むだけの通信は通し、書き込む通信（フォーム・fetch・sendBeacon・新しいタブの中）は、相手に届く前に止めて記録する', async (t) => {
  const browser = await launch();
  t.after(() => browser.close());
  // mikiwame が自分で付ける通信の扱い（読み込ませないもの・サイトの外への移動の止め）と、一緒に効くこと
  const context = await newContext(browser, { block: ['/ads/'] });
  const page = await context.newPage();
  await new OriginGuard(page, [url]).ready;
  await page.goto(url);
  await page.click('#f');
  await page.click('#b');
  await page.click('form button').catch(() => {});
  await page.waitForTimeout(300);
  await page.goto(url);
  const [tab] = await Promise.all([context.waitForEvent('page'), page.click('a[target]')]);
  await tab.waitForLoadState();
  await tab.click('#f');
  await tab.waitForTimeout(300);
  assert.deepEqual(got.filter((x) => !x.startsWith('GET ')), []);
  assert.ok(got.includes('GET /tab'));
  assert.deepEqual(readFileSync(join(dir, 'blocked.log'), 'utf8').trim().split('\n').map((x) => x.replace(url, '')).sort(), ['DELETE /api', 'DELETE /api', 'POST /beacon', 'POST /save']);
});

test('画面を通さない通信（page.request）も、書き込むものは止めて記録し、読むものは通す', async (t) => {
  got.length = 0;
  writeFileSync(join(dir, 'blocked.log'), '');
  const browser = await launch();
  t.after(() => browser.close());
  const page = await (await newContext(browser)).newPage();
  assert.equal((await page.request.get(`${url}/read`)).status(), 200);
  await assert.rejects(page.request.post(`${url}/save`, { data: 'x' }), /止めた/);
  await assert.rejects(page.request.delete(`${url}/item`), /止めた/);
  await assert.rejects(page.context().request.fetch(`${url}/item`, { method: 'put' }), /止めた/);
  assert.deepEqual(got, ['GET /read']);
  assert.deepEqual(readFileSync(join(dir, 'blocked.log'), 'utf8').trim().split('\n').map((x) => x.replace(url, '')), ['POST /save', 'DELETE /item', 'PUT /item']);
});
