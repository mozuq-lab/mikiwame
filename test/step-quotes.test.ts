// 「」の中の文字で手順の種類が変わらないこと、引用が2つある文を1つの値に読まないこと、変数の置き換えもれ
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newRandom, parseStep, resolveStep, substitute } from '../src/steps.ts';

const fields = (text: string) => {
  const { text: _, ...rest } = parseStep(text) as Record<string, unknown>;
  return rest;
};

const cases: [string, Record<string, unknown>][] = [
  // 「」の中の動詞は、手順の種類に関わらない
  ['「幅に合わせる」をクリック', { kind: 'click', target: '「幅に合わせる」' }],
  ['「すべてのチェックを外す」をクリック', { kind: 'click', target: '「すべてのチェックを外す」' }],
  ['「通知をオフにする」ボタンを押す', { kind: 'click', target: '「通知をオフにする」ボタン' }],
  ['「入力をクリア」をクリック', { kind: 'click', target: '「入力をクリア」' }],
  ['「URLが「x」を含む」と表示されている', { kind: 'expectText', value: 'URLが「x」を含む', negate: false }],
  ['「備考」に「チェックを外す」と入力', { kind: 'fill', target: '「備考」', value: 'チェックを外す' }],
  // 空の値を入力すると、欄が空になる
  ['「備考」に「」と入力', { kind: 'fill', target: '「備考」', value: '' }],
  // 名前だけで欄を指した確かめ
  ['「状態」に「エラー」が表示されていない', { kind: 'expectText', value: 'エラー', negate: true, scope: '状態' }],
  ['「状態」に「完了」と表示されている', { kind: 'expectText', value: '完了', negate: false, scope: '状態' }],
  // ていねいな言い方の確かめ
  ['「注文完了」と表示されています', { kind: 'expectText', value: '注文完了', negate: false }],
  ['「エラー」は表示されていません', { kind: 'expectText', value: 'エラー', negate: true }],
  ['「登録」ボタンが押せません', { kind: 'expectState', target: '「登録」ボタン', state: 'disabled' }],
  ['「規約」にチェックが入っています', { kind: 'expectState', target: '「規約」', state: 'checked' }],
  // URL は、「URL」という名前の欄ではない
  ['URLが「/mypage」になっている', { kind: 'expectUrl', pattern: '/mypage', exact: true }],
  ['確認: URLが「/mypage」になっている', { kind: 'expectUrl', pattern: '/mypage', exact: true }],
  ['確認: 「URL」が「/mypage」になっている', { kind: 'expectText', value: '/mypage', negate: false, scope: 'URL', whole: true }],
  // キー
  ['Deleteキーを押す', { kind: 'press', key: 'Delete' }],
  ['「Enter」キーを押す', { kind: 'press', key: 'Enter' }],
  ['Enterを押す', { kind: 'press', key: 'Enter' }],
  ['下矢印キーを押す', { kind: 'press', key: 'ArrowDown' }],
  ['右矢印キーを押す', { kind: 'press', key: 'ArrowRight' }],
  ['F5キーを押す', { kind: 'press', key: 'F5' }],
  ['Ctrl+Aキーを押す', { kind: 'press', key: 'ControlOrMeta+a' }],
  ['Shift + Tab キーを押す', { kind: 'press', key: 'Shift+Tab' }],
  ['press Ctrl+A', { kind: 'press', key: 'ControlOrMeta+a' }],
  ['press Enter', { kind: 'press', key: 'Enter' }],
  // キーの名前ではない「キー」は、押す要素の名前
  ['「APIキー」を押す', { kind: 'click', target: '「APIキー」' }],
  ['「Enter」を押す', { kind: 'click', target: '「Enter」' }],
  ['合言葉キーを押す', { kind: 'click', target: '合言葉キー' }],
  // 開く先が URL やパスでない英語の文は、クリック
  ['open menu', { kind: 'click', target: 'open menu' }],
  ['open /cart', { kind: 'goto', url: '/cart' }],
  ['open {{base}}/cart', { kind: 'goto', url: '{{base}}/cart' }],
  ['open file:///etc/hosts', { kind: 'goto', url: 'file:///etc/hosts' }],
  // 文末をそろえるのは、規則が読む形だけ
  ['「保存」をクリックします', { kind: 'click', target: '「保存」' }],
  ['ダークモードを使います', { kind: 'click', target: 'ダークモードを使います' }],
  ['go to https://example.com/a', { kind: 'goto', url: 'https://example.com/a' }],
];

for (const [text, want] of cases) test(`解釈: ${text}`, () => assert.deepEqual(fields(text), want));

for (const text of [
  '「エラー」と「警告」が表示されていない',
  '確認: 「りんご」と「みかん」が表示されている',
  '「A」、「B」、「C」と表示されている',
  '「ユーザー名」に「admin」、「パスワード」に「secret」と入力',
  '「都道府県」で「東京都」、「区」で「港区」を選択',
  '「メール」に「a@example.com」と入力して「送信」を押す',
  '「都道府県」で「東京都」を選択して「次へ」をクリック',
]) {
  test(`引用が2つある文は、読まずに書き方を案内する: ${text}`, () => {
    assert.throws(() => parseStep(text), (e: Error) => /1つの手順|1手順/.test(e.message) && e.message.includes(text.replace(/^確認: /, '')));
  });
}

test('英字のキーの名前が分からないときは、クリックにせずに止める', () => {
  assert.throws(() => parseStep('Deletキーを押す'), /キーの名前/);
});

test('設定されていない環境変数は、空の文字にせずにエラーにする', () => {
  delete process.env.MIKI_UNSET;
  assert.throws(() => substitute('{{env.MIKI_UNSET}}', {}), /環境変数 MIKI_UNSET/);
  assert.throws(() => resolveStep(parseStep('「{{env.MIKI_UNSET}}」と表示されている'), {}), /環境変数 MIKI_UNSET/);
  // 結果に出す文を作るときは、値を使わないので止めない
  assert.equal(substitute('{{env.MIKI_UNSET}}', {}, { keepEnv: true }), '{{env.MIKI_UNSET}}');
});

test('確かめる文字が空になる手順は、必ず通ってしまうのでエラーにする', () => {
  for (const text of ['「{{x}}」と表示されている', 'URLが「{{x}}」を含む', '「{{x}}」が表示されていない']) {
    assert.throws(() => resolveStep(parseStep(text), { x: ' ' }), /空/, text);
  }
  // 入力する値は、空でもよい（欄を空にする）
  assert.equal((resolveStep(parseStep('備考に「{{x}}」と入力'), { x: '' }) as { value: string }).value, '');
});

test('vars の値の中の {{env.…}} と {{random.…}} も置き換える', () => {
  process.env.MIKI_PW = 'himitsu-1';
  const random = newRandom();
  assert.equal(substitute('{{pw}}', { pw: '{{env.MIKI_PW}}' }), 'himitsu-1');
  assert.equal(substitute('{{pw}}', { pw: '{{env.MIKI_PW}}' }, { keepEnv: true }), '{{env.MIKI_PW}}');
  assert.equal(substitute('{{mail}}', { mail: '{{random.email}}' }, { random }), random.email);
  // 互いに引き合う変数は、止まらずにエラーにする
  assert.throws(() => substitute('{{a}}', { a: '{{b}}', b: '{{a}}' }), /変数/);
});

test('変数の名前には、日本語やハイフンも使える。定義のない名前は、書いたままにせずにエラーにする', () => {
  assert.equal(substitute('{{メール}}と{{user-mail}}', { メール: 'a', 'user-mail': 'b' }), 'aとb');
  assert.throws(() => substitute('{{メール}}', {}), /変数 \{\{メール\}\}/);
  // 環境変数の名前は英数字だけ（許した名前かの確かめを、別の書き方で抜けないように）
  for (const s of ['{{env.あ}}', '{{env.A-B}}', '{{\tenv.PATH}}', '{{env .PATH}}']) assert.throws(() => substitute(s, {}), /変数|環境変数/, s);
});
