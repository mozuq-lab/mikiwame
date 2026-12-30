// 閉じた欄（高さ0で overflow:hidden のアコーディオンなど）の中の要素は、画面に見えていないので候補に出さない。
// よくある質問の画面で、閉じた答えの中のリンクが候補に出て選ばれ、押す段で「ほかの要素が上に重なっている」で止まった

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { takeSnapshot } from '../src/snapshot.ts';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

async function pageWith(html: string): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html lang="ja"><head><title>テスト</title></head><body>${html}</body></html>`);
  return page;
}

test('高さ0で overflow:hidden の欄の中のリンクは候補に出さない（開く見出しは出す）', async () => {
  const page = await pageWith(`<main>
    <div class="q" style="cursor:pointer" onclick="this.nextElementSibling.style.height='auto'">折りパンフレット印刷</div>
    <dl style="height:0;overflow:hidden"><p>くわしくは <a href="/faq/brochures">こちらのFAQページ</a></p></dl>
    <div style="max-height:0;overflow:hidden"><a href="/faq/cards">名刺のFAQ</a></div>
    <a href="/top">トップへ</a></main>`);
  const names = (await takeSnapshot(page)).candidates.map((c) => c.name);
  assert.ok(names.includes('折りパンフレット印刷'), names.join(','));
  assert.ok(names.includes('トップへ'));
  assert.ok(!names.includes('こちらのFAQページ'), names.join(','));
  assert.ok(!names.includes('名刺のFAQ'), names.join(','));
  // 開けば候補に出る
  await page.click('text=折りパンフレット印刷');
  assert.ok((await takeSnapshot(page)).candidates.some((c) => c.name === 'こちらのFAQページ'));
  await page.close();
});

test('大きさのある overflow:hidden の中（カルーセル）、高さ0でも overflow:visible の中、position:fixed の子は、今までどおり候補に出す', async () => {
  const page = await pageWith(`<main>
    <div style="width:300px;overflow:hidden;white-space:nowrap"><a href="/s1" style="display:inline-block;width:300px">スライド1</a><a href="/s2" style="display:inline-block;width:300px">スライド2</a></div>
    <div style="height:0"><a href="/float">浮いたリンク</a></div>
    <div style="height:0;overflow:hidden"><button style="position:fixed;bottom:10px;right:10px">チャットで質問</button></div></main>`);
  const names = (await takeSnapshot(page)).candidates.map((c) => c.name);
  for (const n of ['スライド1', 'スライド2', '浮いたリンク', 'チャットで質問']) assert.ok(names.includes(n), `${n}: ${names.join(',')}`);
  await page.close();
});

// ---- 見直しの指摘: はみ出しを隠すのは、包含ブロックの連なりにある祖先だけ ----
test('body が overflow:hidden で、中身が絶対配置のページ（SPA の外枠など）でも、見えている要素を候補に出す', async () => {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html><head><style>body{margin:0;overflow:hidden} #app{position:absolute;inset:0}</style></head><body><div id="app"><button>保存</button><a href="/x">リンクX</a></div></body></html>`);
  const names = (await takeSnapshot(page)).candidates.map((c) => c.name);
  assert.ok(names.includes('保存') && names.includes('リンクX'), names.join(','));
  await page.close();
});

test('高さ0の overflow:hidden の箱でも、絶対配置で外に出た子や、包含ブロックでない箱の中の絶対配置の子は候補に出す', async () => {
  const page = await pageWith(`<main>
    <div style="overflow:hidden"><button style="position:absolute;top:40px;left:10px">保存</button></div>
    <header style="overflow:hidden"><nav style="position:absolute;top:80px;left:10px"><a href="/items">商品一覧</a></nav></header>
    <div style="display:contents;overflow:hidden"><a href="/c">中身の箱</a></div>
    <div style="height:0;overflow-x:clip"><a href="/d">横だけ切る箱</a></div></main>`);
  const names = (await takeSnapshot(page)).candidates.map((c) => c.name);
  for (const n of ['保存', '商品一覧', '中身の箱', '横だけ切る箱']) assert.ok(names.includes(n), `${n}: ${names.join(',')}`);
  await page.close();
});

test('包含ブロックになる（position:relative の）閉じた欄の中の、絶対配置の子は候補に出さない', async () => {
  const page = await pageWith(`<main><div style="position:relative;height:0;overflow:hidden"><a href="/in" style="position:absolute;top:0">閉じた中のリンク</a></div><a href="/top">トップへ</a></main>`);
  const names = (await takeSnapshot(page)).candidates.map((c) => c.name);
  assert.ok(names.includes('トップへ'));
  assert.ok(!names.includes('閉じた中のリンク'), names.join(','));
  await page.close();
});
