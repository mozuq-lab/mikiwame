// 「「氏名」が空欄である」の確かめ。欄の値がないことを、モデルを使わずに見る

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep, resolveStep } from '../src/steps.ts';
import { scenarioCode } from '../src/export.ts';
import type { ScenarioResult } from '../src/runner.ts';

/** モデルの代わり（判定を引き受ける） */
class Judge extends LexicalDecider {
  override readonly judges = true;
}

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

const PAGE = `<!doctype html><html lang="ja"><head><title>登録</title></head><body><main><h1>登録</h1><form onsubmit="return false">
<p><label>氏名 <input id="name"></label></p>
<p><label>電話番号 <input id="tel" value="03-1234-5678"></label></p>
<p><label>パスワード <input id="pw" type="password" value="himitsu99"></label></p>
<p><label>備考 <textarea id="memo"></textarea></label></p>
<p><label>あいさつ <input value="  "></label></p>
<p><label>生年月日 <input id="birth" type="date"></label></p>
<p><label>都道府県 <select><option value="">選択してください</option><option>東京都</option></select></label></p>
<p><label>区分 <select><option></option><option>法人</option></select></label></p>
<p><span id="n">紹介文</span><span contenteditable="true" role="textbox" aria-labelledby="n" style="display:inline-block;min-width:80px;min-height:20px"></span></p>
<p><label><input type="checkbox"> 規約に同意する</label></p>
<button type="button" onclick="setTimeout(() => { tel.value = '' }, 400)">リセット</button>
<a href="#x">氏名</a>
</form></main></body></html>`;

async function page(): Promise<Page> {
  const p = await browser.newPage();
  await p.setContent(PAGE);
  return p;
}
const agentOn = (p: Page, expectTimeout = 300) => new Agent(p, { decider: new LexicalDecider(), minProbability: 0, expectTimeout });
const run = (agent: Agent, text: string, i = 0) => agent.run(parseStep(text), text, i);

test('「空欄である」を、欄の値がないことの確かめと読む', () => {
  const empty = (text: string, target: string) => assert.deepEqual(parseStep(text), { kind: 'expectState', text, target, state: 'empty' }, text);
  empty('「氏名」が空欄である', '「氏名」');
  empty('「氏名」が空欄になっている', '「氏名」');
  empty('「氏名」は空欄のままである', '「氏名」');
  empty('「氏名」の欄が空である', '「氏名」の欄');
  empty('「氏名」の入力欄が空になっている', '「氏名」の入力欄');
  empty('「氏名」が空欄に戻っている', '「氏名」');
  empty('確認: 「氏名」が空欄である', '「氏名」');
  assert.deepEqual(parseStep({ expect_state: '氏名', state: 'empty' }), { kind: 'expectState', text: '「氏名」が空欄である', target: '「氏名」', state: 'empty' });
});

test('「」の名前1つだけで欄を指した文のほかは、これまでどおりモデルに判定させる', () => {
  // 欄のことと言っていない「空」と、打ち消し
  for (const t of ['カートが空になっている', '確認: カートが空である', '「氏名」が空欄ではない', '「氏名」が空欄になっていない']) assert.equal(parseStep(t).kind, 'expect', t);
  // どの欄のことかが、「」の名前だけでは決まらない。1つだけを見て通すと、ほかの欄の値に気づけない
  for (const t of ['氏名と電話番号が空欄である', '氏名、電話番号が空欄である', '「氏名」と「電話番号」が空欄である', '入力欄が空欄である', 'フォームの入力欄が空である', 'すべての欄が空である', '「氏名」以外の欄が空欄である', '「氏名」の下の欄が空である', '「本人」の「氏名」が空欄である', 'エラー欄が空である', '氏名の入力欄が空になっている']) assert.equal(parseStep(t).kind, 'expect', t);
});

test('「空欄にする」は、欄を押すのではなく、空にする', () => {
  for (const t of ['「氏名」を空欄にする', '「氏名」の欄を空欄にする']) assert.deepEqual([parseStep(t).kind, (parseStep(t) as { value?: string }).value], ['fill', ''], t);
  // どの欄のことか、1つに決まらない文では、1つだけを空にして通さない
  for (const t of ['すべての欄を空欄にする', '氏名と電話番号を空欄にする', '入力欄を空欄にする', '「氏名」と「住所」を空欄にする']) assert.notEqual(parseStep(t).kind, 'fill', t);
});

test('値のない欄だけを、モデルを呼ばずに空欄とみなす', async () => {
  const p = await page();
  const agent = agentOn(p);
  for (const [i, t] of ['「氏名」が空欄である', '「備考」が空欄である', '「生年月日」が空欄である', '「区分」が空欄である'].entries()) {
    const r = await run(agent, t, i);
    assert.equal(r.status, 'passed', `${t}: ${r.error}`);
    assert.equal(r.modelCalls, 0, t);
  }
  for (const [t, why] of [['「電話番号」が空欄である', /「電話番号」は空欄ではない（いまの値: 「03-1234-5678」）/], ['「都道府県」が空欄である', /空欄ではない（いまの値: 「選択してください」）/], ['「あいさつ」が空欄である', /空欄ではない（空白だけが入っている）/]] as const) {
    const r = await run(agent, t, 9);
    assert.equal(r.status, 'failed', t);
    assert.equal(r.failure, 'state-mismatch', t);
    assert.match(r.error ?? '', why);
  }
  await p.close();
});

test('パスワードの欄に値があるときは、その値を文に出さない', async () => {
  const p = await page();
  const r = await run(agentOn(p), '「パスワード」が空欄である');
  assert.equal(r.status, 'failed');
  assert.match(r.error ?? '', /「パスワード」は空欄ではない（値が入っている）/);
  assert.doesNotMatch(JSON.stringify(r), /himitsu/);
  await p.close();
});

test('欄が、日付や数として読めない文字を持っているときは、空欄とみなさない', async () => {
  const p = await page();
  await p.setContent('<label>個数 <input id="n" type="number"></label>');
  await p.locator('#n').pressSequentially('1e');
  assert.equal(await p.locator('#n').inputValue(), '');
  const r = await run(agentOn(p), '「個数」が空欄である');
  assert.equal(r.status, 'failed');
  assert.match(r.error ?? '', /空欄ではない（読めない文字が入っている）/);
  await p.close();
});

/** 画面 html で、文 text を、規則ではなくモデルに判定させるか */
async function judged(html: string, text: string): Promise<void> {
  const p = await browser.newPage();
  await p.setContent(`<main><h1>登録</h1>${html}</main>`);
  const r = await run(new Agent(p, { decider: new Judge(), minProbability: 0, expectTimeout: 300 }), text);
  assert.equal(r.via, 'model', `${text}: ${html}`);
  assert.ok(r.modelCalls > 0);
  // モデルなしの設定では、通さない
  assert.equal((await run(agentOn(p), text)).status, 'failed', html);
  await p.close();
}
const decided = async (html: string, text: string, status: string) => {
  const p = await browser.newPage();
  await p.setContent(`<main><h1>登録</h1>${html}</main>`);
  const r = await run(agentOn(p), text);
  assert.equal(r.status, status, `${text}: ${html}: ${r.error}`);
  assert.equal(r.via, 'label', html);
  await p.close();
};

test('名前がちょうど同じ入力欄が1つに決まらなければ、モデルに判定させる', async () => {
  await judged('<dl><dt>電話番号</dt><dd>06-1234-5678</dd></dl><label>携帯電話番号 <input></label>', '「電話番号」が空欄である');
  await judged('<label>氏名（全角） <input></label><label>氏名（カナ） <input value="ヤマダ"></label>', '「氏名」が空欄である');
  await judged('<fieldset><legend>本人</legend><label>氏名 <input></label></fieldset><fieldset><legend>配偶者</legend><label>氏名 <input value="山田花子"></label></fieldset>', '「氏名」が空欄である');
  await judged('<div style="position:absolute;left:-9999px"><label>会社名 <input></label></div><label>会社名 <input value="青空商事"></label>', '「会社名」が空欄である');
  await judged('<label><input type="checkbox" value=""> 規約に同意する</label><button>リセット</button>', '「規約に同意する」が空欄である');
  await judged('<label>氏名 <input></label>', '「住所」が空欄である');
});

test('開いたダイアログの欄だけを見る。裏にある、同じ名前の欄は数えない', async () => {
  const both = (front: string, behind: string) => `<label>氏名 <input value="${behind}"></label><div role="dialog" aria-modal="true" aria-label="追加" style="position:fixed;inset:0;background:#fff"><label>氏名 <input value="${front}"></label></div>`;
  await decided(both('', '山田'), '「氏名」が空欄である', 'passed');
  await decided(both('山田', ''), '「氏名」が空欄である', 'failed');
});

test('名前に付いた必須・任意の印は、名前に数えない', async () => {
  for (const mark of ['<span>必須</span>', '<span>*</span>', '（任意）', ' ※']) {
    await decided(`<label>氏名${mark} <input></label>`, '「氏名」が空欄である', 'passed');
    await decided(`<label>氏名${mark} <input value="山田"></label>`, '「氏名」が空欄である', 'failed');
  }
  await decided('<label>* 氏名 <input></label>', '「氏名」が空欄である', 'passed');
  // 「任意保険」の「任意」は、名前の一部
  await judged('<label>任意保険 <input></label>', '「保険」が空欄である');
});

test('選んだ値を、入力欄の外に出す部品は、欄の値が空でも、空欄と決めずにモデルに判定させる', async () => {
  // react-select、Ant Design
  await judged('<label for="a">都道府県</label><div><div>東京都</div><input id="a" role="combobox" aria-expanded="false" aria-haspopup="true"></div>', '「都道府県」が空欄である');
  await judged('<label for="a">都道府県</label><div><input id="a" role="combobox" aria-expanded="false"><span>東京都</span></div>', '「都道府県」が空欄である');
  // Vuetify 2
  await judged('<div role="button" aria-haspopup="listbox"><label for="a">支払方法</label><div><div>銀行振込</div><input id="a" readonly></div></div>', '「支払方法」が空欄である');
  // 外の箱に役割があるもの
  await judged('<div role="combobox" aria-expanded="false"><input aria-label="取引先"><span>青空商事</span></div>', '「取引先」が空欄である');
  await judged('<div role="combobox" aria-label="取引先" aria-expanded="false" aria-haspopup="listbox"><input value="青空商事"></div>', '「取引先」が空欄である');
  await judged('<div role="spinbutton" aria-label="人数" aria-valuenow="3" tabindex="0"><input value="3" tabindex="-1" aria-hidden="true"></div>', '「人数」が空欄である');
  // 役割の書いていない、札の並ぶ欄
  await judged('<div><label for="a">タグ</label><div><span>重要</span><span>至急</span><input id="a"></div></div>', '「タグ」が空欄である');
  // 書式つきの欄は、画像や案内文が入っていることがある
  await judged('<p id="l">署名</p><div contenteditable="true" role="textbox" aria-labelledby="l"><p><img alt="" src="x.png" width="80" height="30"></p></div>', '「署名」が空欄である');
  // 値が入っているのは、部品の作りによらず、空欄ではない
  await decided('<label>会員番号 <input readonly value="M-001"></label>', '「会員番号」が空欄である', 'failed');
});

test('欄の前にある、名前や見出し、ほかの欄は、札とは数えない', async () => {
  await decided('<p>全角で入れてください</p><label for="a">氏名</label><input id="a"><label for="b">住所</label><input id="b" value="大阪">', '「氏名」が空欄である', 'passed');
  await decided('<label for="b">住所</label><input id="b" value="大阪"><label for="a">氏名</label><input id="a"><span>20文字まで</span>', '「氏名」が空欄である', 'passed');
  await decided('<div><span>氏名</span><input aria-label="氏名"></div>', '「氏名」が空欄である', 'passed');
});

test('空になるのを、いつもの確かめの時間まで待つ', async () => {
  const p = await page();
  const agent = agentOn(p, 2000);
  await run(agent, '「リセット」をクリック');
  const r = await run(agent, '「電話番号」が空欄である', 1);
  assert.equal(r.status, 'passed', r.error);
  await p.setContent('<label>氏名 <input id="n" value="山田"></label>');
  await p.evaluate(() => setTimeout(() => { (document.getElementById('n') as HTMLInputElement).value = ''; }, 1200));
  assert.equal((await run(agent, '「氏名」が空欄である', 2)).status, 'passed');
  await p.close();
});

test('「空欄である」の確かめを、Playwright Test のコードに書き出す', async () => {
  const p = await page();
  const agent = agentOn(p);
  const steps = [await run(agent, '「氏名」が空欄である'), await run(agent, '「区分」が空欄である', 1), await run(new Agent(p, { decider: new Judge(), minProbability: 0, noulThreshold: 0, expectTimeout: 300 }), '「紹介文」が空欄である', 2)];
  await p.close();
  const sc: ScenarioResult = { name: '空欄', file: 'x.yaml', url: '/', tags: [], status: 'passed', steps, skipped: [], durationMs: 0 };
  const code = scenarioCode(sc);
  assert.match(code, /await noEntry\(.*氏名.*, '氏名'\);/);
  assert.match(code, /await noEntry\(.*区分.*, '区分'\);/);
  assert.match(code, /await judge\(page, '「紹介文」が空欄である'\);/);
});

test('空の「」で値を確かめる手順は、空欄の書き方を知らせて止める', () => {
  assert.throws(() => resolveStep(parseStep('「氏名」が「」になっている'), {}), /確かめる文字が空です.*「「氏名」が空欄である」と書く/);
  assert.throws(() => resolveStep(parseStep('「」と表示されている'), {}), /確かめる文字が空です: 「」と表示されている$/);
});

test('動作のあとの様子を書いた文は、動作を落として確かめだけにせず、これまでどおり止める', () => {
  for (const t of ['入力画面を開くと氏名欄が空欄である', '入力画面を開くと「氏名」が空欄である', '画面を開いてから「氏名」が空欄である', '画面を開いたら、「氏名」が空欄である', '「リセット」を押したら「氏名」が空欄になる']) assert.throws(() => parseStep(t), /動作が2つ以上|読み切れない/, t);
  // 動作の言葉を知らないものは、これまでどおりモデルに判定させる
  assert.equal(parseStep('条件を消したら氏名欄が空欄である').kind, 'expect');
});

test('欄のまわりに名前ではない文字があれば、選んだ値かもしれないので、モデルに判定させる', async () => {
  for (const html of [
    // 札と欄が、別の箱に入る作り（PrimeNG・PrimeReact の Chips、react-tag-input）
    '<label for="k">対象</label><ul><li><span>重要</span></li><li><input id="k"></li></ul>',
    '<div><span><span>重要</span><a href="#">x</a></span><div style="display:inline"><input aria-label="対象"></div></div>',
    // 値が欄のうしろにある作り（Primer、vue-multiselect）
    '<label for="k">対象</label><div><div><input id="k"><span>重要</span></div></div>',
    '<label for="k">対象</label><div><div><div style="order:1"><input id="k"></div><span>重要</span></div></div>',
    // 押すと消える札。欄の名前と同じ言葉の札
    '<label for="k">対象</label><div><button type="button">重要 ×</button><input id="k"></div>',
    '<label for="k">対象</label><div><img alt="山田" width="20" height="20"><input id="k"></div>',
    '<div><label for="k">対象</label><span>重要</span><input id="k"></div>',
  ]) await judged(html, '「対象」が空欄である');
  await judged('<label for="k">部門（営業・開発）</label><div><span>営業</span><input id="k"></div>', '「部門（営業・開発）」が空欄である');
});

test('欄の名前・印・記号・うしろのボタンが並ぶだけの、ふつうの欄は、規則で決める', async () => {
  for (const [html, name] of [
    ['<div><label for="k">氏名 <b>必須</b></label><input id="k"></div><div><label>電話 <input value="03"></label></div>', '氏名'],
    ['<div><span>氏名</span><span>（必須）</span><input aria-label="氏名（必須）"></div><p>説明の文</p>', '氏名'],
    ['<form><h2>検索</h2><input aria-label="キーワード"><button>検索</button></form><p>12件</p>', 'キーワード'],
    ['<label for="k">郵便番号</label><div><input id="k"><button type="button">住所を探す</button></div>', '郵便番号'],
    ['<label for="k">金額</label><div><span>¥</span><input id="k"></div>', '金額'],
    ['<span>金額</span> <input aria-label="下限"> 〜 <input aria-label="上限">', '上限'],
    ['<table><tr><th>氏名</th><td><input aria-label="氏名"></td></tr><tr><th>電話</th><td>03</td></tr></table>', '氏名'],
    ['<label for="k">氏名</label><div><input id="k" aria-describedby="e"><p id="e">必須です</p></div>', '氏名'],
    ['<label for="k">氏名</label><div><input id="k" aria-describedby="e"><span id="e">必須です</span></div>', '氏名'],
    ['<label for="k">氏名</label><div><span style="display:none">重要</span><input id="k"></div>', '氏名'],
    ['<div><p>説明の文</p><input aria-label="氏名"></div>', '氏名'],
    // ほかの欄に付いた文字
    ['<div><input aria-label="氏名"><div><input aria-label="住所" value="大阪"><span>番地まで</span></div></div>', '氏名'],
    ['<div><div><input aria-label="住所" value="大阪"><span>番地まで</span></div><input aria-label="氏名"></div>', '氏名'],
  ]) await decided(html, `「${name}」が空欄である`, 'passed');
});

test('選択欄は、空白だけの選択肢を選んでいれば、空欄とみなす', async () => {
  for (const blank of ['&nbsp;', '　']) await decided(`<label>区分 <select><option value="">${blank}</option><option>法人</option></select></label>`, '「区分」が空欄である', 'passed');
  await decided('<label>区分 <select><option value="">-</option><option>法人</option></select></label>', '「区分」が空欄である', 'failed');
});
