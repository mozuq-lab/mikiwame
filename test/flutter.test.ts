// Flutter Web の画面は、既定では要素が画面の木に出ない（キャンバスに描く）。
// 「Enable accessibility」の印（flt-semantics-placeholder）を押すと、要素が出る。開いたときに自動で押す

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';
import { takeSnapshot } from '../src/snapshot.ts';

// Flutter Web の作りをまねた画面：印を押すと、意味の木（ボタンと入力欄）を作る。印は少し遅れて現れる
const PAGE = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>flutter</title></head><body>
<flutter-view><flt-semantics-host></flt-semantics-host></flutter-view>
<script>
setTimeout(() => {
  const p = document.createElement('flt-semantics-placeholder');
  p.setAttribute('role', 'button');
  p.setAttribute('aria-label', 'Enable accessibility');
  p.setAttribute('tabindex', '0');
  p.style.cssText = 'position:absolute;left:-1px;top:-1px;width:1px;height:1px';
  p.addEventListener('click', () => {
    p.remove();
    document.querySelector('flt-semantics-host').innerHTML = '<input aria-label="メールアドレス"><flt-semantics role="button" tabindex="0" style="display:inline-block;padding:8px" onclick="out.textContent = \\'登録しました\\'">登録する</flt-semantics><p id="out"></p>';
  });
  document.body.appendChild(p);
}, 200);
</script></body></html>`;

let server: Server;
let url = '';
let browser: Browser;
before(async () => {
  server = createServer((_, res) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
  server.close();
});

test('Flutter Web の画面は、開いたときに意味の木を有効にして、要素を操作する', async () => {
  const page = await browser.newPage();
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  await agent.ready();
  await page.goto(url);
  await page.waitForTimeout(600);
  const names = (await takeSnapshot(page)).candidates.map((c) => c.name);
  assert.deepEqual(names, ['メールアドレス', '登録する']);
  const r = await agent.run(parseStep('「登録する」をクリック'), 'a', 0);
  assert.equal(r.status, 'passed', r.error);
  assert.equal(await page.textContent('#out'), '登録しました');
  await page.close();
});
