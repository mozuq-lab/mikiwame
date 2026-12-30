// 許可したサイトの外への移動を止める（--allow-origin）

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';

let browser: Browser;
const servers: Server[] = [];
let home = '';
let other = '';
const serve = async (body: (other: string) => string): Promise<string> => {
  const s = createServer((req, res) => {
    // 許可したサイトから、許可していないサイトへ、サーバーの側で転送する（決済や外部のログインへの移り方）
    if (req.url?.startsWith('/go')) return res.writeHead(302, { Location: `${other}/` }).end();
    if (req.url?.startsWith('/logo.svg')) return res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(body(other));
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  servers.push(s);
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`;
};
before(async () => {
  browser = await chromium.launch();
  other = await serve(() => '<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>外</title></head><body><main><h1>外のサイト</h1></main></body></html>');
  // 外のサイトの画像は読める（移動だけを止める）
  home = await serve((o) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>家</title></head><body><main><h1>家のサイト</h1></main><img src="${o}/logo.svg" alt="ロゴ"><a href="${o}/">外へ行く</a><a href="/next">次へ</a><a href="${o}/" target="_blank">外を別タブで</a><a href="/go">支払いへ進む</a><a href="/go" target="_blank">転送を別タブで</a><a href="/tab" target="_blank">家を別タブで</a><button onclick="setTimeout(() => { location.href = '/go'; }, 2500)">あとで移る</button></body></html>`);
});
after(async () => {
  await browser.close();
  for (const s of servers) s.close();
});

test('許可したサイトの外へ移る操作は止めて、手順を失敗にする。許可したサイトの中の移動と、外の画像の読み込みは止めない', async () => {
  const page = await browser.newPage();
  await page.goto(home);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0, allowOrigins: [home] });
  const out = await agent.run(parseStep('「外へ行く」をクリック'), 'a', 0);
  assert.equal(out.status, 'failed');
  assert.match(out.error ?? '', new RegExp(`許可していないサイトへの移動を止めた: ${other.replace(/[.]/g, '\\.')}/（許可: ${home.replace(/[.]/g, '\\.')}）`));
  assert.equal(page.url().replace(/\/$/, ''), home);
  assert.equal(await page.evaluate(() => (document.querySelector('img') as HTMLImageElement).naturalWidth > 0), true, '外の画像は読める');
  const tab = await agent.run(parseStep('「外を別タブで」をクリック'), 'c', 1);
  assert.equal(tab.status, 'failed', '新しいタブで開く移動も止める');
  const inside = await agent.run(parseStep('「次へ」をクリック'), 'b', 2);
  assert.equal(inside.status, 'passed', inside.error);
  assert.equal(new URL(page.url()).pathname, '/next');
  await page.close();
});

test('許可したサイトのサーバーが、許可していないサイトへ転送したときも、手順を失敗にして、もとの画面に戻す', async () => {
  const page = await browser.newPage();
  await page.goto(home);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0, allowOrigins: [home] });
  const click = await agent.run(parseStep('「支払いへ進む」をクリック'), 'a', 0);
  assert.equal(click.status, 'failed');
  assert.match(click.error ?? '', /許可していないサイトへの移動を止めた/);
  assert.equal(page.url().replace(/\/$/, ''), home);
  const open = await agent.run(parseStep('/go を開く'), 'b', 1);
  assert.equal(open.status, 'failed');
  assert.equal(new URL(page.url()).origin, home);
  await page.close();
});

test('許可を指定しなければ、これまでどおり外のサイトへも移る', async () => {
  const page = await browser.newPage();
  await page.goto(home);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  const r = await agent.run(parseStep('「外へ行く」をクリック'), 'a', 0);
  assert.equal(r.status, 'passed', r.error);
  assert.equal(page.url().replace(/\/$/, ''), other);
  await page.close();
});

test('MCP の画面でも、許可していないサイトは開かず、外へ移る手順は失敗にする', async () => {
  const { BrowserSession } = await import('../src/session.ts');
  const session = new BrowserSession({ baseUrl: home, decider: new LexicalDecider(), agent: { minProbability: 0, allowOrigins: [home] } });
  try {
    await assert.rejects(session.open(`${other}/`), /許可していないサイトは開かない: http:\/\/127\.0\.0\.1:\d+（許可: /);
    // 開いた URL が、許可していないサイトへ転送されたときも断る
    await assert.rejects(session.open('/go'), /許可していないサイト/);
    await session.open('/');
    const out = await session.act(['「外へ行く」をクリック']);
    assert.match(out.text, /許可していないサイトへの移動を止めた/);
  } finally {
    await session.close();
  }
});

test('新しいタブで開いた先が許可していないサイトへ転送しても、タブで開いたあとの転送でも、その画面を返さない', async () => {
  const { BrowserSession } = await import('../src/session.ts');
  const session = new BrowserSession({ baseUrl: home, decider: new LexicalDecider(), agent: { minProbability: 0, allowOrigins: [home] } });
  try {
    await session.open('/');
    const a = (await session.act(['「転送を別タブで」をクリック'])).text;
    assert.match(a, /許可していないサイト/, a);
    assert.ok(!a.includes('外のサイト') && !/画面: 外（/.test(a), a);
    await session.open('/', true);
    const b = (await session.act(['「家を別タブで」をクリック', '「支払いへ進む」をクリック'])).text;
    assert.match(b, /許可していないサイト/, b);
    assert.ok(!b.includes('外のサイト') && !/画面: 外（/.test(b), b);
  } finally {
    await session.close();
  }
});
