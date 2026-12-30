// 確かめの文を操作に読まない、反対の操作に読まない。まともな文と、画面の要素の名前を、断る文と読み違えない
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { examplesOf } from '../src/examples.ts';
import { rewriteFor } from '../src/rule.ts';
import type { Candidate, PageSnapshot } from '../src/snapshot.ts';
import { parseStep } from '../src/steps.ts';
import type { Step } from '../src/steps.ts';

const read = (t: string) => { const { text, ...rest } = parseStep(t); return rest as Record<string, unknown>; };

test('画面の様子を言い切る文は、「」の外に「入力」や「開く」があっても、操作にしない', () => {
  assert.deepEqual(read('「メール」に「a@b」と入力されている'), { kind: 'expectText', value: 'a@b', negate: false, scope: 'メール', whole: true });
  assert.deepEqual(read('メールの欄に「a@b」が入力されていない'), { kind: 'expectText', value: 'a@b', negate: true, scope: 'メール', whole: true });
  assert.deepEqual(read('「削除」が画面にない'), { kind: 'expectText', value: '削除', negate: true });
  // 「ある」は、文字とは限らない（値だけのボタン、画像、入力の案内）ので、モデルが判定する
  for (const t of ['「削除」がある', '「削除」が画面にある', '「送信」があることを確認する', '「削除」があります', '「削除」が1つある', '商品が3件ある', '「削除」が存在する', '入力エラーが表示された', '入力エラーが表示されました', '選択肢に「東京」が含まれる', '選択した商品が3つある', '移動した後の画面が表示されている', '入力してくださいと表示されている', '入れてある商品がある',
    '入力エラーが表示されていない', '入力エラーが表示されている', '「削除」ボタンがある', '選択した商品がカートにある', '「備考」に「abc」と入力できない', 'すべての項目が選択できる', '入力内容の確認画面が表示される']) {
    assert.equal(read(t).kind, 'expect', t);
  }
});

test('操作の文は、これまでどおり操作に読む', () => {
  for (const [t, kind] of [
    ['「今後は表示しない」をクリック', 'click'], ['開いているメニューの「設定」をクリック', 'click'], ['「メール」に「a@b」と入力しておく', 'fill'],
    ['表示されている「保存」を押す', 'click'], ['「東京都」を選択肢から選ぶ', 'select'], ['「りんご」を選択する', 'select'], ['/cart を開く', 'goto'], ['「利用規約」に同意する', 'click'],
    ['「在庫がある」にチェックを入れる', 'check'], ['在庫があるものだけにチェックを入れる', 'check'],
  ] as const) assert.equal(read(t).kind, kind, t);
});

test('「選択から外す」を、選ぶ手順に読まない', () => {
  assert.deepEqual(read('「りんご」を選択から外す'), { kind: 'check', target: '「りんご」', checked: false, loose: true });
  assert.throws(() => parseStep('「りんご」を選択するのをやめる'), /「りんご」を選択するのをやめる/);
});

test('「〜すると…」の後ろの確かめを、確かめないまま通さない', () => {
  for (const t of ['/admin を開くとログイン画面が表示される', '保存を押すと完了画面が表示されることを確認する', '/admin にアクセスするとログイン画面が表示される', '/admin に移動するとログイン画面が表示される', '/admin を開くとログイン画面が表示されている',
    '「メール」に「a」と入力するとエラーが表示されない', '「メール」に「a」と入力してもエラーが表示されない', '「A」に「x」と入力し、エラーがない', '「A」を選択して、エラーが表示されない', '「りんご」を選んで価格が表示される', '/cart に移動して合計が表示されている', '「保存」を押したらエラーが表示されていない',
    '「A」に「x」と入力、エラーが表示されない', '「A」を選択しエラーが表示されない', '/cart へ移動し「合計」がある',
    '「メール」に「a」と入力してもエラーが表示されないことを確認する']) assert.throws(() => parseStep(t), /動作が2つ以上/, t);
});

test('まともな文を、2つの動作や、URL の確かめと読み違えない', () => {
  for (const t of ['URLをコピーするボタンを押す', 'URLをコピー', '「URLをコピー」をクリック']) assert.equal(read(t).kind, 'click', t);
  for (const t of ['「注文番号」と合わせて「お届け予定日」が表示されている', '「A」に関連して「B」が表示されている']) assert.equal(read(t).kind, 'expect', t);
  // 画面の文を引いた文、できることの文、前の手順のあとの様子には、操作の語があっても、操作は書いていない
  for (const t of ['一度送信すると取り消せない旨の注意が表示されている', '変更すると料金がかかる旨が表示されていること', '送信すると変更できないという注意書きが表示されていることを確認する', 'チェックを入れると割引になる旨が表示されている',
    '日付を選択して下さいと表示されていることを確認する', '必須項目を入力して下さいという文が表示される', 'クリックすると拡大する画像が表示されている', '押すと一覧が開くメニューが表示されている',
    '注文を変更、キャンセルできることを確認する', 'プロフィールを変更、削除できる', '商品を選択し購入できることを確認する', '商品を選択して購入できることを確認する', 'カートへ移動、削除のリンクがある',
    '送信した後に完了画面が表示されていることを確認する', '「A」を押した後に「B」が表示されている', 'URLが「/orders」で始まっている', 'URLが「/orders/123」のページが表示されている']) assert.equal(read(t).kind, 'expect', t);
  assert.throws(() => parseStep('マウスを合わせて「設定」をクリック'), /動作が2つ以上/);
  for (const t of ['入力、確認、完了の3つの段が表示されている', '選択し直した商品が表示されている', '入力しない欄がある', '「A」を選択した状態で「B」が表示されている']) assert.equal(read(t).kind, 'expect', t);
  assert.deepEqual(read('URLに「https://a」と入力'), { kind: 'fill', target: 'URL', value: 'https://a' });
  assert.equal(read('URLが表示されている').kind, 'expect');
  for (const t of ['URLに「/cart」がある', 'URLを「/cart」と確認する', 'URLを /cart に変える']) assert.throws(() => parseStep(t), /URL の確かめとして読めません/, t);
});

test('ダイアログの確かめは、「〜ことを確認する」の形でも、規則で確かめる', () => {
  assert.deepEqual(read('確認ダイアログが出ないことを確認する'), { kind: 'expectDialog', value: '', negate: true });
  assert.deepEqual(read('「保存しました」というダイアログが表示されることを確認する'), { kind: 'expectDialog', value: '保存しました' });
  assert.deepEqual(read('「エラー」というダイアログが出ないこと'), { kind: 'expectDialog', value: 'エラー', negate: true });
});

const candidate = (id: string, role: string, name: string, extra: Partial<Candidate> = {}): Candidate => ({
  id, role, tag: role === 'textbox' ? 'input' : role === 'combobox' ? 'select' : 'input', name, context: '', section: '', region: 'メイン', states: [], inModal: false, blocked: false, order: 1, hints: [], ...extra,
} as Candidate);
const NAMES = ["Don't show again", 'お問い合わせ内容を入力。500文字まで', '通知をオンにして最新情報を受け取る', 'Never expire', 'Scroll speed', '第2回 入力担当者', 'メールを受け取らない', 'クリックすると画面が開く', '在庫がある', 'URLを公開する', 'ニックネーム'];

test('要素の名前が、断る文や別の文の形でも、画面の説明の例は、その要素を操作する手順に読める', () => {
  const kinds: [string, Partial<Candidate>, Step['kind']][] = [['textbox', {}, 'fill'], ['checkbox', {}, 'check'], ['combobox', { options: ['10件'] }, 'select']];
  for (const name of NAMES) for (const [role, extra, kind] of kinds) {
    const [text] = examplesOf([candidate('e1', role, name, extra)]);
    const step = read(text!);
    assert.equal(step.kind, kind, text);
    assert.equal(String(step.target).replace(/^「(.*)」$/, '$1'), name, text);
  }
  // 読み違えない名前は、これまでどおり「」を付けない
  assert.deepEqual(examplesOf([candidate('e1', 'textbox', 'ニックネーム')]), ['ニックネームに「…」と入力']);
});

test('書き換えの案を作れない名前でも、手順を失敗にしない', () => {
  for (const name of [...NAMES, '「次回から」表示しない']) {
    const chosen = candidate('e1', 'checkbox', name);
    const snap = { url: 'http://a/', title: '', candidates: [chosen], fullText: '', text: '' } as unknown as PageSnapshot;
    assert.doesNotThrow(() => rewriteFor(snap, parseStep('今後の設定にチェックを入れる') as Parameters<typeof rewriteFor>[1], chosen), name);
  }
});
