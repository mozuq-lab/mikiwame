// 操作が失敗したときのエラーに、Playwright が記録した理由（重なっている要素など）を日本語で足す

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { actionErrorText } from '../src/action-error.ts';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';

const dim = (s: string) => `\x1b[2m${s}\x1b[22m`;
/** Playwright 1.66 が押せなかったときに返す本文の形（色の制御文字つき、同じ理由が繰り返し出る） */
function callLog(first: string, reason: string, times = 3): string {
  const lines = [first, 'Call log:', dim("  - waiting for locator('#x')"), dim('    - locator resolved to <button id="x">押す</button>'), dim('  - attempting click action')];
  for (let i = 0; i < times; i++) {
    lines.push(dim('    2 × waiting for element to be visible, enabled and stable'), dim(`      - ${reason}`), dim('    - retrying click action'));
  }
  return lines.join('\n');
}
const TIMEOUT = 'locator.click: Timeout 3000ms exceeded.';

test('ほかの要素が上に重なっていたら、その要素の HTML を理由に足す', () => {
  const msg = callLog(TIMEOUT, '<div class="veil _3Ewel" data-test="overlay">透明な膜</div> intercepts pointer events');
  assert.equal(actionErrorText(msg), `${TIMEOUT} 理由: ほかの要素が上に重なっている: <div class="veil _3Ewel" data-test="overlay">透明な膜</div>`);
});

test('見えない・無効・動いている・書き換えられない・画面の外・消えた、を日本語で足す', () => {
  const cases: [string, string][] = [
    ['element is not visible', '画面に見えていない'],
    ['element is not enabled', '無効になっている'],
    ['element is not stable', '動いていて止まらない（アニメーション中など）'],
    ['element is not editable', '書き換えられない（読み取り専用など）'],
    ['element is outside of the viewport', '画面の外にあって届かない'],
    ['element was detached from the DOM, retrying', '操作する前に画面から消えた'],
  ];
  for (const [reason, ja] of cases) assert.equal(actionErrorText(callLog(TIMEOUT, reason)), `${TIMEOUT} 理由: ${ja}`, reason);
});

test('理由が何度か変わったら、最後に出たものを使う', () => {
  const msg = [callLog(TIMEOUT, 'element is not stable', 1), dim('      - <div class="toast">保存中</div> intercepts pointer events')].join('\n');
  assert.equal(actionErrorText(msg), `${TIMEOUT} 理由: ほかの要素が上に重なっている: <div class="toast">保存中</div>`);
});

test('iframe の中の要素が重なっている形でも拾う', () => {
  const msg = callLog(TIMEOUT, '<div>…</div> from <iframe name="ad">…</iframe> subtree intercepts pointer events');
  assert.equal(actionErrorText(msg), `${TIMEOUT} 理由: ほかの要素が上に重なっている: <div>…</div> from <iframe name="ad">…</iframe>`);
});

test('重なっている要素の HTML が長いときは160文字で切る', () => {
  const html = `<div class="veil">${'膜'.repeat(300)}</div>`;
  const reason = actionErrorText(callLog(TIMEOUT, `${html} intercepts pointer events`)).split('理由: ほかの要素が上に重なっている: ')[1];
  assert.equal(reason.length, 160);
  assert.ok(reason.endsWith('…'));
});

test('理由が記録にないときは、1行目だけ（色の制御文字は除く）', () => {
  const msg = [TIMEOUT, 'Call log:', dim("  - waiting for locator('#x')")].join('\n');
  assert.equal(actionErrorText(msg), TIMEOUT);
  assert.equal(actionErrorText(dim('ふつうのエラー')), 'ふつうのエラー');
});

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

test('透明な膜に覆われたボタンを押そうとすると、失敗の文に膜の HTML が出る', async () => {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html lang="ja"><body>
    <button>登録する</button>
    <div class="loading-veil" style="position:fixed;inset:0;z-index:9"></div>
  </body></html>`);
  const agent = new Agent(page, { decider: new LexicalDecider(), actionTimeout: 1000 });
  const rec = await agent.run(parseStep('「登録する」をクリック'), '「登録する」をクリック', 1);
  assert.equal(rec.status, 'failed');
  assert.equal(rec.failure, 'action-failed');
  assert.match(rec.error ?? '', /理由: ほかの要素が上に重なっている: <div class="loading-veil"/);
  await page.close();
});

// 見直しの指摘（実際の Playwright 1.66 の記録の形）
const performedLog = (first: string, before: string[]) => [
  first, 'Call log:', "  - waiting for locator('#b')", '    - locator resolved to <button id="b">送る</button>', '  - attempting click action',
  ...before.map((r) => `      - ${r}`), '    - retrying click action',
  '    - waiting for element to be visible, enabled and stable', '    - element is visible, enabled and stable',
  '    - scrolling into view if needed', '    - done scrolling', '    - performing click action', '    - click action done',
  '    - waiting for scheduled navigations to finish',
].join('\n');

test('押せたあとに画面の切り替わりで時間切れになったら、押せる前の理由（無効・重なり）は出さない', () => {
  const T = 'locator.click: Timeout 1500ms exceeded.';
  const want = `${T} 理由: 操作したあと、画面の切り替わりが時間内に終わらなかった`;
  assert.equal(actionErrorText(performedLog(T, ['element is not enabled'])), want);
  assert.equal(actionErrorText(performedLog(T, ['<div id="veil"></div> intercepts pointer events'])), want);
});

test('inert（モーダルの裏などで操作できない）を理由に足す', () => {
  assert.equal(actionErrorText(callLog(TIMEOUT, 'element is inert')), `${TIMEOUT} 理由: 操作できない状態になっている（モーダルの裏など）`);
});

test('ページの文字や属性に同じ英語の言い回しが入っていても、理由として拾わない', () => {
  const check = ['locator.check: Error: Not a checkbox or radio button', 'Call log:', "  - waiting for locator('#c')", '    - locator resolved to <button id="c">File not attached</button>'].join('\n');
  assert.equal(actionErrorText(check), 'locator.check: Error: Not a checkbox or radio button');
  const label = ['locator.click: Timeout 1000ms exceeded.', 'Call log:', "  - waiting for locator('#c')", '    - locator resolved to <button aria-label="element is not visible">x</button>'].join('\n');
  assert.equal(actionErrorText(label), 'locator.click: Timeout 1000ms exceeded.');
});

test('重なっている要素の文字に「intercepts pointer events」が入っていても、要素の HTML を切らない', () => {
  const html = '<div class="tip">ヒント intercepts pointer events とは</div>';
  assert.equal(actionErrorText(callLog(TIMEOUT, `${html} intercepts pointer events`)), `${TIMEOUT} 理由: ほかの要素が上に重なっている: ${html}`);
});

test('Playwright の記録（Call log）がないエラーは、2行目以降に同じ言い回しがあっても1行目だけ', () => {
  assert.equal(actionErrorText('選べなかった\n      - element is not visible'), '選べなかった');
});

test('重なっている要素の HTML は、id・class などの見分けに使う属性だけを残す（計測用の data- 属性や style は除く）', () => {
  const html = '<h3 class="pageSecTitle" data-gtm-vis-has-fired1759285_344="1" data-gtm-vis-has-fired1759285_138="1" style="color:red" onclick="x()">デザイン、プリントについて</h3> from <div id="overlays" data-gtm="1">…</div>';
  assert.equal(actionErrorText(callLog(TIMEOUT, `${html} subtree intercepts pointer events`)), `${TIMEOUT} 理由: ほかの要素が上に重なっている: <h3 class="pageSecTitle">デザイン、プリントについて</h3> from <div id="overlays">…</div>`);
  // 長い属性の値は切り、Playwright が途中で切った属性（閉じの " がない）も壊さない
  const cut = `<div class="${'c'.repeat(80)}" role="presentation" data-v-1a2b="" data-gtm-vis-has-fir…`;
  assert.equal(actionErrorText(callLog(TIMEOUT, `${cut} intercepts pointer events`)), `${TIMEOUT} 理由: ほかの要素が上に重なっている: <div class="${'c'.repeat(39)}…" role="presentation"…`);
});

test('重なっている要素の HTML が長くても、「from <…>」（どの包みの中か）は切らずに残す', () => {
  const html = `<div class="veil">${'膜'.repeat(300)}</div> from <div id="overlays">…</div>`;
  const reason = actionErrorText(callLog(TIMEOUT, `${html} subtree intercepts pointer events`)).split('理由: ほかの要素が上に重なっている: ')[1];
  assert.ok(reason.length <= 160, String(reason.length));
  assert.ok(reason.endsWith(' from <div id="overlays">…</div>'), reason);
  assert.ok(reason.startsWith('<div class="veil">膜膜'), reason);
});
