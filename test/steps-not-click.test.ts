// 操作のつもりでない文や、読み切れない文を、クリックにしないこと。
// 知らない文をクリックにすると、文の中の語に近い要素を押す（「「りんご」が一覧から削除される」で「削除」を押し、ほかの行まで消えた）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseStep } from '../src/steps.ts';

const read = (t: unknown) => {
  const { text: _, ...rest } = parseStep(t) as Record<string, unknown>;
  return rest;
};
const table = (name: string, cases: [string, Record<string, unknown>][]) => {
  for (const [t, want] of cases) test(`${name}: ${t}`, () => assert.deepEqual(read(t), want));
};
const refuses = (name: string, why: RegExp, texts: string[]) => {
  for (const t of texts) test(`${name}: ${t}`, () => assert.throws(() => parseStep(t), why));
};

const shown = (value: string, negate = false) => ({ kind: 'expectText', value, negate });
const judged = (assertion: string) => ({ kind: 'expect', assertion });
table('画面の様子を書いた文は、確かめ', [
  ['「削除しました」と出る', shown('削除しました')],
  ['「削除しました」と表示', shown('削除しました')],
  ['「削除しました」が現れる', shown('削除しました')],
  ['「削除しました」と書いてある', shown('削除しました')],
  ['「削除」が非表示', shown('削除', true)],
  ['「削除」が見えなくなる', shown('削除', true)],
  ['「削除」がなくなる', shown('削除', true)],
  ['「削除」があるか', judged('「削除」がある')],
  ['「りんご」が一覧から削除される', judged('「りんご」が一覧から削除される')],
  ['「りんご」が一覧から削除された', judged('「りんご」が一覧から削除された')],
  ['「りんご」が追加される', judged('「りんご」が追加される')],
  ['「削除しました」に変わる', judged('「削除しました」に変わる')],
  ['「合計」が「見積」と一致する', judged('「合計」が「見積」と一致する')],
  ['件数が3件に減る', judged('件数が3件に減る')],
  ['「削除」ボタンが非表示', judged('「削除」ボタンが非表示')],
  ['合計は3,000円', judged('合計は3,000円')],
  ['ログインに成功する', judged('ログインに成功する')],
  ['画面が切り替わる', judged('画面が切り替わる')],
  ['画面がトップページに遷移する', judged('画面がトップページに遷移する')],
  ['登録が完了する', judged('登録が完了する')],
  ['選択肢が3つになる', judged('選択肢が3つになる')],
  ['選択した商品が保存される', judged('選択した商品が保存される')],
  ['「削除」が押せなくなる', { kind: 'expectState', target: '「削除」', state: 'disabled' }],
  ['「登録」が押せるようになる', { kind: 'expectState', target: '「登録」', state: 'enabled' }],
  ['「通知」にチェックが入る', { kind: 'expectState', target: '「通知」', state: 'checked' }],
  ['「通知」のチェックが外れる', { kind: 'expectState', target: '「通知」', state: 'unchecked' }],
  ['「氏名」に「山田」と入力される', { kind: 'expectText', value: '山田', negate: false, scope: '氏名', whole: true }],
  ['「氏名」に「山田」と入力されること', { kind: 'expectText', value: '山田', negate: false, scope: '氏名', whole: true }],
  ['前の値が残っていること', judged('前の値が残っていること')],
  ['カートに追加されました', judged('カートに追加されました')],
  ['保存できます', judged('保存できます')],
  ['「合計」が「3,000円」', { kind: 'expectText', value: '3,000円', negate: false, scope: '合計', whole: true }],
  ['「お知らせ」が消えました', shown('お知らせ', true)],
  ['"Saved" is displayed', shown('Saved')],
  ['"Error" is not displayed', shown('Error', true)],
  ['"Saved" should be visible', shown('Saved')],
  ['There are 3 items', judged('There are 3 items')],
  ['The cart shows 3 items', judged('The cart shows 3 items')],
]);

table('マウスを載せる言い方は、どれも載せるだけ', [
  '「削除」にカーソルを合わせる', '「削除」にマウスカーソルを合わせる', '「削除」にマウスカーソルを乗せる', '「削除」にマウスを重ねる', '「削除」にマウスオーバーする', '「削除」をホバーする', '「削除」をマウスオーバー',
  '「削除」の上にマウスを置く', '「削除」にマウスを当てる', '「削除」にポインタを合わせる', '「削除」にマウスを乗せる', 'move the mouse over "削除"', 'mouse over "削除"',
].map((t) => [t, { kind: 'hover', target: /^[a-z]/.test(t) ? '"削除"' : '「削除」' }]));

table('「次のダイアログ」への答えの、いろいろな書き方', [
  ...['次の確認ダイアログをキャンセルする', '次のダイアログではキャンセルを押す', '次の確認でキャンセルを押す', '次のアラートでキャンセルを押す', '次のダイアログを拒否する', '次の確認ダイアログを閉じる', '次に出る確認では「キャンセル」を選ぶ', '次に表示されるダイアログでキャンセルする']
    .map((t): [string, Record<string, unknown>] => [t, { kind: 'dialog', accept: false }]),
  ...['次の確認でOKを押す', '次の確認ダイアログを承諾する', '次のアラートではOKを押す', '次の確認ダイアログを許可する'].map((t): [string, Record<string, unknown>] => [t, { kind: 'dialog', accept: true }]),
]);
refuses('「次のダイアログ」への答えに読めなければ、画面のボタンを押さない', /ダイアログ/, [
  '次の確認ダイアログは無視する', '次のダイアログで何もしない方を選ぶ', '次のアラートを確認して進む', '次のダイアログをEscで消す',
]);

const checks = (checked: boolean) => ({ kind: 'check', target: '「通知」', checked });
table('チェックとスイッチは、書いた状態にする', [
  ...['「通知」をOFFにする', '「通知」をoffにする', '「通知」をＯＦＦにする', '「通知」を未チェックにする', '「通知」を未選択にする', '「通知」をアンチェックする', '「通知」のチェックを消す', '「通知」のチェックを取る', '「通知」のチェックを取り消す', '「通知」のチェックマークを外す',
    '「通知」をチェックを外した状態にする', '「通知」をオフに切り替える', '「通知」のチェックをオフにする'].map((t): [string, Record<string, unknown>] => [t, checks(false)]),
  ...['「通知」をONにする', '「通知」をＯＮにする', '「通知」をオンに切り替える', '「通知」をON', '「通知」をオンに', '「通知」をチェック済みにする', '「通知」にチェックマークを付ける', '「通知」のチェックをオンにする'].map((t): [string, Record<string, unknown>] => [t, checks(true)]),
]);
refuses('チェックの向きが読めなければ、断る', /チェック/, ['「通知」にチェックを入れずに進む', '「通知」のチェックをそのままにする', 'すべてのチェックボックスにチェックを入れる', '各項目にチェックを入れる']);

refuses('欄と値の組が2つある文は、「」のない欄の名前でも、片方だけを入れない', /2つ以上|読み切れない/, [
  '氏名に「山田」、年齢に「20」と入力', '都道府県で「東京都」、市区町村で「港区」を選択', '「氏名」を「山田」に、「年齢」を「20」にする', '氏名を「山田」に、年齢を「20」に変更する', '「りんご」と「みかん」をカートに入れる', '「A」を「B」に合わせる',
]);
refuses('入力の語のあとの打ち消しは、入力しない', /分かりません/, ['「氏名」に「山田」を入力せずに進む', '「氏名」に「山田」と入力したまま待機', '「色」で「赤」を選択せずに次へ進む']);

refuses('回数や個数を書いた文を、1回で通さない', /回数/, [
  'りんごを2個カートに入れる', 'りんごを2つ購入する', '「カートに入れる」を連打する', '「カートに入れる」を連続でクリック', '「カートに入れる」を3回分クリック', '行を3行追加する', '「ビール」を2箱追加する', '「ビール」を2ケース追加する', '「宿泊」を2泊追加する',
  '「+」を×3', '商品を2つ選択する', '「りんご」を3つかごに入れる', '「りんご」を2セット注文する', '「削除」をすべて押す', 'すべての「削除」をクリック',
]);
table('数え方のあとに名詞が続くものは、名前の一部', [
  '「佐藤」を3人グループに追加', '「田中」をグループ2名簿に追加', '2個入りセットをカートに入れる', '3点セットをカートに入れる', '1ページに20件表示する', '予定表を1日分の表示に切り替える', '5番のログを削除する', '商品一覧の2ページ目を見る', '「りんご」を1つカートに入れる', 'すべて選択', 'すべての商品を見る',
].map((t) => [t, { kind: 'click', target: parseTarget(t) }]));
function parseTarget(t: string): string { return t === 'すべて選択' ? 'すべて' : t; }

table('別の操作は、その操作として読む', [
  ['「音量」を70に合わせる', { kind: 'fill', target: '「音量」', value: '70', slide: true }],
  ['「大人」を2人にする', { kind: 'fill', target: '「大人」', value: '2' }],
  ['「A」を「B」にドロップする', { kind: 'drag', target: '「A」', to: '「B」' }],
  ['「a.pdf」を「添付」にアップロードする', { kind: 'upload', target: '「添付」', value: 'a.pdf' }],
  ['Ctrl＋Aを押す', { kind: 'press', key: 'ControlOrMeta+a' }],
  ['Ctrl＋Aキーを押す', { kind: 'press', key: 'ControlOrMeta+a' }],
  ['ページをリロードする', { kind: 'reload' }],
  ['画面をリロード', { kind: 'reload' }],
]);
refuses('読めても、書いたとおりにはできない文は断る', /./, [
  '「りんご」で検索する', '「りんご」を検索する', '「キーワード」に「りんご」を入れてEnterを押す', 'Enterキーで送信する', 'Escキーでダイアログを閉じる', '2秒待ってから「保存」を押す', 'ブラウザを閉じる', 'ウィンドウを最大化する', '画面のスクリーンショットを撮る',
  'ログインした', 'ログインしたい', '「保存」が押されたはず', '「写真」をフリックする',
]);

test('モデルの計測に使った、ふつうの言い回しの操作は、これまでどおり押す', () => {
  // 公開サイトの問題の「b」は、画面の表記を使わない言い換え（「メンバーになるための画面を開く」など）
  const b = readFileSync(new URL('../bench/public/cases.ts', import.meta.url), 'utf8') + readFileSync(new URL('../bench/public/business.ts', import.meta.url), 'utf8') + readFileSync(new URL('../bench/public/unseen.ts', import.meta.url), 'utf8');
  const texts = [...b.matchAll(/\b[ab]: '([^']+)'/g)].map((m) => m[1]);
  assert.ok(texts.length > 500, `${texts.length}`);
  const odd = texts.filter((t) => { try { return !['click', 'fill', 'select', 'check', 'upload'].includes(parseStep(t).kind); } catch { return true; } });
  // 前から断っていた2つ（「しない」手順と、何を確かめるのか分からない文）だけが、残る
  assert.deepEqual(odd.sort(), ['この記事が公開されたときの見え方を確かめる', 'リンク切れの確認をしないようにする'].sort());
});

refuses('選ばないことにも、画面の様子にも読める「…しない」は、何もせずに通さない', /操作なのか、確かめなのか/, [
  'お知らせを受け取らない', '「お知らせ」を受け取らない', '広告を表示しない', 'メールを受信しない', 'ログインしたままにしない',
]);
table('画面の様子としか読めない「…ない」は、これまでどおり確かめ', [
  ['エラーが表示されない', judged('エラーが表示されない')], ['お知らせを受け取らない設定になっている', judged('お知らせを受け取らない設定になっている')], ['確認: 広告を表示しない', judged('広告を表示しない')],
]);
