// 見た目の崩れ（表示されない画像・横へのはみ出し）を、手順の注意として知らせる

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';
import { visualIssues } from '../src/visual.ts';

const html = (body: string) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>見た目</title></head><body style="margin:0">${body}</body></html>`;
const PAGES: Record<string, string> = {
  '/': html(`<h1>トップ</h1><a href="/broken">壊れた画面</a> <a href="/wide">広い画面</a> <a href="/scroll">表の画面</a> <a href="/">トップに戻る</a><img src="/ok.svg" alt="ロゴ">`),
  '/broken': html(`<h1>商品</h1><img src="/missing.png" alt="商品の写真" width="80" height="80"><img src="/ok.svg" alt="ロゴ"><a href="/">トップ</a>`),
  '/wide': html(`<h1>広い</h1><div class="banner" style="width:900px">横に長い帯</div><a href="/">トップ</a>`),
  '/scroll': html(`<h1>表</h1><div style="overflow-x:auto"><table style="width:900px"><tr><td>横に長い表</td></tr></table></div><a href="/">トップ</a>`),
};
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>';

let browser: Browser;
let server: Server;
let base = '';
before(async () => {
  browser = await chromium.launch();
  server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/ok.svg') return res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(SVG);
    if (PAGES[path]) return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGES[path]);
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => {
  await browser.close();
  server.close();
});

test('表示されない画像と、画面の幅からのはみ出しを見つける。横に送れる枠の中の広い表は、はみ出しに数えない', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`${base}/broken`);
  assert.deepEqual(await visualIssues(page), ['画像が表示されていない: 「商品の写真」（/missing.png）']);
  await page.goto(`${base}/wide`);
  const wide = await visualIssues(page);
  assert.equal(wide.length, 1);
  assert.match(wide[0], /^横にはみ出している（ページの幅 9\d\dpx、画面の幅 390px）: div\.banner「横に長い帯」$/);
  await page.goto(`${base}/scroll`);
  assert.deepEqual(await visualIssues(page), []);
  await page.goto(`${base}/`);
  assert.deepEqual(await visualIssues(page), []);
  await page.close();
});

test('見た目の崩れは、その画面で最初に見つけた手順の注意に1回だけ付ける', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`${base}/`);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  const go = (t: string, i: number) => agent.run(parseStep(t), t, i);
  const a = await go('「壊れた画面」をクリック', 0);
  assert.ok(a.warnings?.includes('画像が表示されていない: 「商品の写真」（/missing.png）'), JSON.stringify(a.warnings));
  const b = await go('「商品」と表示されている', 1);
  assert.equal(b.warnings, undefined, '同じ画面の同じ崩れは、繰り返さない');
  await go('「トップ」をクリック', 2);
  const c = await go('「広い画面」をクリック', 3);
  assert.ok(c.warnings?.some((w) => w.startsWith('横にはみ出している')), JSON.stringify(c.warnings));
  await page.close();
});
