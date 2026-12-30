// 操作が、書いた要素に、書いたとおりに1回だけ効くこと（二重に押さない、別の行を押さない、入らなかった値）
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocatorCache } from '../src/cache.ts';
import { keptAs } from '../src/kept.ts';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(() => site.close());

const newCache = () => new LocatorCache(join(mkdtempSync(join(tmpdir(), 'mikiwame-act-')), 'c.json'));
const out = (page: import('playwright').Page) => page.evaluate(() => document.getElementById('out')?.textContent);

test('押したあと画面が答えなくなっても、もう一度は押さない（覚えた要素でも、選んだばかりの要素でも）', async () => {
  const html = (ms: number) => `<button onclick="n.textContent=+n.textContent+1;const e=performance.now()+${ms};while(performance.now()<e);">注文する</button><b id=n>0</b>`;
  const cache = newCache();
  const opts = { cache, decider: picker('注文する'), actionTimeout: 800 };
  const first = await site.run(html(0), ['注文を確定する'], opts);
  assert.equal(first.recs[0].status, 'passed', first.recs[0].error);
  await first.page.close();
  for (const o of [opts, { ...opts, cache: undefined }]) {
    const { page, recs } = await site.run(html(1500), ['注文を確定する'], o);
    assert.equal(recs[0].status, 'failed');
    assert.match(recs[0].error!, /押したあと、画面が答えない/);
    assert.equal(recs[0].healed, undefined);
    assert.equal(await page.textContent('#n'), '1');
    await page.close();
  }
});

// 見えている行だけを描き、スクロールすると同じ要素の中身を別の行に入れ替える一覧
const LIST = `<style>#v{height:200px;overflow:auto;position:relative}#v .r{position:absolute;height:40px;left:0}</style><h1>一覧</h1><div id=v><div style="height:4000px"></div></div><p id=out>なし</p><script>
const rows=[];for(let k=0;k<10;k++){const d=document.createElement('div');d.className='r';d.innerHTML='<span></span> <button>詳細</button>';d.querySelector('button').onclick=()=>out.textContent=d.dataset.n+' を開いた';v.append(d);rows.push(d);}
const draw=()=>{const s=Math.floor(v.scrollTop/40);rows.forEach((d,k)=>{const i=s+k;d.style.top=i*40+'px';d.dataset.n='商品'+(i+1);d.firstChild.textContent='商品'+(i+1)+'番';});};v.onscroll=draw;draw();</script>`;

for (const n of [2, 5, 8, 10]) {
  test(`スクロールで中身が入れ替わる一覧でも、書いた行を押す（${n}番目の行）`, async () => {
    const cache = newCache();
    for (const via of ['model', 'cache']) {
      const { page, recs } = await site.run(LIST, [`「商品${n}番」の行の「詳細」をクリック`], { cache, decider: picker(`商品${n}番`) });
      assert.equal(recs[0].status, 'passed', recs[0].error);
      assert.equal(recs[0].via, via);
      assert.equal(await out(page), `商品${n} を開いた`);
      await page.close();
    }
  });
}

/** ダイアログを閉じると、一覧を描き直す画面 */
const redrawn = (before: string, after: string) => `<div id=list></div><p id=out>なし</p><div role=dialog aria-modal=true aria-label="お知らせ" id=d style="position:fixed;inset:0;background:#fff"><button id=x>閉じる</button></div><script>
const draw=(t)=>{list.innerHTML='<div class=c><p>'+t+'</p><button>取り下げ</button></div>';list.querySelector('button').onclick=()=>out.textContent=t+' を取り下げた';};draw('${before}');x.onclick=()=>{d.remove();draw('${after}');};</script>`;
const closing = () => picker((c) => Object.keys(c).find((k) => c[k].includes('注文 1001')) ?? Object.keys(c).find((k) => c[k].includes('閉じる')));

test('ダイアログを閉じたら、番号の違う行しか残っていないときは、押さない', async () => {
  const { page, recs } = await site.run(redrawn('注文 1001 番', '注文 1002 番'), ['「注文 1001 番」の「取り下げ」をクリック'], { decider: closing() });
  assert.equal(await out(page), 'なし');
  assert.equal(recs[0].status, 'failed');
  assert.match(recs[0].error!, /選んだ要素がなくなった/);
  await page.close();
});

test('ダイアログを閉じて、残り時間だけが変わった行は、同じ行として押す', async () => {
  const { page, recs } = await site.run(redrawn('注文 1001 番 残り 30 秒', '注文 1001 番 残り 28 秒'), ['「注文 1001 番」の「取り下げ」をクリック'], { decider: closing() });
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(await out(page), '注文 1001 番 残り 28 秒 を取り下げた');
  await page.close();
});

const HIDDEN = '<style>.h{position:absolute;opacity:0;width:0;height:0}</style><h1>登録</h1><input class=h type=checkbox id=a>';
for (const [name, label] of [
  ['リンクが左にある', '<label for=a><a href="/terms">利用規約とプライバシーポリシー</a>に同意する</label>'],
  ['新しいタブで開くリンク', '<label for=a><a target=_blank href="/terms">利用規約とプライバシーポリシー</a>に同意する</label>'],
  ['ラベルの全部がリンク', '<label for=a><a href="/terms">利用規約とプライバシーポリシーに同意する</a></label>'],
]) {
  test(`見えないチェックボックスのラベルにリンクがあっても、チェックだけを入れる（${name}）`, async () => {
    site.pages['/terms'] = '<h1>利用規約</h1>';
    const { page, recs } = await site.run(HIDDEN + label, ['「利用規約とプライバシーポリシーに同意する」にチェックを入れる'], { path: '/join' });
    assert.equal(recs[0].status, 'passed', recs[0].error);
    assert.equal(recs[0].warnings, undefined);
    assert.equal(new URL(page.url()).pathname, '/join');
    assert.equal(await page.isChecked('#a'), true);
    await page.close();
  });
}

test('「検索」をクリックを、案内文が「検索」の入力欄に決めつけない（名前のない検索ボタンがあることがある）', async () => {
  const decider = picker('search');
  const { page, recs } = await site.run(`<input placeholder="検索"><button class="btn-search" onclick="out.textContent='検索した'"><i>&#9740;</i></button><p id=out>なし</p>`, ['「検索」をクリック', '「検索」欄をクリック'], { decider });
  assert.equal(decider.asked.length, 1);
  assert.equal(await out(page), '検索した');
  assert.equal(recs[1].via, 'label');
  assert.match(recs[1].chosen!, /入力欄/);
  await page.close();
});

test('書式付きの本文の欄に改行のある文を入れたときと、欄のラベルが手順の要素になったときに、「書いたとおりに入っていない」と言わない', async () => {
  const body = await site.run('<div contenteditable role="textbox" aria-label="本文">まえ</div>', ['「本文」に「1行目です\n2行目です」と入力']);
  assert.deepEqual([body.recs[0].status, body.recs[0].warnings], ['passed', undefined]);
  assert.match(await body.page.locator('[contenteditable]').innerText(), /^1行目です\n+2行目です$/);
  await body.page.close();
  // 欄は画面の外にあり、見えているのはラベルだけ
  const { page, recs } = await site.run('<label for="n" role="textbox" tabindex="0" style="display:inline-block;width:200px;height:20px">氏名</label><input id="n" style="position:absolute;left:-999px">', ['「氏名」に「山田」と入力']);
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(await page.inputValue('#n'), '山田');
  assert.doesNotMatch(recs[0].warnings?.join() ?? '', /書いたとおりに入っていない/);
  await page.close();
});

test('入力した値や選んだ値が、書いたとおりに残らなければ、知らせる', async () => {
  const html = `<label>会員番号 <input maxlength=4></label><label>電話 <input oninput="setTimeout(()=>this.value='',30)"></label><label>県 <select onchange="setTimeout(()=>this.selectedIndex=0,30)"><option>選択してください<option>東京都</select></label>
    <label>金額 <input oninput="this.value=Number(this.value.replace(/\\D/g,'')).toLocaleString('en')"></label><label>日付 <input type=date></label><label>暗証 <input type=password maxlength=3></label><label>色 <select><option>赤<option>青</select></label>`;
  const { page, recs } = await site.run(html, ['「会員番号」に「1234567」と入力', '「電話」に「0312345678」と入力', '「県」で「東京都」を選択', '「暗証」に「himitsu」と入力', '「金額」に「1280」と入力', '「日付」に「2026-12-23」と入力', '「色」で「青」を選択']);
  assert.ok(recs.every((r) => r.status === 'passed'), JSON.stringify(recs.map((r) => r.error)));
  const w = recs.map((r) => r.warnings?.join() ?? '');
  assert.match(w[0], /書いたとおりに入っていない（いまの値:「1234」）/);
  assert.match(w[1], /書いたとおりに入っていない（いまは空）/);
  assert.match(w[2], /「東京都」を選んだが、「選択してください」に変わった/);
  assert.match(w[3], /書いたとおりに入っていない（いまは3文字）/);
  assert.deepEqual(w.slice(4), ['', '', '']);
  await page.close();
});

for (const [a, b] of [['田中', '鈴木'], ['1', '2'], ['商品1', '商品2']]) {
  test(`短い名前の行も、行ごとに見分ける（${a} と ${b}）`, async () => {
    const act = (n: string) => `<button onclick="out.textContent='${n}'">削除</button>`;
    for (const list of [
      `<table>${[a, b].map((n) => `<tr><td>${n}</td><td><span>3</span>${act(n)}</td></tr>`).join('')}</table>`,
      `<ul>${[a, b].map((n) => `<li>${n} ${act(n)}</li>`).join('')}</ul>`,
      `<div>${[a, b].map((n) => `<div><h3>${n}</h3><div><button>編集</button>${act(n)}</div></div>`).join('')}</div>`,
    ]) {
      // 説明の「周辺」が、その行の名前だけを含むものを選ぶ
      const row = picker((c) => Object.keys(c).find((k) => c[k].includes('「削除」') && c[k].includes(b) && !c[k].includes(a)) ?? Object.keys(c).find((k) => c[k].includes('該当する要素がない')));
      const { page, recs } = await site.run(`<h1>一覧</h1>${list}<p id=out>なし</p>`, [`「${b}」の行の「削除」をクリック`], { decider: row });
      assert.equal(recs[0].status, 'passed', recs[0].error);
      assert.equal(await out(page), b);
      assert.equal(recs[0].warnings, undefined);
      await page.close();
    }
  });
}

test('見分けのつかない要素が2つ以上あるときは、先頭を操作したことを知らせ、覚えない', async () => {
  const html = `<div><button onclick="out.textContent='1つ目'">追加</button></div><div><button onclick="out.textContent='2つ目'">追加</button></div><a href="/a">案内</a><a href="/a">案内</a><p id=out>なし</p>`;
  site.pages['/a'] = '<h1>案内</h1>';
  const cache = newCache();
  for (let i = 0; i < 2; i++) {
    const { page, recs } = await site.run(html, ['「追加」をクリック', '「案内」をクリック'], { cache, decider: picker('追加') });
    assert.equal(recs[0].status, 'passed', recs[0].error);
    assert.match(recs[0].warnings!.join(), /見分けのつかない要素が、ほかに1つある/);
    assert.equal(recs[1].warnings, undefined);
    await page.close();
  }
});

// 商品カードの「カートに入れる」と、マウスを乗せると重なって出る同じボタン。どちらも data-product-id で同じ商品を指す
const twice = (attrs: (n: string) => string, names = ['りんご', 'みかん']) => names.map((n) => `<div class=card><div><p>${n}</p><a ${attrs(n)} style="cursor:pointer" onclick="out.textContent = this.closest('.card').innerText">カートに入れる</a></div><div><p>${n}</p><a ${attrs(n)} style="cursor:pointer" onclick="out.textContent = this.closest('.card').innerText">カートに入れる</a></div></div>`).join('') + '<p id=out>なし</p>';
const ITEM: Record<string, string> = { りんご: '1', みかん: '2' };
const ofApple = () => picker((c) => Object.keys(c).find((k) => c[k].includes('カートに入れる') && c[k].includes('りんご')));

test('同じ商品を指すボタンが重なっているだけなら、注意を出さず、覚えて、次はモデルを呼ばない', async () => {
  const cache = newCache();
  const via: unknown[] = [];
  for (let i = 0; i < 2; i++) {
    const { page, recs } = await site.run(twice((n) => `data-product-id="${ITEM[n]}"`), ['りんごをカートに入れる'], { cache, decider: ofApple() });
    assert.equal(recs[0].status, 'passed', recs[0].error);
    assert.match((await out(page)) ?? '', /りんご/);
    assert.equal(recs[0].warnings, undefined);
    via.push(recs[0].via);
    await page.close();
  }
  assert.deepEqual(via, ['model', 'cache']);
});

for (const [why, html] of Object.entries({
  '番号が、どの商品でも同じ（開く窓の番号など）': twice(() => 'data-dialog-id="buy"'),
  '計測やテスト用の番号': twice((n) => `data-testid="${ITEM[n]}" data-track-id="${ITEM[n]}"`),
  '番号は同じで、ほかの印が違う（色違いなど）': twice((n) => `data-product-id="${ITEM[n]}"`).replace('data-product-id="1"', 'data-product-id="1" data-color="red"'),
  '番号は同じで、押したときの動きが違う': twice((n) => `data-product-id="${ITEM[n]}"`).replace('onclick="', 'onclick="void 0; '),
  '同じ番号が、別の行にも付いている（分類の番号など）': twice((n) => `data-category-id="${n === 'もも' ? '2' : '1'}"`, ['りんご', 'みかん', 'もも']),
})) {
  test(`見分けのつかない要素は、${why}なら、同じものとみなさない`, async () => {
    const { page, recs } = await site.run(html, ['りんごをカートに入れる'], { decider: ofApple() });
    assert.equal(recs[0].status, 'passed', recs[0].error);
    assert.match(recs[0].warnings?.join() ?? '', /見分けのつかない要素が、ほかに1つある/);
    await page.close();
  });
}

test('手順の「」の名前だけで決められず、同じ名前の別の要素があるときは、ほかに何があるかを知らせる', async () => {
  // シラサギの予定表：左のメニューのリンク「検索」と、絞り込みの欄の横のボタン「検索」
  const html = `<nav><a href="/users">検索</a></nav><main><h1>予定</h1><button onclick="out.textContent='絞り込み'">検索</button><p id=out>なし</p></main>`;
  site.pages['/users'] = '<h1>ユーザー検索</h1>';
  const link = picker((c) => Object.keys(c).find((k) => c[k].includes('リンク「検索」'))!);
  const one = async (step: string, page = html) => {
    const { page: p, recs } = await site.run(page, [step], { decider: link });
    await p.close();
    return recs[0];
  };
  const r = await one('「検索」をクリック');
  assert.equal(r.status, 'passed', r.error);
  assert.match(r.warnings!.join(), /「検索」という名前の要素は、ほかにもある: ボタン「検索」/);
  // 種類や場所を書いてあれば、選び分けられているので、知らせない
  assert.equal((await one('「検索」のリンクをクリック')).warnings, undefined);
  assert.equal((await one('左のメニューの「検索」をクリック')).warnings, undefined);
  // 行き先が同じリンクは、どちらを押しても同じ
  assert.equal((await one('「検索」をクリック', '<nav><a href="/users">検索</a></nav><main><h1>予定</h1><a href="/users">検索</a></main>')).warnings, undefined);
});

test('入力欄が、先頭の0や、長い番号の下の桁や、単位の付いた小数点を変えたら、知らせる', async () => {
  const put = (to: string) => `oninput="setTimeout(()=>{ this.value=${to} },30)"`;
  const html = `<label>電話 <input ${put('String(Number(this.value))')}></label><label>番号 <input ${put('String(Number(this.value))')}></label><label>重さ <input ${put("this.value.replace('.','')")}></label>
    <label>携帯 <input ${put("this.value.replace(/^(...)(....)(....)$/,'$1-$2-$3')")}></label><label>割合 <input ${put('Number(this.value).toFixed(2)')}></label><label>幅 <input ${put("this.value.replace('cm',' cm')")}></label><button>次へ</button>`;
  const { page, recs } = await site.run(html, ['「電話」に「09012345678」と入力', '「番号」に「12345678901234567」と入力', '「重さ」に「1.5kg」と入力', '「携帯」に「09012345678」と入力', '「割合」に「0.5」と入力', '「幅」に「1.5cm」と入力', '「次へ」をクリック']);
  const w = recs.map((r) => r.warnings?.filter((x) => x.includes('書いたとおり')).join() ?? '');
  assert.match(w[0], /いまの値:「9012345678」/);
  assert.match(w[1], /いまの値:「12345678901234568」/);
  assert.match(w[2], /いまの値:「15kg」/);
  assert.deepEqual(w.slice(3), ['', '', '', '']);
  await page.close();
});

test('入力欄が、小数点やマイナスを落として数を変えたら、知らせる。桁区切りや電話番号の区切りを足しただけなら、知らせない', async () => {
  const digits = 'oninput="this.value=this.value.replace(/[^0-9]/g,\'\')"';
  const html = `<label>単価 <input ${digits}></label><label>増減 <input ${digits}></label><label>割合 <input oninput="this.value=this.value.replace('.','')"></label>
    <label>会計 <input oninput="this.value=this.value.replace('-','−')"></label><label>電話 <input onchange="this.value=this.value.replace(/^(..)(....)(....)$/,'$1-$2-$3')" onblur="this.onchange()"></label>
    <label>金額 <input onblur="this.value='¥'+Number(this.value).toLocaleString('en')"></label><label>重さ <input onblur="this.value=Number(this.value).toFixed(2)"></label><button>次へ</button>`;
  const { page, recs } = await site.run(html, ['「単価」に「1.5」と入力', '「増減」に「-500」と入力', '「割合」に「2.5%」と入力', '「会計」に「-1200」と入力', '「電話」に「0312345678」と入力', '「金額」に「1280」と入力', '「重さ」に「1.5」と入力', '「次へ」をクリック']);
  assert.ok(recs.every((r) => r.status === 'passed'), JSON.stringify(recs.map((r) => r.error)));
  const w = recs.map((r) => r.warnings?.filter((x) => x.includes('書いたとおり')).join() ?? '');
  assert.match(w[0], /書いたとおりに入っていない（いまの値:「15」）/);
  assert.match(w[1], /書いたとおりに入っていない（いまの値:「500」）/);
  assert.match(w[2], /書いたとおりに入っていない（いまの値:「25%」）/);
  assert.deepEqual(w.slice(3), ['', '', '', '', '']);
  await page.close();
});

test('「Ctrl+Aキーを押す」で、どの OS でも全部を選べる（Mac の Control+A は、カーソルが先頭に動くだけ）', async () => {
  const { page, recs } = await site.run('<label>備考 <input id=n></label>', ['「備考」に「hello」と入力', 'Ctrl+Aキーを押す', 'Deleteキーを押す']);
  assert.ok(recs.every((r) => r.status === 'passed'), JSON.stringify(recs.map((r) => r.error)));
  assert.equal(await page.inputValue('#n'), '');
  await page.close();
});

test('押して始まった画面の移動が、操作の時間切れより遅くても、押せたとみなして、移った先を見る。押すのは1回', async () => {
  let asked = 0;
  site.pages['/slow-next'] = (_q, res) => { asked++; setTimeout(() => res.setHeader('content-type', 'text/html; charset=utf-8').end('<h1>移った先</h1>'), 1500); };
  const { page, recs } = await site.run('<a href="/slow-next" onclick="document.title += 1">次へ</a>', ['「次へ」をクリック', '「移った先」と表示されている'], { actionTimeout: 600 });
  assert.deepEqual(recs.map((r) => r.status), ['passed', 'passed'], recs[0].error);
  assert.equal(asked, 1);
  await page.close();
});

test('マウスが動いたときに上に出たお知らせは、閉じてから押す。閉じないなら、押したことにしない', async () => {
  // 押す直前に、押す所の上にほかのものが出る（最初のマウスの動きで出るお知らせ）
  const html = `<style>[hidden]{display:none}</style><button id=b onclick="out.textContent+='押した'">詳細</button><p id=out></p><div id=m role=dialog aria-modal=true aria-label="お知らせ" hidden style="position:fixed;inset:0;background:#fff" onclick="if(event.target===m)out.textContent+='お知らせに当たった'"><p>新しい機能です</p><button onclick="m.remove()">閉じる</button></div>
<script>b.addEventListener('mouseover', () => { m.hidden = false; }, { once: true });</script>`;
  for (const step of ['「詳細」をクリック', '「詳細」をダブルクリック', '「詳細」を右クリック']) {
    const { page, recs } = await site.run(html, [step], { decider: picker('「閉じる」'), actionTimeout: 1000 });
    assert.equal(recs[0].status, 'passed', recs[0].error);
    assert.equal(await out(page), step.includes('右') ? '' : step.includes('ダブル') ? '押した押した' : '押した', step);
    assert.match(JSON.stringify(recs[0].dismissed), /お知らせ/);
    await page.close();
  }
  const { page, recs } = await site.run(html, ['「詳細」をクリック'], { autoDismiss: false, actionTimeout: 1000 });
  assert.equal(recs[0].status, 'failed');
  assert.match(recs[0].error!, /上に重なっている: .*<div id="m"/);
  assert.equal(await out(page), '');
  await page.close();
});

test('押す直前に行が詰まっても、となりの行を押さない', async () => {
  // 前の行が消えて、行が1つ分ずれる（終わらせた用事が、少しあとで消える一覧）
  const list = (row: (n: string) => string) => `<style>li{height:40px;list-style:none}</style><ul id=l>${['あ', 'い', 'う', 'え'].map((n) => `<li>${row(`用事${n}`)}</li>`).join('')}</ul><p id=out></p>
<script>l.children[1].addEventListener('mouseover', () => { l.children[0].remove(); }, { once: true });</script>`;
  const rows: [string, string, (n: string) => string][] = [
    ['ボタン', '「用事い」をクリック', (n) => `<button onclick="out.textContent+='${n}'">${n}</button>`],
    ['リンク', '「用事い」をクリック', (n) => `<a href="#${n}" onclick="out.textContent+='${n}'">${n}</a>`],
    ['チェック', '「用事い」にチェックを入れる', (n) => `<label><input type=checkbox onchange="out.textContent+='${n}'">${n}</label>`],
    ['切り替え', '「用事い」にチェックを入れる', (n) => `<div role=checkbox tabindex=0 aria-checked=false onclick="this.setAttribute('aria-checked','true');out.textContent+='${n}'">${n}</div>`],
  ];
  for (const [name, step, row] of rows) {
    const { page, recs } = await site.run(list(row), [step], { actionTimeout: 1000 });
    assert.equal(await out(page), '用事い', name);
    assert.equal(recs[0].status, 'passed', recs[0].error);
    await page.close();
  }
});

test('マウスのできごとを先に受け取って止める画面でも、押したことは変わらない', async () => {
  const stop = (types: string[], then = '') => `<script>for (const t of ${JSON.stringify(types)}) addEventListener(t, (e) => { e.stopImmediatePropagation(); ${then} }, true);</script>`;
  const button = (js = '') => `<button onclick="${js}"><span>詳細</span></button><p id=out></p>`;
  // 押したことを、画面のいちばん外で受け取って、そこで動くものもある
  for (const html of [stop(['pointerdown', 'mousedown']) + button("out.textContent+='押した'"), stop(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'], "if (t === 'click') out.textContent += '押した';") + button()]) {
    const { page, recs } = await site.run(html, ['「詳細」をクリック'], { actionTimeout: 1000 });
    assert.equal(recs[0].status, 'passed', recs[0].error);
    assert.equal(await out(page), '押した');
    await page.close();
  }
});

test('入力した値が変わったかの見分け: 整えただけなら同じ、数や番号が変わっていれば違う', () => {
  const kept: [string, string][] = [
    ['1280', '1,280'], ['1280', '¥1,280'], ['1280', '1,280円'], ['50%', '50'], ['０９０', '090'], ['0312345678', '03-1234-5678'], ['0312345678', '(03)1234-5678'], ['03-1234-5678', '0312345678'], ['1234567', '123-4567'], ['1234567890123456', '1234 5678 9012 3456'],
    ['1.5', '1.50'], ['2.0kg', '2kg'], ['1234567.5kg', '1,234,567.5kg'], ['1.5cm', '1.5 cm'], ['0.5', '.5'], ['05', '5'], ['-1200', '▲1,200'],
    ['2026/1/5', '2026/01/05'], ['2026/1/5', '2026年1月5日'], ['20261225', '2026/12/25'], ['2026-12-25', '20261225'], ['09:30', '9:30'], ['9.30', '9:30'], ['12.25', '12/25'], ['Taro', 'TARO'], ['青空 太郎', '青空　太郎'],
    ['5kg', '5 kg'], ['1000', '$1,000.00'], ['1000円', '1,000'], ['12/27', '12 / 27'], ['1227', '12/27'], ['0930', '09:30'], ['930', '09:30'], ['9時30分', '09:30'], ['09:30', '09:30:00'], ['2026/1/5', '2026年01月05日(月)'], ['2026/1/5', '20260105'], ['1月5日', '01/05'], ['2026/1/5 9:30', '2026-01-05T09:30'],
    ['+81 90-1234-5678', '+819012345678'], ['090ー1234ー5678', '09012345678'], ['1 234 567', '1234567'], ['4111111111111111', '4111 1111 1111 1111'], ['港区１－２－３', '港区1-2-3'], ['0.10', '0.1'], ['1.', '1'], ['▲5', '-5'], ['a\nb', 'a b'], ['ﾀﾛｳ', 'タロウ'], ['A-001', 'a001'],
    // 年と月だけの日付、期間、郵便番号の印
    ['2026/1', '2026/01'], ['2026年1月', '2026/01'], ['2026-01', '2026年1月'], ['2026/1/5 - 2026/1/9', '2026/01/05 - 2026/01/09'], ['2026/1/5〜2026/1/9', '2026/01/05 〜 2026/01/09'], ['9:00-18:00', '09:00 - 18:00'], ['9:00〜18:00', '09:00〜18:00'],
    ['100-0001', '〒100-0001'], ['1000001', '〒100-0001'], ['〒100-0001', '1000001'], ['3.10', '3:10'], ['1280', '€1,280.00'],
  ];
  const changed: [string, string][] = [
    ['1.5', '15'], ['-500', '500'], ['1.5kg', '15kg'], ['-1.5kg', '1.5kg'], ['2.5%', '25%'], ['12345.5kg', '123455kg'], ['1/2', '12'], ['10:30', '1030'], ['2026/1/5', '2026/1/6'],
    ['09012345678', '9012345678'], ['007', '7'], ['12345678901234567', '12345678901234568'], ['-12345678901234567', '12345678901234567'], ['1234567890123456.5', '12345678901234565'], ['1234567', '1234'], ['5kg', '5g'], ['青空', ''],
    // 番号の中の 0 は、日付ではないので、落ちたら違う値
    ['A-001', 'A-1'], ['ITEM-007', 'ITEM-7'], ['12-003', '12-3'], ['2026-001', '2026-1'], ['第001号', '第1号'], ['00', '0'], ['10:05', '10.5'], ['1.05', '1.5'],
    // 記号が落ちて、前後がつながったもの
    ['1,2,3', '123'], ['1,2', '12'], ['192.168.0.1', '19216801'], ['1.2.3', '123'], ['user@example.com', 'userexample.com'], ['P@ss-w0rd!', 'Pssw0rd'], ['C++', 'C'], ['A&B', 'AB'], ['10.5-20.5', '105205'], ['10:30-18:00', '10301800'], ['1000-2000', '10002000'], ['1-2-3', '123'],
    ['港区1-2-3', '港区123'], ['1.5～2.5', '1525'], ['3 4', '34'], ['12/27', '1227'], ['1/5', '2026/01/05'], ['50%', '0.5'], ['+819012345678', '819012345678'], ['1000', '1,000点'], ['line1\nline2', 'line1line2'], ['😀a', 'a'], ['---', ''], ['4111111111111111', '411111111111111'],
    // 小数が、日付や時刻に読み替えられたもの、単位や通貨が別のものになったもの
    ['1.5', '1/5'], ['1.5', '1:05'], ['9.5', '9:05'], ['12.5', '12/5'], ['10.5', '10/5'], ['$100', '¥100'], ['100円', '100%'], ['100円', '$100'], ['50%', '¥50'],
    ['2026/1', '2026/11'], ['2026/1/5 - 2026/1/9', '2026/01/05 - 2026/01/10'], ['9:00-18:00', '09:00 - 19:00'], ['1/2', '2026/02'],
  ];
  assert.deepEqual(kept.filter(([value, now]) => !keptAs(now, value)), []);
  assert.deepEqual(changed.filter(([value, now]) => keptAs(now, value)), []);
});

// 選び違いを止めたあと、代わりに同じ文字を探して押すと、頼まれていないほうを押す（「通知」のメニューを頼まれて、料金表の「通知」の行を押す）
test('選んだ要素を、名前が違うと退けたあとは、別の所にある同じ文字を押さない。はじめから選べないときは、押す', async () => {
  const html = `<button onclick="out.textContent='公開しない'">公開しない</button><ul id=u><li>公開</li></ul><p id=out>-</p><script>u.addEventListener('click',()=>{out.textContent='行'})</script>`;
  const { recs, page } = await site.run(html, ['「公開」をクリック'], { decider: picker('ボタン「公開しない」'), actionTimeout: 500 });
  assert.equal(recs[0].status, 'failed');
  assert.match(String(recs[0].error), /「公開」という名前ではない/);
  assert.equal(await out(page), '-');
  await page.close();
  const none = await site.run(html, ['「公開」をクリック'], { decider: picker('該当する要素がない'), actionTimeout: 500 });
  assert.equal(await out(none.page), '行', none.recs[0].error);
  await none.page.close();
});

test('順番で指した手順は、モデルが違う順番のものを選んだら、押さずに止まる', async () => {
  const html = `<h1>届け出</h1><ul>${['林', '原'].map((n) => `<li>${n} <button onclick="out.textContent='${n}を受理'">受理</button></li>`).join('')}</ul><p id=out>なし</p>`;
  const site = await openSite();
  try {
    const wrong = () => picker((c) => Object.keys(c).findLast((k) => c[k].includes('受理')));
    const right = await site.run(html, ['2番目の「受理」をクリック'], { decider: wrong() });
    assert.equal(right.recs[0].status, 'passed', right.recs[0].error);
    assert.equal(right.recs[0].via, 'model');
    assert.equal(await out(right.page), '原を受理');
    const first = await site.run(html, ['一番上の「受理」をクリック'], { decider: wrong(), actionTimeout: 600 });
    assert.equal(first.recs[0].status, 'failed');
    // 表記は合っているので、名前の書き方ではなく、行の名前で書くことを勧める
    assert.match(first.recs[0].error ?? '', /順番.*行の名前/);
    assert.equal(await out(first.page), 'なし');
    const none = await site.run(html, ['3番目の「受理」をクリック'], { decider: wrong(), actionTimeout: 600 });
    assert.equal(none.recs[0].status, 'failed');
    assert.match(none.recs[0].error ?? '', /順番/);
    assert.equal(await out(none.page), 'なし');
  } finally {
    await site.close();
  }
});
