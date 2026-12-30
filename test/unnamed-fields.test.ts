// 名前もラベルもない欄とチェックボックスに、見分ける手がかりを足す（業務の画面に多い書き方）。
// 開発者の付けた名前（item[start_at]）、一覧の全部の行を選ぶチェックボックス、検索の欄

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { describe } from '../src/prune.ts';
import { takeSnapshot } from '../src/snapshot.ts';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

async function read(html: string, roles = /textbox|searchbox|checkbox/): Promise<string[]> {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html lang="ja"><head><title>一覧</title></head><body><main><h1>予定</h1>${html}</main></body></html>`);
  const found = (await takeSnapshot(page)).candidates.filter((c) => roles.test(c.role)).map((c) => describe(c, 300));
  await page.close();
  return found;
}

test('名前のない欄では、角かっこの付いた開発者の名前（item[start_at]）の、最後のかっこの中を手がかりにする', async () => {
  const [start, end] = await read('<dl><dt>日時</dt><dd><input name="item[start_at]" value="10:00"> - <input name="item[end_at]" value="11:00"></dd></dl>');
  assert.match(start, /［start_at］/);
  assert.match(end, /［end_at］/);
});

test('名前のある欄や、中が空・番号・自動で付いた名前では、足さない', async () => {
  const found = await read('<label>件名<input name="item[subject]"></label><p>並び <input name="ids[]"> <input name="item[12]"> <input name="item[column_a1b2c3d4e5]"></p>');
  for (const x of found) assert.ok(!x.includes('［'), x);
});

const all = '（一覧の全選択）';
const rows = (cell: string) => ['営業日報', '設備点検', '品質記録'].map((n) => `<tr><td>${cell}</td><td>${n}</td></tr>`).join('');
const box = '<input type="checkbox">';

test('一覧の全部の行を選ぶチェックボックスは、そのことが分かるようにする', async () => {
  const lists = [
    `<table><thead><tr><th>${box}</th><th>件名</th></tr></thead><tbody>${rows(box)}</tbody></table>`,
    `<table><tr><th>${box}</th><th>件名</th></tr>${rows(box)}</table>`,
    `<div class="list-head"><label>${box}</label><button>削除する</button></div><ul>${['営業日報', '設備点検'].map((n) => `<li><label>${box}</label><a href="#x">${n}</a></li>`).join('')}</ul>`,
    `<div><div>${box}<button>一括削除</button><label><input type="checkbox">フィルタ</label></div><table><tr><th></th><th>件名</th></tr>${rows(box)}</table></div>`,
  ];
  for (const html of lists) {
    const boxes = (await read(html, /checkbox/)).filter((x) => x.includes('(名前なし)'));
    assert.ok(boxes[0].includes(all), boxes[0]);
    // 行のチェックボックスには付けない
    for (const x of boxes.slice(1)) assert.ok(!x.includes(all), x);
    assert.ok(boxes.length >= 3, html);
  }
});

test('ふつうのチェックボックスや、名前の付いた全選択には、足さない', async () => {
  const others = [
    `<p>${box}</p><p>${box}</p><p>${box}</p>`, // 並んでいるだけ
    `<ul><li>${box} 朝</li><li>${box} 昼</li></ul>`,
    `<div>${box} お知らせを受け取る</div>`,
    `<table><thead><tr><th><input type="checkbox" aria-label="すべて選択"></th><th>件名</th></tr></thead><tbody>${rows(box)}</tbody></table>`,
  ];
  for (const html of others) for (const x of await read(html, /checkbox/)) assert.ok(!x.includes(all), x);
});

const search = '（検索の欄）';

test('名前のない欄の横に、検索のボタンがあれば、検索の欄だと分かるようにする', async () => {
  const forms = [
    '<div>0 行選択 <button>一括削除</button><form><div><input name="query"><button><i class="fa fa-search"></i></button></div></form></div>',
    '<form><input><input type="submit" value="検索"></form>',
    '<form role="search"><input></form>',
  ];
  for (const html of forms) {
    const [x] = await read(html, /textbox|searchbox/);
    assert.ok(x.includes(search), x);
  }
});

test('名前のある検索の欄や、欄がいくつもある検索の画面、検索でないフォームには、足さない', async () => {
  const forms = [
    '<form><input placeholder="データ検索"><button>検索</button></form>',
    '<form><input><input><button>検索</button></form>',
    '<form><input><button>保存</button></form>',
    '<p><input> <button>検索</button></p>', // 同じフォームとは分からない
  ];
  for (const html of forms) for (const x of await read(html, /textbox|searchbox/)) assert.ok(!x.includes(search), x);
});
