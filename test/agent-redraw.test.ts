// 作り込んだ選択欄と切り替えのうち、間違えやすい画面: 同じ名前のリンクがある・押すと作り直される・押すと画面が移る・ダイアログの中から開く
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(() => site.close());

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const html = (body: string) => `<!doctype html><meta charset="utf-8"><title>画面</title>${body}`;

// ---- 作り込んだ選択欄

/** ナビに「東京」のリンクがある画面の、作り込んだ選択欄。選択肢は delay ミリ秒遅れて出る */
const COMBO = (options: string[], delay = 0) => `<nav><a href="/tokyo">東京</a></nav><main><button role=combobox aria-expanded=false aria-label="勤務地" id=c>選んでください</button><ul role=listbox id=l hidden></ul><p id=out>未選択</p></main>
<script>c.onclick = () => { l.hidden = !l.hidden; c.setAttribute('aria-expanded', String(!l.hidden)); if (!l.hidden) setTimeout(() => { l.innerHTML = ${JSON.stringify(options.map((o) => `<li role=option>${o}</li>`).join(''))}; }, ${delay}); };
l.onclick = (e) => { c.textContent = e.target.textContent; out.textContent = '選んだ: ' + e.target.textContent; l.hidden = true; };</script>`;

test('選択肢にない値のとき、画面の別の場所にある同じ名前のリンクを押さずに止まる', async () => {
  const { page, recs } = await site.run(COMBO(['大阪', '名古屋']), ['「勤務地」で「東京」を選ぶ'], { actionTimeout: 1500 });
  assert.equal(recs[0].status, 'failed');
  assert.equal(recs[0].failure, 'no-option');
  assert.match(recs[0].error!, /大阪 \/ 名古屋/);
  assert.equal(page.url(), `${site.base}/`);
});

test('選択肢が遅れて出るときも、同じ名前のリンクではなく選択肢を選ぶ', async () => {
  const { page, recs } = await site.run(COMBO(['大阪', '東京'], 600), ['「勤務地」で「東京」を選ぶ']);
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(await page.textContent('#out'), '選んだ: 東京');
});

test('役割の書かれていない一覧は、開いて初めて出た要素から選ぶ', async () => {
  const list = `<nav><button>青</button></nav><button aria-haspopup=listbox aria-expanded=false aria-label="色" id=b>選んでください</button><div id=l hidden><div style="cursor:pointer">赤</div><div style="cursor:pointer">青</div></div><p id=out>未選択</p>
<script>b.onclick = () => { l.hidden = !l.hidden; b.setAttribute('aria-expanded', String(!l.hidden)); }; l.onclick = (e) => { out.textContent = '選んだ: ' + e.target.textContent; b.textContent = e.target.textContent; l.hidden = true; };</script>`;
  const { page, recs } = await site.run(list, ['「色」で「青」を選ぶ'], { decider: picker('「色」') });
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(await page.textContent('#out'), '選んだ: 青');
});

test('選ぶ対象そのものが開閉するボタンなら、1回だけ押す', async () => {
  const card = `<button aria-expanded=false id=b onclick="const o = this.getAttribute('aria-expanded') !== 'true'; this.setAttribute('aria-expanded', o); d.hidden = !o; n.textContent = +n.textContent + 1">プレミアム</button><div id=d hidden>詳しい説明</div><p id=n>0</p>`;
  const { page, recs } = await site.run(card, ['「プレミアム」を選ぶ']);
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(await page.textContent('#n'), '1');
  assert.equal(await page.getAttribute('#b', 'aria-expanded'), 'true');
  assert.deepEqual(recs[0].operation, { by: 'click' });
});

test('ダイアログの中の選択欄の一覧が、ダイアログの外（body の直下）に出ても選べる', async () => {
  const portal = `<h1>裏の画面</h1><div role=dialog aria-modal=true aria-label="設定" style="position:fixed;inset:40px;background:#fff"><button role=combobox aria-expanded=false aria-label="色" id=c>選んでください</button><p id=out>未選択</p></div>
<script>c.onclick = () => { const u = document.createElement('ul'); u.setAttribute('role', 'listbox'); u.style.cssText = 'position:fixed;top:120px;left:60px;background:#fff;z-index:9'; u.innerHTML = '<li role=option>赤</li><li role=option>青</li>'; u.onclick = (e) => { c.textContent = e.target.textContent; out.textContent = '選んだ: ' + e.target.textContent; u.remove(); c.setAttribute('aria-expanded', 'false'); }; document.body.append(u); c.setAttribute('aria-expanded', 'true'); };</script>`;
  const { page, recs } = await site.run(portal, ['「色」で「赤」を選ぶ'], { actionTimeout: 2000 });
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(await page.textContent('#out'), '選んだ: 赤');
});

test('選択肢を押しても、選択欄の表示も画面も変わらなければ、そのことを知らせる', async () => {
  const dead = `<button role=combobox aria-expanded=false aria-label="色" id=c>選んでください</button><ul role=listbox id=l hidden><li role=option>赤</li></ul><script>c.onclick = () => { l.hidden = false; };</script>`;
  const { recs } = await site.run(dead, ['「色」で「赤」を選ぶ']);
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.match(recs[0].warnings?.join() ?? '', /「赤」を押したが、画面が変わらなかった/);
});

// ---- 押すと作り直される・画面が移る切り替え

const REDRAWN = (draw: string, on: string) => `<style>.h{position:absolute;opacity:0;width:0;height:0}</style><div id=root></div><p id=n>0</p><script>let on = false; const draw = () => { root.innerHTML = ${draw}; root.firstChild.${on} = () => { on = !on; n.textContent = +n.textContent + 1; draw(); }; }; draw();</script>`;

test('押すと作り直される切り替えは、作り直されたあとの状態で確かめる', async () => {
  const cases: [string, string][] = [
    ['switch', REDRAWN("'<button role=switch aria-checked=' + on + '>通知</button>'", 'onclick')],
    ['見えるチェック', REDRAWN("'<input type=checkbox id=a ' + (on ? 'checked' : '') + '><label for=a>通知</label>'", 'onchange')],
    ['隠したチェック', REDRAWN("'<input class=h type=checkbox id=a ' + (on ? 'checked' : '') + '><label for=a>通知</label>'", 'onchange')],
  ];
  await Promise.all(cases.map(async ([name, body], i) => {
    const { page, recs } = await site.run(body, ['「通知」にチェックを入れる', '「通知」のチェックを外す'], { path: `/redrawn${i}`, actionTimeout: 1500 });
    assert.deepEqual(recs.map((r) => r.status), ['passed', 'passed'], `${name}: ${recs.map((r) => r.error)}`);
    assert.equal(await page.textContent('#n'), '2', `${name}: 1回ずつだけ押す`);
  }));
});

test('押すと画面が移る切り替えは、移った先の状態で確かめる', async () => {
  const on = (url = '') => url.includes('on=1');
  site.pages['/sw'] = (req, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); setTimeout(() => res.end(html(`<button role=switch aria-checked=${on(req.url)} onclick="location.href='/sw?on=${on(req.url) ? 0 : 1}'">通知</button>`)), 200); };
  site.pages['/filter'] = (req, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); setTimeout(() => res.end(html(`<label><input type=checkbox ${on(req.url) ? 'checked' : ''} onchange="location.href='/filter?on=' + (this.checked ? 1 : 0)">在庫あり</label>`)), 200); };
  const [a, b] = await Promise.all([
    site.run('', ['「通知」にチェックを入れる'], { path: '/sw', actionTimeout: 1500 }),
    site.run('', ['「在庫あり」にチェックを入れる'], { path: '/filter', actionTimeout: 1500 }),
  ]);
  assert.equal(a.recs[0].status, 'passed', a.recs[0].error);
  assert.equal(b.recs[0].status, 'passed', b.recs[0].error);
  assert.match(a.page.url(), /on=1/);
  assert.match(b.page.url(), /on=1/);
});

test('作り直されても、切り替わっていなければ失敗にする', async () => {
  const dead = `<div id=root></div><script>const draw = () => { root.innerHTML = '<button role=switch aria-checked=false>通知</button>'; root.firstChild.onclick = draw; }; draw();</script>`;
  const { recs } = await site.run(dead, ['「通知」にチェックを入れる'], { actionTimeout: 1000 });
  assert.equal(recs[0].status, 'failed');
  assert.match(recs[0].error!, /チェックが入らない/);
});

test('チェックを入れた直後に画面が元に戻したら、そのことで失敗にする', async () => {
  const { recs } = await site.run(`<label><input type=checkbox id=a onchange="setTimeout(() => { a.checked = false; }, 30)">通知</label><button role=switch aria-checked=false onclick="this.setAttribute('aria-checked', 'true'); setTimeout(() => this.setAttribute('aria-checked', 'false'), 30)">公開</button>`, ['「通知」にチェックを入れる', '「公開」にチェックを入れる'], { actionTimeout: 1000 });
  assert.deepEqual(recs.map((r) => r.status), ['failed', 'failed']);
  assert.match(recs[0].error!, /元に戻った/);
  assert.match(recs[1].error!, /元に戻った/);
});

// 本体を見えなくしたチェックボックスは、ラベルに目印を付けて押す。押した直後に画面が固まると、目印を消しきれずに残る
test('チェックを入れた直後に画面がしばらく固まっても、次のチェックで別のラベルと取り違えない', async () => {
  // 押した瞬間から、0.4秒ずつ続けて固まる。間が空くと、固まる前に目印を消せてしまい、確かめにならない
  const busy = '<script>const freeze = (n) => { if (n > 1) setTimeout(freeze, 0, n - 1); const end = Date.now() + 400; while (Date.now() < end); };</script>';
  const { recs, page } = await site.run(`${busy}<style>input{display:none}</style><input type=checkbox id=a onchange="freeze(5)"><label for=a>規約に同意する</label><input type=checkbox id=b><label for=b>お知らせを受け取る</label>`, ['「規約に同意する」にチェックを入れる', '「お知らせを受け取る」にチェックを入れる']);
  assert.deepEqual(recs.map((r) => r.status), ['passed', 'passed'], recs.map((r) => r.error).join(' / '));
  assert.deepEqual([await page.isChecked('#a'), await page.isChecked('#b')], [true, true]);
  await page.close();
});

// ---- 選んだあとに、まわりが変わる

test('邪魔なダイアログを閉じてまわりの文字が変わっても、選んだ要素が残っていれば押す', async () => {
  const app = `<div id=root><h1>会員登録</h1><button onclick="out.textContent = '押した'">進む</button><p id=out></p><div role=dialog aria-modal=true aria-label="Cookie の確認" style="position:fixed;inset:0;background:#fff"><p>Cookie を使います</p><button onclick="this.parentElement.remove()">同意する</button></div></div>`;
  const decider = picker((c) => Object.keys(c).find((k) => c[k].includes('進む')) ?? Object.keys(c).find((k) => c[k].includes('同意')));
  const { page, recs } = await site.run(app, ['「進む」をクリック'], { decider });
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(await page.textContent('#out'), '押した');
});

test('要素のとなりの文字が動き続けていても、選んだ要素が残っていれば押す', async () => {
  const tick = `<div><p id=t>お知らせ: あ</p><button onclick="out.textContent = '押した'">申し込む</button></div><p id=out></p><script>const w = ['いろは', 'にほへ', 'とちり', 'ぬるを']; let i = 0; setInterval(() => { t.textContent = 'お知らせ: ' + w[i++ % 4]; }, 100);</script>`;
  const { page, recs } = await site.run(tick, ['申込ボタンを押す'], { decider: picker('申し込む', 0.95, () => sleep(150)) });
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(await page.textContent('#out'), '押した');
});

test('同じ要素が別の行のものに書き換わったら、押さずに選び直す', async () => {
  // 並べ替えで、要素は使い回し、行の文字だけが入れ替わる（React の key が添え字のときなど）
  const rows = `<ul><li><span>りんご</span> <button onclick="out.textContent = this.previousElementSibling.textContent">追加</button></li><li><span>みかん</span> <button onclick="out.textContent = this.previousElementSibling.textContent">追加</button></li></ul><p id=out></p>`;
  let swapped = false;
  let page: import('playwright').Page | undefined;
  const decider = picker((c) => Object.keys(c).find((k) => c[k].includes('みかん')), 0.95, async () => {
    if (swapped || !page) return;
    swapped = true;
    await page.evaluate(() => { const s = document.querySelectorAll('li span'); [s[0].textContent, s[1].textContent] = ['みかん', 'りんご']; });
  });
  const r = await site.run(rows, ['みかんをカゴに追加'], { decider, prepare: async (p) => { page = p; } });
  assert.equal(r.recs[0].status, 'passed', r.recs[0].error);
  assert.equal(await r.page.textContent('#out'), 'みかん');
});
