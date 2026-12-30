// 名前（aria-label）の付いたエラー欄・状況欄（role=alert・status）を、区画として読む

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

const run = (p: Page, text: string) => new Agent(p, { decider: new LexicalDecider(), minProbability: 0, expectTimeout: 300 }).run(parseStep(text), text, 0);

test('名前の付いた alert と status の中の文字を、その名前で確かめる', async () => {
  const p = await browser.newPage();
  await p.setContent(`<main><h1>お問合せ</h1><p>名前は必須です（例）</p>
<p role="alert" aria-label="エラーメッセージ">電話番号の形式が正しくありません</p>
<p id="s">書き出しの状況</p><div role="status" aria-labelledby="s">処理中（40%）</div></main>`);
  const ok = async (t: string) => { const r = await run(p, t); assert.equal(r.status, 'passed', `${t}: ${r.error}`); assert.equal(r.modelCalls, 0); };
  const ng = async (t: string, why: RegExp) => { const r = await run(p, t); assert.equal(r.status, 'failed', t); assert.match(r.error ?? '', why, t); };
  await ok('「エラーメッセージ」に「電話番号の形式が正しくありません」と表示されている');
  await ok('［エラーメッセージ］に「電話番号の形式が正しくありません」と表示されている');
  await ok('「書き出しの状況」に「処理中」と表示されている');
  await ok('「エラーメッセージ」に「名前は必須です」と表示されていない');
  // 欄の外にある同じ文字では、通さない
  await ng('「エラーメッセージ」に「名前は必須です」と表示されている', /見つからない/);
  await ng('「書き出しの状況」に「完了」と表示されている', /見つからない/);
  await p.close();
});

test('隠れているエラー欄や、名前のないエラー欄は、その名前の区画とみなさない', async () => {
  const p = await browser.newPage();
  for (const html of ['<p role="alert" aria-label="エラーメッセージ" hidden>名前は必須です</p>', '<p role="alert">名前は必須です</p>', '<p role="alert" aria-label="お知らせ">名前は必須です</p>', '<div role="alert"><h2>入力の誤り</h2><p>名前は必須です</p></div>']) {
    await p.setContent(`<main><h1>お問合せ</h1>${html}</main>`);
    const r = await run(p, '「エラーメッセージ」に「名前は必須です」と表示されている');
    assert.equal(r.status, 'failed', html);
    assert.match(r.error ?? '', /「エラーメッセージ」という区画・欄が画面にない/, html);
  }
  await p.close();
});

test('同じ名前の欄や項目が画面にあれば、そちらを見る。お知らせの欄の文を、欄の値と取り違えない', async () => {
  const p = await browser.newPage();
  const status = async (html: string, t: string) => { await p.setContent(`<main><h1>注文</h1>${html}</main>`); return (await run(p, t)).status; };
  const coupon = '<label for="c">クーポン</label><input id="c" value="ABC"><p role="status" aria-label="クーポン">SAVE10</p>';
  assert.equal(await status(coupon, '「クーポン」が「ABC」になっている'), 'passed');
  assert.equal(await status(coupon, '「クーポン」が「SAVE10」になっている'), 'failed');
  const count = '<dl><dt>件数</dt><dd>12</dd></dl><div role="status" aria-label="件数">3</div>';
  assert.equal(await status(count, '「件数」が「12」になっている'), 'passed');
  assert.equal(await status(count, '「件数」が「3」になっていない'), 'passed');
  await p.close();
});

test('案内文や title で名前の付いた欄があれば、同じ名前のお知らせを、その欄の値とみなさない', async () => {
  const p = await browser.newPage();
  for (const named of ['placeholder="クーポン"', 'title="クーポン"']) {
    await p.setContent(`<input ${named} value="ABC"><p role="status" aria-label="クーポン">SAVE10</p>`);
    const text = '「クーポン」が「SAVE10」になっている';
    assert.equal((await new Agent(p, { decider: new LexicalDecider(), minProbability: 0, expectTimeout: 300 }).run(parseStep(text), text, 0)).status, 'failed', named);
  }
  await p.close();
});
