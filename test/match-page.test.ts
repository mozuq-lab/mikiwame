// 選んだ要素が、手順に書いた行や欄のものか。画面を読んで確かめる（どの要素を選んだかは、テストで決める）
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { elementOf } from '../src/cache.ts';
import { misfit } from '../src/match.ts';
import { takeSnapshot } from '../src/snapshot.ts';
import { parseStep } from '../src/steps.ts';

let browser: Browser;
let page: Page;
before(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
after(() => browser.close());

/** html の画面で、手順が x と印を付けた要素（mark）を選んだときの、合わない理由 */
async function why(html: string, step: string, mark: string): Promise<string | undefined> {
  await page.setContent(`<!doctype html><meta charset=utf-8><body>${html}</body>`);
  const snap = await takeSnapshot(page);
  const id = await page.locator(`[data-x="${mark}"]`).getAttribute('data-jev-id');
  const c = snap.candidates.find((o) => o.id === id);
  assert.ok(c, `印を付けた要素が読めていない: ${mark}`);
  return misfit(elementOf(page, c), parseStep(step), c, snap);
}
const right = async (html: string, step: string, mark = '1') => assert.equal(await why(html, step, mark), undefined, `${step} ← ${html}`);
const wrong = async (html: string, step: string, mark = '2') => assert.notEqual(await why(html, step, mark), undefined, `${step} ← ${html}`);
/** 正しいほう（1）は通し、違うほう（2）は止める */
const tells = async (html: string, ...steps: string[]) => { for (const s of steps) { await right(html, s); await wrong(html, s); } };
const btn = (mark: number | string, name = '変更') => `<button data-x="${mark}">${name}</button>`;

test('表の、見出しだけの行・またがったセル・2段に分かれた行・列の見出しで、どの行のものかを見分ける', async () => {
  // 見出しだけの行の下
  await tells(`<table><tr><th colspan=2>ご注文者</th></tr><tr><th>氏名</th><td>山田 ${btn(2)}</td></tr><tr><th colspan=2>お届け先</th></tr><tr><th>住所</th><td>港区 ${btn(1)}</td></tr></table>`, '「お届け先」の「変更」をクリック');
  await right(`<table><thead><tr><th>氏名</th><th></th></tr></thead><tbody><tr><th colspan=2>営業部</th></tr><tr><td>佐藤</td><td>${btn(1)}</td></tr><tr><th colspan=2>総務部</th></tr><tr><td>佐藤</td><td>${btn(2)}</td></tr></tbody></table>`, '「営業部」の「佐藤」の「変更」をクリック');
  // 下の行にまたがったセル
  const span = `<table><tr><td rowspan=2>営業部</td><td>佐藤</td><td>${btn(3)}</td></tr><tr><td>鈴木</td><td>${btn(1)}</td></tr><tr><td rowspan=2>総務部</td><td>高橋</td><td>${btn(4)}</td></tr><tr><td>伊藤</td><td>${btn(2)}</td></tr></table>`;
  await tells(span, '「営業部」の「鈴木」の「変更」をクリック', '「営業部」の「変更」をクリック');
  // 名前の行と、操作だけの行
  await tells(`<table><tr><td>田中</td><td>5日</td></tr><tr><td colspan=2>${btn(1)}</td></tr><tr><td>佐藤</td><td>6日</td></tr><tr><td colspan=2>${btn(2)}</td></tr></table>`, '「田中」の「変更」をクリック');
  await tells(`<table><tr><td>田中</td><td>5日</td></tr><tr><td colspan=2>${btn(2)}</td></tr><tr><td>佐藤</td><td>6日</td></tr><tr><td colspan=2>${btn(1)}</td></tr></table>`, '「佐藤」の「変更」をクリック');
  // thead のない表の、列の見出し
  const grid = `<table><tr><th></th><th>月曜</th><th>火曜</th></tr><tr><th>10:00</th><td>${btn(2)}</td><td>${btn(1)}</td></tr><tr><th>11:00</th><td>${btn(3)}</td><td>${btn(4)}</td></tr></table>`;
  await tells(grid, '「火曜」の「10:00」の「変更」をクリック');
  await wrong(grid, '「火曜」の「10:00」の「変更」をクリック', '4');
});

test('見出しとボタンが平らに並ぶ画面で、別の区画のボタンを選ばない', async () => {
  const flat = [
    (a: string, b: string) => `<h2>ご請求先</h2><p>大阪</p>${a}<h2>お届け先</h2><p>東京</p>${b}`,
    (a: string, b: string) => `<h3>ご請求先</h3><div><p>大阪</p>${a}</div><h3>お届け先</h3><div><p>東京</p>${b}</div>`,
    (a: string, b: string) => `<p><strong>ご請求先</strong></p><p>大阪 ${a}</p><p><strong>お届け先</strong></p><p>東京 ${b}</p>`,
    (a: string, b: string) => `<dl><dt>ご請求先</dt><dd>大阪</dd><dd>${a}</dd><dt>お届け先</dt><dd>東京</dd><dd>${b}</dd></dl>`,
    (a: string, b: string) => `<div class=head>ご請求先</div><div class=body>大阪 ${a}</div><div class=head>お届け先</div><div class=body>東京 ${b}</div>`,
  ];
  for (const html of flat) for (const wrap of [(s: string) => s, (s: string) => `<main><h1>確認</h1>${s}</main>`]) {
    await tells(wrap(html(btn(2), btn(1))), '「お届け先」の「変更」をクリック');
    await tells(wrap(html(btn(1), btn(2))), '「ご請求先」の「変更」をクリック');
  }
  // 見出しを挟んで平らに並ぶメニュー
  const menu = (head: (s: string) => string) => `<ul>${head('商品管理')}<li>${btn(1, '一覧')}</li><li>${btn(3, '登録')}</li>${head('注文管理')}<li>${btn(2, '一覧')}</li></ul>`;
  for (const head of [(s: string) => `<li class=nav-header>${s}</li>`, (s: string) => `<li><h6 class=dropdown-header>${s}</h6></li>`, (s: string) => `<li class=MuiListSubheader-root>${s}</li>`]) await tells(menu(head), '「商品管理」の「一覧」をクリック');
});

test('頼んだ行に、そのボタンがなければ、ほかの行のものを選ばない', async () => {
  const cards = [
    `<div class=card><h3>みかん</h3>${btn(2, 'かごへ')}</div><div class=card><h3>りんご</h3><span>売り切れ</span></div>`,
    `<article><h3>りんご</h3><span>売り切れ</span></article><article><h3>みかん</h3>${btn(2, 'かごへ')}</article>`,
    `<ul><li><h3>りんご</h3>売り切れ</li><li><h3>みかん</h3>${btn(2, 'かごへ')}</li></ul>`, `<ul><li>りんご</li><li>みかん ${btn(2, 'かごへ')}</li></ul>`,
    `<table><tr><td>りんご</td><td>売り切れ</td></tr><tr><td>みかん</td><td>${btn(2, 'かごへ')}</td></tr></table>`,
    `<div class=card><h3>りんご</h3><span>売り切れ</span></div><div class=card><h3>りんごジュース</h3>${btn(2, 'かごへ')}</div>`,
  ];
  for (const html of cards) await wrong(`<h1>商品</h1><div>${html}</div>`, '「りんご」の「かごへ」をクリック');
  // 備考の中にあるだけの言葉より、ちょうどその名前の行
  await tells(`<table><tr><td>1001</td><td>1002 と同梱</td><td>${btn(2, '編集')}</td></tr><tr><td>1002</td><td></td><td>${btn(1, '編集')}</td></tr></table>`, '「1002」の「編集」をクリック');
  // 名前の欄と値の欄が、同じ形の箱でも、行と取り違えない
  await right(`<div class=row><div class=col>りんご</div><div class=col>${btn(1, 'かごへ')}</div></div><div class=row><div class=col>みかん</div><div class=col>${btn(2, 'かごへ')}</div></div>`, '「りんご」の「かごへ」をクリック');
});

test('例文・説明・いまの値が名前になっている欄は、まわりの項目名で照らす', async () => {
  const table = (a: string, b: string) => `<table><tr><th>氏名</th><td>${a}</td></tr><tr><th>会社名</th><td>${b}</td></tr></table>`;
  for (const [a, b] of [['<input data-x=1 placeholder="山田 太郎">', '<input data-x=2 placeholder="青空商事">'], ['<input data-x=1 title="全角で入力">', '<input data-x=2 title="略さずに入力">'], ['<textarea data-x=1 placeholder="例"></textarea>', '<textarea data-x=2 placeholder="例2"></textarea>'],
    ['<div contenteditable data-x=1>前の文</div>', '<div contenteditable data-x=2>別の文</div>']]) await tells(table(a, b), '「氏名」に「佐藤」と入力');
  // 例文で指した欄
  await right('<label>Email <input data-x=1 placeholder="name@example.com"></label>', '「name@example.com」に「a@example.com」と入力');
  // いまの値が名前になる選択欄。ラベルが結び付いていれば、それも名前
  const box = (mark: number, now: string, id = '') => `<button role=combobox aria-expanded=false ${id} data-x=${mark}>${now}</button>`;
  await tells(table(box(1, '未対応'), box(2, '対応中')), '「氏名」で「完了」を選ぶ');
  await tells(`<label for=a>言語</label>${box(1, '日本語', 'id=a')}<label for=b>地域</label>${box(2, '東京', 'id=b')}`, '「言語」で「English」を選ぶ');
  await tells(`<div><label for=a>言語</label></div><div><label for=b>地域</label></div><hr><section><p>設定</p><div>${box(1, '日本語', 'id=a')}</div><div>${box(2, '東京', 'id=b')}</div></section>`, '「言語」で「English」を選ぶ');
  await right(`<table><tr><th>通知</th><td><button role=switch aria-checked=false data-x=1>OFF</button></td></tr></table>`, '「通知」をオンにする');
  // すぐ前に書いてある名前
  for (const html of ['<table><tr><td>姓 <input data-x=2> 名 <input data-x=1></td></tr></table>', '<div><div>姓</div><input data-x=2><div>名</div><input data-x=1></div>']) await tells(html, '「名」に「太郎」と入力');
  // ファイルを選ぶボタンの名前は、どの欄のものかを言わない
  await tells(table('<button data-x=1>ファイルを選択</button>', '<button data-x=2>ファイルを選択</button>'), '「氏名」に「a.txt」をアップロード');
});

test('欄の名前を書いて選ぶ手順で、選ぶ値がボタンや項目になっているもの', async () => {
  const group = (name: string, mark: number) => `<div class=g><div>${name}</div><div>${btn(`${mark}`, '希望する')}${btn(`${mark}x`, '希望しない')}</div></div>`;
  await tells(`${group('メール', 2)}${group('電話', 1)}`, '「電話」で「希望する」を選ぶ');
  await wrong(`${group('メール', 2)}${group('電話', 1)}`, '「電話」で「希望する」を選ぶ', '1x');
  for (const role of ['treeitem', 'menuitem', 'tab', 'option']) await right(`<div role=group aria-label="部署"><div role=${role} tabindex=0 data-x=1>総務部</div></div>`, '「部署」で「総務部」を選ぶ');
  await right('<p>プラン</p><button data-x=1>プレミアム 月1,000円</button>', '「プラン」で「プレミアム」を選ぶ');
  // 補足とのあいだに空白のない、英語の値
  await right('<p>プラン</p><button data-x=1><b>Basic</b><i>5GB</i></button>', '「プラン」で「Basic」を選ぶ');
});

test('絵のボタンの名前、まとまりの名前、記号で書いた手順', async () => {
  await right('<button title="編集" data-x=1><span class="material-icons">edit</span></button>', '「編集」をクリック');
  await right('<div role=toolbar aria-label="書式"><button data-x=1>太字</button></div>', '「書式」の「太字」をクリック');
  await wrong('<div role=toolbar aria-label="書式"><button data-x=2>太字</button></div>', '「配置」の「太字」をクリック');
  await right('<button aria-label="アカウント"><svg width=9 height=9></svg></button><ul role=menu><li role=menuitem data-x=1>設定</li></ul>', '「アカウント」の「設定」をクリック');
  await right('<button data-x=1><svg width=9 height=9></svg></button>', '「歯車」アイコンをクリック');
  for (const [sign, yes, no] of [['×', '閉じる', '保存'], ['＋', '数量を増やす', '数量を減らす'], ['−', '数量を減らす', '数量を増やす'], ['…', 'その他の操作', '閉じる'], ['≡', 'メニューを開く', '閉じる'], ['＞', '次の月', '前の月'], ['＜', '前の月', '次の月']]) {
    await tells(`<button aria-label="${yes}" data-x=1></button><button aria-label="${no}" data-x=2></button>`, `「${sign}」をクリック`);
  }
  await tells(`<table><tr><td>Alice</td><td>${btn(2, 'Edit')}</td></tr><tr><td>Bob</td><td>${btn(1, 'Edit')}</td></tr></table>`, 'Click "Edit" for "Bob"');
});

test('名前のうしろに、件数・説明・いまの状態が、別の文字として続いているものは、その名前のもの', async () => {
  await right('<a href="#a" data-x=1>Drafts<span>7</span></a><a href="#b">Sent</a>', 'Click "Drafts"');
  await right('<label><input type=radio name=p data-x=1><b>Basic</b><p>Use it without a contract</p></label>', 'Select "Basic"');
  await right('<p>支払い</p><div role=radio tabindex=0 data-x=1><span>銀行振込</span><span>手数料なし</span></div>', '「支払い」で「銀行振込」を選ぶ');
  await right('<label><input type=checkbox data-x=1>新商品のお知らせを受け取る<small>あとから停止できます</small></label>', '「新商品のお知らせを受け取る」にチェックを入れる');
  await right('<button data-x=1><span>納期</span><span>未設定</span></button>', '「納期」をクリック');
  await right('<a href="#a" data-x=1><span>未読</span><span>経費の申請について</span></a>', '「経費の申請について」をクリック');
  await right('<button role=switch aria-checked=false data-x=1><span>省電力</span><span>オフ</span></button>', '「省電力」をオンにする');
  await right('<label id=l>公開状態</label><div role=combobox tabindex=0 aria-labelledby="l v" data-x=1><span id=v>無効</span></div>', '「公開状態」で「有効」を選ぶ');
  // 1つの名前の途中で、文字が分かれているだけのもの
  for (const [ask, html] of [['共有', '<b>共有</b><span>しない</span>'], ['通知', '<b>通知</b><span>を止める</span>'], ['配信', '<span>配信</span><span>停止</span>'], ['会員', '<span>非</span><span>会員</span>'], ['予約', '<span>取り消し：</span><span>予約</span>'], ['save', '<span>Don’t</span> <span>save</span>'], ['order', '<span>Cancel</span> <span>order</span>']]) await wrong(`<button data-x=2>${html}</button>`, `「${ask}」をクリック`);
  await wrong('<label><input type=radio data-x=2><b>共有</b><span>しない</span></label>', '「共有」を選ぶ');
  await wrong('<label>パスワード<span>（確認）</span><input data-x=2></label>', '「パスワード」に「a」と入力');
});

test('空白や「：」で区切った説明や状態、「する」の有無、長音・ハイフン・& の書き方の違いは、同じ名前とみなす', async () => {
  for (const [ask, name] of [['締切', '締切：未設定'], ['ピアノ入門', 'ピアノ入門 未経験の方へ'], ['国際課', '外国人窓口 国際課'], ['お茶のいれ方', 'お茶のいれ方 失敗しないこつ'], ['保存する', '保存'], ['ダウンロードする', 'ダウンロード'], ['フォルダ一覧', 'フォルダー一覧'], ['E-mail で送る', 'E‐mail で送る'], ['Sales and Marketing', 'Sales & Marketing'], ['お問合せの種類', 'お問い合わせの種類']]) await right(`<button data-x=1>${name}</button>`, `「${ask}」をクリック`);
  for (const [ask, name] of [['配信', '配信 停止'], ['ビル', 'ビール'], ['非公開にする', '非公開'], ['読み込みの設定', '読み込まれの設定'], ['パスワード', 'パスワード （確認）']]) await wrong(`<button data-x=2>${name}</button>`, `「${ask}」をクリック`);
});

test('件数の付いた名前は、件数のない同じ名前のものが別の所にあっても、選び違いとみなさない。場所を書いた手順も同じ', async () => {
  await right('<header><a href="#a" data-x=1>通知<span>3</span></a></header><footer><a href="#b">通知</a></footer>', 'ヘッダーの「通知」をクリック');
  await right('<div><button>保存</button></div><footer><button data-x=1>保存 (⌘S)</button></footer>', '画面の下の「保存」をクリック');
  await wrong('<div><button>保存</button></div><footer><button data-x=2>保存 (⌘S)</button></footer>', '「保存」をクリック');
  await wrong('<div><button data-x=2>予約する方へ</button></div><footer><button>予約する</button></footer>', '画面の下にある「予約する」をクリック');
  await right('<div><button data-x=1>保存 (⌘S)</button></div><footer><button>保存</button></footer>', '画面の上の「保存」をクリック');
  await wrong('<div><button>保存</button></div><footer><button data-x=2>保存 (⌘S)</button></footer>', '画面の上の「保存」をクリック');
  await wrong('<header><a href="#a" data-x=2>通知の設定</a><a href="#b">通知</a></header>', 'ヘッダーの「通知」をクリック');
  await wrong('<main><button data-x=2>お知らせ一覧</button></main><footer><button>お知らせ</button></footer>', 'ヘッダーの「お知らせ」をクリック');
  for (const hide of ['display:none', 'visibility:hidden']) await wrong(`<button data-x=2>通知を止める<span style="${hide}">通知</span></button>`, '「通知」をクリック');
  // 場所を書いていなくても、件数だけの違いなら同じ名前。ほかの言葉も付いていれば、別の名前
  await right('<nav><a href="#a" data-x=1>連絡帳<span>3</span></a></nav><main><a href="#b">連絡帳</a></main>', '「連絡帳」をクリック');
  await wrong('<nav><a href="#a" data-x=2>連絡帳<span>設定</span><span>3</span></a></nav><main><a href="#b">連絡帳</a></main>', '「連絡帳」をクリック');
});

test('「ヘッダー」「画面」のような場所の言葉と、「さん」の付いた名前は、画面の文字になくてもよい', async () => {
  await right('<header><button data-x=1>かご</button></header>', '「ヘッダー」の「かご」をクリック');
  await right('<main><button data-x=1>更新</button></main>', '「画面」の「更新」をクリック');
  await tells(`<table><tr><td>柴田</td><td>${btn(2)}</td></tr><tr><td>黒木</td><td>${btn(1)}</td></tr></table>`, '「黒木さん」の「変更」をクリック');
});

test('まとまりの中の選択肢と、入れ子の一覧で、どれも同じ値のチェックやラジオを見分ける', async () => {
  const radio = (name: string, mark: number, note = '') => `<label><input type=radio name=c data-x=${mark}><span>${name}${note}</span></label>`;
  await tells(`<div><span>生地</span>${radio('綿', 2)}${radio('麻', 1, '<em>残りわずか</em>')}</div>`, '「生地」で「麻」を選ぶ');
  const li = (name: string, mark: number, kids = '') => `<li><label><input type=checkbox data-x=${mark}>${name}</label>${kids}</li>`;
  await tells(`<ul>${li('関西', 3, `<ul>${li('奈良', 2)}${li('滋賀', 1)}</ul>`)}${li('九州', 4)}</ul>`, '「関西」の「滋賀」にチェックを入れる');
});

test('いくつも並ぶ欄の、まとまりの名前や、となりの欄の名前を、その欄の名前とみなさない', async () => {
  await wrong('<div><span>連絡の方法</span><div><label><input type=checkbox data-x=2>郵便</label><label><input type=checkbox>電話</label></div></div>', '「連絡の方法」にチェックを入れる');
  await tells('<p>姓 <input data-x=2> 名 <input data-x=1> 様</p>', '「名」に「花子」と入力');
  await wrong('<label><input type=checkbox data-x=2><span>はがき</span><span>受け取らない</span></label>', '「はがき」にチェックを入れる');
  await wrong('<p><span>朝の便</span> <input type=checkbox aria-label="夜の便" data-x=2></p>', '「朝の便」にチェックを入れる');
  await right('<table><tr><th>自動延長</th><td><input type=checkbox aria-label="使う" data-x=1></td></tr></table>', '「自動延長」にチェックを入れる');
  // 項目名が合っていても、欄の名前が「…しない」なら、入れると逆になる。切り替えの「オフ」は、いまの状態
  await wrong('<table><tr><th>案内</th><td><input type=checkbox aria-label="受け取らない" data-x=2></td></tr></table>', '「案内」にチェックを入れる');
  await right('<table><tr><th>案内</th><td><button role=switch aria-checked=false aria-label="オフ" data-x=1></button></td></tr></table>', '「案内」をオンにする');
  // 名前をうしろに書いた欄が並んでいても、欄そのものの名前が合っていれば、となりの文字は見ない
  await right('<p>ご連絡先 <input id=a><label for=a>電話</label> <input id=b data-x=1><label for=b>住所</label> <input id=c><label for=c>氏名</label></p>', '「住所」に「京都」と入力');
  // 選ぶ値に、説明の付いたボタン
  await right('<div><span>色</span> <button data-x=1><span>青</span><span>販売停止</span></button> <button><span>赤</span></button></div>', '「色」で「青」を選ぶ');
  // 行の区切りのない並びで、値だけが違う、名前のないチェック
  const row = (name: string, mark: number) => `<div><span>${name}</span><input type=checkbox value="${name.length}${mark}" data-x=${mark}></div>`;
  await tells(`<section>${row('さくら荘', 2)}${row('もみじ荘', 1)}</section>`, '「もみじ荘」の行のチェックボックスにチェックを入れる');
});

test('項目名（表の見出しや、横の名前）で指したチェックや切り替えは、中の言葉が違っていてもよい', async () => {
  const row = (name: string, mark: number, inner: string) => `<tr><th>${name}</th><td><label><input type=checkbox data-x=${mark}>${inner}</label></td></tr>`;
  await tells(`<table>${row('請求書', 1, '希望する')}${row('納品書', 2, '希望する')}</table>`, '「請求書」にチェックを入れる');
  await right('<div class=item><div class=label>自動保存</div><div class=control><button role=switch aria-checked=false data-x=1><span>切</span></button></div></div>', '「自動保存」をオンにする');
  await right('<div class=field><span>所属</span><div tabindex=0 onclick="" data-x=1><span>未選択</span><i>▾</i></div></div>', '「所属」で「営業部」を選択');
  await right('<table><tr><th>読みがな</th><td><label>（ひらがな）<input data-x=1></label></td></tr></table>', '「読みがな」に「あ」と入力');
  // 前にあるのが、いくつもある中の1つの名前や、となりの欄の名前なら、違う
  await wrong('<h3>お知らせ</h3><label><input type=checkbox data-x=2>メール</label><label><input type=checkbox>電話</label>', '「お知らせ」にチェックを入れる');
  await wrong('<input type=checkbox id=a><label for=a>朝</label><input type=checkbox id=b data-x=2><label for=b>夜</label>', '「朝」にチェックを入れる');
  await wrong('<table><tr><td><input type=checkbox aria-label="朝"></td><td>朝</td><td><input type=checkbox aria-label="夜" data-x=2></td><td>夜</td></tr></table>', '「朝」にチェックを入れる');
});

test('欄のうしろに書いた単位（年・月・日）で指した欄', async () => {
  const date = `<table><tr><th>入社日</th><td><select data-x=3><option>2024<option>2025</select>年 <select data-x=1><option>4<option>5</select>月 <select data-x=2><option>1<option>2</select>日</td></tr></table>`;
  await tells(date, '「月」で「5」を選ぶ');
  await right(date, '「年」で「2025」を選ぶ', '3');
  await right(date, '「日」で「2」を選ぶ', '2');
  await wrong(date, '「年」で「5」を選ぶ', '1');
});

test('数の途中が同じだけの名前は、違うもの', async () => {
  for (const [ask, name] of [['2人', '12人'], ['500円', '1,500円'], ['3か月', '13か月'], ['プラン1', 'プラン10']]) await wrong(`<button data-x=2>${name}</button>`, `「${ask}」をクリック`);
  for (const [ask, name] of [['2人', '2人部屋'], ['500円', '月500円'], ['1,500円', '¥1,500円（税込）']]) await right(`<button data-x=1>${name}</button>`, `「${ask}」をクリック`);
});

test('行の区切りのない並びで、どの行のものか決められないときは、押さない', async () => {
  await wrong(`<div style="display:grid;grid-template-columns:1fr 1fr">${['ヨガ', '水泳', '卓球'].map((n, i) => `<div>${n}</div><div>${btn(i + 1, '参加')}</div>`).join('')}</div>`, '「ヨガ」の「参加」をクリック', '2');
});

test('英語で、うしろに書いた行の名前（next to、in the row）', async () => {
  const html = `<table><tr><td>North Inc.</td><td>${btn(2, 'Archive')}</td></tr><tr><td>South Inc.</td><td>${btn(1, 'Archive')}</td></tr></table>`;
  await tells(html, 'Click the "Archive" button next to "South Inc."', 'Click "Archive" in the row "South Inc."', 'Click "Archive" on the row that has "South Inc."', 'Click "Archive" in the row where the company is "South Inc."', 'Click the "Archive" button for "South Inc."');
});

test('列の名前と値で行を指した文。見出しの行は、ほかの行と数えない', async () => {
  const cells = (role: string, list: string[]) => list.map((t) => `<div role=${role}>${t}</div>`).join('');
  const grid = `<div role=grid><div role=row>${cells('columnheader', ['品名', '倉庫', '操作'])}</div>${[['軍手', '川崎'], ['養生テープ', '所沢']].map(([a, b], i) => `<div role=row style="display:flex">${cells('gridcell', [a, b, btn(i + 1, '出庫')])}</div>`).join('')}</div>`;
  const table = `<table><tr><th>品名</th><th>倉庫</th><th>操作</th></tr>${[['軍手', '川崎'], ['養生テープ', '所沢']].map(([a, b], i) => `<tr><td>${a}</td><td>${b}</td><td>${btn(i + 1, '出庫')}</td></tr>`).join('')}</table>`;
  for (const html of [grid, table]) for (const step of ['「倉庫」が「所沢」の行の「出庫」をクリック', '「倉庫」が「所沢」の行で、「出庫」を押す', '「倉庫」が「所沢」である行の「出庫」を押す', '「倉庫」列が「所沢」の行の「出庫」を押す', '「倉庫」の列が「所沢」の行の「出庫」を押す']) {
    await right(html, step, '2');
    await wrong(html, step, '1');
  }
});

test('画面の題（title）にだけ書いてある名前で、画面を言った文は、止まらない', async () => {
  const html = `<title>返却の手続き - 図書室</title><h1>本を返す</h1>${btn(1, '受け取る')}`;
  await right(html, '「返却の手続き」の画面で、「受け取る」をクリック');
  await wrong(html, '「貸し出しの手続き」の画面で、「受け取る」をクリック', '1');
});

test('英語で、行と、その表の両方を書いた文', async () => {
  const table = (name: string, marks: [number, number]) => `<section><h2>${name}</h2><table>${['North Inc.', 'South Inc.'].map((n, i) => `<tr><td>${n}</td><td>${btn(marks[i], 'Archive')}</td></tr>`).join('')}</table></section>`;
  const html = table('Suppliers', [3, 1]) + table('Buyers', [4, 2]);
  for (const step of ['In the "Suppliers" table, click "Archive" in the "South Inc." row', 'Click "Archive" in the "South Inc." row in the "Suppliers" table', 'In the "Suppliers" section, click the "Archive" button for "South Inc."']) {
    await right(html, step, '1');
    for (const m of ['2', '3', '4']) await wrong(html, step, m);
  }
  await right('<div role=dialog aria-label=Options><h2>Options</h2><button role=tab data-x=1>Privacy</button></div>', 'In the "Options" dialog, click the "Privacy" tab');
});

test('値のないチェックが並ぶ表で、行の名前で指したもの', async () => {
  const li = (name: string, mark: number, kids = '') => `<li><input type=checkbox data-x=${mark}><span>${name}</span>${kids}</li>`;
  await tells(`<ul>${li('関東', 3, `<ul>${li('千葉', 1)}${li('埼玉', 2)}</ul>`)}</ul>`, '「関東」の「千葉」にチェックを入れる');
  // 行のチェックを「選択」と書く
  await tells(`<table>${['林', '森'].map((n, i) => `<tr><td><input type=checkbox aria-label="行を選択" data-x=${i + 1}></td><td>${n}</td></tr>`).join('')}</table>`, '「林」を選択');
});

/** 順番で指した手順（step）で、印（ok）のものを選べば通し、ほかの印（no）のものは止める */
const orders = async (html: string, step: string, ok: (number | string)[], no: (number | string)[] = []) => {
  for (const m of ok) await right(html, step, String(m));
  for (const m of no) {
    await wrong(html, step, String(m));
    assert.match((await why(html, step, String(m))) ?? '', /順番/, `${step} ← ${m}`);
  }
};
const entry = (name: string, mark: number, does = true) => `<tr><td>${name}</td><td>${does ? btn(mark, '受理') : '受理済み'}</td></tr>`;
const entries = (rows: string, head = '<thead><tr><th>氏名</th><th>操作</th></tr></thead>') => `<nav><a href="#r" data-x="9">受理</a></nav><main><h1>届け出</h1><table>${head}<tbody>${rows}</tbody></table></main>`;

test('順番で指した手順（一番上の・3番目の・最後の・2行目の）で、違う順番のものを選んだら、押さない', async () => {
  const three = entries(entry('林', 1) + entry('原', 2) + entry('森', 3));
  for (const step of ['一番上の「受理」をクリック', '最初の「受理」ボタンを押す', '1つ目の「受理」をクリック']) await orders(three, step, [1], [2, 3]);
  for (const step of ['一番下の「受理」をクリック', '最後の「受理」を押す', '上から三番目の「受理」をクリック']) await orders(three, step, [3], [1, 2]);
  for (const step of ['2番目の「受理」をクリック', '2行目の「受理」をクリック', '表の2行目の「受理」をクリック']) await orders(three, step, [2], [1, 3]);
  for (const step of ['４番目の「受理」をクリック', '4行目の「受理」をクリック']) await orders(three, step, [], [1, 2, 3]);
  // ボタンのない行があれば、「2番目の」と「2行目の」は違う。「3番目の」は、3行目のことかもしれない
  const gap = entries(entry('林', 1) + entry('原', 0, false) + entry('森', 3));
  await orders(gap, '2番目の「受理」をクリック', [3], [1]);
  await orders(gap, '3番目の「受理」をクリック', [3], [1]);
  await orders(gap, '3行目の「受理」をクリック', [3], [1]);
  await orders(gap, '2行目の「受理」をクリック', [], [1, 3]);
  // 行の中に、別の一覧や表があっても、行の数は変わらない。隠れている行は数えない
  await orders(entries(`<tr><td><ul><li>a</li><li>b</li></ul></td><td>${btn(1, '受理')}</td></tr><tr hidden><td>x</td><td>${btn(7, '受理')}</td></tr>` + entry('原', 2) + entry('森', 3)), '2行目の「受理」をクリック', [2], [1, 3]);
  await orders(entries(`<tr><td><table><tr><td>a</td></tr><tr><td>b</td></tr></table></td><td>${btn(1, '受理')}</td></tr>` + entry('原', 2) + entry('森', 3)), '2行目の「受理」をクリック', [2], [1, 3]);
  await orders(`<ul>${['林', '原', '森'].map((n, i) => `<li>${n} ${btn(i + 1, '受理')}</li>`).join('')}</ul>`, '2行目の「受理」をクリック', [2], [1, 3]);
  // 前に出ているダイアログの裏にあるものは、押せないので数えない
  await orders(`${three}<div role=dialog aria-modal=true style="position:fixed;inset:0;background:#fff"><h2>まとめて受理</h2><p>林 ${btn(5, '受理')}</p><p>原 ${btn(6, '受理')}</p></div>`, '2番目の「受理」をクリック', [6], [5]);
});

test('順番の数え方が1つに決まらない画面では、どれかの数え方に合えば通す', async () => {
  const [a, b, c] = [entry('林', 1), entry('原', 2), entry('森', 3)];
  // 見出しの行に、td が混じる・td だけ・一覧の最初の項目
  for (const head of ['<tr><th>氏名</th><td></td></tr>', '<tr class=head><td>氏名</td><td>操作</td></tr>']) await orders(entries(head + a + b + c, ''), '2行目の「受理」をクリック', [2], [3]);
  await orders(`<ul><li><b>氏名</b><b>操作</b></li>${['林', '原', '森'].map((n, i) => `<li><span>${n}</span>${btn(i + 1, '受理')}</li>`).join('')}</ul>`, '2行目の「受理」をクリック', [2], [3]);
  await orders(`<div role=table><div role=row><div role=columnheader>氏名</div><i></i></div>${[1, 2, 3].map((i) => `<div role=row><div role=cell>届け${i}</div><div role=cell>${btn(i, '受理')}</div></div>`).join('')}</div>`, '2行目の「受理」をクリック', [2], [1, 3]);
  // 区切りの行、高さのない行、見えない行、日付の項目
  await orders(entries(`<tr><td colspan=2>本庁</td></tr>${a}${b}<tr><td colspan=2>支所</td></tr>${c}`), '2行目の「受理」をクリック', [2], [3]);
  await orders(entries(`<tr style="height:0"><td style="padding:0;height:0"></td><td style="padding:0;height:0"></td></tr>${a}${b}${c}`), '2行目の「受理」をクリック', [2], [1, 3]);
  await orders(entries(`<tr style="visibility:collapse"><td>x</td><td>${btn(8, '受理')}</td></tr>${a}${b}${c}`), '2行目の「受理」をクリック', [2], [1, 3]);
  await orders(`<ul><li>12月3日</li><li><span>林</span>${btn(1, '受理')}</li><li>12月4日</li><li><span>原</span>${btn(2, '受理')}</li><li><span>森</span>${btn(3, '受理')}</li></ul>`, '2行目の「受理」をクリック', [2], [3]);
  // 操作が、行の中の小さな一覧になっている
  const acts = (i: number, does = true) => `<tr><td>届け${i}</td><td><ul><li>${btn(`e${i}`, '直す')}</li>${does ? `<li>${btn(i, '受理')}</li>` : ''}</ul></td></tr>`;
  await orders(entries(acts(1) + acts(2) + acts(3)), '2行目の「受理」をクリック', [2], [1, 3]);
  await orders(entries(acts(1, false) + acts(2, false) + acts(3)), '2行目の「受理」をクリック', [], [3]);
  // 件数の付いた名前も、付かない名前も
  const threads = `<ul><li>林 ${btn(1, '返事 4')}</li><li>原 ${btn(2, '返事')}</li><li>森 ${btn(3, '返事')}</li></ul>`;
  await orders(threads, '一番上の「返事」をクリック', [2], [3]);
  await orders(threads, '2番目の「返事」をクリック', [2, 3]);
  // 1枚のカードに、同じ行き先のリンクが2つ
  const card = (i: number) => `<div class=card><a href="/k${i}" data-x="p${i}" aria-label="中を見る"><img alt="" width=20 height=20></a><h3>本${i}</h3><a href="/k${i}" data-x="${i}">中を見る</a></div>`;
  await orders([1, 2, 3].map(card).join(''), '2番目の「中を見る」をクリック', [2, 'p2'], [3, 'p3']);
  // 「NEW」の印が付いた名前
  await orders(`<ul><li>林 ${btn(1, '返事 <b>NEW</b>')}</li><li>原 ${btn(2, '返事')}</li><li>森 ${btn(3, '返事')}</li></ul>`, '一番上の「返事」をクリック', [1, 2], [3]);
  // ボタンのないカードがある並び。「3番目の」は、3枚目のカードのことかもしれない
  const seats = [1, 2, 3, 4, 5].map((i) => `<div class=seat><b>席${i}</b>${i === 2 ? '<i>満席</i>' : btn(i, '取る')}</div>`).join('');
  await orders(seats, '3番目の「取る」をクリック', [3, 4], [1, 5]);
  // 端をつなげて回る並びの、写し
  const slide = (i: number, more = '') => `<div class="slide ${more}" style="flex:0 0 200px"><b>特集${i}</b>${btn(more ? `c${i}` : i, '開く')}</div>`;
  await orders(`<div style="overflow:hidden;width:200px"><div style="display:flex;transform:translateX(-200px)">${slide(3, 'x-cloned')}${slide(1)}${slide(2)}${slide(3)}${slide(1, 'x-cloned')}</div></div>`, '1番目の「開く」をクリック', [1], [2, 3]);
  // 行に箱がない（display: contents）
  // 前に置いた写しも見えている並び
  await orders(`<ul style="display:flex;list-style:none">${[[3, 'x-cloned'], [1, ''], [2, ''], [3, ''], [1, 'x-cloned']].map(([i, c]) => `<li class="${c}">部屋${i} ${btn(c ? `c${i}` : i, '開く')}</li>`).join('')}</ul>`, '1番目の「開く」をクリック', [1], [2, 3]);
  // 作りの違う行と、操作の所が空の行は、数えても、数えなくてもよい
  for (const step of ['2行目の「受理」をクリック', '3行目の「受理」をクリック']) {
    await orders(`<ul><li><span>林</span>${btn(1, '受理')}</li><li>休み</li><li><span>森</span>${btn(3, '受理')}</li></ul>`, step, [3], [1]);
    await orders(entries(`${entry('林', 1)}<tr><td>小計</td><td></td></tr>${entry('森', 3)}`), step, [3], [1]);
  }
  await orders(`<div role=table style="display:grid;grid-template-columns:1fr 1fr">${[1, 2, 3].map((i) => `<div role=row style="display:contents"><div role=cell>届け${i}</div><div role=cell>${btn(i, '受理')}</div></div>`).join('')}</div>`, '2行目の「受理」をクリック', [2], [1, 3]);
  // 操作の列が、別の表に分かれている
  const side = (cells: string[]) => `<div role=grid style="float:left">${cells.map((x) => `<div role=row style="height:30px"><div role=gridcell>${x}</div></div>`).join('')}</div>`;
  await orders(side(['林', '原', '森']) + side([1, 2, 3].map((i) => btn(i, '受理'))), '2行目の「受理」をクリック', [2], [1, 3]);
});

test('順番は、書いた順ではなく、見えている順で数える', async () => {
  const items = (style: string, each: (i: number) => string = () => '') => `<ul style="${style}">${[1, 2, 3].map((i) => `<li style="${each(i)}">届け${i} ${btn(i, '受理')}</li>`).join('')}</ul>`;
  const up = items('display:flex;flex-direction:column-reverse');
  await orders(up, '一番上の「受理」をクリック', [3], [1, 2]);
  await orders(up, '3行目の「受理」をクリック', [1], [2, 3]);
  await orders(items('display:flex;flex-direction:column', (i) => `order:${[0, 2, 3, 1][i]}`), '1番目の「受理」をクリック', [3], [1, 2]);
  await orders(items('position:relative;height:120px', (i) => `position:absolute;height:30px;transform:translateY(${[0, 60, 0, 30][i]}px)`), '一番下の「受理」をクリック', [1], [2, 3]);
  // 横にも並ぶなら、書いた順も、見えている順も認める
  await orders(items('display:flex;flex-direction:row-reverse'), '1番目の「受理」をクリック', [1, 3], [2]);
});

test('ほかの言葉もある順番の手順と、どちらの並びか分からない画面では、順番では止めない', async () => {
  const three = entries(entry('林', 1) + entry('原', 2) + entry('森', 3));
  await right(three, '「原」の1番目の「受理」をクリック', '2');
  for (const step of ['「受理」をクリック', '2番目に新しい「受理」をクリック', '2番目の届け出をクリック']) await orders(three, step, [1, 2, 3]);
  await orders(`<main>${btn(1, '受理')}${btn(2, '受理')}</main><footer>${btn(3, '受理')}${btn(4, '受理')}</footer>`, '2番目の「受理」をクリック', [2, 4], [1, 3]);
  await orders(`<table><tr><td>あ</td><td>${btn(1, '受理')}</td></tr></table><table><tr><td>い</td><td>${btn(2, '受理')}</td></tr></table>`, '1行目の「受理」をクリック', [1, 2]);
  await orders(`<main>${btn(1, '受理')}${btn(2, '受理')}</main>`, '2行目の「受理」をクリック', [1, 2]);
  // 枠の中と外にまたがる並びは、画面の中では数えられないので、モデルの答えのまま進む
  await page.setContent(`<main>${btn(1, '受理')}<iframe srcdoc="<button>受理</button>"></iframe></main>`);
  const snap = await takeSnapshot(page);
  const inner = snap.candidates.find((o) => o.frame)!;
  assert.equal(await misfit(elementOf(page, inner), parseStep('2番目の「受理」をクリック'), inner, snap), undefined);
  // 区画に1つずつなら、画面全体で数える
  await orders(`<header>${btn(1, '受理')}</header><main>${btn(2, '受理')}</main>`, '2番目の「受理」をクリック', [2], [1]);
});

test('行き先が # や javascript: のリンクは、同じ行き先でも、1つずつ数える', async () => {
  for (const href of ['#', 'javascript:void(0)', '/list#', '']) {
    const link = (i: number) => `<tr><td>届け${i}</td><td><a href="${href}" data-x=${i}>消す</a></td></tr>`;
    const html = entries(link(1) + link(2) + link(3));
    await orders(html, '一番上の「消す」をクリック', [1], [2, 3]);
    await orders(html, '最後の「消す」をクリック', [3], [1, 2]);
  }
});

test('順番は、いちばん内側の並びで数える。操作だけを並べた小さな一覧や、外側の区画の並びに合っても、通さない', async () => {
  const cards = [1, 2, 3].map((i) => `<div class=card><h3>席${i}</h3><ul><li>${btn(`e${i}`, '直す')}</li><li>${btn(i, '消す')}</li></ul></div>`).join('');
  await orders(cards, '最後の「消す」をクリック', [3], [1, 2]);
  await orders(cards, '2番目の「消す」をクリック', [2], [1, 3]);
  await orders(cards, '一番上の「直す」をクリック', ['e1'], ['e2', 'e3']);
  await right(cards, '2行目の「消す」をクリック', '2');
  const months = [1, 4].map((k) => `<section><h2>${k}月</h2><ul>${[k, k + 1, k + 2].map((i) => `<li>届け${i} ${btn(i, '消す')}</li>`).join('')}</ul></section>`).join('');
  await orders(months, '一番上の「消す」をクリック', [1], [2, 3, 5, 6]);
  await orders(months, '最後の「消す」をクリック', [6], [1, 2, 4, 5]);
  await orders(`<table><tr><td><table>${entry('林', 1) + entry('原', 2) + entry('森', 3)}</table></td></tr></table>`, '1行目の「受理」をクリック', [1], [2, 3]);
});

test('「N行目の」で、行の並びが読み取れない作りと、まとめの行の多い表でも、正しいものは通す', async () => {
  const each = [['林', 1], ['原', 2], ['森', 3]] as const;
  // 1件ごとに、表や一覧になっている。タブの中に、div の行が並ぶ
  await orders(each.map(([n, i]) => `<table>${entry(n, i)}</table>`).join(''), '2行目の「受理」をクリック', [2]);
  await orders(`<ul><li><div>${each.map(([n, i]) => `<div class=r>${n} ${btn(i, '受理')}</div>`).join('')}</div></li><li>済み</li></ul>`, '2行目の「受理」をクリック', [2]);
  // 1行目が題で、次が見出し
  const titled = entries(`<tr><td colspan=2>届け出の一覧</td></tr><tr><td>氏名</td><td>操作</td></tr>${each.map(([n, i]) => entry(n, i)).join('')}`, '');
  await orders(titled, '1行目の「受理」をクリック', [1], [3]);
  await orders(titled, '2行目の「受理」をクリック', [2]);
  // 中身が float で、行の高さがない
  await orders(`<ul>${each.map(([n, i]) => `<li style="list-style:none"><div style="float:left;width:100%">${n} ${btn(i, '受理')}</div></li>`).join('')}</ul>`, '2行目の「受理」をクリック', [2], [1, 3]);
  // 合計が上にあり、操作の所が「—」
  await orders(entries(`<tr><td>合計</td><td>—</td></tr>${each.map(([n, i]) => entry(n, i)).join('')}`), '1行目の「受理」をクリック', [1], [2, 3]);
  // 下の行にまたがるセル（部の名前）があって、行ごとにセルの数が違う。中に別の並びを持つ項目が混じる
  const spans = entries(`<tr><td rowspan=2>本庁</td><td>林</td><td>${btn(1, '受理')}</td></tr><tr><td>原</td><td>${btn(2, '受理')}</td></tr><tr><td rowspan=2>支所</td><td>森</td><td>${btn(3, '受理')}</td></tr><tr><td>泉</td><td>${btn(4, '受理')}</td></tr>`);
  await orders(spans, '1行目の「受理」をクリック', [1], [2, 3, 4]);
  await orders(spans, '2番目の「受理」をクリック', [2], [1, 3, 4]);
  await orders(`<ul><li><p>林</p>${btn(1, '受理')}</li><li><p>原</p>${btn(2, '受理')}<ul><li>付けた紙</li></ul></li><li><p>森</p>${btn(3, '受理')}</li></ul>`, '一番上の「受理」をクリック', [1], [2, 3]);
  // 開いた行の中に、同じ名前のボタンのある別の表がある
  const opened = entries(`${entry('林', 1)}<tr><td colspan=2><table><tr><td>付けた紙</td><td>${btn('in', '受理')}</td></tr></table></td></tr>${entry('原', 2)}${entry('森', 3)}`);
  for (const step of ['2番目の「受理」をクリック', '2行目の「受理」をクリック']) await orders(opened, step, [2], [3]);
  // 1つの行に、同じ名前のボタンが横に並ぶ。1件しかない表
  await orders(entries([1, 2].map((i) => `<tr><td>届け${i}</td><td class=c>${btn(`a${i}`, '受理')}</td><td class=c>${btn(`b${i}`, '受理')}</td></tr>`).join('')), '2行目の「受理」をクリック', ['a2', 'b2'], ['a1', 'b1']);
  await orders(`<table>${entry('林', 1)}</table>`, '2行目の「受理」をクリック', [], [1]);
  // 区切りの行に、似た名前のボタンがある
  const group = (n: string, k: number) => `<tr><td colspan=2>${n} ${btn(`g${k}`, 'まとめて受理')}</td></tr>`;
  await orders(entries(group('本庁', 1) + entry('林', 1) + entry('原', 2) + group('支所', 2) + entry('森', 3)), '3行目の「受理」をクリック', [2, 3], [1]);
});

test('画面の題と一部が同じだけの名前や、ほかの行にも同じボタンがある画面では、題だけにある名前の行とみなさない', async () => {
  const rows = (list: string[]) => list.map((n, i) => `<p>${n} ${btn(i + 1, '消す')}</p>`).join('');
  await wrong(`<title>渡辺書店 - 棚</title>${rows(['文具'])}`, '「渡辺」の「消す」をクリック', '1');
  await wrong(`<title>中村 — 設定</title>${rows(['青木', '石井'])}`, '「中村」の「消す」をクリック', '1');
  await right(`<title>棚 | 中村</title>${rows(['文具'])}`, '「中村」の画面の「消す」をクリック');
});

test('列の名前と値で行を指した文は、その列の値で見分ける', async () => {
  const table = (rows: [string, string][], head = '<tr><th>届けた人</th><th>受けた人</th><th>操作</th></tr>') => `<table>${head}${rows.map(([a, b], i) => `<tr><td>${a}</td><td>${b}</td><td>${btn(i + 1, '読む')}</td></tr>`).join('')}</table>`;
  // 同じ値が、別の列にもある
  for (const step of ['「受けた人」が「原」の行の「読む」をクリック', '「受けた人」の列が「原」の行の「読む」をクリック', '「受けた人」列が「原」の行の「読む」をクリック', '「受けた人」が「原」になっている行の「読む」をクリック']) await tells(table([['林', '原'], ['原', '林']]), step);
  // 列の名前が、ほかの行の値の中にもある
  await tells(table([['林', '原'], ['森', '受けた人は未定'], ['泉', '受けた人なし']]), '「受けた人」が「原」の行の「読む」をクリック');
  // 値の一部が同じ
  await tells(table([['林', '原'], ['森', '原田']]), '「受けた人」が「原」の行の「読む」をクリック');
  // 表ではない並びは、これまでどおり、行の中の文字で見る
  await tells(['原', '林'].map((n, i) => `<div class=card><h3>届け${i}</h3><p>受けた人: ${n}</p>${btn(i + 1, '読む')}</div>`).join(''), '「受けた人」が「原」の行の「読む」をクリック');
  // 列の名前が画面に出ていない並びでは、値だけで見る。値もなければ止まる
  const plainRows = ['原', '林'].map((n, i) => `<div class=card><h3>${n}</h3>${btn(i + 1, '読む')}</div>`).join('');
  await tells(plainRows, '「受けた人」が「原」の行の「読む」をクリック');
  await wrong(plainRows, '「受けた人」が「泉」の行の「読む」をクリック', '1');
  // 同じ値が、別の項目の値として、ほかのカードにもある
  await tells(['受けた人', '届けた人'].map((k, i) => `<div class=card><h3>届け${i}</h3><p>${k}: 原</p>${btn(i + 1, '読む')}</div>`).join(''), '「受けた人」が「原」の行の「読む」をクリック');
});

test('行の名前も入った名前のボタンが別にあれば、ほかの行の名前が入ったボタンを選ばない', async () => {
  const html = ['軍手', '養生テープ'].map((n, i) => `<div class=r><span>${n}</span><button aria-label="${n}を棚から出す" data-x=${i + 1}>出す</button></div>`).join('');
  await tells(html, '「軍手」の行の「出す」をクリック');
  await tells(`<div>${html}</div>`, '「軍手」の「出す」をクリック');
});

test('1件ごとに一覧になっていて、操作だけの項目があっても、行の名前で指せる', async () => {
  const each = ['軍手', '養生テープ'].map((n, i) => `<ul><li>${n}</li><li>${btn(i + 1, '出す')}</li></ul>`).join('');
  await tells(each, '「軍手」の行の「出す」をクリック');
  await wrong('<ul><li>軍手 <i>済み</i></li><li>養生テープ <button data-x=2>出す</button></li></ul>', '「軍手」の行の「出す」をクリック');
});

test('英語で、区画を先に書いた文と、行と区画の両方を書いた文も、押すものの名前で照らす', async () => {
  const tabs = `<section aria-label=Options><h2>Options</h2><div role=tablist><button role=tab data-x=1>Privacy</button><button role=tab data-x=2>Billing</button></div></section>`;
  for (const step of ['From "Options", click the "Privacy" tab', 'In "Options", open the "Privacy" tab', 'In the "Options" panel, click the "Privacy" tab', 'Within "Options", click "Privacy"', 'Click "Privacy" within "Options"']) await tells(tabs, step);
  const people = `<section><h2>Staff</h2>${['Ada Mori', 'Ben Hara'].map((n, i) => `<div class=r><span>${n}</span>${btn(i + 1, 'Rename')}</div>`).join('')}</section>`;
  for (const step of ['In "Staff", click "Rename" next to "Ada Mori"', 'Under "Staff", click "Rename" on the "Ada Mori" row', 'In the row containing "Ada Mori", click "Rename"', 'In the row "Ada Mori", click "Rename"']) await tells(people, step);
});

test('欄の様子を書いた前置きの「」は、行の名前として照らさない', async () => {
  const form = `<table><tr><th>氏名</th><td><input></td></tr><tr><th></th><td>${btn(1, '送る')}</td></tr></table>`;
  for (const step of ['「氏名」が空のまま「送る」をクリック', '「氏名」に何も入力していない状態で、「送る」をクリック']) await right(form, step);
  await wrong(`${form}${btn(2, '消す')}`, '「氏名」が空のまま「送る」をクリック');
});
