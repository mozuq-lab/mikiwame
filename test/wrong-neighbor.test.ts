// 頼んだ行のものではないボタンを、押さずに止める。
// - 行の区切りのない並び（dl、見出し、平らな一覧）で、頼んだ名前には無いボタンの代わりに、前の名前のものを選んだとき
// - 「「担当」が「森」の行」と、列を書いたのに、「森」が別の列にある行を選んだとき
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(async () => { await site.close(); });

const lend = (name: string) => `<button onclick="out.textContent += '${name};'">貸し出す</button>`;
const NO = '貸し出し中です';
let at = 0;
/** 押されたもの（なければ空）と、止まった理由。並べて流すので、画面ごとに別の URL にする */
async function run(html: string, step: string, near = ''): Promise<{ out: string; error?: string }> {
  const { page, recs } = await site.run(`<h1>備品</h1>${html}<p id=out></p>`, [step], { decider: picker((all) => Object.keys(all).find((id) => /^(?:button|ボタン)/.test(all[id]) && all[id].includes('貸し出す') && all[id].includes(near)), 0.99), path: `/${++at}`, actionTimeout: 800, expectTimeout: 300 });
  const out = (await page.locator('#out').textContent()) ?? '';
  await page.close();
  return { out, error: recs[0].error };
}
/** 平らに並んだ、名前とボタンの作り。[名前, ボタンか、その代わりの文] */
const FLAT: Record<string, (rows: [string, string][]) => string> = {
  'dl': (rows) => `<dl>${rows.map(([n, b]) => `<dt>${n}</dt><dd>${b}</dd>`).join('')}</dl>`,
  'dl（説明の付いた dd）': (rows) => `<dl>${rows.map(([n, b]) => `<dt>${n}</dt><dd class=${b === NO ? 'note' : 'act'}>${b}</dd>`).join('')}</dl>`,
  '見出し': (rows) => rows.map(([n, b]) => `<h3>${n}</h3><p>棚に1台</p><div>${b}</div>`).join(''),
  '箱に入れた見出し': (rows) => `<div>${rows.map(([n, b]) => `<div class=bar><h2>${n}</h2></div>${b}`).join('')}</div>`,
  '平らな一覧': (rows) => `<ul>${rows.map(([n, b]) => `<li>${n}</li><li>${b}</li>`).join('')}</ul>`,
  '格子': (rows) => `<div style="display:grid;grid-template-columns:200px 200px">${rows.map(([n, b]) => `<div class=n>${n}</div><div class=a>${b}</div>`).join('')}</div>`,
  '名前の段とボタンの段の表': (rows) => `<table>${rows.map(([n, b]) => `<tr><td>${n}</td></tr><tr><td>${b}</td></tr>`).join('')}</table>`,
};

test('平らに並んだ画面で、頼んだ名前にボタンがなければ、前の名前のボタンを押さない', async () => {
  await Promise.all(Object.entries(FLAT).map(async ([kind, make]) => {
    const html = make([['脚立', lend('脚立')], ['台車', NO]]);
    const { out, error } = await run(html, '「台車」の「貸し出す」をクリック');
    assert.equal(out, '', kind);
    assert.match(error ?? '通った', /「台車」/, kind);
    // 名前のあとにあるボタンは、これまでどおり押す
    assert.deepEqual(await run(html, '「脚立」の「貸し出す」をクリック'), { out: '脚立;', error: undefined }, kind);
    const last = make([['脚立', NO], ['台車', lend('台車')]]);
    assert.deepEqual(await run(last, '「台車」の「貸し出す」をクリック'), { out: '台車;', error: undefined }, kind);
  }));
});

test('ボタンが名前より前にあっても、別の名前のものと分からなければ、これまでどおり押す', async () => {
  await Promise.all([
    `<div>${lend('台車')}<h3>台車</h3><p>青い</p></div>`,
    `<div><p>脚立</p>${lend('脚立')}<p>台車</p></div>`, // 1つのカードの中の、名前と説明かもしれない
    `<div><p>脚立</p>${lend('脚立')}<p>台車</p><span>青い</span></div>`,
    `<div>${lend('台車')}<span>台車</span><span>脚立</span></div>`,
    `<h3>脚立</h3><p>${NO}</p><div style="float:right">${lend('台車')}</div><h3>台車</h3><p>青い</p>`, // 見出しの右端に置いたボタン
    `<section><h3>脚立</h3><p>${NO}</p></section>${lend('台車')}<section><h3>台車</h3></section>`, // 前の区画は、もう終わっている
  ].map(async (html) => assert.equal((await run(html, '「台車」の「貸し出す」をクリック')).error, undefined, html)));
});

const table = (rows: string[][], head = ['備品', '担当', '副担当', '操作']) => `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${[...r, lend(r[0])].map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

test('列を書いた行が、その列になければ、別の列に同じ値がある行を選ばない', async () => {
  const html = table([['脚立', '林', '森'], ['台車', '岸', '林']]);
  const { out, error } = await run(html, '「担当」が「森」の行の「貸し出す」をクリック');
  assert.equal(out, '');
  assert.match(error ?? '通った', /「担当」が「森」の行/);
  assert.equal((await run(html, '「副担当」が「森」の行の「貸し出す」をクリック')).out, '脚立;');
  assert.equal((await run(html, '「担当」が「岸」の行の「貸し出す」をクリック', '台車')).out, '台車;');
});

test('列の値に、すき間なく注や頭文字が付いていても、その値の行とみなす', async () => {
  for (const cell of ['森 太郎（本店）', '<span>森</span><span>森 太郎</span>', '★森 太郎さん']) assert.equal((await run(table([['脚立', cell, '林'], ['台車', '岸 次郎', '林']]), '「担当」が「森 太郎」の行の「貸し出す」をクリック', '脚立')).out, '脚立;', cell);
});

test('列の値を文字で読めない表と、値に言葉が付いた列は、これまでどおり押す', async () => {
  const many = `<table><thead><tr><th>備品</th><th colspan=2>担当</th><th>操作</th></tr></thead><tbody><tr><td>脚立</td><td>林</td><td>森</td><td>${lend('脚立')}</td></tr></tbody></table>`;
  await Promise.all([
    table([['脚立', '森 太郎（本店）', '林']]),
    table([['脚立', '<span>森</span><span>森 太郎</span>', '森']]), // 頭文字の丸と名前
    table([['脚立', '<input value="森">', '森']]), // 値が、入力欄の中にある
    table([['脚立', '正 <input value="森">', '森']]),
    table([['脚立', '<select><option>林<option selected>森</select>', '森']]),
    table([['脚立', '<img alt="森" width=16 height=16>', '森']]),
    table([['脚立', '', '森']]),
    many, // 2つの列にまたがる見出し
  ].map(async (html) => assert.equal((await run(html, '「担当」が「森」の行の「貸し出す」をクリック')).out, '脚立;', html)));
});

test('同じ名前が、あとにもう一度出ていても、すぐ前の名前が頼んだ名前なら、そのボタンを押す', async () => {
  await Promise.all(Object.entries(FLAT).map(async ([kind, make]) => {
    const twice = await run(make([['脚立', NO], ['台車', lend('台車')], ['台車', NO]]), '「台車」の「貸し出す」をクリック');
    assert.equal(twice.out, '台車;', `${kind}: ${twice.error}`);
  }));
});

test('dl や、名前だけの行、名前と中身を分けた格子では、頼んだ名前のあとに別の名前があるボタンも、押さない', async () => {
  const heads = (rows: [string, string][]) => `<table>${rows.map(([n, b]) => `<tr><th colspan=2>${n}</th></tr><tr><td>1号機</td><td>点検中</td></tr><tr><td>2号機</td><td>${b}</td></tr>`).join('')}</table>`;
  await Promise.all(Object.entries({ dl: FLAT.dl, 'dl（説明の付いた dd）': FLAT['dl（説明の付いた dd）'], 格子: FLAT.格子, 見出しだけの行: heads }).map(async ([kind, make]) => {
    assert.equal((await run(make([['台車', lend('台車')], ['脚立', NO]]), '「台車」の「貸し出す」をクリック')).out, '台車;', kind);
    const { out, error } = await run(make([['台車', NO], ['脚立', lend('脚立')]]), '「台車」の「貸し出す」をクリック');
    assert.equal(out, '', kind);
    assert.match(error ?? '通った', /「台車」/, kind);
  }));
  // dd に書いた名前（借りる人）は、項目の名前ではない
  const card = await run(`<dl><dt>借りる人</dt><dd>岸 花</dd><dt>期間</dt><dd>3日</dd><dt>手続き</dt><dd>${lend('岸')}</dd></dl>`, '「岸 花」の「貸し出す」をクリック');
  assert.equal(card.out, '岸;', card.error);
  // 名前、部署、ボタンが、同じ作りの段で続くカード。「カート」の見出しのあとに、「合計」の見出しとボタンがある画面
  for (const html of [`<ul><li>岸 花</li><li>営業部</li><li>${lend('岸')}</li></ul>`, `<table><tr><td>岸 花</td></tr><tr><td>営業部</td></tr><tr><td>${lend('岸')}</td></tr></table>`, `<h2>岸 花</h2><p>営業部</p><h2>期間</h2><p>3日</p>${lend('岸')}`]) {
    const { out, error } = await run(html, '「岸 花」の「貸し出す」をクリック');
    assert.equal(out, '岸;', `${html}: ${error}`);
  }
});

test('名前を、ボタンの場所の目印に書いた手順（「「合計」の上の」「の左の」「の手前の」）は、名前より前のボタンを押す', async () => {
  const html = `<dl><dt>割引券</dt><dd>${lend('割引券')}</dd><dt>合計</dt><dd>3点</dd></dl>`;
  for (const where of ['の上の', 'の上にある', 'のすぐ上の', 'の手前の', 'の左にある']) assert.equal((await run(html, `「合計」${where}「貸し出す」をクリック`)).out, '割引券;', where);
  assert.equal((await run(html, '「合計」の下の「貸し出す」をクリック')).out, '');
});

test('列を書いた行で、敬称を付けた名前、2列に分けた名前、同じ見出しが2つある表も、その値の行とみなす', async () => {
  const table = (heads: string, rows: string[][]) => `<table><tr>${heads}<th></th></tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}<td>${lend(r.join('/'))}</td></tr>`).join('')}</table>`;
  const plain = table('<th>借りる人</th><th>受付</th>', [['岸', '沢'], ['沢', '岸']]);
  for (const name of ['岸さん', '岸様', '岸 さん', '岸']) assert.equal((await run(plain, `「借りる人」が「${name}」の行の「貸し出す」をクリック`, '岸 沢')).out, '岸/沢;', name);
  assert.equal((await run(plain, '「借りる人」が「谷さん」の行の「貸し出す」をクリック', '岸 沢')).out, '');
  const split = table('<th colspan=2>氏名</th>', [['岸', '花'], ['沢', '実']]);
  assert.equal((await run(split, '「氏名」が「沢 実」の行の「貸し出す」をクリック', '沢 実')).out, '沢/実;');
  assert.equal((await run(split, '「氏名」が「沢 実」の行の「貸し出す」をクリック', '岸 花')).out, '');
  const both = table('<th>借りる人</th><th>電話</th><th>返す人</th><th>電話</th>', [['岸', '11-1', '沢', '22-2'], ['谷', '33-3', '森', '44-4']]);
  assert.equal((await run(both, '「電話」が「44-4」の行の「貸し出す」をクリック', '44-4')).out, '谷/33-3/森/44-4;');
  assert.equal((await run(both, '「電話」が「44-4」の行の「貸し出す」をクリック', '22-2')).out, '');
  // 2列のどちらにもある値は、左の列で決める
  const cross = table('<th colspan=2>担当</th>', [['岸', '沢'], ['森', '岸']]);
  assert.equal((await run(cross, '「担当」が「岸」の行の「貸し出す」をクリック', '岸 沢')).out, '岸/沢;');
  assert.equal((await run(cross, '「担当」が「岸」の行の「貸し出す」をクリック', '森 岸')).out, '');
});
