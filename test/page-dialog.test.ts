// 操作のあとに現れた箱が、ダイアログか（page-dialog.ts）。画面の変わり方と、箱の作りを組み合わせて見る

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSite } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { boxesBefore, dialogUp } from '../src/page-dialog.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(() => site.close());

const PAGES = {
  見出しと一覧: '<h1>貸し出し</h1><div id=list><p>三脚 <button>返す</button></p><p>脚立 <button>返す</button></p></div><div id=body><label>数 <input name=n></label><button id=go>貸し出す</button></div>',
  固定の帯と本文: '<header style="position:fixed;inset:0 0 auto;height:40px"><button>通知</button></header><main style="padding-top:50px"><h1>貸し出し</h1><div id=list><button>返す</button></div><div id=body><label>数 <input name=n></label><button id=go>貸し出す</button></div></main>',
  見出しのない画面: '<div id=list><button>返す</button></div><div id=body><label>数 <input name=n></label><button id=go>貸し出す</button></div>',
};
/** 前の画面が残る変わり方 */
const STAYS = { そのまま: '', 一覧を描き直す: 'list.innerHTML = list.innerHTML', ボタンの名前が変わる: "go.textContent = '処理済み'", うしろを押せなくする: "for (const el of document.body.children) if (el.localName !== 'header') el.inert = true" };
const HIDDEN = 'list.hidden = body.hidden = true';
const card = '<div style="margin:90px auto;width:320px;background:#fff">受け付けました <button>OK</button></div>';
const DIALOGS = {
  真ん中に浮いた箱: '<div style="position:fixed;inset:120px 200px;background:#fff">受け付けました <button>OK</button></div>',
  うしろが透ける覆い: `<div style="position:fixed;inset:0;background:rgba(0,0,0,.4)">${card}</div>`,
  'absolute の覆い': `<div style="position:absolute;inset:0;background:rgb(0 0 0 / 40%)">${card}</div>`,
  色のない包みと別の覆い: `<div style="position:fixed;inset:0;background:#000;opacity:.4"></div><div style="position:fixed;inset:0">${card}</div>`,
  '名前の付いた、上寄せの箱': '<div class="app-modal" style="position:absolute;top:0;left:0;right:0;background:#fff">受け付けました <button>OK</button></div>',
  '真ん中に浮いた、名前の付いた箱': '<div class=popup style="position:fixed;inset:120px 200px;background:#fff">受け付けました <button>OK</button></div>',
  下から出るシート: '<div class="bottom-sheet" style="position:fixed;inset:auto 0 0;background:#fff">受け付けました <button>OK</button></div>',
};
const NOT_DIALOGS = {
  増えた段落: '<div class=result>受け付けました <button>OK</button></div>',
  横の引き出し: '<aside style="position:fixed;inset:0 0 0 30%;background:#fff"><button>OK</button></aside>',
  会話の行: '<div class=dialogue-row>こんにちは <button>OK</button></div>',
  端に付いた箱: '<div style="position:fixed;inset:60px 0 0;background:#fff"><button>OK</button></div>',
  右上のトースト: '<div class=toast style="position:fixed;right:12px;top:12px;width:200px;background:#333"><button>OK</button></div>',
  透けない新しい画面: '<div class=page style="position:fixed;inset:0;background:#fff"><button>OK</button></div>',
  '確認の段（class が confirm）': '<div class="confirm-panel"><h2>内容の確認</h2><button>OK</button></div>',
  '表の行（class が sheet）': '<div class="sheet-row"><button>OK</button></div>',
  'ボタンそのもの（class が confirm）': '<button class="btn-confirm" style="position:absolute;bottom:0"><span>OK</span></button>',
  'ボタンそのもの（class が modal）': '<button class="modal-ok"><span>OK</span></button>',
};

async function upAfter(html: string, js: string, box: string, answer = 'OK') {
  const page = await site.browser.newPage({ viewport: { width: 1000, height: 700 } });
  await page.setContent(`<!doctype html><html lang=ja><meta charset=utf-8><style>[hidden]{display:none!important}</style><body>${html}</body></html>`);
  const seen = await boxesBefore(page, undefined, 3000);
  await page.evaluate(([js, box]) => { (0, eval)(js); document.body.insertAdjacentHTML('beforeend', box); }, [js, box]);
  const up = await dialogUp(page, seen, [answer], 3000);
  await page.close();
  return up;
}

test('前の画面が残っているところに出た箱は、作りがダイアログのものだけを、ダイアログとみなす', async () => {
  for (const [p, html] of Object.entries(PAGES)) for (const [c, js] of Object.entries(STAYS)) {
    for (const [b, box] of Object.entries(DIALOGS)) assert.equal(await upAfter(html, js, box), true, `${p}／${c}／${b}`);
    for (const [b, box] of Object.entries(NOT_DIALOGS)) assert.equal(await upAfter(html, js, box), false, `${p}／${c}／${b}`);
  }
});

test('前の画面が替わったら、出た箱をダイアログとみなさない。隠れただけなら、うしろが透ける覆いと、名前の付いた浮いた箱だけをみなす', async () => {
  const page = PAGES.見出しと一覧;
  for (const [b, box] of Object.entries(DIALOGS)) {
    assert.equal(await upAfter(page, "document.body.innerHTML = '<h1>控え</h1><button>印刷</button>'", box), false, `替わる／${b}`);
    assert.equal(await upAfter(PAGES.見出しのない画面, "document.body.innerHTML = '<button>印刷</button>'", box), false, `見出しのない画面が替わる／${b}`);
    assert.equal(await upAfter(page, HIDDEN, box), !['真ん中に浮いた箱', '下から出るシート'].includes(b), `隠れる／${b}`);
  }
  // 題が「受付中」から「承認済み」に変わるだけなら、うしろが透ける覆いはダイアログ。ほかの作りでは、題だけの違う次の画面と見分けられない
  for (const [b, box] of Object.entries(DIALOGS)) assert.equal(await upAfter(page, "document.querySelector('h1').textContent = '承認済み'", box), ['うしろが透ける覆い', 'absolute の覆い', '真ん中に浮いた、名前の付いた箱'].includes(b), `題が変わる／${b}`);
  assert.equal(await upAfter(page.replace('<h1>貸し出し', '<h1>貸し出し（3件）'), "document.querySelector('h1').textContent = '貸し出し（2件）'", DIALOGS.真ん中に浮いた箱), true);
  // はじめから出ていた箱
  for (const box of Object.values(DIALOGS)) assert.equal(await upAfter(page + box, "document.body.insertAdjacentHTML('beforeend', '<p>更新</p>')", ''), false, box);
  // 入力の段を隠して、同じ所に出す次の段と、その下の帯
  assert.equal(await upAfter(page, HIDDEN, '<div class=confirm-actions style="position:fixed;inset:auto 0 0;background:#eee"><button>OK</button></div>'), false);
  assert.equal(await upAfter(page, HIDDEN, '<div class="popup-body"><button>OK</button></div>'), false);
  assert.equal(await upAfter(page, '', '<div class="popup-body"><button>OK</button></div>'), true);
  // 透けない地と中身に分けた次の段。ふわっと出る途中の次の段
  const layer = '<div style="position:fixed;inset:0"><h2>内容の確認</h2><button>OK</button></div>';
  assert.equal(await upAfter(page, HIDDEN, `<div style="position:fixed;inset:0;background:#fff"></div>${layer}`), false);
  assert.equal(await upAfter(page, HIDDEN, `<div style="position:fixed;inset:0;background:#fff;opacity:.5">${layer}</div>`), false);
  // 画面の全部が、色のない固定の包みや、隙間を空けた固定の本文の中にあり、それごと次の画面に替わる
  const wrap = (inside: string, inset = '0') => `<div class=page style="position:fixed;inset:${inset};overflow:auto">${inside}</div>`;
  for (const inset of ['0', '64px 16px 16px']) for (const bar of ['', '<header><h1>予約サイト</h1><button>メニュー</button></header>']) for (const js of ["document.querySelector('.page').remove()", "document.querySelector('.page').hidden = true"]) {
    assert.equal(await upAfter(bar + wrap('<h2>予約</h2><input>', inset), js, wrap('<h2>内容の確認</h2><button>OK</button>', inset)), false, `包みごと替わる／${inset}／${bar}／${js}`);
  }
  assert.equal(await upAfter(wrap('<h2>予約</h2><input>'), '', DIALOGS.真ん中に浮いた箱), true);
  // 上の帯の見出しだけが残って、中が次の画面に替わる
  const app = '<header><h1>予約サイト</h1><button>メニュー</button></header><div id=app><label>氏名 <input></label><button>確定</button></div>';
  for (const box of Object.values(DIALOGS)) assert.equal(await upAfter(app, 'app.remove()', box), false, `帯だけ残る／${box}`);
  // 帯のボタンが多く、本文が替わっても、ボタンの半分が残る。本文の題は、次の画面では箱の中にある
  const bar = `<nav>${['ホーム', '予約', '顧客', '設定'].map((n) => `<button>${n}</button>`).join('')}</nav>`;
  for (const [b, box] of Object.entries(DIALOGS)) assert.equal(await upAfter(`${bar}<div id=app><h1>予約の入力</h1><input><button>確定</button></div>`, 'app.remove()', box), false, `帯のボタンが残る／${b}`);
  // 見出しもボタンもない画面では、リンクと小さい見出しで確かめる
  const links = '<div class=title>社員の一覧</div><h3>営業</h3><table><tr><td>山田</td><td><a href=#>詳細</a> <a href=#>確定</a></td></tr></table>';
  for (const [b, box] of Object.entries(DIALOGS)) {
    assert.equal(await upAfter(links, '', box), true, `リンクだけ／${b}`);
    assert.equal(await upAfter(links, "document.body.innerHTML = '<div class=title>控え</div><h3>控え</h3><a href=#>印刷</a>'", box), false, `リンクだけの画面が替わる／${b}`);
  }
  assert.equal(await upAfter(wrap('<h3>営業</h3><a href=#>確定</a>'), '', DIALOGS.真ん中に浮いた箱), true);
  // ボタンもリンクもない画面では、見出しが変われば、残ったのか替わったのか分からない
  assert.equal(await upAfter('<h1>受付中</h1><p onclick="">確定</p>', "document.querySelector('h1').textContent = '控え'", DIALOGS.うしろが透ける覆い), false);
  // 濃い覆いは、うしろの画面が全部残っているときだけ。ほとんど透けないものは、新しい画面
  const cover = (alpha: number) => `<div style="position:fixed;inset:0;background:rgb(0 0 0 / ${alpha})">${card}</div>`;
  for (const [alpha, js, want] of [[0.9, '', true], [0.9, "document.querySelector('h1').textContent = '承認済み'", false], [0.97, '', false]] as const) assert.equal(await upAfter(page, js, cover(alpha)), want, `濃い覆い ${alpha}／${js}`);
  // 確かめるものが何もない画面では、残ったのか替わったのか分からない
  assert.equal(await upAfter('<p onclick="">確定</p>', "document.body.innerHTML = '<p>控え</p>'", DIALOGS.真ん中に浮いた箱), false);
  // 編集の箱が閉じて、完了の箱が出る。閉じた箱の中の見出しは、画面の見出しに数えない
  assert.equal(await upAfter(`${page}<div id=e class=modal style="position:fixed;inset:60px"><h2>編集</h2><input><button>決定</button><button>取消</button></div>`, 'e.remove()', DIALOGS.真ん中に浮いた箱), true);
});

test('はじめから出ている、うしろを操作できるダイアログ（Cookie の帯など）は、答えのボタンが外にだけあれば、数えない', async () => {
  const bar = (inside: string, attrs = 'role=dialog') => `<button>キャンセル</button><div ${attrs} aria-label="Cookie" style="position:fixed;inset:auto 0 0">Cookie を使います ${inside}</div>`;
  for (const [html, want] of [
    [bar('<button>同意する</button>'), false],
    [bar('<button>キャンセル</button>'), true],
    [bar('<button>設定をキャンセルする</button>'), true],
    [bar('<iframe srcdoc="<p>x"></iframe>'), true],
    [bar('<button>同意する</button>', 'role=dialog aria-modal=true'), true],
    // 外にもなければ、名前の読めないボタンかもしれない
    [bar('<button><svg width=9 height=9></svg></button>').replace('<button>キャンセル</button>', ''), true],
  ] as const) assert.equal(await upAfter(html, '', '', 'キャンセル'), want, html);
});
