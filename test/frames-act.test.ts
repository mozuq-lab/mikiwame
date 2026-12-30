// 埋め込みの枠（iframe）の中の要素を、画面の説明に出し、操作する

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocatorCache } from '../src/cache.ts';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { HANG, startFrames, stopFrames, url, withFrames } from './helpers/frame-site.ts';

let site: Site;
before(async () => {
  await startFrames();
  site = await openSite();
});
after(async () => {
  stopFrames();
  await site.close();
});

const quick = { agent: { minProbability: 0, expectTimeout: 1500, actionTimeout: 2000 } };
const OUTER = '<main><h1>申し込み</h1><label>氏名<input></label><iframe src="OTHER/pay" title="お支払い" width="500" height="300"></iframe></main>';
const PAY = `<h2>カード</h2><label>カード番号<input id="no"></label><label>回数<select id="n"><option>1回</option><option>3回</option></select></label>
  <input type="checkbox" id="k" style="display:none"><label for="k">カードを保存する</label>
  <button onclick="out.textContent=[no.value,n.value,k.checked].join('/')+'で支払いました'">支払う</button><p id="out"></p><iframe src="/deep" title="認証" width="300" height="60"></iframe>`;
const DEEP = `<button onclick="this.textContent='認証済み'">認証する</button>`;

test('別のサイトの枠と、枠の中の枠の要素を、どの枠のものかを付けて画面の説明に出し、書いたとおりに操作する', async () => {
  await withFrames(OUTER, { '/pay': PAY, '/deep': DEEP }, quick, async (s) => {
    const seen = await s.look();
    assert.match(seen, /［枠: お支払い］\n(- .*\n)*- カード番号に「…」と入力/);
    assert.match(seen, /［枠: 認証］\n- 「認証する」をクリック/);
    const r = await s.act(['氏名に「山田」と入力', '「カード番号」に「4242」と入力', '「回数」で「3回」を選ぶ', '「カードを保存する」にチェックを入れる', '「支払う」をクリック', '「4242/3回/trueで支払いました」と表示されている', '「認証する」をクリック', '「認証済み」と表示されている']);
    assert.match(r.text, /8手順中8手順が通過/);
    // 枠の中だけが変わっても、効いたと分かる
    assert.ok(!r.text.includes('画面が変わらなかった'), r.text);
  });
});

test('作り込んだ選択欄も、枠の中で開いて選ぶ', async () => {
  const box = `<div id="box" role="combobox" aria-label="色" aria-expanded="false" tabindex="0">未選択</div><ul id="list" role="listbox" hidden><li role="option">赤</li><li role="option">青</li></ul>
    <script>box.onclick=()=>{list.hidden=!list.hidden;box.ariaExpanded=String(!list.hidden)};list.onclick=(e)=>{box.textContent=e.target.textContent;list.hidden=true}</script>`;
  await withFrames('<main><iframe src="/a" width="400" height="200"></iframe></main>', { '/a': box }, quick, async (s) => {
    const r = await s.act(['「色」で「青」を選ぶ']);
    assert.match(r.text, /✓/, r.text);
    assert.equal(await s.page!.frameLocator('iframe').locator('#box').textContent(), '青');
  });
});

test('枠の要素を覚え、次はモデルを呼ばずに同じ要素を操作する。同じ番号の枠が入れ替わったら、使わない', async () => {
  site.pages['/x'] = `<title>お支払い</title><button onclick="this.after('済み')">確定する</button>`;
  const cache = new LocatorCache(join(mkdtempSync(join(tmpdir(), 'mikiwame-frame-')), 'c.json'));
  const html = '<h1>画面</h1><iframe name="pay" src="/x" width="400" height="100"></iframe>';
  const via: unknown[] = [];
  for (let i = 0; i < 2; i++) {
    const { page, recs } = await site.run(html, ['注文を決定する'].map((t) => `${t}ボタンを押す`), { cache, decider: picker('確定する') });
    assert.equal(recs[0].status, 'passed', recs[0].error);
    assert.deepEqual(recs[0].strategy?.frame, ['iframe[name="pay"]']);
    assert.match(recs[0].locator!, /frameLocator\('iframe\[name="pay"\]'\)/);
    assert.match(await page.frameLocator('iframe').locator('body').innerText(), /済み/);
    via.push(recs[0].via);
    await page.close();
  }
  assert.deepEqual(via, ['model', 'cache']);
  // 名前の違う枠になったら、覚えた指し方では見つからず、選び直す
  const { page, recs } = await site.run(html.replace('name="pay"', 'name="other"'), ['注文を決定するボタンを押す'], { cache, decider: picker('確定する') });
  assert.equal(recs[0].via, 'model');
  await page.close();
});

test('外側と枠の中に同じ名前のボタンがあれば、説明で見分け、選ばなかったほうがあることを知らせる', async () => {
  site.pages['/s'] = `<button onclick="this.after('枠の中で検索')">検索</button>`;
  const html = `<button onclick="this.after('外側で検索')">検索</button><iframe title="地図" src="/s" width="400" height="100"></iframe>`;
  const inFrame = picker((c) => Object.keys(c).find((k) => c[k].includes('枠: 地図')));
  const { page, recs } = await site.run(html, ['「検索」をクリック'], { decider: inFrame });
  assert.match(await page.frameLocator('iframe').locator('body').innerText(), /枠の中で検索/);
  assert.match(recs[0].warnings!.join(), /「検索」という名前の要素は、ほかにもある: ボタン「検索」/);
  await page.close();
});

test('外側でダイアログが開いていれば、裏の枠の要素は押せないものとして扱い、ダイアログの中の枠の要素は押せる', async () => {
  const body = `<main><iframe src="/back" title="裏" width="400" height="100"></iframe></main>
    <div role="dialog" aria-modal="true" style="position:fixed;inset:20px;background:#fff"><h2>お支払い</h2><iframe src="/front" title="手前" width="400" height="100"></iframe></div>`;
  await withFrames(body, { '/back': '<button>裏のボタン</button>', '/front': `<button onclick="this.textContent='押した'">手前のボタン</button>` }, { agent: { ...quick.agent, autoDismiss: false } }, async (s) => {
    assert.match((await s.act(['「手前のボタン」をクリック', '「押した」と表示されている'])).text, /2手順中2手順が通過/);
    assert.match((await s.act(['「裏のボタン」をクリック'])).text, /✗/);
  });
});

test('枠で作られた文章の編集欄（CKEditor など）には、外側の見出しか枠の題を名前に付け、入力できる', async () => {
  const editor = (title: string) => `<div class="cke"><a href="#" role="button" title="太字">B</a><iframe title="${title}" srcdoc="<html><head><title>${title}</title></head><body contenteditable='true'></body></html>" width="400" height="80"></iframe></div>`;
  await withFrames(`<main><h1>記事</h1><dl><dt>タイトル</dt><dd><input></dd><dt>本文</dt><dd>${editor('リッチテキストエディタ, item_html')}</dd></dl>${editor('メモの編集')}</main>`, {}, quick, async (s) => {
    const seen = await s.look();
    assert.match(seen, /- 本文に「…」と入力/);
    assert.match(seen, /- メモの編集に「…」と入力/);
    const r = await s.act(['「本文」に「お祭りの案内」と入力', '「メモの編集」に「確認中」と入力', '「お祭りの案内」と表示されている']);
    assert.match(r.text, /3手順中3手順が通過/);
    assert.deepEqual(await Promise.all([0, 1].map((n) => s.page!.frameLocator(`iframe >> nth=${n}`).locator('body').innerText())), ['お祭りの案内', '確認中']);
  });
});

test('許可していないサイトの枠の要素は出さず、操作もしない', async () => {
  await withFrames(OUTER, { '/pay': PAY, '/deep': DEEP }, { agent: { ...quick.agent, allowOrigins: [url.site] } }, async (s) => {
    const seen = await s.look();
    assert.match(seen, /氏名/);
    assert.ok(!seen.includes('カード番号') && !seen.includes('支払う'), seen);
    const r = await s.act(['「支払う」をクリック']);
    assert.ok(!(await s.page!.frameLocator('iframe').first().locator('#out').textContent()), r.text);
  });
});

test('いつまでも読み込みが終わらない枠があっても、外側の操作は大きく待たされない', async () => {
  await withFrames(`<main><button onclick="this.after('押した')">進む</button><iframe src="/hang" width="400" height="60"></iframe></main>`, { '/hang': HANG }, quick, async (s) => {
    const since = performance.now();
    assert.match((await s.act(['「進む」をクリック', '「押した」と表示されている'])).text, /2手順中2手順が通過/);
    assert.ok(performance.now() - since < 5000, `${performance.now() - since}ms`);
  });
});
