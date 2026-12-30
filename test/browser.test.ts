// 画面の要約・ロケータの組み立て・キー操作を、小さなHTMLで確かめる（Ollama 不要）

import { test, before, after } from 'node:test';
import { tinySite } from './helpers/tiny-site.ts';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { takeSnapshot } from '../src/snapshot.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocatorCache, buildStrategies, describeStrategy } from '../src/cache.ts';
import { Agent } from '../src/agent.ts';
import { destructiveLabel } from '../src/guard.ts';
import { NO_EFFECT } from '../src/record.ts';
import { LexicalDecider } from '../src/decider.ts';
import type { DecisionRequest, DecisionResult } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';
import type { Step } from '../src/steps.ts';
import { buildOutline, formatOutline } from '../src/outline.ts';
import { addCookies, launch } from '../src/browser.ts';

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

test('入力欄の値とチェックの状態が画面の要約に入る', async () => {
  const page = await pageWith(`<main><h1>カート</h1>
    <table><tr><td>ワイヤレスイヤホン</td><td><input type="number" aria-label="数量" value="2"></td></tr></table>
    <label><input type="radio" name="d" checked> お急ぎ便</label><label><input type="radio" name="d"> 通常便</label>
    <label>パスワード <input type="password" value="secret"></label></main>`);
  const snap = await takeSnapshot(page);
  assert.match(snap.text, /［入力値］.*数量.*=2/);
  assert.match(snap.text, /お急ぎ便: 選択/);
  assert.doesNotMatch(snap.text, /通常便: 選択|secret/);
  await page.close();
});

test('同じ名前のボタンが並ぶ表では、その行にしかない語で絞ったロケータを作る', async () => {
  const page = await pageWith(`<main><table>
    <tr><td><a href="/p/1">ワイヤレスイヤホン</a><br><small>カラー: 白</small></td><td><button>削除</button></td></tr>
    <tr><td><a href="/p/2">撥水トートバッグ</a><br><small>カラー: 白</small></td><td><button>削除</button></td></tr>
  </table></main>`);
  const snap = await takeSnapshot(page);
  const target = snap.candidates.filter((c) => c.name === '削除')[1];
  const s = await buildStrategies(page, target, '撥水トートバッグ');
  assert.equal(describeStrategy(s[0]), "locator('tr').filter({ hasText: '撥水トートバッグ' }).getByRole('button', { name: '削除' })");
  await page.close();
});

test('手順が行を名指ししているときは、名前だけで一意でも行で絞った形を先にする', async () => {
  const page = await pageWith(`<main><table><tr><td>ORD-1000</td><td>2026/12/01</td><td><a href="/o/1000">詳細</a></td></tr></table></main>`);
  const snap = await takeSnapshot(page);
  const link = snap.candidates.find((c) => c.name === '詳細')!;
  const [first] = await buildStrategies(page, link, '注文ORD-1000の詳細');
  assert.equal(first.by, 'roleIn');
  const [plain] = await buildStrategies(page, link, '詳細');
  assert.equal(plain.by, 'role');
  await page.close();
});

test('入力の直後のキー操作は、途中でダイアログが出ても入力欄に届く', async () => {
  const page = await pageWith(`<main>
    <form onsubmit="event.preventDefault(); document.querySelector('#out').textContent = '送信: ' + this.q.value">
      <input type="search" name="q" aria-label="サイト内検索"><button>検索</button></form>
    <p id="out"></p></main>
    <div id="dlg" role="dialog" aria-modal="true" aria-label="お知らせ" hidden><p>お知らせです</p><button id="ok" onclick="this.parentElement.hidden = true">閉じる</button></div>
    <script>
      // 入力が終わったころにダイアログが出て、フォーカスを奪う
      document.querySelector('input').addEventListener('input', () => setTimeout(() => {
        const d = document.querySelector('#dlg'); d.hidden = false; document.querySelector('#ok').focus();
      }, 50), { once: true });
    </script>`);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  const fill = await agent.run(parseStep('サイト内検索に「マグ」と入力'), 'サイト内検索に「マグ」と入力', 0);
  assert.equal(fill.status, 'passed', fill.error);
  await page.waitForTimeout(150);
  const press = await agent.run(parseStep('Enterキーを押す'), 'Enterキーを押す', 1);
  assert.equal(press.status, 'passed', press.error);
  assert.equal(await page.textContent('#out'), '送信: マグ');
  await page.close();
});

test('ボタンやリンクとして書かれていない、クリックできる要素も候補に入る', async () => {
  const page = await pageWith(`<style>.btn{cursor:pointer}</style><main>
    <div class="card"><p>Blue Top</p><a class="btn add-to-cart" data-product-id="1"><i class="fa fa-shopping-cart"></i>Add to cart</a></div>
    <table><tr><td>Alden</td><td><span class="btn" title="Delete" id="delete-record-2"><svg></svg></span></td></tr></table>
    <div style="cursor:pointer;width:100%;height:2000px">広すぎる領域</div></main>`);
  const snap = await takeSnapshot(page);
  const names = snap.candidates.map((c) => c.name);
  assert.ok(names.includes('Add to cart'));
  assert.ok(names.includes('Delete'));
  assert.ok(!names.includes('広すぎる領域'));
  // 中のアイコン（i）は外側の要素と重ねて数えない
  assert.equal(snap.candidates.filter((c) => c.name === 'Add to cart').length, 1);
  await page.close();
});

test('名前のないアイコンボタンは、アイコンの種類を手がかりに持つ', async () => {
  const page = await pageWith(`<main><div class="row">Amelia Brown
    <button type="button"><i class="oxd-icon bi-trash"></i></button>
    <button type="button"><i class="oxd-icon bi-pencil-fill"></i></button>
    <button type="button"><svg data-icon="eye" class="svg-inline--fa fa-eye"></svg></button>
    <a href="/pim"><svg class="oxd-icon oxd-main-menu-item--icon"></svg><span>PIM</span></a></div></main>`);
  const snap = await takeSnapshot(page);
  const hints = snap.candidates.map((c) => (c.hints ?? []).join(' '));
  assert.deepEqual(hints.slice(0, 3), ['trash-icon', 'pencil-icon', 'eye-icon']);
  // アイコン用の書き方でないクラス名（main-menu-item）からは読まない
  assert.equal(hints[3], '');
  await page.close();
});

test('ゴミ箱の画像だけのボタンは、ファイル名の書き方や alt が違っても、消す操作だと分かる', async () => {
  const src = (file: string, alt = '') => `<button><img src="${file}" alt="${alt}" width="16" height="16"></button>`;
  const read = async (forms: string[]) => {
    const page = await pageWith(`<main>${forms.map((f) => `<p>${f}</p>`).join('')}</main>`);
    const found = (await takeSnapshot(page)).candidates;
    await page.close();
    assert.equal(found.length, forms.length);
    return forms.filter((_, i) => destructiveLabel(found[i].name, found[i].hints, found[i].shown) !== undefined);
  };
  const trash = [
    ...['trash.png', 'btn_delete.3f2a.png', 'deleteBtn.png', 'btnDelete.png', 'trashcan.png', 'ico-trash@2x.png', 'del.png', 'bin.svg', 'garbage.png', '%E5%89%8A%E9%99%A4.png', '/_next/image?url=%2Fimg%2Ftrash.png&w=32&q=75'].map((f) => src(f)),
    ...['icon', 'アイコン', '画像', 'image'].map((alt) => src('/img/trash.png', alt)),
    '<input type="image" src="/img/a1.png" alt="削除">', '<input type="image" src="/img/trash.png" alt="" width="16" height="16">',
  ];
  assert.deepEqual(await read(trash), trash);
  assert.deepEqual(await read(['/trash/edit.png', 'binoculars.png', 'delivery.png', 'model.png', 'cabin.png', '/img?file=edit.png&next=trash'].map((f) => src(f))), []);
});

test('クリックで新しいタブが開いたら、以降の手順はそのタブで行う', async () => {
  const context = await browser.newContext();
  await context.route('https://jev.test/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = path === '/reserve'
      ? '<title>予約</title><main><h1>宿泊予約</h1><label>氏名 <input id="name"></label></main>'
      : '<title>プラン</title><main><h1>プラン一覧</h1><a href="/reserve" target="_blank">このプランで予約</a></main>';
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="ja">${body}</html>` });
  });
  const page = await context.newPage();
  await page.goto('https://jev.test/plans');
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  const click = await agent.run(parseStep('「このプランで予約」をクリック'), 'このプランで予約', 0);
  assert.equal(click.status, 'passed', click.error);
  assert.equal(click.openedTab, true);
  assert.match(agent.page.url(), /\/reserve$/);
  const fill = await agent.run(parseStep('氏名に「山田太郎」と入力'), '氏名に「山田太郎」と入力', 1);
  assert.equal(fill.status, 'passed', fill.error);
  assert.equal(await agent.page.inputValue('#name'), '山田太郎');
  await context.close();
});

test('for 属性で結び付いていないラベルも入力欄の名前にする', async () => {
  const page = await pageWith(`<main><form>
    <div class="group"><div><label>Employee Id</label></div><div><input class="oxd-input"></div></div>
    <div class="group"><div><label>Username</label></div><div><input class="oxd-input"></div></div>
    <div class="pair"><label>From</label><input class="a"><label>To</label><input class="b"></div></form></main>`);
  const snap = await takeSnapshot(page);
  const names = snap.candidates.map((c) => c.name);
  assert.deepEqual(names.slice(0, 2), ['Employee Id', 'Username']);
  // 1つの枠に入力欄が2つあると、どのラベルがどの欄のものか決められないので使わない
  assert.deepEqual(names.slice(2), ['', '']);
  await page.close();
});

test('リンクの中に同じ名前のボタンが入れ子になっていたら、外側だけを候補にする', async () => {
  const page = await pageWith(`<main>
    <a href="/test_cases"><button>Test Cases</button></a>
    <a href="/product/1">Combination Pliers $14.15 <button>Compare</button></a></main>`);
  const snap = await takeSnapshot(page);
  assert.deepEqual(snap.candidates.map((c) => `${c.role}:${c.name}`), ['link:Test Cases', 'link:Combination Pliers $14.15 Compare', 'button:Compare']);
  await page.close();
});

test('周辺の文字が価格だけなら、商品名まで含む外側をたどる。長めの識別子もヒントにする', async () => {
  const page = await pageWith(`<main><div class="inventory_item">
      <div class="inventory_item_description"><a href="#4"><div class="inventory_item_name">Sauce Labs Bike Light</div></a>
        <div class="inventory_item_desc">A red light isn't the desired state in testing.</div></div>
      <div class="pricebar"><div class="inventory_item_price">$9.99</div>
        <button id="add-to-cart-sauce-labs-bike-light">Add to cart</button></div></div></main>`);
  const snap = await takeSnapshot(page);
  const btn = snap.candidates.find((c) => c.name === 'Add to cart')!;
  assert.match(btn.context, /Sauce Labs Bike Light/);
  assert.ok(btn.hints?.includes('add-to-cart-sauce-labs-bike-light'));
  await page.close();
});

test('アイコンの字形が名前に混ざるリンクや、同じ属性のリンクが2つある要素にもロケータを作る', async () => {
  const page = await pageWith(`<style>.fa-cart::before{content:"\\f07a"}</style><main>
    <header><a href="/view_cart"><i class="fa fa-cart"></i> Cart</a></header>
    <div class="card"><p>Soft Stretch Jeans</p><a data-product-id="33" class="add-to-cart">Add to cart</a>
      <div class="overlay"><a data-product-id="33" class="add-to-cart">Add to cart</a></div></div>
    <a class="card" data-test="product-01ABC" href="/product/01ABC">Claw Hammer $11.48</a></main>`);
  const snap = await takeSnapshot(page);
  const ids = (name: string) => snap.candidates.filter((c) => c.name === name);
  const cart = await buildStrategies(page, ids('Cart')[0], 'カート');
  assert.deepEqual(cart.map(describeStrategy), [`getByRole('link', { name: /^[^\\p{L}\\p{N}]*Cart[^\\p{L}\\p{N}]*$/u })`, `locator('a[href="/view_cart"]')`]);
  const add = ids('Add to cart');
  if (add.length) {
    const s = await buildStrategies(page, add[0], 'Soft Stretch Jeans');
    assert.ok(s.some((x) => x.by === 'css' && x.selector === 'a[data-product-id="33"]' && x.nth === 0), JSON.stringify(s));
  }
  const card = await buildStrategies(page, snap.candidates.find((c) => c.name.startsWith('Claw'))!, 'Claw Hammer');
  assert.ok(card.map(describeStrategy).includes(`locator('[data-test="product-01ABC"]')`), JSON.stringify(card));
  await page.close();
});

test('<input type="button"> と type="submit" は、書いてある文字（value）で指す', async () => {
  const page = await pageWith('<main><form><input type="button" value="下書きにする"><input type="submit" value="送る"></form></main>');
  for (const c of (await takeSnapshot(page)).candidates) assert.equal((await buildStrategies(page, c)).map(describeStrategy)[0], `getByRole('button', { name: '${c.name}' })`);
  await page.close();
});

test('ラベルが結び付いていない入力欄は、区画の文字と役割で指す', async () => {
  const page = await pageWith(`<main><form>
    <div class="oxd-input-group"><label>Username</label><div><input class="oxd-input"></div></div>
    <div class="oxd-input-group"><label>Employee Name</label><div><input class="oxd-input" placeholder="Type for hints..."></div></div></form></main>`);
  const snap = await takeSnapshot(page);
  const user = snap.candidates.find((c) => c.name === 'Username')!;
  const s = await buildStrategies(page, user, 'ユーザー名');
  assert.ok(s.map(describeStrategy).includes(`locator('div.oxd-input-group').filter({ hasText: 'Username' }).getByRole('textbox')`), JSON.stringify(s));
  await page.close();
});

test('文字の検証は、記号の位置が違う金額・数値・日付・番号を同じとみなさない', async () => {
  const page = await pageWith(`<main><p>合計 ¥12,800（税込）</p><p>重さ 15kg</p><p>2026-12-17 に発送</p><p>注文番号 A-1234</p></main>`);
  const agent = new Agent(page, { decider: new LexicalDecider(), expectTimeout: 100 });
  const check = async (text: string) => (await agent.run(parseStep(text), text, 0)).status;
  for (const wrong of ['¥1,280', '1.5kg', '2026-1-21', 'A1-234']) assert.equal(await check(`「${wrong}」と表示されている`), 'failed', wrong);
  assert.equal(await check('「¥1,280」が表示されていない'), 'passed');
  // 空白の有無、全角と半角、大文字と小文字の違いは同じとみなす
  for (const right of ['¥12,800', '合計¥12,800（税込）', '合計 ¥１２,８００', 'a-1234', '2026-12-17 に発送']) assert.equal(await check(`「${right}」と表示されている`), 'passed', right);
  await page.close();
});

test('文字の検証が記号の違いだけで外れたときは、そう伝える', async () => {
  const page = await pageWith(`<main><p>合計 ¥1,280</p></main>`);
  const agent = new Agent(page, { decider: new LexicalDecider(), expectTimeout: 100 });
  const r = await agent.run(parseStep('「¥1280」と表示されている'), '', 0);
  assert.equal(r.status, 'failed');
  assert.match(r.error ?? '', /記号/);
  await page.close();
});

test('「…」と表示されるまで待つ は、文字が出るまで待ち、出たらすぐ通る', async () => {
  const page = await pageWith(`<main><p id="s">担当の確認待ち</p></main>`);
  const agent = new Agent(page, { decider: new LexicalDecider(), expectTimeout: 100 });
  // いまの確かめは、決めた時間（ここでは0.1秒）で失敗する
  assert.equal((await agent.run(parseStep('「支払記録」と表示されている'), '', 0)).status, 'failed');
  // 文字が変わるのは、ここから0.4秒後（上の確かめが終わってから始めるので、機械が遅くても順番が入れ替わらない）
  await page.evaluate(() => {
    setTimeout(() => {
      const el = document.getElementById('s');
      if (el) el.textContent = '支払記録';
    }, 400);
  });
  const r = await agent.run(parseStep('「支払記録」と表示されるまで20秒待つ'), '', 1);
  assert.equal(r.status, 'passed', r.error);
  assert.ok(r.totalMs >= 200 && r.totalMs < 5000, `出るまで待ち、出たらすぐ進む: ${r.totalMs}`);
  await page.close();
});

test('「…」が消えるまで待つ は、画面が自分を読み込み直しているあいだは通らず、文字が本当に消えてから通る', async () => {
  const site = await tinySite();
  const page = await browser.newPage();
  try {
    await page.goto(`${site.url}/poll?k=a`);
    const agent = new Agent(page, { decider: new LexicalDecider(), expectTimeout: 100 });
    const r = await agent.run(parseStep('「処理中」が消えるまで20秒待つ'), '', 0);
    assert.equal(r.status, 'passed', r.error);
    assert.match(await page.innerText('body'), /完了/, `通ったときの画面は、もう「完了」: ${r.totalMs}ミリ秒`);
  } finally {
    await page.close();
    await site.close();
  }
});

test('閉じた画面では、文字の確かめも待つ手順も通さず、画面が閉じていると、すぐに伝える', async () => {
  const page = await pageWith(`<main><p>結果</p></main>`);
  const agent = new Agent(page, { decider: new LexicalDecider(), expectTimeout: 100 });
  await page.close();
  for (const text of ['「処理中」が消えるまで5秒待つ', '「処理中」が表示されていない', '「結果」と表示されるまで5秒待つ']) {
    const r = await agent.run(parseStep(text), '', 0);
    assert.equal(r.status, 'failed', text);
    assert.match(r.error ?? '', /画面が閉じている/, text);
    assert.ok(r.totalMs < 2000, `${text}: ${r.totalMs}`);
  }
});

test('待つ手順は、時間内に文字が出なければ、待った時間を添えて失敗する', async () => {
  const page = await pageWith(`<main><p>担当の確認待ち</p></main>`);
  const agent = new Agent(page, { decider: new LexicalDecider() });
  const r = await agent.run(parseStep('「支払記録」と表示されるまで0.3秒待つ'), '', 0);
  assert.equal(r.status, 'failed');
  assert.equal(r.failure, 'text-missing');
  assert.match(r.error ?? '', /「支払記録」が画面に見つからない（0\.3秒待った）/);
  assert.ok(r.totalMs < 2500, `いつもの3秒ではなく、書いた時間で止まる: ${r.totalMs}`);
  await page.close();
});

test('「…」が消えるまで待つ は、消えたら通り、初めからなければすぐ通り、消えなければ待った時間を添えて失敗する', async () => {
  const page = await pageWith(`<main><p id="s">処理中</p><p>結果</p></main><script>setTimeout(() => document.getElementById('s').remove(), 400)</script>`);
  const agent = new Agent(page, { decider: new LexicalDecider(), expectTimeout: 100 });
  assert.equal((await agent.run(parseStep('「処理中」が消えるまで20秒待つ'), '', 0)).status, 'passed');
  const none = await agent.run(parseStep('「どこにもない文字」が消えるまで20秒待つ'), '', 1);
  assert.equal(none.status, 'passed');
  assert.ok(none.totalMs < 2000, `${none.totalMs}`);
  const r = await agent.run(parseStep('「結果」が消えるまで0.3秒待つ'), '', 2);
  assert.equal(r.failure, 'text-present');
  assert.match(r.error ?? '', /「結果」が表示されている（0\.3秒待っても消えない）/);
  await page.close();
});

test('ポップアップを閉じたボタンは覚えておき、同じポップアップにはモデルを呼ばない', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-dialog-'));
  const cache = new LocatorCache(join(dir, 'cache.json'));
  let asked = 0;
  class Counting extends LexicalDecider {
    override async decide(req: DecisionRequest): Promise<DecisionResult> {
      if (Object.values(req.questions).some((q) => q.instructions.includes('ダイアログを閉じる'))) asked++;
      return super.decide(req);
    }
  }
  const html = `<main><button onclick="document.querySelector('#out').textContent = '送信した'">送信</button><p id="out"></p></main>
    <div role="dialog" aria-modal="true" aria-labelledby="t" style="position:fixed;inset:0;background:rgba(0,0,0,.4)">
      <h2 id="t">Cookieの利用について</h2><button onclick="this.parentElement.remove()">すべて同意する</button><button>設定を変える</button></div>`;
  for (const n of [1, 2]) {
    const page = await pageWith(html);
    const agent = new Agent(page, { decider: new Counting(), minProbability: 0, cache });
    const r = await agent.run(parseStep('送信ボタンを押す'), '送信ボタンを押す', 0);
    assert.equal(r.status, 'passed', r.error);
    assert.equal(await page.textContent('#out'), '送信した', `${n}回目`);
    assert.equal(r.dismissed?.length, 1, `${n}回目`);
    await page.close();
  }
  assert.equal(asked, 1);
  rmSync(dir, { recursive: true, force: true });
});

test('画面の一覧に、要素ごとのシナリオの書き方の例を付ける', async () => {
  const page = await pageWith(`<header><nav><a href="/login">ログイン</a></nav></header>
    <main><h1>おすすめ</h1><section><h2>おすすめ商品</h2>
      <div class="card"><p>ワイヤレスイヤホン ¥12,800</p><button>カートに入れる</button></div>
      <div class="card"><p>撥水トートバッグ ¥4,950</p><button>カートに入れる</button></div></section>
      <form><label>メールアドレス <input type="email"></label>
        <label>都道府県 <select><option value="">選択してください</option><option>北海道</option><option>東京都</option></select></label>
        <label><input type="checkbox" checked> メールマガジンを受け取る</label>
        <label><input type="radio" name="d"> お急ぎ便</label></form>
      <table><tr><td>ワイヤレスイヤホン</td><td><label>数量 <input type="number" value="1"></label></td></tr>
        <tr><td>撥水トートバッグ</td><td><label>数量 <input type="number" value="1"></label></td></tr></table></main>`);
  const o = buildOutline(await takeSnapshot(page));
  const ex = o.items.map((i) => i.example);
  for (const want of [
    '「ログイン」をクリック',
    'ワイヤレスイヤホンの「カートに入れる」をクリック',
    '撥水トートバッグの「カートに入れる」をクリック',
    'メールアドレスに「…」と入力',
    '都道府県で「北海道」を選択',
    'メールマガジンを受け取るのチェックを外す',
    '「お急ぎ便」を選ぶ',
    // 同じ名前の入力欄も、行の商品名で見分ける
    'ワイヤレスイヤホンの数量に「…」と入力',
    '撥水トートバッグの数量に「…」と入力',
  ]) assert.ok(ex.includes(want), `${want} がない: ${JSON.stringify(ex)}`);
  assert.equal(o.items.find((i) => i.name === 'ログイン')?.region, 'ヘッダー');
  // 文の一覧では、区画ごとにまとめて書き方の例を並べる
  assert.match(formatOutline(o), /ヘッダー[\s\S]*「ログイン」をクリック[\s\S]*メイン[\s\S]*メールアドレスに「…」と入力/);
  await page.close();
});

test('クリックと解釈した手順が選択欄やファイル選択に当たったら、通しても警告を残す', async () => {
  const page = await pageWith(`<main><label>並び順 <select><option>おすすめ順</option><option>安い順</option></select></label>
    <label>写真 <input type="file"></label></main>`);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  const sort = await agent.run(parseStep('並び順をクリック'), '並び順をクリック', 0);
  assert.equal(sort.status, 'passed', sort.error);
  // クリックしただけでは画面も変わらないので、効いていない可能性の注意も並ぶ
  assert.deepEqual(sort.warnings?.slice(1), [NO_EFFECT]);
  assert.match(sort.warnings?.[0] ?? '', /選択欄/);
  const file = await agent.run(parseStep('写真をクリック'), '写真をクリック', 1);
  assert.deepEqual(file.warnings?.slice(1), [NO_EFFECT]);
  assert.match(file.warnings?.[0] ?? '', /ファイル選択/);
  await page.close();
});

test('書き方の例で、助詞から始まる周辺の語は見分けに使わず、区画の名前で見分ける', async () => {
  const page = await pageWith(`<main><form><label><input type="checkbox"> <span><a href="/terms">利用規約</a>に同意する</span></label></form></main>
    <footer><nav><a href="/terms">利用規約</a></nav></footer>`);
  const ex = buildOutline(await takeSnapshot(page)).items.map((i) => i.example);
  assert.ok(ex.includes('メインの「利用規約」をクリック'), JSON.stringify(ex));
  assert.ok(ex.includes('フッターの「利用規約」をクリック'), JSON.stringify(ex));
  await page.close();
});

/** 答えに「2段目が答えなかった」の注意を付ける意思決定モデル */
class Noted extends LexicalDecider {
  /** モデルの代わり。画面の記述の判定もする */
  override readonly judges = true;
  override async decide(req: DecisionRequest): Promise<DecisionResult> {
    return { ...(await super.decide(req)), notes: ['2段目のモデル（d3:4b）が答えなかったので、1段目の答えで進めた'] };
  }
}

test('1段目の答えで進めた手順と検証には、警告が付く', async () => {
  const page = await pageWith(`<main><button onclick="document.title='保存した'">保存</button><button>取消</button></main>`);
  const agent = new Agent(page, { decider: new Noted(), minProbability: 0, useCache: false, noulThreshold: 0 });
  const rec = await agent.run(parseStep('保存をクリック'), '保存をクリック', 0);
  assert.equal(rec.status, 'passed');
  assert.deepEqual(rec.warnings, ['2段目のモデル（d3:4b）が答えなかったので、1段目の答えで進めた']);
  const [v] = await agent.runExpectations([{ step: parseStep('確認: 保存のボタンがある') as Extract<Step, { kind: 'expect' }>, index: 1 }]);
  assert.equal(v.status, 'passed');
  assert.deepEqual(v.warnings, ['2段目のモデル（d3:4b）が答えなかったので、1段目の答えで進めた']);
  await page.close();
});

test('__Host- と __Secure- で始まる Cookie も、対象のサイトに付けられる（この名前は、Secure の印がないとブラウザが断る）', async () => {
  const browser = await launch();
  try {
    for (const site of ['https://app.example/login', 'http://localhost:3000']) {
      const context = await browser.newContext();
      await addCookies(context, { '__Host-sid': 'a', '__Secure-sid': 'b', sid: 'c' }, site);
      const got = (await context.cookies(site)).map((c) => [c.name, c.value, c.secure, c.domain]);
      const host = new URL(site).hostname;
      assert.deepEqual(got, [['__Host-sid', 'a', true, host], ['__Secure-sid', 'b', true, host], ['sid', 'c', false, host]]);
      await context.close();
    }
  } finally {
    await browser.close();
  }
});

test('__Host- と __Secure- で始まる Cookie を、https でないサイトに付けようとしたら、送られないことを知らせて止める', async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext();
    for (const name of ['__Host-sid', '__Secure-sid']) await assert.rejects(addCookies(context, { [name]: 'himitsu' }, 'http://192.168.0.5:3000/a'), (e: Error) => e.message.includes(`「${name}」は、https でないサイト（http://192.168.0.5:3000）には付けられない`) && !e.message.includes('himitsu'));
    for (const site of ['http://127.0.0.1:3000', 'http://app.localhost', 'http://[::1]:3000']) await addCookies(context, { '__Host-sid': 'a' }, site);
    await addCookies(context, { sid: 'a' }, 'http://192.168.0.5:3000/a');
  } finally {
    await browser.close();
  }
});
