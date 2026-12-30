// 見出しが、入力欄やボタンと結び付いていない画面（業務の画面に多い書き方）。
// シラサギの公開デモでは、欄の名前が「(名前なし)」になり、「タイトル」に入力する手順で、横の「?」（説明を出す印）を選んでいた

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { takeSnapshot } from '../src/snapshot.ts';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

async function read(html: string): Promise<string[]> {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html lang="ja"><head><title>予定</title><style>.tip { cursor: pointer } .tip ul, .menu { display: none }</style></head><body><main>${html}</main></body></html>`);
  const found = (await takeSnapshot(page)).candidates.filter((c) => c.role !== 'generic').map((c) => `${c.role}:${c.name}:${c.context}`);
  await page.close();
  return found;
}

const tip = (text: string) => `<div class="tip">? <ul><li>${text}</li></ul></div>`;

test('dl の見出し（dt）を、その欄の名前にする。見出しの横の説明や必須の印は、名前に入れない', async () => {
  assert.deepEqual(await read(`<dl>
    <dt>タイトル${tip('予定のタイトルを入力します。')} <span>*</span></dt><dd><input></dd>
    <dt>種別${tip('種別を選択します。')}</dt><dd><select><option></option><option>会議</option></select></dd>
    <dt><span>内容</span></dt><dd><textarea></textarea></dd>
    <dt>重要度</dt><dd><select><option>高</option></select></dd>
    <dt>場所</dt><dd><input></dd><dt>備考</dt><dd><input></dd><dt>連絡先</dt><dd><input></dd>
  </dl>`), ['textbox:タイトル:', 'combobox:種別:', 'textbox:内容:', 'combobox:重要度:', 'textbox:場所:', 'textbox:備考:', 'textbox:連絡先:']);
});

test('1つの見出しに欄がいくつもあるときは、どれも同じ名前にせず、まわりの文字に見出しを入れる', async () => {
  const found = await read(`<dl><dt>日時${tip('日時を入力します。')}</dt><dd><input value="10:00"> - <input value="11:00"><input type="hidden"><label><input type="checkbox">終日</label></dd></dl>`);
  assert.deepEqual(found.map((x) => x.split(':').slice(0, 2).join(':')), ['textbox:', 'textbox:', 'checkbox:終日']);
  for (const x of found) assert.match(x, /日時/);
});

test('隠してある欄は、欄の数に数えない', async () => {
  assert.deepEqual(await read(`<dl><dt>開始日</dt><dd><input><input style="display:none"><input type="hidden"></dd></dl>`), ['textbox:開始日:']);
});

test('欄に自分のラベルや placeholder があれば、それを名前にする', async () => {
  assert.deepEqual((await read(`<dl><dt>連絡先</dt><dd><label for="t">電話番号</label><input id="t"></dd><dt>検索</dt><dd><input placeholder="氏名で探す"></dd></dl>`)).map((x) => x.split(':')[1]), ['電話番号', '氏名で探す']);
});

test('表で作った入力の画面で、欄の横に説明の文があっても、行の見出し（th）がまわりの文字に入る', async () => {
  const found = await read(`<table><tr><th>氏名</th><td><input> 全角で入力してください</td></tr><tr><th>会社名</th><td><input> 全角で入力してください</td></tr></table>`);
  assert.match(found[0], /氏名/);
  assert.match(found[1], /会社名/);
});

const row = (id: number, name: string) => `<li><nav class="menu"><a href="/${id}">詳細を見る</a><a href="/${id}/edit">編集する</a><a href="/${id}/delete">削除する</a><a href="/p/${id}">公開画面を見る</a><a href="/q/${id}">PCプレビュー</a><a href="/r/${id}">スマホプレビュー</a></nav>
  <label><input type="checkbox" value="${id}"></label><div><a href="/${id}">${name}</a><div>#${id} 公開中</div></div></li>`;

test('行に操作がたくさんあっても、名前のないチェックボックスに、その行の題が付く（隠れているメニューの文字は入れない）', async () => {
  const found = (await read(`<ul>${row(58, '児童手当について')}${row(49, '妊婦健診')}</ul>`)).filter((x) => x.startsWith('checkbox'));
  assert.deepEqual(found, ['checkbox::児童手当について #58 公開中', 'checkbox::妊婦健診 #49 公開中']);
});

test('行に操作がたくさんあるとき、どの行にもある同じ名前のボタンにも、その行の題が付く', async () => {
  const buttons = ['詳細', '編集', '複製', '移動', '印刷', '共有', '削除'].map((n) => `<button>${n}</button>`).join('');
  const found = (await read(`<table><tr><td>契約書</td><td>${buttons}</td></tr><tr><td>見積書</td><td>${buttons}</td></tr></table>`)).filter((x) => x.includes(':削除:'));
  assert.equal(found.length, 2);
  assert.match(found[0], /契約書/);
  assert.match(found[1], /見積書/);
});

test('行の文字が長い文章なら、これまでどおり、まわりの文字に使わない', async () => {
  const buttons = Array.from({ length: 7 }, (_, i) => `<button>操作${i}</button>`).join('');
  assert.equal((await read(`<ul><li><input type="checkbox">${buttons}<p>${'この記事についての長い説明の文です。'.repeat(15)}</p></li></ul>`))[0], 'checkbox::');
});

test('行の中にさらに行があるときは、行とみなさない（大きなメニューの文字を全部集めない）', async () => {
  const links = Array.from({ length: 8 }, (_, i) => `<li><a href="/m${i}">項目${i}</a></li>`).join('');
  assert.deepEqual((await read(`<ul><li><input type="checkbox"><ul>${links}</ul></li></ul>`))[0], 'checkbox::');
});

test('同じ行に同じ名前のボタンが並ぶときは、列の見出しで見分けられる（出勤と退勤の「打刻」）', async () => {
  const found = await read(`<table><thead><tr><th>出勤</th><th>退勤</th><th>備考</th></tr></thead><tbody><tr><td><button>打刻</button></td><td><button>打刻</button></td><td><button>編集</button></td></tr><tr><td>--:--</td><td>--:--</td><td></td></tr></tbody></table>`);
  assert.match(found[0], /^button:打刻:出勤/);
  assert.match(found[1], /^button:打刻:退勤/);
  assert.doesNotMatch(found[2], /備考/);
});

test('小さい表で、まわりの文字に列の見出しが全部入っていても、自分の列の見出しが先頭に来る', async () => {
  const found = await read(`<table><thead><tr><th>出勤</th><th>退勤</th></tr></thead><tbody><tr><td><button>打刻</button></td><td><button>打刻</button></td></tr></tbody></table>`);
  assert.match(found[0], /^button:打刻:出勤 出勤 退勤/);
  assert.match(found[1], /^button:打刻:退勤 出勤 退勤/);
});

test('小さい dl で、まわりの文字に見出しが全部入っていても、自分の見出しが先頭に来る', async () => {
  const found = await read(`<dl><dt>利用時間</dt><dd><input> 〜 <input></dd><dt>準備の時間</dt><dd><input> 〜 <input></dd></dl>`);
  assert.deepEqual(found.map((x) => x.split(':')[2].split(' ')[0]), ['利用時間', '利用時間', '準備の時間', '準備の時間']);
});

test('行と列でしか決まらないチェックボックス（権限の表など）に、行と列の見出しが付く', async () => {
  const cells = '<td><input type="checkbox"></td>'.repeat(2);
  assert.deepEqual(await read(`<table><tr><th>役割</th><th>閲覧</th><th>編集</th></tr><tr><th>営業部</th>${cells}</tr><tr><th>総務部</th>${cells}</tr></table>`), [
    'checkbox::閲覧 営業部', 'checkbox::編集 営業部', 'checkbox::閲覧 総務部', 'checkbox::編集 総務部',
  ]);
});

test('行が何百もある表でも、読むのが遅くならない（行ごとに違うボタン、見出しのないチェックの表）', async () => {
  const many = (n: number, f: (i: number) => string) => `<table>${Array.from({ length: n }, (_, i) => `<tr>${f(i)}</tr>`).join('')}</table>`;
  /** 読む時間。ほかの処理が重なった回を除くため、3回のうちの短いもの */
  const timeOf = async (html: string) => {
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const page = await browser.newPage();
      await page.setContent(html);
      const t0 = performance.now();
      await takeSnapshot(page);
      best = Math.min(best, performance.now() - t0);
      await page.close();
    }
    return best;
  };
  for (const [what, rows, row] of [
    ['行ごとに違うボタン', 600, (i: number) => `<td>${Array.from({ length: 8 }, (_, k) => `<button>操作${i}-${k}</button>`).join('')}</td>`],
    ['見出しのないチェックの表', 1200, (i: number) => `<td>役割${i}</td>${'<td><input type="checkbox"></td>'.repeat(3)}`],
  ] as const) {
    // 秒数で決めると、遅い機械で落ちる。行を4倍にしたときの伸びで見る（いまは3〜5倍。一度調べた答えを覚えないと、9倍を超える）
    const few = await timeOf(many(rows / 4, row));
    const all = await timeOf(many(rows, row));
    assert.ok(all < few * 7, `${what}: 行が4倍で、${Math.round(few)}ms → ${Math.round(all)}ms`);
  }
});
