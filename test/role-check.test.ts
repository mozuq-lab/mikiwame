// 「「エラーメッセージ」（alert）が表示されていない」の確かめ。画面の文字ではなく、役割と名前の合う部品が見えているかを見る

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep, resolveStep } from '../src/steps.ts';
import { scenarioCode } from '../src/export.ts';
import type { ScenarioResult } from '../src/runner.ts';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

async function page(html: string): Promise<Page> {
  const p = await browser.newPage();
  await p.setContent(`<!doctype html><html lang="ja"><head><title>画面</title></head><body>${html}</body></html>`);
  return p;
}
const run = (p: Page, text: string, expectTimeout = 300) => new Agent(p, { decider: new LexicalDecider(), minProbability: 0, expectTimeout }).run(parseStep(text), text, 0);
async function passes(p: Page, text: string) {
  const r = await run(p, text);
  assert.equal(r.status, 'passed', `${text}: ${r.error}`);
  assert.equal(r.modelCalls, 0, text);
  return r;
}
async function fails(p: Page, text: string, why: RegExp) {
  const r = await run(p, text);
  assert.equal(r.status, 'failed', text);
  assert.match(r.error ?? '', why, text);
}

test('（役割）を付けた「表示されている・いない」を、部品の確かめと読む', () => {
  const role = (text: string, want: object) => assert.deepEqual(parseStep(text), { kind: 'expectRole', text, ...want }, text);
  role('「エラーメッセージ」（alert）が表示されている', { role: 'alert', name: 'エラーメッセージ', negate: false });
  role('「エラーメッセージ」（alert）が表示されない', { role: 'alert', name: 'エラーメッセージ', negate: true });
  role('「送信」(button)が表示されていない', { role: 'button', name: '送信', negate: true });
  role('確認: 「ようこそ」（heading）が表示される', { role: 'heading', name: 'ようこそ', negate: false });
  // text は、役割のない、ただの文字
  assert.deepEqual(parseStep('「名前は必須です」（text）が表示されない'), { kind: 'expectText', text: '「名前は必須です」（text）が表示されない', value: '名前は必須です', negate: true });
  // 役割の名前でない注は、これまでどおり
  assert.equal(parseStep('「注意」（赤字）が表示されている').kind, 'expect');
});

test('名前に入れた変数が空なら、どの部品にも合うので、止める', () => {
  assert.throws(() => resolveStep(parseStep('「{{x}}」（alert）が表示されている'), { x: ' ' }), /確かめる文字が空です/);
  assert.deepEqual(resolveStep(parseStep('「{{x}}」（alert）が表示されている'), { x: 'エラー' }), { kind: 'expectRole', text: '「エラー」（alert）が表示されている', role: 'alert', name: 'エラー', negate: false });
});

test('名前が画面の文字に出ないエラー欄が、残っているか消えたかを見分ける', async () => {
  const shown = await page('<p role="alert" aria-label="エラーメッセージ">名前は必須です</p>');
  await passes(shown, '「エラーメッセージ」（alert）が表示されている');
  await fails(shown, '「エラーメッセージ」（alert）が表示されていない', /「エラーメッセージ」という名前の alert が表示されている/);
  await shown.close();
  for (const html of ['<p role="alert" aria-label="エラーメッセージ" hidden>名前は必須です</p>', '<p role="alert" aria-label="エラーメッセージ" style="min-height:20px"> </p>', '<p>お問合せ</p>', '<p role="alert" aria-label="エラーメッセージ" style="width:0;height:0;overflow:hidden">名前は必須です</p>']) {
    const gone = await page(html);
    await passes(gone, '「エラーメッセージ」（alert）が表示されていない');
    await fails(gone, '「エラーメッセージ」（alert）が表示されている', /「エラーメッセージ」という名前の alert が、画面に見つからない/);
    await gone.close();
  }
});

test('ある: 役割と名前の全体が合うものだけ。文字だけがあるときは、そのことを知らせる', async () => {
  const p = await page('<h1>ようこそ、太郎さん</h1><p>送信</p><button>送信する</button>');
  await fails(p, '「ようこそ」（heading）が表示されている', /見つからない/);
  await passes(p, '「ようこそ、太郎さん」（heading）が表示されている');
  await fails(p, '「送信」（button）が表示されている', /「送信」という文字はあるが、button の名前ではない。文字だけを確かめるなら「「送信」と表示されている」と書く/);
  await p.close();
});

test('ない: 名前に含むものや、違う役割で出ている同じ文字があれば、ないとは言わない', async () => {
  const p = await page('<button>すべて削除</button><a href="#a">編集</a><h2>送信内容の確認</h2>');
  await fails(p, '「削除」（button）が表示されていない', /「削除」を名前に含む button が表示されている/);
  await fails(p, '「編集」（button）が表示されていない', /「編集」という文字が、button ではない所に表示されている/);
  // ほかの語の一部（「送信内容の確認」の「送信」）は、その部品が出ていることにならない
  await passes(p, '「送信」（button）が表示されていない');
  await p.close();
});

test('ない: 名前の付いていないお知らせの欄に文字が出ていれば、その名前のものかもしれないので、ないとは言わない', async () => {
  const p = await page('<p role="alert">名前は必須です</p>');
  await fails(p, '「エラーメッセージ」（alert）が表示されていない', /名前の付いていない alert が表示されていて、「エラーメッセージ」のことか決められない/);
  // 名前のあるほかの欄と、中が空の欄は、かまわない
  await p.setContent('<p role="alert" aria-label="お知らせ">保存しました</p><p role="alert" style="min-height:20px"></p>');
  await passes(p, '「エラーメッセージ」（alert）が表示されていない');
  // ボタンなどの名前は、見えている文字で決まるので、名前のないものがあっても、かまわない
  await p.setContent('<button><img src="x.png"></button>');
  await passes(p, '「送信」（button）が表示されていない');
  await p.close();
});

const SR = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap';
/** 画面 html に、その名前の部品が、見えているとするか */
async function shows(html: string, name: string, role: string, want: boolean) {
  const p = await page(html);
  const [see, no] = [`「${name}」（${role}）が表示されている`, `「${name}」（${role}）が表示されていない`];
  assert.equal((await run(p, see)).status, want ? 'passed' : 'failed', `${see}: ${html}`);
  assert.equal((await run(p, no)).status, want ? 'failed' : 'passed', `${no}: ${html}`);
  await p.close();
}

test('人に見えない部品は、出ているとは数えない', async () => {
  const E = 'role="alert" aria-label="エラー"';
  for (const html of [
    `<div ${E} style="opacity:0">失敗しました</div>`,
    `<div ${E} style="position:fixed;bottom:0;width:300px;transform:translateY(120%)">失敗しました</div>`,
    `<div ${E} style="min-height:24px"><span style="display:none">失敗しました</span></div>`,
    `<div style="height:0;overflow:hidden"><p ${E}>失敗しました</p></div>`,
    `<div ${E} style="${SR}">失敗しました</div>`,
    `<p ${E} style="min-height:20px">&#8203;</p>`,
    `<p ${E} style="min-height:20px"><img alt="" width="1" height="1" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></p>`,
  ]) await shows(html, 'エラー', 'alert', false);
  await shows(`<h1 style="${SR}">会員登録</h1><p>入力してください</p>`, '会員登録', 'heading', false);
  await shows('<div role="dialog" aria-label="削除の確認" style="position:fixed;inset:20px;opacity:0;pointer-events:none"><p>消しますか</p></div>', '削除の確認', 'dialog', false);
  await shows(`<div style="${SR}"><button style="width:80px;height:20px"></button><button aria-label="飛ばす" style="width:80px;height:20px"></button></div>`, '飛ばす', 'button', false);
  await shows('<div style="height:0;overflow:hidden"><label><input type="checkbox"> 規約</label></div>', '規約', 'checkbox', false);
  // 読み上げのためだけの、名前のないお知らせ（Next.js の画面の題、dnd-kit）は、画面に出ていない
  await passes(await page(`<h1>注文の一覧</h1><div role="alert" style="${SR}">注文の一覧</div>`), '「エラー」（alert）が表示されていない');
});

test('人に見えている部品は、作りによらず、出ていると数える', async () => {
  const E = 'role="alert" aria-label="エラー"';
  for (const html of [
    // 絵だけ、CSS の文字だけ、枠線の動く輪
    `<span ${E}><svg width="16" height="16"><circle cx="8" cy="8" r="8" fill="red"/></svg></span>`,
    `<style>.e::before{content:"失敗しました"}</style><div ${E} class="e"></div>`,
    `<div ${E} style="width:32px;height:32px;border:4px solid blue;border-radius:50%"></div>`,
    // 高さのない箱から、はみ出して見えている
    `<div ${E} style="position:fixed;top:0;right:0;height:0;width:300px"><div style="position:absolute;top:10px;right:10px">失敗しました</div></div>`,
    `<div ${E}><div style="float:left">失敗しました</div></div>`,
    // ダイアログの裏（aria-hidden が付く）
    `<div aria-hidden="true"><p ${E}>失敗しました</p></div><div role="dialog" aria-modal="true" aria-label="ヘルプ">使い方</div>`,
  ]) await shows(html, 'エラー', 'alert', true);
  // 本体を透明にして、見た目を別の要素に描かせる部品（MUI など）
  await shows('<label style="position:relative"><input type="checkbox" style="opacity:0"><span>□</span> 規約</label>', '□ 規約', 'checkbox', true);
  // 閉じた選択欄の選択肢
  await shows('<select aria-label="状態"><option>在籍</option><option>退会済み</option></select>', '退会済み', 'option', true);
});

test('名前は、全角と半角・大文字と小文字・空白の違いを見ない。必須・任意の印は、名前に数えない', async () => {
  await shows('<p role="alert" aria-label="入力エラー(必須)">失敗</p>', '入力エラー（必須）', 'alert', true);
  await shows('<button aria-label="ＣＳＶ出力">▼</button>', 'csv出力', 'button', true);
  await shows('<button><span>検 索</span></button>', '検索', 'button', true);
  await shows('<h1>注文<br>確認</h1>', '注文確認', 'heading', true);
  await shows('<p role="status" aria-label="読み込み中…">…</p>', '読み込み中...', 'status', true);
  await shows('<label>氏名 <span>必須</span> <input></label>', '氏名', 'textbox', true);
  await shows('<label>メール<span>*</span> <input></label>', 'メール', 'textbox', true);
  // 名前の記号を、書き方の決まりと読まない
  await shows('<button>a.b (1)</button>', 'a.b (1)', 'button', true);
  await fails(await page('<button>axb</button>'), '「a.b」（button）が表示されている', /見つからない/);
});

test('ない: 名前の付いていないダイアログや、進み具合の輪が出ていれば、その名前のものかもしれないので、ないとは言わない', async () => {
  await fails(await page('<div role="dialog" aria-modal="true"><h2>消してもよろしいですか</h2></div>'), '「削除の確認」（dialog）が表示されていない', /名前の付いていない dialog が表示されていて/);
  await fails(await page('<span role="progressbar" style="display:inline-block;width:40px;height:40px"></span>'), '「読み込み中」（progressbar）が表示されていない', /名前の付いていない progressbar が表示されていて/);
  await passes(await page('<div role="dialog" aria-label="宛先の追加">宛先</div>'), '「削除の確認」（dialog）が表示されていない');
});

test('透明な文字や、枠で切れて見えない文字は、出ているともいないとも決めない', async () => {
  const p = await page('<p role="alert" aria-label="エラー" style="color:transparent">失敗しました</p>');
  await fails(p, '「エラー」（alert）が表示されている', /見えているか決められない/);
  await fails(p, '「エラー」（alert）が表示されていない', /見えているか決められない/);
  await p.close();
});

test('出る・消えるのを、いつもの確かめの時間まで待つ', async () => {
  const p = await page('<p id="e" role="alert" aria-label="エラー">失敗</p>');
  await p.evaluate(() => setTimeout(() => document.getElementById('e')!.remove(), 400));
  assert.equal((await run(p, '「エラー」（alert）が表示されていない', 2000)).status, 'passed');
  await p.evaluate(() => setTimeout(() => { document.body.innerHTML = '<p role="alert" aria-label="エラー">失敗</p>'; }, 400));
  assert.equal((await run(p, '「エラー」（alert）が表示されている', 2000)).status, 'passed');
  await p.close();
});

test('埋め込みの枠の中も見る', async () => {
  const p = await page('<iframe width="400" height="200" srcdoc="<p role=alert aria-label=エラー>失敗</p>"></iframe>');
  await p.frames()[1].waitForSelector('p');
  await passes(p, '「エラー」（alert）が表示されている');
  await fails(p, '「エラー」（alert）が表示されていない', /表示されている/);
  await p.close();
});

test('書き出したテストも、同じ見方で確かめる', async () => {
  const p = await page('<p role="alert" aria-label="エラーメッセージ">名前は必須です</p>');
  const steps = [await passes(p, '「エラーメッセージ」（alert）が表示されている'), await passes(p, '「送信」（button）が表示されていない')];
  await p.close();
  const sc: ScenarioResult = { name: '役割', file: 'x.yaml', url: '/', tags: [], status: 'passed', steps, skipped: [], durationMs: 0 };
  const code = scenarioCode(sc);
  assert.match(code, /await seeRole\(page, 'alert', 'エラーメッセージ'\);/);
  assert.match(code, /await noRole\(page, 'button', '送信'\);/);
});

test('部品の名前に、画面に出ていない文字を入れない', async () => {
  // 送信中だけ見せる文字、読み上げない印（手順の名前は、読み上げの名前で書く）
  const button = '<button>送信<span style="display:none">中…</span></button>';
  await shows(button, '送信', 'button', true);
  await shows(button, '送信中…', 'button', false);
  await shows('<h1>注文一覧<span hidden>（0件）</span></h1>', '注文一覧', 'heading', true);
  await shows('<h1>注文一覧<span hidden>（0件）</span></h1>', '注文一覧（0件）', 'heading', false);
  await shows('<button><span style="display:none">保存</span><span>編集</span></button>', '編集', 'button', true);
  await shows('<button><span style="display:none">保存</span><span>編集</span></button>', '保存', 'button', false);
  await shows('<button>共有<span style="visibility:hidden">リンクを写す</span></button>', '共有', 'button', true);
  await shows('<a href="/m">もっと見る <span aria-hidden="true">→</span></a>', 'もっと見る', 'link', true);
  // 読み上げから外した所にあっても、見えていれば数える（ダイアログの裏、部品そのもの）
  await shows('<main aria-hidden="true"><button>送信</button></main>', '送信', 'button', true);
  await shows('<p role="alert" aria-label="エラー" aria-hidden="true">失敗しました</p>', 'エラー', 'alert', true);
  const p = await page('<main aria-hidden="true"><p role="alert">失敗しました</p></main>');
  await fails(p, '「エラー」（alert）が表示されていない', /名前の付いていない alert/);
  await p.close();
});

test('背景の色や絵で描いた印も、出ていると数える。白い置き場は数えない', async () => {
  const E = 'role="status" aria-label="読み込み中"';
  const DOT = 'width:16px;height:16px;border-radius:50%';
  for (const html of [
    `<div ${E}><div style="${DOT};background:blue"></div><div style="${DOT};background:blue"></div></div>`,
    `<span ${E} style="display:inline-block;width:40px;height:40px;background-color:blue;-webkit-mask:linear-gradient(#000,#000)"></span>`,
    `<div ${E} style="width:40px;height:40px;border-radius:50%;background:conic-gradient(blue,transparent)"></div>`,
    `<div ${E}><div style="height:10px;background:#ccc"></div><span style="${SR}">読み込み中</span></div>`,
    `<style>.r::after{content:"";display:block;width:32px;height:32px;border:4px solid blue;border-radius:50%}</style><div ${E} class="r"></div>`,
    `<div style="background:#333;padding:20px"><div ${E} style="width:200px;height:6px;background:#fff"></div></div>`,
    `<div ${E} style="${DOT};box-shadow:0 0 0 3px blue"></div>`,
    `<div style="background:linear-gradient(red,blue)"><div ${E} style="min-height:40px;background:#fff"></div></div>`,
  ]) await shows(html, '読み込み中', 'status', true);
  for (const html of [
    `<div ${E} style="min-height:40px;background:#fff"></div>`,
    `<div style="background:#eee"><div ${E} style="min-height:40px;background:#eee"></div></div>`,
    `<div ${E} style="min-height:40px;background:rgba(0,0,0,0)"><div style="background:red;height:0"></div></div>`,
    `<div ${E} style="opacity:0"><div style="${DOT};background:blue"></div></div>`,
    `<div ${E} style="min-height:40px;box-shadow:0 0 #0000,0 0 #0000"></div>`,
    `<style>.f::after{content:"";display:block;height:0;background:red}</style><div ${E} style="min-height:40px" class="f"></div>`,
  ]) await shows(html, '読み込み中', 'status', false);
  // 名前のない骨組みも、頼んだものかもしれない。見えているか決められないものも同じ
  for (const html of [`<div role="status"><div style="height:10px;background:#ccc"></div><span style="${SR}">読み込み中</span></div>`, '<div role="status" style="color:transparent">処理しています</div>']) {
    const p = await page(html);
    await fails(p, '「読み込み中」（status）が表示されていない', /名前の付いていない status/);
    await p.close();
  }
  // 大きさのない部品から、はみ出して描く輪は、見えているか決めない
  const p = await page(`<style>.z::after{content:"";position:absolute;width:32px;height:32px;border:4px solid blue}</style><span ${E} class="z"></span>`);
  await fails(p, '「読み込み中」（status）が表示されていない', /見えているか決められない/);
  await fails(p, '「読み込み中」（status）が表示されている', /見えているか決められない/);
  await p.close();
});

test('見た目を別の要素に描く入力の部品は、代わりの見た目か、包む所で見る', async () => {
  const input = (type: string, more = '') => `<label><input type="${type}" ${more}> 通知</label>`;
  const SWITCH = '<style>.sw{position:relative;display:inline-block;width:60px;height:34px}.sw input{opacity:0;width:0;height:0}.sl{position:absolute;inset:0;background:#ccc}</style>';
  // 本体は透明で大きさ0、見た目はとなりの span（W3Schools の切り替え）
  await shows(`${SWITCH}<label class="sw"><input type="checkbox" aria-label="通知"><span class="sl"></span></label>`, '通知', 'checkbox', true);
  await shows(`${SWITCH}<div class="sw"><input type="checkbox" aria-label="通知"><span class="sl"></span></div>`, '通知', 'checkbox', true);
  await shows(`<input type="checkbox" id="a" style="position:absolute;left:-9999px"><button>保存</button><label for="a" style="border:1px solid">通知</label>`, '通知', 'checkbox', true);
  await shows(`<div style="width:300px;height:32px;border:1px solid;position:relative"><input role="combobox" aria-label="都道府県" aria-expanded="false" style="opacity:0;width:100%"><span>東京都</span></div>`, '都道府県', 'combobox', true);
  // 閉じた引き出しと、透明で閉じた窓の中
  for (const closed of ['position:fixed;left:0;top:0;width:300px;transform:translateX(-100%)', 'position:fixed;left:-300px;top:0;width:300px', 'position:fixed;inset:20px;opacity:0;pointer-events:none']) {
    await shows(`<h1>商品</h1><aside style="${closed}">${input('checkbox')}</aside>`, '通知', 'checkbox', false);
    await shows(`<h1>商品</h1><aside style="${closed}">${input('checkbox', 'role="switch"')}</aside>`, '通知', 'switch', false);
    await shows(`<h1>商品</h1><aside style="${closed}"><label>並び順 <select><option>新しい順</option></select></label></aside>`, '並び順', 'combobox', false);
  }
  await shows('<main aria-hidden="true"><div style="height:40px;border:1px solid"><input type="checkbox" aria-label="通知" style="display:none"></div></main>', '通知', 'checkbox', false);
  // 見た目がどこにもなければ、決めない。広い所や、ほかの部品もある所の文字は、その部品の見た目ではない
  const NONE = '<input type="checkbox" aria-label="通知" style="opacity:0">';
  for (const html of [`<div style="height:40px">${NONE}</div>`, `<div style="height:300px">説明の文${NONE}</div>`, `<div style="height:40px"><button>検索</button>${NONE}</div>`,
    // となりの文字も、広い帯の色も、チェックの見た目ではない
    `<div style="height:40px">在庫のある商品${NONE}</div>`, `<div style="height:40px;background:#eee">${NONE}</div>`, `<div style="width:60px;height:40px;border:1px solid"><button>×</button>${NONE}</div>`]) {
    const p = await page(html);
    await fails(p, '「通知」（checkbox）が表示されている', /見えているか決められない/);
    await fails(p, '「通知」（checkbox）が表示されていない', /見えているか決められない/);
    await p.close();
  }
  const p = await page('<div style="height:300px;border:1px solid"><input role="combobox" aria-label="都道府県" style="opacity:0"></div>');
  await fails(p, '「都道府県」（combobox）が表示されていない', /見えているか決められない/);
  await p.close();
});

test('中に何も出ていない見出しとダイアログは、出ているとは数えない', async () => {
  for (const [role, tag] of [['heading', 'h2'], ['dialog', 'div role="dialog"']]) {
    const end = tag.split(' ')[0];
    await shows(`<${tag} aria-label="確認" style="min-height:24px"><span style="display:none">失敗</span></${end}>`, '確認', role, false);
    await shows(`<${tag} aria-label="確認" style="min-height:24px"><svg width="16" height="16"><rect width="16" height="16"/></svg></${end}>`, '確認', role, true);
  }
});

test('半角カナの名前も、同じ名前とみなす', async () => {
  await shows('<button>ｷｬﾝｾﾙ</button>', 'キャンセル', 'button', true);
  await shows('<button aria-label="ﾀﾞｳﾝﾛｰﾄﾞ"><svg width="16" height="16"><rect width="16" height="16"/></svg></button>', 'ダウンロード', 'button', true);
  await shows('<button>ダウンロード</button>', 'ﾀﾞｳﾝﾛｰﾄﾞ', 'button', true);
  await shows('<button>㈱青空を選ぶ</button>', '㈱青空を選ぶ', 'button', true);
});
