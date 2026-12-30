// 手順の文を、書いた意味と違う操作に読まないこと（確かめをクリックにする、回数や「しない」を落とす、など）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStep } from '../src/steps.ts';

const read = (t: unknown) => {
  const { text: _, ...rest } = parseStep(t) as Record<string, unknown>;
  return rest;
};
const table = (name: string, cases: [string, Record<string, unknown>][]) => {
  for (const [t, want] of cases) test(`${name}: ${t}`, () => assert.deepEqual(read(t), want));
};

table('「〜を確認する」は、クリックではなく確かめ', [
  ['「ログアウト」が表示されていることを確認する', { kind: 'expectText', value: 'ログアウト', negate: false }],
  ['「完了」と表示されていることを確認', { kind: 'expectText', value: '完了', negate: false }],
  ['「完了」が表示されていることを確認します。', { kind: 'expectText', value: '完了', negate: false }],
  ['「完了」が表示されていることを確認してください', { kind: 'expectText', value: '完了', negate: false }],
  ['「完了」が表示されることを確かめる', { kind: 'expectText', value: '完了', negate: false }],
  ['「完了」が表示されているか確認する', { kind: 'expectText', value: '完了', negate: false }],
  ['「完了」が表示されているかどうかをチェックする', { kind: 'expectText', value: '完了', negate: false }],
  ['「エラー」が表示されていないことを確認する', { kind: 'expectText', value: 'エラー', negate: true }],
  ['「商品を削除」が押せないことを確認する', { kind: 'expectState', target: '「商品を削除」', state: 'disabled' }],
  ['「利用規約」にチェックが入っていないことを確認する', { kind: 'expectState', target: '「利用規約」', state: 'unchecked' }],
  ['「数量」が「2」になっていることを確認する', { kind: 'expectText', value: '2', negate: false, scope: '数量', whole: true }],
  ['URLが「q=1」を含むことを確認する', { kind: 'expectUrl', pattern: 'q=1' }],
  ['マイページが表示されていることを確認する', { kind: 'expect', assertion: 'マイページが表示されていること' }],
  ['verify that the cart is empty', { kind: 'expect', assertion: 'the cart is empty' }],
]);

test('何を確かめるのか分からない「〜を確認する」は、クリックにせず、書き方を案内する', () => {
  for (const t of ['「完了」を確認する', '注文内容を確認する', '合計金額を確認', '在庫数を検証する']) {
    assert.throws(() => parseStep(t), (e: Error) => /押すなら.*をクリック/.test(e.message) && /確認: /.test(e.message), t);
  }
  // 「」で書いた名前や、動作の語がある文は、これまでどおり押す
  assert.deepEqual(read('「注文内容を確認する」をクリック'), { kind: 'click', target: '「注文内容を確認する」' });
  assert.deepEqual(read('注文内容を確認するをクリック'), { kind: 'click', target: '注文内容を確認する' });
  assert.deepEqual(read('次の確認画面へ進む'), { kind: 'click', target: '次の確認画面へ進む' });
});

const refuses = (name: string, why: RegExp, texts: string[]) => {
  for (const t of texts) test(`${name}: ${t}`, () => assert.throws(() => parseStep(t), why));
};
refuses('「しない」は、その操作をせずに止める', /しない手順/, [
  '「保存」をクリックしない', '「送信」を押さない', '「送信」は押さない', '「メルマガ」にチェックを入れない', '「利用規約」に同意しない', '「検索」欄に何も入力しない',
  '「赤」を選ばない', '「OK」をクリックしてはいけない', '「ログアウト」しない', '「利用規約に同意する」を選択しない', '「規約」のチェックを外さない', "Don't click \"Save\"", 'Do not press the button',
]);
refuses('回数は、1回だけ押して通さない', /回数/, [
  '「数量」を「3」増やす', '「数量」を『２』減らす', '「音量」を「10」だけ上げる', '「数量」を「3」つ増やす',
  '「+」を3回クリック', '「+」ボタンを2回押す', 'Enterキーを3回押す', '「+」を三回押す', '「+」を続けて5回タップする', 'Click "Save" twice', 'press Enter 3 times', '数量を3つ増やす',
  // 言い方・数え方・数の書き方が違っても、同じ
  '「数量」を「3」増やします', '「数量」を3つ増やします', '「数量」を3つ増やしてください', '「数量」を「2」減らしておく', '数量を三つ増やします', '「音量」を10上げます', '「数量」を数個増やす',
  '「大人」を2人増やす', '「大人」を「2人」増やす', '「部屋」を2部屋増やす', '「数量」を「三」増やす', '「値引き」を「10%」上げる', '「単価」を「1,000円」上げる', '「単価」を1000円下げる', '「数量」を「{{n}}」増やす', '「数量」を「{{n}}」つ増やします',
  '「数量を増やす」を「3」回クリック', '「数量を増やす」を「3回」クリック', '「+」を「{{n}}」回押す', '「+」を３度タップ',
  '「数量」を「+3」増やす', '「数量」を＋2増やす', '「数量」を3つ追加する', '「りんご」を2個追加します', '「数量」を3つ足す', '「数量」を2つ足します', '「数量」を3つ増加させる', '「数量」を「3」追加する', '「数量」を{{n}}増やす', '「数量」を{{n}}つ追加する', '「数量」を2倍に増やす',
  '3回「+」をクリック', '「+」をクリック（3回）', '「+」をクリック 3回', '「+」のクリックを3回繰り返す', '「+」を3回ほどクリック', '「+」を3回連続クリック', '「+」を3回、クリック', '「+」を{{n}}回クリック', '「+」を2回以上押す', '「+」を何度もクリック', '複数回「+」をクリック',
  '「りんご」を2点カートに追加する', '「りんご」2点をカートに追加', '「りんご」を{{n}}個かごに追加',
  'Click 3 times on "+"', 'Click "+" three times', 'Tap "+" 5 times quickly',
]);
refuses('できない操作は、ふつうのクリックにしない', /対応していない操作/, [
  '「写真」をスワイプする', 'middle click "Save"',
  'Altキーを押しながら「A」をクリック', 'Shiftキーを押しながら「A」をダブルクリック', 'Ctrl+Shiftキーを押しながら「A」をクリック', 'Ctrlキーを押しながら「A」を「B」にドラッグ', '「A」をAltキーを押したままクリック', 'Shiftキーを押しながら入力する', '下までスクロールする', '「規約」まで画面をスクロールする',
]);
refuses('動作が2つある文は、片方だけをしない', /動作が2つ以上/, [
  '「次へ」を押して、「完了」と表示されていることを確認する', '「次へ」を押して「完了」と表示される', '「保存」を押し、「OK」を押す', '「保存」をクリックし「OK」をクリック', '「保存」を押す。「OK」を押す',
  '「保存」を押すと「完了」と表示される', '「写真」に「a.png」をアップロードし、「保存」を押す', '「赤」を選び、「次へ」をクリック', '「通知」をオフにして保存する'
]);
refuses('欄を指してキーを押す文は、欄を押すだけで通さない', /キーを送る欄/, ['「検索」欄でEnterキーを押す', '検索でEnterを押す', '「検索」に移ってからTabキーを押す']);
refuses('値が決まらない文は、クリックにしない', /「」で/, [
  '名前に山田と入力', '「備考」に「改行」を含む文を入力', '「件名」に「重要」のお知らせと入力', '「検索」に空文字を入力', '「都道府県」で「東京都」以外を選ぶ',
]);
refuses('値が2つある文は、片方だけを入れない', /2つ以上/, [
  '「検索」に「りんご」と「みかん」を入力', '「検索」に「りんご」か「みかん」を入力', '「備考」に「A」に続けて「B」を入力', '「色」で「赤」または「青」を選ぶ', '「A」「B」にチェックを入れる', 'click "Save" and "Close"',
]);
refuses('URL の、読めない確かめは、クリックにしない', /URL/, ['URLが「/a」から「/b」に変わる', 'URLが「/cart」で終わる']);

table('値を変える書き方は、入力として読む', [
  ['「数量」を「2」に変更', { kind: 'fill', target: '「数量」', value: '2' }],
  ['「数量」を「2」に変更してください', { kind: 'fill', target: '「数量」', value: '2' }],
  ['「数量」を「3」に増やす', { kind: 'fill', target: '「数量」', value: '3' }],
  ['「数量」を「2」から「3」に変更する', { kind: 'fill', target: '「数量」', value: '3' }],
  ['りんごの数量を3にする', { kind: 'fill', target: 'りんごの数量', value: '3' }],
  ['メールアドレスに taro@example.com と入力', { kind: 'fill', target: 'メールアドレス', value: 'taro@example.com' }],
  ['メールアドレスに taro@example.com を入力', { kind: 'fill', target: 'メールアドレス', value: 'taro@example.com' }],
  ['メールアドレスにtaro@example.comを入力', { kind: 'fill', target: 'メールアドレス', value: 'taro@example.com' }],
  ['「メール」に「a」を貼り付ける', { kind: 'fill', target: '「メール」', value: 'a' }],
  // 1つずつ増やすボタンを押す書き方は、これまでどおりクリック
  ['数量を1つ増やす', { kind: 'click', target: '数量を1つ増やす' }],
]);

table('「〜してください」も、同じ手順として読む', [
  ['「メール」に「a」と入力してください', { kind: 'fill', target: '「メール」', value: 'a' }],
  ['「東京都」を選んでください', { kind: 'select', target: '', value: '東京都' }],
  ['「利用規約」にチェックを入れてください', { kind: 'check', target: '「利用規約」', checked: true }],
  ['「規約」のチェックを外してください', { kind: 'check', target: '「規約」', checked: false }],
  ['「保存」をクリックしてください', { kind: 'click', target: '「保存」' }],
  ['「保存」を押してください', { kind: 'click', target: '「保存」' }],
  ['/cart を開いてください', { kind: 'goto', url: '/cart' }],
  ['「入力してください」と表示されている', { kind: 'expectText', value: '入力してください', negate: false }],
]);

table('書き方のゆれ', [
  ['「利用規約」を選択解除する', { kind: 'check', target: '「利用規約」', checked: false, loose: true }],
  ['「A」の選択を解除する', { kind: 'check', target: '「A」', checked: false, loose: true }],
  ['「/cart」を開く', { kind: 'goto', url: '/cart' }],
  ['「https://example.com/」に移動する', { kind: 'goto', url: 'https://example.com/' }],
  ['「設定」を開く', { kind: 'click', target: '「設定」' }],
  ['/cart に戻る', { kind: 'goto', url: '/cart' }],
  ['ページを更新', { kind: 'reload' }],
  ['ブラウザバックする', { kind: 'back' }],
  ['Ctrl+Aを押す', { kind: 'press', key: 'ControlOrMeta+a' }],
  ['Tabを押す', { kind: 'press', key: 'Tab' }],
  ['F5を押す', { kind: 'press', key: 'F5' }],
  ['3秒間待つ', { kind: 'wait', ms: 3000 }],
  ['500ミリ秒待つ', { kind: 'wait', ms: 500 }],
  ['1分待つ', { kind: 'wait', ms: 60000 }],
  ['もう一度「更新」をクリック', { kind: 'click', target: 'もう一度「更新」' }],
  ['「2回目」のタブを押す', { kind: 'click', target: '「2回目」のタブ' }],
  ['2回目の「予約」を押す', { kind: 'click', target: '2回目の「予約」' }],
  ['「エラー」と表示されていない', { kind: 'expectText', value: 'エラー', negate: true }],
  ['確認: 「エラー」と表示されていない', { kind: 'expectText', value: 'エラー', negate: true }],
  ['「エラー」が画面に表示されていない', { kind: 'expectText', value: 'エラー', negate: true }],
  ['「エラー」が消えている', { kind: 'expectText', value: 'エラー', negate: true }],
  ['「完了」が表示されること', { kind: 'expectText', value: '完了', negate: false }],
  ['「状態」の欄に「完了」と表示されていない', { kind: 'expectText', value: '完了', negate: true, scope: '状態' }],
  ['「合計」が「1,280円」と表示されている', { kind: 'expectText', value: '1,280円', negate: false, scope: '合計', whole: true }],
  ['「合計」が「1,280円」ではない', { kind: 'expectText', value: '1,280円', negate: true, scope: '合計', whole: true }],
  ['「数量」が「2」になっていない', { kind: 'expectText', value: '2', negate: true, scope: '数量', whole: true }],
  ['確認する', { kind: 'click', target: '確認する' }],
  ['在庫の確認', { kind: 'click', target: '在庫の確認' }],
  ['一覧から「りんご」を選んだ画面の「戻る」を押す', { kind: 'click', target: '一覧から「りんご」を選んだ画面の「戻る」' }],
  ['メニューが開かない', { kind: 'expect', assertion: 'メニューが開かない' }],
  ['メニューが開く', { kind: 'expect', assertion: 'メニューが開く' }],
  ['「A社」、「B社」の順に並んでいる', { kind: 'expect', assertion: '「A社」、「B社」の順に並んでいる' }],
  ['スクロールするとトップに戻るボタンを押す', { kind: 'click', target: 'スクロールするとトップに戻るボタン' }],
  ['「ドラッグ&ドロップでアップロード」をクリック', { kind: 'click', target: '「ドラッグ&ドロップでアップロード」' }],
  ['利用しないを選ぶ', { kind: 'click', target: '利用しない' }],
  ['メールを受け取らないにチェックを入れる', { kind: 'check', target: 'メールを受け取らない', checked: true }],
]);

table('URL の確かめ', [
  ['URLが「/cart」になっている', { kind: 'expectUrl', pattern: '/cart', exact: true }],
  ['URLが「/cart」である', { kind: 'expectUrl', pattern: '/cart', exact: true }],
  ['URLが「/cart」に変わっている', { kind: 'expectUrl', pattern: '/cart', exact: true }],
  ['URLが「/cart」と一致する', { kind: 'expectUrl', pattern: '/cart', exact: true }],
  ['URLが「/cart」を含む', { kind: 'expectUrl', pattern: '/cart' }],
  ['URLに「/cart」が含まれている', { kind: 'expectUrl', pattern: '/cart' }],
  ['URLが /cart を含む', { kind: 'expectUrl', pattern: '/cart' }],
  ['URLが「/cart」を含まない', { kind: 'expectUrl', pattern: '/cart', negate: true }],
  ['URLが「/cart」ではない', { kind: 'expectUrl', pattern: '/cart', exact: true, negate: true }],
]);

test('オブジェクト形式の、書き誤りと足りない値を、黙って通さない', () => {
  for (const [o, why] of [
    [{ fill: 'メール', valeu: 'a' }, /valeu/], [{ fill: 'メール', text: 'a' }, /text/], [{ fill: 'メール' }, /value/], [{ fill: 'メール', value: null }, /value/], [{ select: '県' }, /value/],
    [{ check: '規約', value: false }, /value/], [{ click: '保存', times: 3 }, /times/], [{ expect_text: '完了', timeout: 60 }, /wait_text/], [{ expect_text: '完了', scope: '状態' }, /scope.*in/],
    [{ wait: 'すこし' }, /wait/], [{ wait: -1 }, /wait/], [{ dialog: 'さあ' }, /dialog/], [{ dialog: '' }, /dialog/], [{ press: 'Entr' }, /キーの名前/], [{ clik: '保存' }, /clik/], [{ click: '' }, /click/], [{ click: 'A', fill: 'B', value: 'C' }, /click.*fill|fill.*click/],
  ] as [Record<string, unknown>, RegExp][]) assert.throws(() => parseStep(o), why, JSON.stringify(o));
});

test('オブジェクト形式の、書き方のゆれを読む', () => {
  assert.deepEqual(read({ wait: '2秒' }), { kind: 'wait', ms: 2000 });
  assert.deepEqual(read({ wait: '2s' }), { kind: 'wait', ms: 2000 });
  assert.deepEqual(read({ wait: '300' }), { kind: 'wait', ms: 300 });
  assert.deepEqual(read({ wait: 300 }), { kind: 'wait', ms: 300 });
  for (const v of ['キャンセルする', 'キャンセルを押す', 'いいえを押す', 'cancel', 'no']) assert.deepEqual(read({ dialog: v }), { kind: 'dialog', accept: false }, v);
  for (const v of ['OK', 'OKを押す', 'はい', 'accept', 'yes']) assert.deepEqual(read({ dialog: v }), { kind: 'dialog', accept: true }, v);
  assert.deepEqual(read({ dialog: '入力', value: '花子' }), { kind: 'dialog', accept: true, value: '花子' });
  assert.deepEqual(read({ fill: '備考', value: '' }), { kind: 'fill', target: '備考', value: '' });
  assert.deepEqual(read({ upload: '写真', value: 'a.png' }), { kind: 'upload', target: '写真', value: 'a.png' });
  assert.deepEqual(read({ expect_url: '/cart' }), { kind: 'expectUrl', pattern: '/cart' });
});

test('増やす数が「1」か、「」の中が数でなければ、これまでどおり読む', () => {
  for (const text of ['「数量」を「1」増やす', '「数量」を増やす', '「3列目」を増やす', '「大人」を1人増やします', '「大人」を「1人」増やす', '3列目を増やします', '人数を増やす', '数量を増やしてください', '「+」を「1」回クリック',
    '「数量を3つ増やす」をクリック', '「3回分をまとめて予約」をクリック', '「まとめて10個増やす」ボタンを押します', '「第3回」をクリック', '「3」をクリック',
    '「数量」を1.0増やす', '「数量」を1つ追加する', '「りんご」をグループ2に追加する', 'iPhone 15 を追加する', '「りんご」をカートに追加する', '「3回払い」をクリック', '3回払いをクリック', '2回目の「予約」を押す', '第3回をクリック', '週2回コースをクリック', '第2回 入力担当者', '「メモ」を3件目に追加', '「りんご」を第3回に追加', '3点セットをカートに追加', '「りんご」を1点カートに追加', '2人部屋をカートに追加', '3回分のボタンを押す', 'もう1度「更新」をクリック', '「2回」のタブを押す',
    'Click "3 times" button', 'Click the Times link', 'click New York Times']) assert.equal(parseStep(text).kind, 'click', text);
});

test('「3」まで増やす・減らすは、その数にする手順', () => {
  for (const text of ['「数量」を「3」まで増やす', '「数量」を「3」まで減らします', '「数量」を3まで上げる', '「数量」を「3」に増やします', '「数量」を3個まで増やす', '「数量」を3人に増やす', '「数量」を3に減らします']) {
    const { kind, target, value } = parseStep(text) as { kind: string; target: string; value: string };
    assert.deepEqual([kind, target, value], ['fill', '「数量」', '3'], text);
  }
});

test('全角の数字で書いた値も、半角と同じ数を入れる', () => {
  for (const text of ['数量を３にする', '数量を１２に変更する', '数量を３まで増やす']) {
    const { kind, target, value } = parseStep(text) as { kind: string; target: string; value: string };
    assert.deepEqual([kind, target, value], ['fill', '数量', text.includes('１２') ? '12' : '3'], text);
  }
});
