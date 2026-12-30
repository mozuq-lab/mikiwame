// 選択肢の多いプルダウンの、まわりの文字（ラベルと結び付いていない見出し）。
// ParaBank の「From account #:」で、口座が40近くあると、画面の説明から見出しが消え、どのプルダウンか分からなくなった

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { takeSnapshot } from '../src/snapshot.ts';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

const select = (n: number) => `<select>${Array.from({ length: n }, (_, i) => `<option>${12345 + i}</option>`).join('')}</select>`;

async function contexts(html: string): Promise<string[]> {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html lang="ja"><head><title>送金</title></head><body><main>${html}</main></body></html>`);
  const found = (await takeSnapshot(page)).candidates.map((c) => `${c.role}:${c.name}:${c.context}`);
  await page.close();
  return found;
}

test('選択肢がいくつあっても、プルダウンの見出しは消えない', async () => {
  const table = (n: number) => `<table><tr><td>出金する口座</td><td>${select(n)}</td></tr><tr><td>入金する口座</td><td>${select(n)}</td></tr></table>`;
  const few = await contexts(table(6));
  assert.deepEqual(few, ['combobox::出金する口座', 'combobox::入金する口座']);
  assert.deepEqual(await contexts(table(60)), few);
});

test('選択肢の多いプルダウンのとなりのボタンも、まわりの文字を失わない', async () => {
  const row = (n: number) => `<p>表示する口座 ${select(n)} <button>切り替える</button></p>`;
  assert.deepEqual(await contexts(row(60)), await contexts(row(6)));
});

test('数量を1〜99から選ぶカートでも、行ごとの「削除」に商品名が付く（付かないと、別の商品を消す）', async () => {
  const row = (name: string, price: string) => `<tr><td>${name}</td><td>${price}</td><td><select>${Array.from({ length: 99 }, (_, i) => `<option>${i + 1}</option>`).join('')}</select></td><td><button>削除</button></td></tr>`;
  assert.deepEqual(await contexts(`<table>${row('撥水トートバッグ', '¥4,950')}${row('波佐見焼マグカップ', '¥2,420')}</table>`), [
    'combobox::撥水トートバッグ ¥4,950 削除',
    'button:削除:撥水トートバッグ ¥4,950',
    'combobox::波佐見焼マグカップ ¥2,420 削除',
    'button:削除:波佐見焼マグカップ ¥2,420',
  ]);
});

test('選択肢を除いても長い文章は、これまでどおり、まわりの文字に使わない', async () => {
  const long = 'この口座についての長い説明の文です。'.repeat(15);
  assert.deepEqual(await contexts(`<div><p>${long}</p>${select(60)}</div>`), ['combobox::']);
});
