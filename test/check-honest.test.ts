// 確かめを、読み切れていないのに合格にしない。
// - 値の確かめは、値の一部（「Not Active」の「Active」）では通さない
// - 「ない」の確かめは、読んだ所の近くにその文字があって、その欄のものか決められなければ、通さない
// - 人に見えない文字は、あるとは数えない
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { checkText } from '../src/checks.ts';
import type { StepRecord } from '../src/record.ts';
import { parseStep } from '../src/steps.ts';

let browser: Browser;
let page: Page;
before(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
after(async () => { await browser.close(); });

/** 合格なら undefined、通らなければ理由 */
async function why(html: string, text: string): Promise<string | undefined> {
  await page.setContent(`<!doctype html><html lang=ja><meta charset=utf-8><body>${html}</body></html>`);
  const step = parseStep(text);
  assert.equal(step.kind, 'expectText', text);
  const rec = { step, warnings: [] } as unknown as StepRecord;
  const on = { page, expectTimeout: 0, pageTimeout: 3000, hide: (s: string) => s, judge: async () => { throw new Error('モデルに聞いた'); } };
  return checkText(on, step as Extract<typeof step, { kind: 'expectText' }>, rec).then(() => undefined, (e: Error) => e.message);
}
const passes = async (html: string, ...texts: string[]) => { for (const t of texts) assert.equal(await why(html, t), undefined, `${t} ← ${html}`); };
const stops = async (html: string, reason: RegExp, ...texts: string[]) => { for (const t of texts) assert.match((await why(html, t)) ?? '合格', reason, `${t} ← ${html}`); };

/** 項目名と値の、いろいろな作り */
const FORMS: Record<string, (k: string, v: string) => string> = {
  dl: (k, v) => `<dl><dt>${k}</dt><dd>${v}</dd><dt>備考</dt><dd>なし</dd></dl>`,
  table: (k, v) => `<table><tr><th>${k}</th><td>${v}</td></tr><tr><th>備考</th><td>なし</td></tr></table>`,
  div: (k, v) => `<div class=r><div class=k>${k}</div><div class=v>${v}</div></div><div class=r><div class=k>備考</div><div class=v>なし</div></div>`,
  p: (k, v) => `<p><b>${k}:</b> ${v}</p><p><b>備考:</b> なし</p>`,
};

test('値の確かめは、値の一部では通さず、違うとも決めない', async () => {
  for (const [value, part] of [
    ['Not Active', 'Active'], ['↓12%', '12%'], ['≒ 1,280円', '1,280円'], ['Partially Paid', 'Paid'], ['-¥1,280', '¥1,280'], ['△¥500', '¥500'], ['taro@example.com.jp', 'taro@example.com'], ['super-admin', 'admin'], ['山田 太郎', '山田'], ['山田・佐藤', '山田'],
    ['完了（一部エラー）', '完了'], ['（仮）登録済み', '登録済み'], ['9:30 〜 18:00', '9:30'], ['10 個以上', '10'], ['10〜', '10'], ['1,280千円', '1,280'], ['$1,280 <small>K</small>', '$1,280'], ['(1,280)', '1,280'], ['▼ 5%', '5%'], ['✗ 有効', '有効'], ['🚫 公開', '公開'], ['有効？', '有効'],
    // 打ち消し線で消した、前の値
    ['<s style="display:block">¥1,980</s><span>¥1,280</span>', '¥1,980'], ['承認 取り消し', '承認'],
    // 値が、いくつかの要素に分かれている
    ['<span>山田</span> <span>太郎</span>', '山田'], ['<span style="display:inline-block">完了</span><small>（一部エラー）</small>', '完了'], ['<b>完了</b> 差し戻しあり', '完了'],
  ]) for (const [name, form] of Object.entries(FORMS)) {
    await stops(form('状態', value), /「状態」の欄の値は「.*」で、「.*」は、その一部/, `「状態」が「${part}」になっている`, `「状態」が「${part}」になっていない`);
    assert.ok(name);
  }
  await stops('<label>氏名 <input value="山田 太郎"></label>', /その一部/, '「氏名」が「山田」になっている', '「氏名」が「山田」になっていない');
});

test('値のまわりに、単位・通貨・税の注記・ボタン・印があるだけなら、値の全体とみなす', async () => {
  for (const [value, whole] of [
    ['有効', '有効'], ['山田 太郎', '山田 太郎'], ['山田 太郎', '山田太郎'], ['¥1,980', '1,980'], ['1,980円（税込）', '1,980円'], ['JPY 1,980', '1,980'], ['5 点', '5'], ['12,400<small>円</small>', '12,400円'], ['<b>3</b><i>件</i>', '3件'], ['税込 ¥12,800', '¥12,800'], ['¥12,800（うち消費税 ¥1,163）', '¥12,800'],
    ['<span class="material-icons">check_circle</span> 有効', '有効'], ['<span style="display:inline-block;width:24px">山</span> 山田 太郎', '山田 太郎'], ['山田 太郎 <a href=#>プロフィールを見る</a>', '山田 太郎'],
    // 同じ行にある、いまは見えない文字
    ['完了 <span style="visibility:hidden">12/20 に更新</span>', '完了'], ['完了 <span style="opacity:0">コピーしました</span>', '完了'], ['完了 <span>任意</span>', '完了'], ['✓ 完了', '完了'], ['[完了]', '完了'], ['- 完了', '完了'],
    ['完了 <button>変更</button>', '完了'], ['完了 <a href=#>変更</a>', '完了'], ['<span class=dot>●</span> 完了 ▼', '完了'], ['<span>3</span> <span>件</span>', '3'],
    // 補足が、下の行に書いてある
    ['<span style="display:block">完了</span><span style="display:block">12/20 に更新</span>', '完了'], ['完了<br><small>12/20 に更新</small>', '完了'],
    // 読み上げのための、見えない文字
    ['<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">いまの状態</span>完了', '完了'],
  ]) for (const form of Object.values(FORMS)) {
    await passes(form('状態', value), `「状態」が「${whole}」になっている`);
    await stops(form('状態', value), /なっている/, `「状態」が「${whole}」になっていない`);
    await passes(form('状態', value), '「状態」が「保留」になっていない');
  }
});

test('見出しの付いた区画の値は、値の入った段落だけと比べる', async () => {
  // 横に並んだ別の段落は、同じ値ではない
  await passes('<h1>確認</h1><h2>注文</h2><div style="display:flex;gap:20px"><p>完了</p><p>山田 太郎</p></div><h2>配送</h2><p>未定</p>', '「注文」が「完了」になっている');
});

test('値の空いた項目で、となりの項目の値を読まない', async () => {
  // Element Plus の詳細の表。名前と値が、1つのセルに入っている
  const cell = (k: string, v: string) => `<td class=c><span class=l>${k}</span><span class=v>${v}</span></td>`;
  const html = `<h1>注文</h1><table><tr>${cell('受注日', '2026/12/28')}${cell('完了日', '')}${cell('担当', '山田')}</tr></table>`;
  for (const t of ['「完了日」の欄に「2026/12/28」と表示されている', '「完了日」が「2026/12/28」になっている', '「完了日」の欄に「山田」と表示されている']) assert.notEqual(await why(html, t), undefined, t);
  // 名前と値の class が分けてあれば、となりの項目と分かる
  await passes(html, '「完了日」が「2026/12/28」になっていない', '「受注日」が「2026/12/28」になっている', '「担当」が「山田」になっている');
});

test('値が2つの要素に分かれているのかもしれなければ、2つ目を、ないとは言わない', async () => {
  const cell = (tag: string, a: string, b: string) => `<${tag}><span>${a}</span>${b}</${tag}>`;
  // 名前に付いた印や絵は、値の所ではない
  for (const mark of ['<span>必須</span>', '<svg width=8 height=8></svg>']) for (const [tag, wrap] of [['td', (s: string) => `<table><tr>${s}</tr></table>`], ['p', (s: string) => `<div>${s}</div>`]] as const) {
    const html = `<h1>確認</h1>${wrap(`${cell(tag, '状態', mark)}${cell(tag, '2次の承認', '<span>差し戻し</span>')}`)}`;
    await passes(html, '「状態」の欄に「差し戻し」と表示されている');
    await stops(html, /表示されている|なっている|その一部/, '「状態」の欄に「差し戻し」が表示されていない', '「状態」が「差し戻し」になっていない');
  }
  // 空の要素は、空いた値のことも、絵のこともある
  const html = `<h1>確認</h1><ul><li>${cell('p', '支払', '<i></i>')}${cell('p', 'カード', '<em>認証エラー</em>')}</li></ul>`;
  await stops(html, /すぐ近くに「認証エラー」があ/, '「支払」の欄に「認証エラー」が表示されていない', '「支払」の欄に「認証エラー」と表示されている');
});

test('並んだもののうち、どれを選んでいるかの印が読めなければ、選んでいるとも、いないとも決めない', async () => {
  const seg = (on: string) => `<div class=f><span>表示単位</span><div class=seg><button>日</button><button ${on}>週</button><button>月</button></div></div>`;
  await stops(seg('class=act'), /「日 週 月」で、「.」は、その一部/, '「表示単位」が「日」になっている', '「表示単位」が「週」になっている', '「表示単位」が「週」になっていない');
  for (const on of ['aria-pressed=true', 'aria-current=true']) await passes(seg(on), '「表示単位」が「週」になっている');
  // 選ぶための並びではないもの: 値のボタンの下の補足、選択欄のボタン、項目名と値の入った箱の並び
  for (const html of ['<dl><dt>状態</dt><dd><button>完了</button><p>12/20 に更新</p></dd></dl>', '<table><tr><th>状態</th><td><button>完了</button><div>12/20 に更新</div></td></tr></table>']) await passes(html, '「状態」が「完了」になっている');
  await passes('<div class=f><span>地域</span><div><button role=combobox>東京</button><button role=combobox>渋谷</button></div></div>', '「地域」の欄に「東京」と表示されている');
  assert.doesNotMatch((await why('<div class=f><span>地域</span><div><button role=combobox>東京</button><button role=combobox>渋谷</button></div></div>', '「地域」が「東京」になっている')) ?? '', /東京 渋谷/);
  for (const html of ['<ul><li><span>地域</span><span>東京</span></li><li><span>部署</span><span>営業</span></li></ul>', '<ul><li><h3>地域</h3><p>東京</p></li><li><h3>部署</h3><p>営業</p></li></ul>']) {
    await passes(html, '「地域」が「東京」になっている');
    await stops(html, /「営業」ではない|「東京」になっている$/, '「地域」が「営業」になっている', '「地域」が「東京」になっていない');
  }
  // 選ぶものの名前に、項目名が入っている
  await stops('<div class=f><span>地域</span><div class=seg><button>地域別</button><button>全国</button></div></div>', /その一部/, '「地域」が「地域別」になっている');
});

test('並んだもののうち、選んである印が、包んだ箱の中のリンクに付いていても読む', async () => {
  const nav = (on: number, mark: string) => `<nav aria-label="並べ方"><ul>${['新着', '人気', '価格'].map((n, i) => `<li><a href="#"${i === on ? ` ${mark}` : ''}>${n}</a></li>`).join('')}</ul></nav>`;
  for (const mark of ['aria-current=page', 'aria-current=true', 'aria-selected=true']) {
    await passes(nav(1, mark), '「並べ方」が「人気」になっている');
    await stops(nav(1, mark), /./, '「並べ方」が「新着」になっている');
  }
  await stops(nav(9, ''), /./, '「並べ方」が「人気」になっている');
  await stops(nav(1, 'aria-current=false'), /./, '「並べ方」が「人気」になっている');
});

test('何千行もある表の列も、時間内に読む', async () => {
  const rows = Array.from({ length: 6000 }, (_, i) => `<tr><td>A-${i}</td><td><span>処理中</span></td></tr>`).join('');
  await passes(`<h1>一覧</h1><table><thead><tr><th>番号</th><th>状態</th></tr></thead><tbody>${rows}</tbody></table>`, '「状態」が「処理中」になっている');
});

const card = (head: string, body: string, tag = 'div') => `<${tag} class=card><div class=head>${head}</div><div class=body>${body}</div></${tag}>`;

test('「ない」の確かめは、見出しの行だけしか読めていなければ、すぐ下の中身にあるものを、ないと言わない', async () => {
  for (const extra of ['<a href=#>すべて見る</a>', '<span>全3件</span>', '<select><option>今月</select>', '<button>更新</button>', '']) for (const h of ['<h3>履歴</h3>', '<div class=title>履歴</div>']) {
    const html = card(`${h}${extra}`, '<ul><li>差し戻し</li></ul>') + card(`${h.replace('履歴', '添付')}${extra}`, '<p>山田</p>');
    for (const t of ['［履歴］に「差し戻し」が表示されていない', '「履歴」の区画に「差し戻し」が表示されていない']) assert.notEqual(await why(html, t), undefined, `${t} ← ${html}`);
    await passes(html, '［履歴］に「却下」が表示されていない');
  }
});

test('「ない」の確かめは、見出しの下の中身が、いくつもの箱に分かれていても、ないと言わない', async () => {
  const steps = '<div class=steps><div class=step>申請</div><div class=step>差し戻し</div></div>';
  for (const head of ['<div class=wrap><div class=title>履歴</div><a href=#>もっと見る</a></div>', '<div class=hc><span>履歴</span><span style="display:block">直近30日</span></div>']) {
    assert.notEqual(await why(card(head, steps), '［履歴］に「差し戻し」が表示されていない'), undefined, head);
    await passes(card(head, steps), '［履歴］に「却下」が表示されていない');
  }
  const kpi = '<div class=card><div class=t><span>返品</span><span>ⓘ</span></div><div class=n><span>0</span><span>件</span></div></div>';
  assert.notEqual(await why(kpi, '「返品」が「0」になっていない'), undefined);
});

test('空白なしで単位の付いた数は、その数だとも、違うとも決めない', async () => {
  for (const v of ['0件', '0<small>件</small>', '0個']) assert.notEqual(await why(`<dl><dt>在庫</dt><dd>${v}</dd></dl>`, '「在庫」が「0」になっていない'), undefined, v);
  await passes('<dl><dt>在庫</dt><dd>10件</dd></dl>', '「在庫」が「0」になっていない');
});

test('「ない」の確かめは、入力欄のそばのエラー文や、選んだ札があれば、ないと言わない', async () => {
  const other = '<div><label for=z>電話</label><input id=z></div>';
  for (const html of [
    '<div><label for=m>メール</label><input id=m><div class=err>入力してください</div></div>', '<label for=m>メール</label><input id=m><span class=err>入力してください</span>',
    '<div><label>メール <input></label><p class=err>入力してください</p></div>', '<div><label for=m>メール</label><div><div><input id=m></div><div class=err>入力してください</div></div></div>',
  ]) {
    await stops(`<h1>登録</h1>${html}${other}`, /ないとは言い切れない/, '「メール」の欄に「入力してください」が表示されていない');
    await passes(`<h1>登録</h1>${html}${other}`, '「電話」の欄に「入力してください」が表示されていない', '「メール」の欄に「電話」が表示されていない');
  }
  const tags = '<div><label for=t>タグ</label><div><span>重要<button>×</button></span><input id=t></div></div>';
  await stops(tags, /ないとは言い切れない.*その欄のものかもしれない.*「「タグ」の欄に「…」と表示されている」と書いて/, '「タグ」の欄に「重要」が表示されていない', '「タグ」が「重要」になっていない');
  await stops(tags, /その区画のものかもしれない.*「「タグ」の区画に「…」と表示されている」と書いて/, '「タグ」の区画に「重要」が表示されていない');
});

test('「ない」の確かめは、区画の中の埋め込みの枠に、その文字があれば、ないと言わない', async () => {
  const frame = (s: string) => `<iframe srcdoc="<p>${s}</p>" width=300 height=80></iframe>`;
  const html = (a: string, b: string) => `<section><h2>履歴</h2>${frame(a)}</section><section><h2>添付</h2>${frame(b)}</section>`;
  await stops(html('差し戻し', '山田'), /ないとは言い切れない/, '［履歴］に「差し戻し」が表示されていない');
  // ほかの区画の枠にあるだけなら、ないと言ってよい
  await passes(html('承認', '差し戻し'), '［履歴］に「差し戻し」が表示されていない');
});

test('「ない」の確かめは、項目名に付いた印を値と読んだら、となりの値を、ないと言わない', async () => {
  for (const [a, b] of [['<span>必須</span><span>氏名</span>', '<span>任意</span><span>会社</span>'], ['<span>1</span><span>氏名</span>', '<span>2</span><span>会社</span>'], ['<span>氏名</span><span>Name</span>', '<span>会社</span><span>Company</span>'], ['<span>氏名</span>', '<span>会社</span>']]) {
    for (const row of [(k: string, v: string) => `<div class=r><div class=k>${k}</div><div class=v>${v}</div></div>`, (k: string, v: string) => `<tr><td>${k}</td><td>${v}</td></tr>`]) {
      const rows = `${row(a, '山田')}${row(b, '青空')}`;
      const html = `<h1>確認</h1>${rows.startsWith('<tr') ? `<table>${rows}</table>` : `<div>${rows}</div>`}`;
      for (const t of ['「氏名」の欄に「山田」が表示されていない', '「氏名」が「山田」になっていない']) assert.notEqual(await why(html, t), undefined, `${t} ← ${html}`);
      // ほかの項目にあるだけの文字は、ないと言ってよい
      await passes(html, '「氏名」の欄に「青空」が表示されていない', '「氏名」の欄に「会社」が表示されていない', '「氏名」が「鈴木」になっていない');
    }
  }
});

test('「ない」の確かめは、見出しの行が th でない表でも、その列にあるものを、ないと言わない', async () => {
  for (const html of [
    '<table><tr><td>番号</td><td>状態</td><td>担当</td></tr><tr><td>A-1</td><td>完了</td><td>森</td></tr><tr><td>A-2</td><td>エラー</td><td>林</td></tr></table>',
    '<div class=t><div class=row><div>番号</div><div>状態</div><div>担当</div></div><div class=row><div>A-1</div><div>完了</div><div>森</div></div><div class=row><div>A-2</div><div>エラー</div><div>林</div></div></div>',
  ]) {
    for (const t of ['「状態」の欄に「エラー」が表示されていない', '「状態」が「エラー」になっていない']) assert.notEqual(await why(html, t), undefined, `${t} ← ${html}`);
    await passes(html, '「状態」の欄に「保留」が表示されていない');
  }
});

test('「ない」の確かめは、離れた所や、ほかの項目に同じ文字があっても、これまでどおり通る', async () => {
  const list = '<ul><li>通信エラー</li></ul>';
  await passes(`<main><h1>一覧</h1><label>状態 <select><option>完了</select></label>${list}</main>`, '「状態」の欄に「エラー」が表示されていない', '「状態」が「エラー」になっていない');
  await passes(`<h1>注文</h1><dl><dt>状態</dt><dd>完了</dd><dt>記録</dt><dd>エラー</dd></dl>${list}`, '「状態」の欄に「エラー」が表示されていない');
  await passes(`<h2>注文</h2><p>完了</p><h2>履歴</h2>${list}`, '「注文」の区画に「エラー」が表示されていない');
  await passes(`<section><h2>注文</h2><p>完了しました</p></section><section><h2>履歴</h2>${list}</section>`, '［注文］に「エラー」が表示されていない');
  // 上の段の見出しから先は、別の区画
  await passes(`<h1>申請</h1><h3>注文</h3><p>完了</p><h2>履歴</h2>${list}`, '「注文」の区画に「エラー」が表示されていない');
  // 名前と長い中身の入った箱は、それで1つの項目
  await passes(`<h1>申請</h1><div class=a><div>概要</div><p>年末の発送が遅れているので、早めに確かめて、担当者から連絡をする</p></div><div class=b>${list}</div>`, '「概要」の欄に「エラー」が表示されていない');
  await passes(`<p>エラー</p><div><b>状態</b><span>完了</span></div>`, '「状態」の欄に「エラー」が表示されていない');
});

const unseen: Record<string, string> = {
  読み上げ用: 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap', 切り抜き: 'clip-path:inset(50%)', '切り抜き（前からの書き方）': 'position:absolute;clip:rect(1px, 1px, 1px, 1px)', 文字の大きさ0: 'font-size:0', 左の外へ字下げ: 'text-indent:-9999px', 透明な文字: 'color:transparent',
  縮めて0: 'transform:scale(0)', 薄さ0のフィルター: 'filter:opacity(0)', 高さ0: 'height:0;overflow:hidden',
};
/** 見えているか、決められないもの。透明な文字は絵に重ねたもののことがあり、枠の中は、画面の部品が動かして見せることがある */
const faint = ['透明な文字', '薄さ0のフィルター'];
test('人に見えない文字は、あるとは数えない', async () => {
  for (const [name, style] of Object.entries(unseen)) for (const html of [`<h1>一覧</h1><div style="${style}">保存しました</div>`, `<h1>一覧</h1><div style="${style}"><p>保存しました</p></div>`]) {
    assert.match((await why(html, '「保存しました」と表示されている')) ?? '合格', /見えていない|見つからない/, name);
    if (faint.includes(name)) await stops(html, /ないとは言い切れない.*見えているか分からない/, '「保存しました」が表示されていない');
    else await passes(html, '「保存しました」が表示されていない');
  }
  // 重ねた canvas が、見えていない
  await stops('<div style="position:relative"><canvas width=300 height=80 style="visibility:hidden"></canvas><div style="position:absolute;left:10px;top:10px;color:transparent">保存しました</div></div>', /見つからない.*見えているか分からない/, '「保存しました」と表示されている');
  // 枠の外に置いて、入ってくるまで見えないもの
  const outside = `<div style="position:relative;overflow:hidden;width:400px;height:200px"><div style="position:absolute;left:100%;width:300px">保存しました</div>一覧</div>`;
  await stops(outside, /見つからない.*見えているか分からない/, '「保存しました」と表示されている');
  await stops(outside, /ないとは言い切れない/, '「保存しました」が表示されていない');
});

test('見える文字は、これまでどおり、あると数える', async () => {
  for (const html of [
    '<div style="height:3000px">上</div><p>保存しました</p>', '<div style="height:100px;overflow:auto"><div style="height:900px">上</div><p>保存しました</p></div>',
    '<div style="width:60px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">変更を受け付けて、保存しました</div>',
    '<div style="background:linear-gradient(red,blue);-webkit-background-clip:text;color:transparent">保存しました</div>', '<div style="color:transparent;text-shadow:0 0 0 #000">保存しました</div>',
    '<svg width=200 height=40><text x=0 y=20>保存しました</text></svg>', '<svg width=200 height=200 viewBox="0 0 2 2"><text x=0 y=1 font-size=.2>保存しました</text></svg>', '<div style="color:transparent;-webkit-text-stroke:1px red">保存しました</div>',
    // 同じ文字を canvas に描いて、透明な文字を重ねるもの（PDF.js、Flutter）
    '<div style="position:relative"><canvas width=300 height=80></canvas><div style="position:absolute;left:10px;top:10px;color:transparent">保存しました</div></div>',
    '<flt-semantics-host style="filter:opacity(0%);color:rgba(0,0,0,0)"><flt-semantics><span>保存しました</span></flt-semantics></flt-semantics-host>',
    // 横に動かせる表の、分けて書いた見出し
    '<div><div style="overflow:hidden;width:200px"><div style="box-sizing:border-box;width:900px;padding-left:700px">保存しました</div></div><div style="overflow:auto;width:200px"><div style="width:900px;height:50px">山田</div></div></div>', '<span style="display:contents">保存しました</span>',
    '<div style="overflow:hidden;height:0"><div style="position:fixed;top:0;left:0">保存しました</div></div>', '<div style="overflow:hidden;width:200px;height:20px;position:static"><div style="position:absolute;top:300px">保存しました</div></div>',
  ]) {
    await passes(html, '「保存しました」と表示されている');
    await stops(html, /表示されている/, '「保存しました」が表示されていない');
  }
});

/** 読み上げのためだけの文字 */
const SR = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)';

test('値の入った欄の横に、見えない文字があっても、欄の値で決める', async () => {
  const fields: [string, string][] = [
    // 読み上げ用のラベル、枠の飾りに入れた幅のない文字、浮かんで出る数の付いたスライダー、絵だけの増減ボタン
    [`<table><thead><tr><th>冊数</th></tr></thead><tbody><tr><td><label for=n style="${SR}">絵本の冊数</label><input id=n value=8></td></tr></tbody></table>`, '冊数'],
    ['<table><tr><th>冊数</th><td><div><input value=8><fieldset style="position:absolute;opacity:0"><legend><span>\u200b</span></legend></fieldset></div></td></tr></table>', '冊数'],
    ['<div><p>冊数</p><div><span role=slider aria-valuenow=8 tabindex=0 style="display:inline-block;width:12px;height:12px"><span style="display:inline-block;transform:scale(0)">8</span></span><input type=range value=8 style="opacity:0"></div></div>', '冊数'],
    ['<div><p>冊数</p><span style="position:relative;display:inline-block;width:200px;height:30px"><span style="position:absolute;width:20px;height:20px;display:flex"><input type=range value=8 style="clip:rect(0 0 0 0);position:absolute;width:100%"><span style="position:absolute;transform:scale(0)"><span>8</span></span></span></span></div>', '冊数'],
    [`<dl><dt>冊数</dt><dd><button><span style="${SR}">1つ減らす</span>−</button><input value=8><button><span style="${SR}">1つ増やす</span>＋</button></dd></dl>`, '冊数'],
  ];
  for (const [html, name] of fields) {
    await passes(html, `「${name}」が「8」になっている`, `「${name}」が「5」になっていない`, `「${name}」の欄に「8」と表示されている`);
    await stops(html, /なっている|表示されている/, `「${name}」が「8」になっていない`, `「${name}」の欄に「8」と表示されていない`);
    await stops(html, /「8」|「.* 8」/, `「${name}」が「5」になっている`);
  }
  // 区画の中の、読み上げ用のラベルの付いた欄
  const search = `<form aria-label="蔵書の検索"><label for=q style="${SR}">書名</label><input id=q value="山の図鑑"></form>`;
  await passes(search, '「蔵書の検索」の区画に「山の図鑑」と表示されている');
  await stops(search, /表示されている/, '「蔵書の検索」の区画に「山の図鑑」と表示されていない');
});

test('いくつも選べる欄は、選んであるものの1つずつが、値になる', async () => {
  const marks: Record<string, (name: string, on: boolean) => string> = {
    label: (n, on) => `<label><input type=checkbox${on ? ' checked' : ''}>${n}</label>`,
    pressed: (n, on) => `<button aria-pressed=${on}>${n}</button>`,
    option: (n, on) => `<span role=option aria-selected=${on}>${n}</span>`,
    radio: (n, on) => `<span role=radio aria-checked=${on}>${n}</span>`,
  };
  for (const mark of Object.values(marks)) for (const form of Object.values(FORMS)) {
    const html = form('届ける曜日', `${mark('月曜', true)} ${mark('水曜', true)} ${mark('金曜', false)}`);
    await passes(html, '「届ける曜日」が「月曜」になっている', '「届ける曜日」が「水曜」になっている', '「届ける曜日」が「金曜」になっていない');
    await stops(html, /なっている|ではない/, '「届ける曜日」が「月曜」になっていない', '「届ける曜日」が「金曜」になっている');
    // 選んであるものの、名前の一部
    if (mark === marks.label) await stops(form('届ける曜日', `${mark('月曜 午前', true)} ${mark('水曜 午後', true)}`), /その一部/, '「届ける曜日」が「月曜」になっている', '「届ける曜日」が「月曜」になっていない');
  }
});

test('名前が画面に見えていない欄は、見えている項目がないときだけ、読み上げ用の名前で探す', async () => {
  const filter = (shown: string) => `<select aria-label="発送"><option>すべて<option>未発送</select>${shown}`;
  await passes(filter(''), '「発送」が「すべて」になっている', '「発送」が「未発送」になっていない');
  for (const form of Object.values(FORMS)) {
    await passes(filter(form('発送', '未発送')), '「発送」が「未発送」になっている');
    await stops(filter(form('発送', '未発送')), /ではない/, '「発送」が「すべて」になっている');
  }
  // チェックの付いた箱は、値の欄ではない
  await stops('<input type=checkbox aria-label="夜間の配達" checked>', /モデルに聞いた/, '「夜間の配達」が「希望する」になっている');
});

test('打ち消し線で消した値と、区画の名前は、そうと分かる文で止まる', async () => {
  for (const form of Object.values(FORMS)) await stops(form('入場料', '<del>1,500円</del>'), /打ち消し線で消してあるので、いまの値とは言えない/, '「入場料」が「1,500円」になっている');
});

test('読み上げのためだけに書いた値は、その値だとも、違うとも決めない', async () => {
  for (const form of Object.values(FORMS)) await stops(form('駐車場', `<i>✓</i><span style="${SR}">あり</span>`), /人に見えているか分からない/, '「駐車場」が「あり」になっている', '「駐車場」が「あり」になっていない');
});

test('値の途中に単位が分けて書いてあっても、全体を書けば通る。印や、操作のリンクは、値に数えない', async () => {
  for (const [value, whole, part] of [
    ['<b>4</b><span>泊</span><b>5</b><span>日</span>', '4泊5日', '4泊'], ['<b>2</b><span>時間</span><b>15</b><span>分</span>', '2時間15分', '15分'], ['<b>640</b><span>円</span><span>/月</span>', '640円/月', undefined], ['<b>720</b><span>円</span><span>〜</span>', '720円〜', '720円'],
    ['非課税 ⓘ', '非課税', undefined], ['非課税 ℹ️', '非課税', undefined], ['受付済み <a href=#>控えを発行</a>', '受付済み', undefined], ['長野 <a href=#>店舗を変える</a>', '長野', undefined], ['出荷済み <a href=#>追跡する</a>', '出荷済み', undefined], ['有効 <a href=#>再発行</a>', '有効', undefined],
  ] as const) for (const form of Object.values(FORMS)) {
    await passes(form('内容', value), `「内容」が「${whole}」になっている`);
    if (part) await stops(form('内容', value), /その一部|ではない/, `「内容」が「${part}」になっている`);
  }
  // 横のリンクが、値の続きのことがある
  for (const form of Object.values(FORMS)) await stops(form('内容', '完了（<a href=#>2件失敗</a>）'), /その一部/, '「内容」が「完了」になっている');
});

test('昔の書き方で隠した文字は、その書き方が効いている所でだけ、見えないとみなす', async () => {
  await stops('<p style="position:static;clip:rect(0 0 0 0)">受付を終えました</p>', /表示されている/, '「受付を終えました」が表示されていない');
  await passes('<p style="position:absolute;clip:rect(0 0 0 0)">受付を終えました</p>', '「受付を終えました」が表示されていない');
});

test('止まったときの書き方の案内は、書いた向きを変えない。通らない書き方を勧めない', async () => {
  const part = '<dl><dt>審査</dt><dd>完了（一部を除く）</dd></dl>';
  assert.match(String(await why(part, '「審査」が「完了」になっている')), /「「審査」の欄に「完了」と表示されている」と書く/);
  const not = String(await why(part, '「審査」が「完了」になっていない'));
  assert.match(not, /「「審査」が「完了[（(]一部を除く[）)]」になっている」と書く/);
  assert.doesNotMatch(not, /「「審査」の欄に「完了」と表示されている」/);
  const near = '<h3>審査</h3><p><span class=n>必須</span></p><p>差し戻し</p>';
  const said = String(await why(near, '「審査」の欄に「差し戻し」と表示されていない'));
  assert.doesNotMatch(said, /「「差し戻し」が表示されていない」と書く/);
});

test('見えない入力欄に入った中身の値、消した前の値、横の操作のリンクは、値に数えない', async () => {
  // 作り込んだ選択欄が、送るための値を、透明な入力欄に持っている
  const html = `<table><tr><th>便の種類</th><td><div style="position:relative;width:200px;line-height:23px"><div role=combobox tabindex=0>常温</div><input value=7 aria-hidden=true tabindex=-1 style="position:absolute;opacity:0;bottom:0;left:0;width:100%;pointer-events:none"></div></td></tr></table>`;
  await passes(html, '「便の種類」が「常温」になっている', '「便の種類」が「冷凍」になっていない');
  for (const form of Object.values(FORMS)) {
    for (const old of ['<del>2,400円</del>', '<s>2,400円</s>', '<span style="text-decoration:line-through">2,400円</span>']) {
      await passes(form('料金', `${old} 1,900円`), '「料金」が「1,900円」になっている');
      await stops(form('料金', `${old} 1,900円`), /./, '「料金」が「2,400円」になっている');
    }
    for (const link of ['休止する', '取りやめる', '利用明細書', '履歴', 'お問い合わせ', '一覧へ', 'Manage', 'Find out more']) await passes(form('会員の種類', `ゴールド <a href="#">${link}</a>`), '「会員の種類」が「ゴールド」になっている');
    // 値の続きかもしれないリンク
    await passes(form('料金', '<del>2,400円</del> → 1,900円'), '「料金」が「1,900円」になっている');
    await passes(form('料金', '<del>2,400円</del> <em>20%OFF</em> 1,900円'), '「料金」が「1,900円」になっている');
    for (const [value, part] of [['配達中（<a href="#">持ち戻り</a>）', '配達中'], ['配達中 <a href="#">1個は未発送</a>', '配達中'], ['<a href="#">港区</a> <a href="#">芝公園</a>', '港区']]) await stops(form('今の場所', value), /その一部/, `「今の場所」が「${part}」になっている`);
  }
});

test('値の「ない」の確かめは、離れた所・ボタン・説明・別の区画に同じ言葉があっても、読んだ値で決める', async () => {
  const field = (v: string) => `<dl><dt>手続き</dt><dd>${v}</dd></dl>`;
  for (const more of ['<button>受理済みにする</button>', '<p>受理済みになると、変えられません。</p>', '<p><a href="#">受理済み</a></p>', '<footer>受理済み</footer>', '<h2>これまで</h2><ul><li>受理済み</li></ul>', '<section><h3>前回</h3><p>受理済み</p></section>']) await passes(`<h1>申請</h1>${field('待ち')}${more}`, '「手続き」が「受理済み」になっていない');
  for (const more of ['<button>受理済みにする</button>', '<footer>受理済みの一覧</footer>', '<h2>これまで</h2><ul><li>受理済み</li></ul>']) await passes(`<h1>申請</h1><div><b>手続き</b> <span>待ち</span></div>${more}`, '「手続き」の欄に「受理済み」と表示されていない');
  for (const more of ['<p>受理済みになると、変えられません。</p>', '<p><a href="#">受理済み</a></p>']) await passes(`<h1>申請</h1><div><b>手続き</b> <span>待ち</span></div>${more}`, '「手続き」が「受理済み」になっていない');
  // 値の入った入力欄の横の、候補や前の値
  await passes('<label>人数 <input value="4"></label><span>12</span>', '「人数」が「12」になっていない');
});

test('名前が画面に見えていない、いくつもの欄のまとまりは、1つの欄の値では決めない', async () => {
  for (const [html, part] of [
    ['<div role=group aria-label="貸出期間"><input value="3/1"> 〜 <input value="3/8"></div>', '3/1'], ['<div role=group aria-label="貸出期間"><input value="2027"> / <input value="3"></div>', '3'],
    ['<div role=group aria-label="貸出期間"><div class=c>短い</div><div class="c on">長い</div></div>', '短い'], ['<div role=toolbar aria-label="貸出期間"><span>短い</span><span class=on>長い</span></div>', '短い'],
  ]) await stops(html, /モデルに聞いた/, `「貸出期間」が「${part}」になっている`);
  await passes('<div role=group aria-label="貸出期間"><button aria-pressed=false>短い</button><button aria-pressed=true>長い</button></div>', '「貸出期間」が「長い」になっている');
  await passes('<div role=group aria-label="貸出期間"><input value="8日"></div>', '「貸出期間」が「8日」になっている');
});

test('値がリンクのとき、横の「変更」や「…を見る」のリンクは、値に数えない', async () => {
  for (const beside of ['変更', '詳細を見る', 'コピー', 'メールを送る', 'Change', 'Edit']) for (const form of Object.values(FORMS)) {
    const html = form('担当', `<a href="/u/3">森下</a> <a href="#">${beside}</a>`);
    await passes(html, '「担当」が「森下」になっている');
    await stops(html, /./, '「担当」が「森」になっている', '「担当」が「森下」になっていない', `「担当」が「${beside}」になっている`);
  }
  for (const beside of ['（電話する）', '(edit)', '(view history)']) await passes(FORMS.dl('担当', `<a href="/u/3">森下</a> ${beside.replace(/[^（）()]+/, '<a href="#">$&</a>')}`), '「担当」が「森下」になっている');
  await passes(FORMS.dl('申請', '受付済み（<a href="#">履歴を見る</a>）'), '「申請」が「受付済み」になっている');
  await stops(FORMS.dl('申請', '受付済み（<a href="#">書類の不足</a>）'), /その一部/, '「申請」が「受付済み」になっている');
  await stops(FORMS.dl('申請', '受付済み <a href="#">エラーを直す</a>'), /その一部/, '「申請」が「受付済み」になっている');
  for (const state of ['Changed', 'Seen by 3', 'Not signed']) await stops(FORMS.dl('申請', `<a href="/u/3">森下</a> <a href="#">${state}</a>`), /その一部/, '「申請」が「森下」になっている');
  await stops(FORMS.dl('申請', '受付済み <a href="#">Not signed</a>'), /その一部/, '「申請」が「受付済み」になっている');
  // 値がいくつもあるもの、操作のリンクだけのもの
  await stops(FORMS.dl('担当', '<a href="/u/3">森下</a> <a href="/u/4">木島</a>'), /その一部/, '「担当」が「森下」になっている');
  await stops(FORMS.dl('担当', '<a href="#">編集</a> <a href="#">削除</a>'), /その一部/, '「担当」が「編集」になっている');
  await stops('<div><span>お便り</span><a href="#" class=on>受け取る</a> <a href="#">受け取らない</a></div>', /その一部/, '「お便り」が「受け取らない」になっている', '「お便り」が「受け取る」になっている');
  await stops(FORMS.dl('申請', '受付済み <a href="#">一部取り下げ</a>') , /その一部/, '「申請」が「受付済み」になっている');
  await stops(FORMS.dl('申請', '受付済み <a href="#">再審査中</a>') , /その一部/, '「申請」が「受付済み」になっている');
});

test('横に並ぶリンクで、選んである印があれば、印のないリンクは値に数えない', async () => {
  for (const mark of ['aria-current=true', 'aria-current=page']) for (const box of ['<div style="display:flex;gap:8px">*</div>', '<div>*</div>']) {
    const html = `<div><span>期間</span>${box.replace('*', `<a href="#">今週</a> <a href="#" ${mark}>今月</a> <a href="#">今年</a>`)}</div>`;
    await passes(html, '「期間」が「今月」になっている');
    await stops(html, /./, '「期間」が「今週」になっている', '「期間」が「今月」になっていない');
  }
});

test('button で作ったラジオとチェックは、選んでいないものの名前を、値と読まない', async () => {
  const items = (on: number, by: 'for' | 'id') => ['徒歩', '電車', '車'].map((n, i) => `<div><button role=radio aria-checked=${i === on} id=r${i}${by === 'id' ? ` aria-labelledby=l${i}` : ''}></button>${by === 'id' ? `<span id=l${i}>${n}</span>` : `<label for=r${i}>${n}</label>`}</div>`).join('');
  for (const by of ['for', 'id'] as const) for (const html of [`<div role=radiogroup aria-label="通い方">${items(1, by)}</div>`, `<h3 id=t>通い方</h3><div role=radiogroup aria-labelledby=t>${items(1, by)}</div>`]) {
    await passes(html, '「通い方」が「電車」になっている', '「通い方」が「徒歩」になっていない');
    await stops(html, /./, '「通い方」が「徒歩」になっている', '「通い方」が「電車」になっていない');
  }
});

test('名前が画面に見えていない一覧やタブの並びで、どれを選んだかの印がなければ、規則では決めない', async () => {
  const list = (role: string, item: string, mark = '') => `<div role=${role} aria-label="並べ方"><div role=${item} ${mark}>古い順</div><div role=${item}>新しい順</div></div>`;
  for (const [role, item] of [['listbox', 'option'], ['tablist', 'tab'], ['radiogroup', 'radio']]) await stops(list(role, item), /モデルに聞いた/, '「並べ方」が「古い順」になっている', '「並べ方」が「新しい順」になっていない');
  // 打って絞る一覧の印は、いま指しているもの
  await stops(`<input role=combobox aria-expanded=true aria-controls=o1><div id=o1 role=listbox aria-label="並べ方"><div role=option aria-selected=true>古い順</div><div role=option aria-selected=false>新しい順</div></div>`, /モデルに聞いた/, '「並べ方」が「古い順」になっている');
  await passes(list('tablist', 'tab', 'aria-selected=true'), '「並べ方」が「古い順」になっている');
  // 同じ名前の選択欄があれば、開いた一覧ではなく、欄のほうを読む
  const both = '<button role=combobox aria-label="並べ方" aria-expanded=true>未選択</button><div role=listbox aria-label="並べ方"><div role=option aria-selected=true>古い順</div><div role=option aria-selected=false>新しい順</div></div>';
  await stops(both, /「古い順」ではない/, '「並べ方」が「古い順」になっている');
  await passes(both, '「並べ方」が「未選択」になっている');
  // 欄のほかに、文字で書いた値もあるまとまり
  const span = '<div role=group aria-label="受付期間"><input value="4/1"> 〜 <span>4/30</span></div>';
  await stops(span, /モデルに聞いた/, '「受付期間」が「4/1」になっている', '「受付期間」が「4/30」になっていない');
  // 一部が出ているかは、まとまりの中を探せばよい
  await passes(span, '「受付期間」の欄に「4/30」と表示されている');
});

test('選択肢を開いたままでも、欄の値ではない選択肢を、近くの値とみなさない', async () => {
  const html = '<div class=f><label id=q>役割</label><button aria-labelledby="q b" id=b aria-expanded=true aria-haspopup=listbox>閲覧</button></div><div role=listbox><div role=option aria-selected=true>閲覧</div><div role=option>承認</div></div>';
  await passes(html, '「役割」が「承認」になっていない', '「役割」が「閲覧」になっている');
  await stops(html, /./, '「役割」が「承認」になっている', '「役割」が「閲覧」になっていない');
});

test('「なっていない」で止まったときに、そのまま書いても通らない値を勧めない', async () => {
  // 勧めた文を、そのまま書くと通る
  for (const [html, no] of [[FORMS.dl('状態', 'Not Active'), 'Active'], [FORMS.table('会費', '<del>¥900</del> ¥700'), '¥900'], [FORMS.dl('申請', '未処理 <a href="#">処理</a>'), '処理'], [FORMS.p('会費', '<s>900円</s> 700円'), '900円']] as const) {
    const label = html.match(/状態|会費|申請/)![0];
    const said = await why(html, `「${label}」が「${no}」になっていない`);
    const next = said?.match(/「(「.+?」が「[^「」…]+」になっている)」と書く/)?.[1];
    if (next) await passes(html, next);
    else assert.match(said ?? '合格', /いまの値/);
  }
  assert.match((await why(FORMS.dl('状態', 'Not Active'), '「状態」が「Active」になっていない'))!, /「「状態」が「Not Active」になっている」と書く/);
});

// 名前が画面に文字で出ていない選択肢（色見本、星、絵だけのラジオ）。見える文字だけで読むと、選んであっても「その値ではない」と言い切ってしまう
const ICON = '<svg width=16 height=16><rect width=16 height=16 /></svg>';
const SILENT: Record<string, (options: [string, boolean][]) => string> = {
  'role=radio': (o) => `<div role=radiogroup aria-label="色">${o.map(([n, on]) => `<span role=radio tabindex=0 aria-checked=${on} aria-label="${n}">${ICON}</span>`).join('')}</div>`,
  'input のラジオ': (o) => `<table><tr><th>色</th><td>${o.map(([n, on]) => `<input type=radio name=c aria-label="${n}"${on ? ' checked' : ''}>`).join('')}</td></tr></table>`,
  '絵を包んだ label': (o) => `<fieldset><legend>色</legend>${o.map(([n, on]) => `<label><input type=radio name=c${on ? ' checked' : ''}><img alt="${n}" width=16 height=16></label>`).join('')}</fieldset>`,
  '読み上げ用の文字': (o) => `<fieldset><legend>色</legend>${o.map(([n, on]) => `<label><input type=radio name=c${on ? ' checked' : ''}><span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">${n}</span></label>`).join('')}</fieldset>`,
  '一覧': (o) => `<div role=listbox aria-label="色">${o.map(([n, on]) => `<div role=option aria-selected=${on} title="${n}">${ICON}</div>`).join('')}</div>`,
  '押したままのボタン': (o) => `<dl><dt>色</dt><dd>${o.map(([n, on]) => `<button aria-pressed=${on}><svg width=16 height=16><title>${n}</title></svg></button>`).join('')}</dd></dl>`,
};

test('名前が目に見えない選択肢は、選んである印で決め、選んであるのに「選ばれていない」を通さない', async () => {
  for (const [kind, make] of Object.entries(SILENT)) {
    const html = `<h1>帽子</h1>${make([['紺', false], ['朱', true], ['白', false]])}<p>在庫あり</p>`;
    await passes(html, '「色」で「朱」が選ばれている', '「色」で「紺」が選ばれていない', '「色」が「朱」になっている', '「色」が「白」になっていない');
    await stops(html, /^「色」の欄が「朱」になっている/, '「色」で「朱」が選ばれていない', '「色」が「朱」になっていない');
    await stops(html, /^「色」の欄は「朱」で、「紺」ではない/, '「色」で「紺」が選ばれている', '「色」が「紺」になっている');
    // 並びにない名前は、見えている名前を書き違えたのかもしれないので、「ない」とは言わない
    await stops(html, /名前が画面に文字で出ていない.*言い切れない/, '「色」で「藍」が選ばれていない');
    assert.match(String(await why(html, '「色」で「藍」が選ばれている')), /「藍」ではない/, kind);
  }
});

test('選択肢の名前が、項目名の一部と同じでも、選んである印で決める', async () => {
  const html = '<h1>印刷</h1><fieldset><legend>濃い・薄い</legend><input type=radio name=k aria-label="濃い"><input type=radio name=k aria-label="薄い" checked></fieldset>';
  await passes(html, '「濃い・薄い」で「薄い」が選ばれている', '「濃い・薄い」で「濃い」が選ばれていない', '「濃い・薄い」が「濃い」になっていない');
  await stops(html, /「濃い・薄い」の欄が「薄い」になっている/, '「濃い・薄い」で「薄い」が選ばれていない', '「濃い・薄い」が「薄い」になっていない');
  assert.match(String(await why(html, '「濃い・薄い」で「濃い」が選ばれている')), /「濃い」ではない|言えない/);
});

const swatches = (group: string, on: string, names = ['紺', '朱']) => names.map((n) => `<label><input type=radio name=${group} aria-label="${n}"${n === on ? ' checked' : ''}></label>`).join('');
const inPage = (body: string) => `<main><h1>傘の登録</h1><p>内容を入れてください。</p>${body}<div><button>登録する</button></div></main>`;

test('色見本の欄が並ぶ画面で、となりの欄や、離れた所の選択を、その欄の値として読まない', async () => {
  const pairs = [
    `<div><p>布の色</p><div>${swatches('a', '紺')}</div><p>柄の色</p><div>${swatches('b', '朱')}</div></div>`,
    `<div style="display:grid;grid-template-columns:9em 1fr"><label>布の色</label><div>${swatches('a', '紺')}</div><label>柄の色</label><div>${swatches('b', '朱')}</div></div>`,
    `<div><strong>布の色</strong><br>${swatches('a', '紺')}<br><strong>柄の色</strong><br>${swatches('b', '朱')}</div>`,
    `<div class=row><div><label>布の色</label></div><div>${swatches('a', '紺')}</div></div><div class=row><div><label>柄の色</label></div><div>${swatches('b', '朱')}</div></div>`,
  ];
  for (const html of pairs.flatMap((p) => [p, inPage(p)])) {
    await passes(html, '「布の色」で「紺」が選ばれている', '「布の色」が「朱」になっていない', '「柄の色」が「朱」になっている', '「柄の色」で「紺」が選ばれていない');
    await stops(html, /「布の色」/, '「布の色」が「朱」になっている', '「布の色」で「朱」が選ばれている', '「布の色」が「紺」になっていない');
    await stops(html, /「柄の色」/, '「柄の色」が「紺」になっている', '「柄の色」で「朱」が選ばれていない');
  }
  const far = inPage(`<div><label>名札</label><div></div></div><div><label>色</label><div>${swatches('a', '紺')}</div></div><input type=checkbox checked aria-label="展示品">`);
  assert.notEqual(await why(far, '「名札」が「展示品」になっている'), undefined);
  assert.notEqual(await why(far, '「名札」が「紺」になっている'), undefined);
  // 1つの区画に、選ぶ所が2つある。どちらのことか決められない
  const both = `<section><h2>色</h2><div role=radiogroup aria-label="表">${swatches('a', '紺')}</div><div role=radiogroup aria-label="裏">${swatches('b', '朱')}</div></section>`;
  await stops(both, /言い切れない|ではない|決められない/, '「色」が「紺」になっていない', '「色」で「紺」が選ばれている');
  await stops(both.replace(swatches('b', '朱'), swatches('b', '')), /言い切れない|決められない/, '「色」が「朱」になっていない', '「色」で「紺」が選ばれている');
  // すぐ下のボタンの名前を、色見本の値と読まない
  const above = `<div><p>布の色</p><div>${swatches('a', '紺')}</div><button>朱</button></div>`;
  await passes(above, '「布の色」が「紺」になっている', '「布の色」が「朱」になっていない');
  await stops(above, /「布の色」/, '「布の色」が「朱」になっている', '「布の色」が「紺」になっていない');
  // 項目名が2つ並んだ下の見本は、どちらのものか分からない
  await stops(`<div><b>表の色</b> <b>裏の色</b></div><div>${swatches('a', '紺')}</div>`, /「裏の色」/, '「裏の色」が「紺」になっている');
  // 見本と、自由に書く欄が並ぶときは、書いてある値で決める
  const free = `<div><label>色</label><div>${swatches('a', '紺')}</div><input aria-label="ほかの色" value="藍"></div>`;
  await passes(free, '「色」が「藍」になっている');
  await stops(free, /「色」の欄が「藍」になっている/, '「色」が「藍」になっていない');
});

test('選んである印を読めない選択肢は、「選ばれていない」と言い切らない', async () => {
  const tabs = (a: string) => `<h1>一覧</h1><dl><dt>表示</dt><dd><span role=tab ${a} aria-label="地図">${ICON}</span><span role=tab aria-label="写真">${ICON}</span></dd></dl>`;
  await stops(tabs('class=active'), /言い切れない/, '「表示」が「地図」になっていない', '「表示」で「写真」が選ばれていない', '「表示」が「航空写真」になっていない');
  await passes(tabs('aria-current=page'), '「表示」で「地図」が選ばれている', '「表示」が「写真」になっていない');
  await stops(tabs('aria-current=page'), /「表示」の欄が「地図」になっている/, '「表示」が「地図」になっていない');
  // 塗った星のすべてに、押した印が付く評価。どれが値か決められない
  const stars = `<h1>評価</h1><dl><dt>点数</dt><dd>${[1, 2, 3].map((n) => `<button aria-pressed=${n < 3} aria-label="星${n}つ">${ICON}</button>`).join('')}</dd></dl>`;
  await stops(stars, /決められない|言い切れない|ではない/, '「点数」が「星1つ」になっている', '「点数」が「星2つ」になっていない');
});

test('文字で見える値の横に、絵だけのボタンや選択肢があっても、見える値で決める', async () => {
  const row = (v: string) => `<h1>依頼</h1><dl><dt>状態</dt><dd>${v}</dd><dt>担当</dt><dd>岸</dd></dl>`;
  for (const extra of [`<button aria-pressed=true aria-label="お気に入り">${ICON}</button>`, '<input type=checkbox checked aria-label="この行を選ぶ">', `<button aria-pressed=false title="固定する">${ICON}</button>`]) {
    await passes(row(`完了 ${extra}`), '「状態」が「処理中」になっていない', '「状態」が「完了」になっている');
    await stops(row(`完了 ${extra}`), /「状態」/, '「状態」が「お気に入り」になっている', '「状態」が「この行を選ぶ」になっている', '「状態」が「完了」になっていない');
  }
  // 入力欄や選択欄の横の、絵だけの切り替え
  const eye = `<button aria-pressed=false aria-label="伏せずに見せる">${ICON}</button>`;
  for (const entry of ['<input value="岸 花">', '<textarea>岸 花</textarea>', '<select><option>林<option selected>岸 花</select>']) for (const html of [`<div><span>名義</span><div>${entry}${eye}</div></div>`, `<label for=n>名義</label><div>${entry.replace(/^<(\w+)/, '<$1 id=n')}${eye}</div>`]) {
    await passes(inPage(html), '「名義」が「岸 花」になっている', '「名義」が「林」になっていない');
    await stops(inPage(html), /「名義」の欄が「岸 花」になっている/, '「名義」が「岸 花」になっていない');
  }
  // 項目名と同じ名前の、入り切りするもの
  await passes('<h1>契約</h1><dl><dt>保証</dt><dd><input type=checkbox checked aria-label="保証"></dd><dt>担当</dt><dd>岸</dd></dl>', '「保証」が「1年」になっていない');
  // 絵のあとに、文字の値
  await passes(inPage('<div><label>状態</label><img alt="時計" width=16 height=16 src="data:,"><span>完了</span></div>'), '「状態」が「処理中」になっていない', '「状態」が「完了」になっている');
  // 値がなく、操作の絵だけ
  for (const v of [`<button aria-label="編集">${ICON}</button>`, `<a href="#" aria-label="追加">${ICON}</a>`, '<button><img alt="編集" width=16 height=16 src="data:,"></button>', '— <i title="説明"></i>', '<span title="未設定">—</span>', '<span title="説明">ⓘ</span>']) await passes(row(v), '「状態」が「処理中」になっていない');
  // 見える選択肢と、絵だけの選択肢が混ざった並び
  const mixed = (on: string) => `<h1>連絡</h1><fieldset><legend>方法</legend>${['手紙', '電話'].map((n) => `<label><input type=radio name=m${on === n ? ' checked' : ''}>${n}</label>`).join('')}<label><input type=radio name=m aria-label="その他"${on === 'その他' ? ' checked' : ''}>${ICON}</label></fieldset>`;
  await passes(mixed('手紙'), '「方法」が「電話」になっていない', '「方法」が「その他」になっていない', '「方法」で「手紙」が選ばれている');
  await passes(mixed('その他'), '「方法」で「その他」が選ばれている', '「方法」が「電話」になっていない');
  await stops(mixed('その他'), /「方法」/, '「方法」が「その他」になっていない', '「方法」で「電話」が選ばれている');
});

test('値が絵だけの欄は、「その値ではない」と言い切らない。文字のある欄と、空の入力欄は、これまでどおり決める', async () => {
  const row = (v: string) => `<h1>申請</h1><table><tr><th>結果</th><td>${v}</td></tr></table>`;
  for (const v of ['<img alt="可決" width=16 height=16>', `<span role=img aria-label="可決">${ICON}</span>`, '<svg width=16 height=16><title>可決</title><rect width=16 height=16 /></svg>']) {
    await stops(row(v), /名前が画面に文字で出ていない.*言い切れない/, '「結果」が「可決」になっていない', '「結果」が「否決」になっていない');
    assert.match(String(await why(row(v), '「結果」が「可決」になっている')), /「可決」だとは言い切れない/);
  }
  await passes(row('否決 <img alt="可決" width=16 height=16>'), '「結果」が「可決」になっていない', '「結果」が「否決」になっている');
  await passes(row('<input aria-label="結果" value="">'), '「結果」が「可決」になっていない');
  await passes(row(''), '「結果」が「可決」になっていない');
  // 値のない項目の次の、別の項目の選択肢を、値と取り違えない
  await passes('<h1>申請</h1><dl><dt>結果</dt></dl><p>区分 <input type=radio aria-label="新規" checked></p>', '「結果」が「可決」になっていない');
});

test('見える名前のある選択肢は、これまでどおり、見える文字で決める', async () => {
  const html = '<h1>帽子</h1><div role=radiogroup aria-label="色"><div role=radio aria-checked=false aria-label="紺色のもの">紺</div><div role=radio aria-checked=true aria-label="朱色のもの">朱</div></div>';
  await passes(html, '「色」で「朱」が選ばれている', '「色」で「紺」が選ばれていない');
  await stops(html, /「色」の欄が「朱」になっている/, '「色」で「朱」が選ばれていない');
});
