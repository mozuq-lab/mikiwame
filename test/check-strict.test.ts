// 確かめが、違っているのに通らないこと（見えない文字、数の一部、となりの項目の値、似た URL）
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSite } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(() => site.close());

/** 1つの画面で、通る確かめと、通らない確かめを試す */
function checks(name: string, html: string, pass: string[], fail: [string, RegExp?][], path = '/') {
  test(name, async () => {
    const steps = [...pass, ...fail.map(([t]) => t)];
    const { page, recs } = await site.run(html, steps, { path, expectTimeout: 250 });
    await page.close();
    for (const [i, r] of recs.entries()) {
      const want = i < pass.length ? 'passed' : 'failed';
      assert.equal(r.status, want, `${r.text}: ${r.error ?? '通った'}`);
      assert.equal(r.via, 'direct', `${r.text} をモデルに聞いた`);
      const why = fail[i - pass.length]?.[1];
      if (why) assert.match(r.error!, why, r.text);
    }
  });
}

checks('見えない文字は、表示されていない', `<h1>編集</h1><div style="opacity:0;position:fixed;top:0">保存しました</div>
  <div style="height:0;overflow:hidden"><p>返品できます</p></div><div style="position:absolute;left:-9999px">画面の外の文</div>
  <div style="position:fixed;left:0;bottom:0;transform:translateY(100%)">下から出るお知らせ</div><div style="opacity:0"><section aria-label="結果"><p>合格</p></section></div>`,
['「保存しました」が表示されていない', '「返品できます」が表示されていない', '「画面の外の文」が表示されていない', '「下から出るお知らせ」が表示されていない', '「編集」と表示されている'],
[['「保存しました」と表示されている', /見えていない/], ['「返品できます」と表示されている'], ['「画面の外の文」と表示されている'], ['「下から出るお知らせ」と表示されている'], ['［結果］に「合格」と表示されている']]);

checks('見えている同じ文字が1つでもあれば、表示されている。長い画面の下や、スクロールする欄の中も見える', `<div style="opacity:0">保存しました</div><p>保存しました</p>
  <div style="position:fixed;inset:20px;overflow:auto"><div style="height:3000px"></div><p>規約の終わり</p></div><div style="height:4000px"></div><p>ページの終わり</p>
  <p><b>合計</b><b>（税込）</b></p>`,
['「保存しました」と表示されている', '「規約の終わり」と表示されている', '「ページの終わり」と表示されている', '「合計（税込）」と表示されている'], []);

test('あとから見えるようになった文字は、見えてから通る', async () => {
  const { page, recs } = await site.run(`<div id=t style="opacity:0">保存しました</div><script>setTimeout(() => { t.style.opacity = 1; }, 600)</script>`, ['「保存しました」と表示されるまで5秒待つ'], { expectTimeout: 250 });
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('t')!).opacity), '1');
  await page.close();
});

checks('数の一部だけが合う文字は、表示されていない', `<h1>注文</h1><p>合計 11,280円</p><p>商品10</p><p>版 1.25</p><p>日付 2026/12/23</p>`,
  ['「11,280円」と表示されている', '「商品10」と表示されている', '「1.25」と表示されている', '「2026」と表示されている', '「商品1」が表示されていない', '「1,280円」が表示されていない'],
  [['「1,280円」と表示されている', /「合計 11,280円」/], ['「280円」と表示されている'], ['「商品1」と表示されている', /「商品10」/], ['「1.2」と表示されている'], ['「25」と表示されている']]);

checks('欄の値は、数の一部や、日付の一部では通らない', `<h1>注文</h1><dl><dt>合計</dt><dd>1,280</dd><dt>重さ</dt><dd>0.5</dd><dt>日付</dt><dd>2026/12/23</dd><dt>増減</dt><dd>-5</dd><dt>番号</dt><dd>ORD-100</dd></dl><label>金額 <input value="1,280"></label>`,
  ['「合計」が「1,280」になっている', '「重さ」が「0.5」になっている', '「日付」が「2026/12/23」になっている', '「増減」が「-5」になっている', '「番号」が「ORD-100」になっている', '「金額」が「1,280」になっている', '「合計」が「280」ではない'],
  [['「合計」が「280」になっている'], ['「合計」が「1」になっている'], ['「重さ」が「5」になっている'], ['「日付」が「12」になっている'], ['「増減」が「5」になっている'], ['「番号」が「100」になっている'], ['「金額」が「1」になっている'], ['「合計」が「1,280」ではない', /「合計」の欄が「1,280」になっている/]]);

const NEIGHBOR = ['「数量」が「2」になっている'];
const WRONG: [string][] = [['「数量」が「5」になっている']];
checks('となりの項目の値では通らない: 平らに並ぶ項目名と値', '<div><span>数量</span> <span>2</span> <span>在庫数</span> <span>5</span></div>', NEIGHBOR, WRONG);
checks('となりの項目の値では通らない: 種類の違う要素が交互に並ぶ', '<form><p>数量</p><input value=2><p>上限</p><input value=5></form>', NEIGHBOR, WRONG);
checks('となりの項目の値では通らない: 見出しのセルが2つある行', '<table><tr><th>数量</th><td>2</td><th>在庫数</th><td>5</td></tr></table>', NEIGHBOR, WRONG);
checks('項目名のとなりにボタンがあっても、値を読む', '<div><span>数量</span><button>-</button><span>2</span><button>+</button></div>', NEIGHBOR, WRONG);
checks('表の行は、行の名前で指して、どの列の値も確かめられる', '<table><tr><th>商品</th><th>数</th><th>値段</th><th>在庫</th></tr><tr><td>りんご</td><td>3</td><td>100円</td><td>あり</td></tr></table>',
  ['「りんご」の欄に「100円」と表示されている', '「りんご」の欄に「あり」と表示されている'], [['「りんご」の欄に「200円」と表示されている']]);

checks('URL の「になっている」は、似た URL や、下の階層では通らない', '<h1>注文の一覧</h1>',
  ['URLが「/orders/123/edit」になっている', 'URLが「/orders/123/edit/」である', 'URLが「/orders/123/edit?tab=1」になっている', 'URLが「orders/123」を含む', 'URLが「/orders/」を含む', 'URLが「/order\\w/\\d+/」を含む', 'URLが「/order」ではない', 'URLが「/cart」を含まない'],
  [['URLが「/」になっている', /今は .*\/orders\/123\/edit/], ['URLが「/orders」である'], ['URLが「/order/」を含む'], ['URLが「/12/」を含む'], ['URLが「/orders/123/edit?tab=2」になっている'], ['URLが「/orders/」を含まない', /含んでいる/]], '/orders/123/edit?tab=1');

checks('URL の確かめは、最初の画面と、# で画面を分けるサイトでも使える', '<h1>入口</h1>', ['URLが「/#/items」になっている', 'URLが「#/items」になっている'], [['URLが「/」になっている'], ['URLが「/#/item」になっている']], '/#/items');
checks('URL の確かめは、最初の画面の「/」を見分ける', '<h1>入口</h1>', ['URLが「/」になっている'], [['URLが「/cart」になっている']], '/');
