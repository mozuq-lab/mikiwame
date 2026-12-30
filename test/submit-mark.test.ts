// フォームを送るボタンの印（モデルに渡す説明の ［submit］）。
// XYZ Bank では、上のタブと下の送信ボタンが、どちらも「ボタン「Add Customer」」としか見えず、モデルがタブを選んだ。
// 印は、モデルに渡す文にだけ入れる。人や Claude が読む文（エラー、画面の一覧、キャッシュの説明）には出さない

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { embedText } from '../src/embed.ts';
import { buildOutline, formatOutline } from '../src/outline.ts';
import { describe, shownCandidate } from '../src/prune.ts';
import { takeSnapshot } from '../src/snapshot.ts';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

/** ボタンの名前と、モデルに渡す説明の ［］ の中 */
async function buttons(html: string): Promise<string[]> {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html lang="ja"><head><title>顧客</title></head><body><main>${html}</main></body></html>`);
  const found = (await takeSnapshot(page)).candidates.filter((c) => c.role === 'button').map((c) => `${c.name}:${/［(.*?)］/.exec(describe(c))?.[1] ?? ''}`);
  await page.close();
  return found;
}

const FIELD = '<label>名前<input></label>';

test('入力欄のあるフォームを送るボタンにだけ、印が付く（同じ名前のタブには付かない）', async () => {
  assert.deepEqual(await buttons(`<div><button>顧客を追加</button></div><form>${FIELD}<button>顧客を追加</button></form>`), ['顧客を追加:', '顧客を追加:submit']);
});

test('印は、人や Claude が読む文と、開発者の付けた名前（hints）には入れない', async () => {
  const page = await browser.newPage();
  await page.setContent(`<main><form>${FIELD}<button>顧客を追加</button></form></main>`);
  const snap = await takeSnapshot(page);
  await page.close();
  const send = snap.candidates.find((c) => c.role === 'button')!;
  assert.match(describe(send), /^ボタン「顧客を追加」 ［submit］/);
  assert.match(embedText(send), /submit/);
  assert.deepEqual(send.hints, []);
  assert.doesNotMatch(describe(shownCandidate(send, (s) => s)), /submit/);
  assert.doesNotMatch(formatOutline(buildOutline(snap)), /submit/);
});

test('送信の種類でなくても、フォームにボタンが1つだけなら、印が付く（ParaBank の「Apply Now」）', async () => {
  assert.deepEqual(await buttons(`<form><select><option>1</option></select><input type="button" value="申し込む"></form>`), ['申し込む:submit']);
});

test('送信のボタンがあれば、横の「住所を検索」「やり直す」には付かない', async () => {
  assert.deepEqual(await buttons(`<form>${FIELD}<button type="button">住所を検索</button><button type="reset">やり直す</button><button>登録する</button></form>`), ['住所を検索:', 'やり直す:', '登録する:submit']);
});

test('送るボタンが1つに決まらないフォームと、入力欄のないフォームには、付けない', async () => {
  assert.deepEqual(await buttons(`<form>${FIELD}<button>下書き</button><button>公開</button></form>`), ['下書き:', '公開:']);
  assert.deepEqual(await buttons('<form><input type="hidden" name="id" value="1"><button>カートに追加</button></form>'), ['カートに追加:']);
  assert.deepEqual(await buttons(`<form><label><input type="checkbox">同意</label><button>次へ</button></form>`), ['次へ:']);
});

test('名前やクラスからもう分かるときは、重ねない。手がかりは3つまで', async () => {
  assert.deepEqual(await buttons(`<form>${FIELD}<button id="btnSubmit">登録</button></form>`), ['登録:btnSubmit']);
  assert.deepEqual(await buttons(`<form>${FIELD}<button name="save" class="confirm-button next-step edit-row">登録</button></form>`), ['登録:save confirm-button submit']);
});

test('ボタンが何百もある大きなフォームでも、読むのが遅くならない', async () => {
  const page = await browser.newPage();
  await page.setContent(`<main><form>${FIELD}${Array.from({ length: 800 }, (_, i) => `<button>行${i}を開く</button>`).join('')}</form></main>`);
  const t0 = performance.now();
  await takeSnapshot(page);
  assert.ok(performance.now() - t0 < 3000, `${Math.round(performance.now() - t0)}ms`);
  await page.close();
});
