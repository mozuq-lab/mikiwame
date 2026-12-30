// 操作が書かれたとおりに行われたか。違う選択肢・効かない切り替え・古い記録の別の行などで、黙って通らないこと
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { LocatorCache } from '../src/cache.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(() => site.close());

const sel = (label: string, ...options: string[]) => `<label>${label} <select id=s><option>選んでください</option>${options.map((o) => `<option>${o}</option>`).join('')}</select></label>`;
const chosen = (page: { evaluate: (f: () => unknown) => Promise<unknown> }) => page.evaluate(() => (document.querySelector('#s') as HTMLSelectElement).selectedOptions[0].text);
const cacheFile = (name: string) => new LocatorCache(`/nonexistent/${name}.json`);

// ---- 選択欄

test('選択肢は同じ表記のものを選び、似ているだけの選択肢は選ばずに止まる', async () => {
  const { page, recs } = await site.run(sel('数量', '10 個', '20 個'), ['「数量」で「1」を選ぶ']);
  assert.equal(recs[0].status, 'failed');
  assert.equal(recs[0].failure, 'no-option');
  assert.match(recs[0].error!, /10 個 \/ 20 個/);
  assert.equal(await chosen(page), '選んでください');
  const b = await site.run(sel('地方', '東京都', '京都府'), ['「地方」で「関東」を選ぶ', '「地方」で「京都」を選ぶ']);
  assert.deepEqual(b.recs.map((r) => r.failure), ['no-option', 'no-option'], 'どちらにも「京都」が入っているので決められない');
  const c = await site.run(sel('数量', '10', '1', '11'), ['「数量」で「1」を選ぶ']);
  assert.equal(await chosen(c.page), '1');
  assert.equal(c.recs[0].warnings, undefined);
});

test('値を含む選択肢が1つだけなら選び、違う表記だったことを知らせる', async () => {
  const { page, recs } = await site.run(sel('プラン', 'プレミアム（月額1,000円）', 'スタンダード'), ['「プラン」で「プレミアム」を選ぶ']);
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(await chosen(page), 'プレミアム（月額1,000円）');
  assert.match(recs[0].warnings!.join(), /プレミアム（月額1,000円）/);
});

const LISTBOX = (alive = true) => `<button role=combobox aria-expanded=false aria-label="色" id=c>選んでください</button>
<ul role=listbox id=l hidden><li role=option>赤</li><li role=option>青</li><li role=option>赤紫</li></ul><p id=out>未選択</p>
<script>c.onclick = () => { l.hidden = !l.hidden; c.setAttribute('aria-expanded', String(!l.hidden)); };
${alive ? "l.onclick = (e) => { c.textContent = e.target.textContent; out.textContent = '選んだ色は' + e.target.textContent; l.hidden = true; c.setAttribute('aria-expanded', 'false'); };" : ''}</script>`;

test('作り込んだ選択欄（role=combobox）は、開いて、その名前の選択肢を押す', async () => {
  const { page, recs } = await site.run(LISTBOX(), ['「色」で「赤」を選ぶ', '「色」で「緑」を選ぶ']);
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(await page.textContent('#out'), '選んだ色は赤');
  assert.deepEqual(recs[0].operation, { by: 'pick', option: '赤', strategy: { by: 'role', role: 'option', name: '赤' }, opened: true, typed: false });
  assert.equal(recs[1].status, 'failed');
  assert.equal(recs[1].failure, 'no-option');
  assert.match(recs[1].error!, /赤 \/ 青 \/ 赤紫/);
});

test('作り込んだ選択欄が、選んだものと違う値に変わったら、いまの表示を注意に書く。選んだものの一部や件数を出す欄なら、書かない', async () => {
  const shows = (text: string) => LISTBOX().replace('c.textContent = e.target.textContent', `c.textContent = ${text}`);
  const warned = async (text: string) => (await site.run(shows(text), ['「色」で「赤紫」を選ぶ'])).recs[0];
  const other = await warned("'青'");
  assert.equal(other.status, 'passed', other.error);
  assert.match(other.warnings?.join() ?? '', /選択肢「赤紫」を押したが、選択欄の表示は「青」になった/);
  for (const same of ["'赤紫'", "'色: 赤紫 ×'", "'紫'", "'2件選択中'", "'未処理 +1'", "'1 selected'"]) assert.equal((await warned(same)).warnings, undefined, same);
});

test('選ぶ手順が、その名前の要素（カードやラジオボタン）に当たったときは、押すだけでよい', async () => {
  const { page, recs } = await site.run('<button aria-pressed=false onclick="this.ariaPressed = true">プレミアム</button><label><input type=radio name=p id=r>標準</label>', ['「プレミアム」を選ぶ', '「標準」を選ぶ']);
  assert.deepEqual(recs.map((r) => r.status), ['passed', 'passed'], recs.map((r) => r.error).join());
  assert.equal(await page.isChecked('#r'), true);
});

// ---- チェックと切り替え

test('チェックの手順は、切り替わったことを確かめる。aria-pressed の切り替えも読む', async () => {
  const live = (attr: string, name: string) => `<button role=${attr === 'aria-checked' ? 'switch' : 'button'} ${attr}=true onclick="this.setAttribute('${attr}', String(this.getAttribute('${attr}') !== 'true'))">${name}</button>`;
  const html = `${live('aria-checked', '通知')}${live('aria-pressed', '太字')}<button role=switch aria-checked=false>壊れた切り替え</button>`;
  const a = await site.run(html, ['「通知」のチェックを外す', '「壊れた切り替え」にチェックを入れる']);
  assert.deepEqual(a.recs.map((r) => r.status), ['passed', 'failed'], a.recs.map((r) => r.error).join(' / '));
  assert.equal(a.recs[1].failure, 'action-failed');
  assert.equal(await a.page.getAttribute('[aria-checked]', 'aria-checked'), 'false');
  const b = await site.run(html, ['「太字」にチェックを入れる', '「太字」のチェックを外す'], { decider: picker('太字') });
  assert.deepEqual(b.recs.map((r) => r.status), ['passed', 'passed'], b.recs.map((r) => r.error).join(' / '));
  assert.equal(await b.page.getAttribute('[aria-pressed]', 'aria-pressed'), 'false');
});

test('「」の中の「オフ」や「外す」は、クリックでチェックを外す指示とみなさない', async () => {
  const { page, recs } = await site.run('<label><input type=checkbox id=a>オフィス家具</label><label><input type=checkbox id=b checked>通知</label>', ['「オフィス家具」をクリック', '「通知」をクリックしてオフにする'], { decider: picker('通知') });
  assert.deepEqual(recs.map((r) => r.status), ['passed', 'passed'], recs.map((r) => r.error).join());
  assert.equal(await page.isChecked('#a'), true);
  assert.equal(await page.isChecked('#b'), false);
});

// ---- 覚えた要素

test('覚えた要素が別の行を指すようになっていたら、使わずに選び直す', async () => {
  const row = (name: string, i: number) => `<li class=item><span>${name}</span> <button id="add-${i}" onclick="out.textContent = '${name}を追加'">追加</button></li>`;
  const cache = cacheFile('row');
  const decider = () => picker((c) => Object.keys(c).find((k) => c[k].includes('りんご')));
  const step = ['りんごの追加ボタンをクリック'];
  const a = await site.run(`<ul>${row('りんご', 0)}${row('みかん', 1)}</ul><p id=out></p>`, step, { cache, decider: decider() });
  assert.equal(await a.page.textContent('#out'), 'りんごを追加');
  const b = await site.run(`<ul>${row('みかん', 0)}${row('りんご', 1)}</ul><p id=out></p>`, step, { cache, decider: decider() });
  assert.equal(b.recs[0].status, 'passed', b.recs[0].error);
  assert.equal(await b.page.textContent('#out'), 'りんごを追加');
});

test('覚えた行がなくなっていたら、残った別の行を押さない', async () => {
  const row = (name: string) => `<li class=item><span>${name}</span> <button onclick="out.textContent = '${name}を追加'">追加</button></li>`;
  const cache = cacheFile('gone');
  const step = ['りんごの追加ボタンをクリック'];
  await site.run(`<ul>${row('りんご')}</ul><p id=out></p>`, step, { cache, decider: picker('りんご') });
  const b = await site.run(`<ul>${row('みかん')}</ul><p id=out>まだ</p>`, step, { cache, decider: picker('該当する要素がない', 0.9) });
  assert.equal(b.recs[0].status, 'failed');
  assert.equal(await b.page.textContent('#out'), 'まだ');
});

// ---- 同じに見える要素

test('行き先の先頭が同じでも、違うリンクは同じとみなさない', async () => {
  const path = '/very/long/path/to/the/category/of/items/';
  for (const p of ['a', 'b']) site.pages[path + p] = `<h1>${p}の画面</h1>`;
  const decider = picker('該当する要素がない', 0.9);
  const { recs } = await site.run(`<a href="${path}a">詳しく見る</a><p>…</p><a href="${path}b">詳しく見る</a>`, ['「詳しく見る」をクリック'], { decider });
  assert.notEqual(recs[0].via, 'label', '2つのうちのどちらか分からないので、モデルに聞く');
  assert.equal(decider.asked.length > 0, true);
});

test('説明の先が切れて同じに見える行も、別の候補として残す', async () => {
  const long = 'とても長い説明の文がここに入っていて、先頭の何十文字かはどの行でもまったく同じになっているので、最後まで読まないと区別がつかない商品';
  const row = (n: string) => `<li class=item><span>${long}${n}</span> <button onclick="out.textContent = '${n}'">追加</button></li>`;
  const decider = picker('該当する要素がない', 0.9);
  const { recs, page } = await site.run(`<ul>${row('その1')}${row('その2')}</ul><p id=out></p>`, ['「追加」をクリック'], { decider });
  assert.equal(recs[0].status, 'failed');
  assert.equal(await page.textContent('#out'), '');
});

// ---- 選んでいる間に変わった画面

test('モデルが選んでいる間に要素が別のものになったら、押さずに選び直す', async () => {
  let page: import('playwright').Page;
  let n = 0;
  const decider = picker((c) => Object.keys(c).find((k) => c[k].includes('下書き')), 0.95, async () => {
    if (n++ === 0) await page.evaluate(() => { const b = document.querySelectorAll('button'); b[0].textContent = '公開する'; b[1].textContent = '下書きにする'; });
  });
  const { recs } = await site.run(`<button onclick="out.textContent = this.textContent">下書きにする</button><button onclick="out.textContent = this.textContent">公開する</button><p id=out></p>`, ['書きかけのまま残す'.concat('ボタンをクリック')], { decider, prepare: async (p) => { page = p; } });
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(await page!.textContent('#out'), '下書きにする');
});

test('チェックの状態を持たない要素を、「チェックが入っていない」と数えない', async () => {
  const { recs } = await site.run('<a href="/x">利用規約</a>', ['「利用規約」のチェックが外れている'], { decider: picker('利用規約'), expectTimeout: 300 });
  assert.equal(recs[0].kind, 'expectState');
  assert.equal(recs[0].status, 'failed');
});
