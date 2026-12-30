// 文字の確かめ：区画や欄を指定して確かめる書き方と、短い文字がほかの語の一部にしか当たらなかったときの注意

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';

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

// 審査の状態を出す画面：説明文と項目名の中に「完了」があるが、状態はまだ変わっていない
const JUDGE = `<main>
  <p>完了は『担当者が報告を承認した』状態です。</p>
  <dl><dt>完了条件</dt><dd>数と日付</dd><dt>状態</dt><dd>担当の確認待ち</dd></dl>
  <section><h2>審査の結果</h2><p>判定: 未</p><label>メモ <input value="再確認する"></label></section>
  <section hidden><h2>隠れた区画</h2><p>完了</p></section>
</main>`;

const run = (agent: Agent, text: string) => agent.run(parseStep(text), text, 0);

test('区画や欄を指定する書き方を、文字の確かめとして読む', () => {
  assert.deepEqual(parseStep('［審査の結果］に「判定: 未」と表示されている'), { kind: 'expectText', text: '［審査の結果］に「判定: 未」と表示されている', value: '判定: 未', negate: false, scope: '審査の結果' });
  assert.deepEqual(parseStep('「状態」の欄に「完了」と表示されている'), { kind: 'expectText', text: '「状態」の欄に「完了」と表示されている', value: '完了', negate: false, scope: '状態' });
  assert.deepEqual(parseStep('「状態」の欄に「完了」が表示されていない'), { kind: 'expectText', text: '「状態」の欄に「完了」が表示されていない', value: '完了', negate: true, scope: '状態' });
  assert.deepEqual(parseStep('確認: 「審査の結果」の区画に「判定: 未」と表示されている'), { kind: 'expectText', text: '確認: 「審査の結果」の区画に「判定: 未」と表示されている', value: '判定: 未', negate: false, scope: '審査の結果' });
  const wait = parseStep('「状態」の欄に「完了」と表示されるまで60秒待つ');
  assert.deepEqual(wait, { kind: 'expectText', text: '「状態」の欄に「完了」と表示されるまで60秒待つ', value: '完了', negate: false, scope: '状態', timeoutMs: 60_000 });
  assert.deepEqual(parseStep({ expect_text: '完了', in: '状態' }), { kind: 'expectText', text: '「状態」の欄に「完了」と表示されている', value: '完了', negate: false, scope: '状態' });
});

test('欄を指定すると、その項目の値だけを見る。説明文の中の同じ文字には当たらない', async () => {
  const page = await pageWith(JUDGE);
  const agent = new Agent(page, { decider: new LexicalDecider(), expectTimeout: 300 });
  const r = await run(agent, '「状態」の欄に「完了」と表示されている');
  assert.equal(r.status, 'failed');
  assert.equal(r.failure, 'text-missing');
  assert.match(r.error ?? '', /「状態」の欄に「完了」が見つからない/);
  assert.equal((await run(agent, '「状態」の欄に「担当の確認待ち」と表示されている')).status, 'passed');
  assert.equal((await run(agent, '「状態」の欄に「完了」が表示されていない')).status, 'passed');
  await page.close();
});

test('区画は見出しで指定でき、区画の中の入力欄の値も見る。隠れた区画は見ない', async () => {
  const page = await pageWith(JUDGE);
  const agent = new Agent(page, { decider: new LexicalDecider(), expectTimeout: 300 });
  assert.equal((await run(agent, '［審査の結果］に「判定: 未」と表示されている')).status, 'passed');
  assert.equal((await run(agent, '［審査の結果］に「再確認する」と表示されている')).status, 'passed');
  assert.equal((await run(agent, '［審査の結果］に「担当の確認待ち」と表示されている')).status, 'failed');
  const hidden = await run(agent, '［隠れた区画］に「完了」と表示されている');
  assert.equal(hidden.status, 'failed');
  assert.match(hidden.error ?? '', /「隠れた区画」という区画・欄が画面にない/);
  await page.close();
});

test('短い文字が、ほかの語の一部にしか当たらずに通ったときは、注意を付ける。独立した表示に当たれば付けない', async () => {
  const page = await pageWith(JUDGE);
  const agent = new Agent(page, { decider: new LexicalDecider(), expectTimeout: 300 });
  const r = await run(agent, '「完了」と表示されている');
  assert.equal(r.status, 'passed');
  assert.equal(r.warnings?.length, 1, String(r.warnings));
  assert.match(r.warnings![0], /^「完了」は、ほかの語の一部にしか当たっていない（「完了条件」「完了は『担当者が報告/);
  // 長い文字や、括弧や空白で区切られた表示に当たったときは、付けない
  assert.equal((await run(agent, '「担当の確認待ち」と表示されている')).warnings, undefined);
  await page.setContent('<main><p>状態: 承認（完了）</p><p>完了条件</p></main>');
  assert.equal((await run(agent, '「完了」と表示されている')).warnings, undefined);
  await page.close();
});

test('ないはずの短い文字が、ほかの語の一部にあって失敗したときは、そのことをエラーの文に添える', async () => {
  const page = await pageWith(JUDGE);
  const agent = new Agent(page, { decider: new LexicalDecider(), expectTimeout: 300 });
  const r = await run(agent, '「完了」が表示されていない');
  assert.equal(r.status, 'failed');
  assert.match(r.error ?? '', /ほかの語の一部にだけある（「完了条件」/);
  await page.close();
});

test('項目名と入力欄を1つずつ包んだフォームでも、欄を指定した確かめは、その欄の値だけを見る', async () => {
  const pair = (tag: string, name: string, value: string, id: string) => `<${tag}><label for=${id}>${name}</label> <input id=${id} value=${value}></${tag}>`;
  const forms: Record<string, string> = {
    'p で包む': pair('p', '会社名', '青空', 'a') + pair('p', '部署', '営業', 'b'),
    'div で包む': pair('div', '会社名', '青空', 'a') + pair('div', '部署', '営業', 'b'),
    'ラベルが入力欄を包む': '<p><label>会社名 <input value=青空></label></p><p><label>部署 <input value=営業></label></p>',
    'ラベルでない項目名': '<p><span>会社名</span> <input value=青空></p><p><span>部署</span> <input value=営業></p>',
    '選択欄': '<p><label for=a>会社名</label> <select id=a><option>青空<option>海</select></p><p><label for=b>部署</label> <select id=b><option>営業<option>総務</select></p>',
  };
  for (const [name, html] of Object.entries(forms)) {
    const page = await pageWith(`<main><h1>登録</h1>${html}</main>`);
    const agent = new Agent(page, { decider: new LexicalDecider(), expectTimeout: 200 });
    const got = [];
    for (const t of ['「会社名」の欄に「青空」と表示されている', '「会社名」の欄に「営業」と表示されている', '「会社名」の欄に「営業」が表示されていない', '「会社名」の欄に「青空」が表示されていない']) got.push((await run(agent, t)).status);
    assert.deepEqual(got, ['passed', 'failed', 'passed', 'failed'], name);
    await page.close();
  }
});

/** 欄を指定した確かめの表。作り、画面、欄の名前、その欄にある文字、その欄にない文字（ほかの欄にはある） */
const FIELDS: [form: string, html: string, field: string, has: string[], not: string[]][] = [
  // 名前の横に付くチェックボックス・ボタン・隠した欄は、その欄の値ではない。隣の値まで見る
  ['チェックボックスの付いた表の行', '<table><tr><td><input type=checkbox> 牛乳を買う</td><td>未完了</td></tr><tr><td><input type=checkbox checked> パンを買う</td><td>済み</td></tr></table>', '牛乳を買う', ['未完了'], ['済み']],
  ['チェックボックスの付いたリスト', '<ul><li><label><input type=checkbox> 牛乳を買う</label> <span>未完了</span></li><li><label><input type=checkbox> パンを買う</label> <span>済み</span></li></ul>', '牛乳を買う', ['未完了'], ['済み']],
  ['label for のチェックボックスのリスト', '<ul><li><div><input type=checkbox id=a><label for=a>牛乳を買う</label></div><span>未完了</span></li><li><div><input type=checkbox id=b><label for=b>パンを買う</label></div><span>済み</span></li></ul>', '牛乳を買う', ['未完了'], ['済み']],
  ['ボタンの付いた名前', '<section><div>配送先 <input type=button value=変更></div><div>東京都港区</div></section><section><div>請求先 <input type=button value=変更></div><div>大阪市北区</div></section>', '配送先', ['東京都港区'], ['大阪市北区']],
  ['隠した欄の付いた名前', '<table><tr><td>帆布トート<input type=hidden name=id value=12></td><td>7,600円</td></tr><tr><td>革財布<input type=hidden name=id value=13></td><td>9,800円</td></tr></table>', '帆布トート', ['7,600円'], ['9,800円', '12']],
  ['名前と数量が同じ枠にあるカートの行', '<table><tr><td>帆布トート <input type=number value=2></td><td>7,600円</td></tr><tr><td>革財布 <input type=number value=1></td><td>9,800円</td></tr></table>', '帆布トート', ['7,600円', '2'], ['9,800円']],
  ['名前と数量が同じ枠にあるカートのリスト', '<ul><li><div>帆布トート <input type=number value=2></div><div>7,600円</div></li><li><div>革財布 <input type=number value=1></div><div>9,800円</div></li></ul>', '帆布トート', ['7,600円', '2'], ['9,800円']],
  ['フォームの中のチェックボックス', '<form><p><label><input type=checkbox> 規約に同意する</label></p><p><label>会社名 <input value=青空></label></p></form>', '規約に同意する', [], ['青空']],
  // 空の欄は、空のまま。ほかの欄まで広げない
  ['空の欄（label だけを包む div）', '<form><div class=row><div class=c2><label for=a>会社名</label></div><div class=c10><input id=a></div></div><div class=row><div class=c2><label for=b>部署</label></div><div class=c10><input id=b value=営業></div></div></form>', '会社名', [], ['営業']],
  ['空の欄（span と input）', '<p><span>会社名</span> <input></p><p><span>部署</span> <input value=営業></p>', '会社名', [], ['営業']],
  ['空の欄（表）', '<table><tr><td>会社名</td><td><input></td></tr><tr><td>部署</td><td><input value=営業></td></tr></table>', '会社名', [], ['営業']],
  ['空の欄（4列の表）', '<table><tr><th>会社名</th><td><input></td><th>部署</th><td><input value=営業></td></tr></table>', '会社名', [], ['営業']],
  ['空の選択欄', '<p><span>会社名</span> <select><option></option><option>青空</option></select></p><p><span>部署</span> <select><option>営業</option></select></p>', '会社名', [], ['営業']],
  ['空の自前の入力欄', '<div><span>会社名</span><div contenteditable></div></div><div><span>部署</span><div contenteditable>営業</div></div>', '会社名', [], ['営業']],
  ['空の表示（表）', '<table><tr><td>備考</td><td></td></tr><tr><td>部署</td><td>営業</td></tr></table>', '備考', [], ['営業']],
  ['空の表示（div の並び）', '<div><div class=r><span>備考</span><span></span></div><div class=r><span>部署</span><span>営業</span></div></div>', '備考', [], ['営業']],
  // 値があるときは、これまでどおり
  ['label だけを包む div', '<form><div class=row><div class=c2><label for=a>会社名</label></div><div class=c10><input id=a value=青空></div></div><div class=row><div class=c2><label for=b>部署</label></div><div class=c10><input id=b value=営業></div></div></form>', '会社名', ['青空'], ['営業']],
  ['名前だけを包んだ div のとなりの値', '<div><div><div><b>状態</b></div><div>完了</div></div><div><div><b>担当</b></div><div>山田</div></div></div>', '状態', ['完了'], ['山田']],
  ['印のアイコンの付いた名前', '<section><div><span>状態</span><span class=icon></span></div><div>完了</div></section>', '状態', ['完了'], []],
  ['必須の印が label の中にある', '<p><label for=a>会社名 <span>必須</span></label> <input id=a value=青空></p><p><label for=b>部署 <em>*</em></label> <input id=b value=営業></p>', '会社名', ['青空'], ['営業']],
  // 名前に付いたアイコンや、絵だけのボタンは、値の所ではない
  ['アイコンの付いた名前（grid）', '<div class=g><div class=k><svg width=9 height=9></svg><span>支払い状況</span></div><div class=v>未払い</div><div class=k><svg width=9 height=9></svg><span>担当</span></div><div class=v>山田</div></div>', '支払い状況', ['未払い'], ['山田']],
  ['絵だけのボタンの付いた名前（grid）', '<div class=g><div class=k><span>支払い状況</span><button aria-label=説明><svg width=9 height=9></svg></button></div><div class=v>未払い</div><div class=k><span>担当</span><button aria-label=説明><svg width=9 height=9></svg></button></div><div class=v>山田</div></div>', '支払い状況', ['未払い'], ['山田']],
  ['アイコンの付いた名前（4列の表）', '<table><tr><th><i></i><span>支払い状況</span></th><td>未払い</td><th><i></i><span>担当</span></th><td>山田</td></tr></table>', '支払い状況', ['未払い'], ['山田']],
  ['アイコンの付いた名前（見出しのない4列の表。どこまでが値かは決まらないので、行の全体を見る）', '<table><tr><td><i></i><span>支払い状況</span></td><td>未払い</td><td><i></i><span>担当</span></td><td>山田</td></tr><tr><td><i></i><span>発送</span></td><td>済み</td><td><i></i><span>店舗</span></td><td>東京</td></tr></table>', '支払い状況', ['未払い'], ['済み']],
  ['名前と値の両方にアイコン', '<div><div class=r><div><i></i><span>支払い状況</span></div><div><i></i><span>未払い</span></div></div><div class=r><div><i></i><span>担当</span></div><div><i></i><span>山田</span></div></div></div>', '支払い状況', ['未払い'], ['山田']],
  ['「必須」の印が別の要素の名前（grid）', '<div><label><span>支払い状況</span><span class=req>必須</span></label><div class=v>未払い</div><label><span>担当</span><span class=req>必須</span></label><div class=v>山田</div></div>', '支払い状況', ['未払い'], ['山田']],
  ['チェックボックスの付いた名前（grid）', '<div><label><span><input type=checkbox></span><span>支払い状況</span></label><span>未払い</span><label><span><input type=checkbox></span><span>担当</span></label><span>山田</span></div>', '支払い状況', ['未払い'], ['山田']],
  // 「備考:」の後ろが空
  ['「:」の後ろが空（リスト）', '<ul><li><b>備考</b>: </li><li><b>担当</b>: 山田</li></ul>', '備考', [], ['山田']],
  ['「:」の後ろが空（段落）', '<section><p><strong>備考：</strong></p><p><strong>担当：</strong>山田</p></section>', '備考', [], ['山田']],
  ['「:」の後ろが空（div）', '<section><div>備考: </div><div>担当: 山田</div></section>', '備考', [], ['山田']],
  // div で組んだ行
  ['div で組んだカートの行', '<div><div class=ci><div>帆布トート <input type=number value=2></div><div>7,600円</div></div><div class=ci><div>革財布 <input type=number value=1></div><div>9,800円</div></div></div>', '帆布トート', ['7,600円', '2'], ['9,800円']],
  ['チェックボックスの付いた div の行', '<div><div class=t><label><input type=checkbox> 牛乳を買う</label><span>未完了</span><input type=button value=編集></div><div class=t><label><input type=checkbox> パンを買う</label><span>済み</span><input type=button value=編集></div></div>', '牛乳を買う', ['未完了'], ['済み']],
  ['名前と数量が左の箱に入った行', '<ul><li><div class=l><span>帆布トート</span><input type=number value=2></div><div>7,600円</div></li><li><div class=l><span>革財布</span><input type=number value=1></div><div>9,800円</div></li></ul>', '帆布トート', ['7,600円'], ['9,800円']],
  // 値の空いた組
  ['平らな grid の空の値', '<div><div class=k>備考</div><div class=v></div><div class=k>担当</div><div class=v>山田</div></div>', '備考', [], ['山田']],
  ['行の class が交互に違う', '<div><div class="r odd"><span>備考</span><span></span></div><div class="r even"><span>担当</span><span>山田</span></div></div>', '備考', [], ['山田']],
  ['空の値にだけ別の class', '<div><div class=r><span>備考</span><span class="v empty"></span></div><div class=r><span>担当</span><span class=v>山田</span></div></div>', '備考', [], ['山田']],
  ['1段深い組', '<div><div class=c><div class=i><span class=k>備考</span><span class=v></span></div></div><div class=c><div class=i><span class=k>担当</span><span class=v>山田</span></div></div></div>', '備考', [], ['山田']],
  // 見出しが上にある表は、その列。説明が2つある項目は、両方
  ['見出しが上にある表', '<table><tr><th>品名</th><th>支払い状況</th><th>担当</th></tr><tr><td>机</td><td>未払い</td><td>山田</td></tr><tr><td>椅子</td><td>済み</td><td>佐藤</td></tr></table>', '支払い状況', ['未払い', '済み'], ['山田', '机']],
  ['見出しが上にある表（結合したセル）', '<table><thead><tr><th colspan=2>品名</th><th>支払い状況</th></tr></thead><tbody><tr><td rowspan=2>家具</td><td>机</td><td>未払い</td></tr><tr><td>椅子</td><td>済み</td></tr></tbody></table>', '支払い状況', ['未払い', '済み'], ['椅子', '家具']],
  ['説明が2つある項目', '<dl><dt>連絡先</dt><dd>03-1234-5678</dd><dd>内線 12</dd><dt>担当</dt><dd>山田</dd></dl>', '連絡先', ['03-1234-5678', '内線 12'], ['山田']],
  ['「任意」の付いた似た名前', '<div><p><label>電話 <span>任意</span></label> <input value=111></p><p><label>電話</label> <input value=222></p></div>', '電話', ['222'], ['111']],
];

test('欄を指定した確かめは、いろいろな作りの画面で、その欄の値だけを見る', async () => {
  const page = await pageWith('');
  const agent = new Agent(page, { decider: new LexicalDecider(), expectTimeout: 60 });
  const wrong: string[] = [];
  for (const [form, html, field, has, not] of FIELDS) {
    await page.setContent(`<!doctype html><html lang="ja"><title>t</title><main><h1>画面</h1>${html}</main></html>`);
    const expected = [...has.flatMap((v) => [[`「${field}」の欄に「${v}」と表示されている`, 'passed'], [`「${field}」の欄に「${v}」が表示されていない`, 'failed']]),
      ...not.flatMap((v) => [[`「${field}」の欄に「${v}」と表示されている`, 'failed'], [`「${field}」の欄に「${v}」が表示されていない`, 'passed'], [`「${field}」が「${v}」になっている`, 'failed']])];
    for (const [step, want] of expected) {
      const r = await run(agent, step);
      if (r.status !== want) wrong.push(`${form}: ${step} → ${r.status}（${r.error ?? ''}）`);
    }
  }
  assert.deepEqual(wrong, []);
  await page.close();
});
