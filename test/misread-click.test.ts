// 押すとは書いていない文が、クリックに読まれて、入力欄・選択欄・チェックボックスに当たったとき
//
// 「「備考」の内容を消す」が、欄を押しただけで通り、「「通知」を無効にする」が、反対にオンにしていた。

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { html, startSites, stopSites, withPage } from './helpers/shot-site.ts';

before(startSites);
after(stopSites);

const FIELDS = html(`<main><h1>予定</h1>
<p><label>備考 <textarea>会議</textarea></label></p>
<p><label>開始日 <input type="date" value="2026-12-01"></label></p>
<p><label>数量 <input type="number" value="1"></label></p>
<p><label>背景色 <select><option>青</option><option>赤</option></select></label></p>
<p><span id="t">担当</span> <button role="combobox" aria-labelledby="t" aria-expanded="false" onclick="this.setAttribute('aria-expanded','true')">佐藤</button></p>
<p><span id="m">本文</span><div contenteditable="true" role="textbox" aria-labelledby="m" style="height:40px">下書き</div></p>
<button onclick="document.title='開いた'">詳細</button></main>`);

const values = () => [...document.querySelectorAll('textarea,input,select,[role=combobox],[role=textbox]')].map((e) => ('value' in e && e.localName !== 'button' ? String(e.value) : e.textContent)).join('|');
const FIRST = '会議|2026-12-01|1|青|佐藤|下書き';

test('値を変える文がクリックに読まれて欄に当たったら、押したことにせず、書き方を示して止める', async () => {
  await withPage(FIELDS, { agent: { minProbability: 0, actionTimeout: 1000 } }, async (s) => {
    for (const [step, how] of [
      ['「備考」の内容を消す', /「…を空にする」/],
      ['選んだ商品の「備考」を書き直す', /「…に「値」と入力」/],
      ['「開始日」を12月25日に変更する', /「2026-12-25」/],
      ['「数量」を1つ増やす', /「…に「値」と入力」/],
      ['「背景色」を赤にする', /「…で「選択肢」を選ぶ」/],
      ['「担当」を鈴木に変える', /「…で「選択肢」を選ぶ」/],
      ['「本文」を書き換える', /「…に「値」と入力」/],
    ] as const) {
      const { text } = await s.act([step]);
      assert.match(text, /✗ 1\./, step);
      assert.match(text, how, step);
      assert.match(text, /記録した手順は計0/, step);
    }
    assert.equal(await s.page!.evaluate(values), FIRST);
    assert.equal(await s.page!.getByRole('combobox', { name: '担当' }).getAttribute('aria-expanded'), 'false');
  });
});

test('欄と値の間に、読めない言葉がある文は、何もせずに、書き方を示して止める', async () => {
  await withPage(FIELDS, { agent: { minProbability: 0, actionTimeout: 1000 } }, async (s) => {
    await assert.rejects(s.act(['「備考」の末尾に「追記」と書き足す']), /読み切れない言葉.*「…に「値」と入力」/);
    assert.equal(await s.page!.evaluate(values), FIRST);
  });
});

test('押す・開く・カーソルを置く、と書いた文と、欄の名前だけの文は、これまでどおり押す', async () => {
  await withPage(FIELDS, { agent: { minProbability: 0, actionTimeout: 1000 } }, async (s) => {
    const steps = ['「備考」をクリック', '「備考」欄を開く', '「備考」にカーソルを置く', '「備考」にフォーカスする', '「備考」', '「開始日」をタップする（カレンダーを出すため）', '「担当」を押して開く', '「詳細」を展開する'];
    const { text } = await s.act(steps);
    assert.match(text, new RegExp(`${steps.length}手順中${steps.length}手順が通過`), text);
    assert.equal(await s.page!.title(), '開いた');
  });
});

test('「フォーカスする」「カーソルを置く」が欄ではない要素に当たったら、押さずに止める', async () => {
  const page = html('<main><h1>一覧</h1><button onclick="document.title=\'消えた\'">削除</button><a href="#x" onclick="document.title=\'開いた\'">詳細</a></main>');
  await withPage(page, { agent: { minProbability: 0, actionTimeout: 1000 } }, async (s) => {
    const before = await s.page!.title();
    for (const step of ['「削除」にフォーカスする', '「詳細」にカーソルを置く', '「削除」にカーソルを移す', 'フォーカスを「削除」に移す', 'カーソルを「詳細」に置く', 'カーソルを「削除」に移動する', 'フォーカスを削除ボタンに当てる', 'カーソルを、内容を消すための削除ボタンに置く']) {
      const { text } = await s.act([step]);
      assert.match(text, /入力欄ではない/, text);
    }
    assert.equal(await s.page!.title(), before);
  });
  // 名前の中の「フォーカス」「カーソル」は、置く指示ではない
  await withPage(html('<main><h1>編集</h1><button onclick="document.title+=\'1\'">フォーカスモード</button><button onclick="document.title+=\'2\'">カーソル設定</button></main>'), { agent: { minProbability: 0, actionTimeout: 1000 } }, async (s) => {
    const { text } = await s.act(['フォーカスモードを開く', 'フォーカスモードのボタン', 'カーソル設定を開く']);
    assert.match(text, /3手順中3手順が通過/, text);
    assert.match(await s.page!.title(), /112$/);
  });
});

const SWITCHES = html(`<main><h1>設定</h1>
<p><label><input type="checkbox" checked> 通知</label></p>
<p><label><input type="checkbox"> 広告の停止</label></p>
<p><button role="switch" aria-checked="false" aria-label="自動更新" onclick="this.setAttribute('aria-checked', String(this.getAttribute('aria-checked') !== 'true'))">●</button></p>
<p><label><input type="radio" name="r" checked> 有効</label> <label><input type="radio" name="r"> 無効</label></p></main>`);
const states = () => [...document.querySelectorAll('input,[role=switch]')].map((e) => (e instanceof HTMLInputElement ? e.checked : e.getAttribute('aria-checked') === 'true')).map(Number).join('');

test('「無効にする」「止める」は、チェックボックスとスイッチをオフにする。もうその状態なら、押さない', async () => {
  await withPage(SWITCHES, { agent: { minProbability: 0, actionTimeout: 1000 } }, async (s) => {
    const now = async (step: string) => {
      const { text } = await s.act([step]);
      assert.match(text, /1手順中1手順が通過/, text);
      return s.page!.evaluate(states);
    };
    assert.equal(await now('「通知」を無効にする'), '00010');
    assert.equal(await now('「通知」を無効にする'), '00010');
    assert.equal(await now('「通知」を有効にする'), '10010');
    assert.equal(await now('「通知」を止める'), '00010');
    assert.equal(await now('「自動更新」を無効にする'), '00010');
    assert.equal(await now('「自動更新」を有効にする'), '00110');
    assert.equal(await now('「自動更新」を有効にする'), '00110');
    // 押すと書いた文は、いまの状態にかかわらず押す
    assert.equal(await now('「自動更新」をクリック'), '00010');
    // 名前が「無効」のラジオボタンは、それを選ぶ
    assert.equal(await now('「無効」にする'), '00001');
  });
});

test('名前のほうも打ち消しなら、オンかオフか決まらないので、触らずに止める', async () => {
  await withPage(SWITCHES, { agent: { minProbability: 0, actionTimeout: 1000 } }, async (s) => {
    const { text } = await s.act(['「広告の停止」を無効にする']);
    assert.match(text, /✗ 1\..*\n.*「…にチェックを入れる」か「…のチェックを外す」/);
    assert.equal(await s.page!.evaluate(states), '10010');
  });
});
