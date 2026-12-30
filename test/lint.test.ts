// 手順の解釈を実行前に確かめる（mikiwame lint）。解釈の誤りで「操作が違うのに合格」になる書き方を拾えるか

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScenarioDocs } from '../src/scenario.ts';
import { lintScenario } from '../src/lint.ts';

/** 手順1つだけのシナリオを点検し、出た指摘の code を返す */
function codes(step: string, vars: Record<string, string> = {}): string[] {
  const yaml = `name: t\nvars: ${JSON.stringify(vars)}\nsteps:\n  - ${JSON.stringify(step)}\n`;
  const [sc] = parseScenarioDocs(yaml, 't.yaml');
  return lintScenario(sc).steps[0].issues.map((i) => i.code);
}

const cases: [string, string[]][] = [
  // 問題のない書き方
  ['ログインボタンを押す', []],
  ['お急ぎ便を選ぶ', []],
  ['メールアドレスに「taro@example.com」と入力', []],
  ['都道府県で「東京都」を選択', []],
  ['確認: 注文が完了している', []],
  ['「ご注文ありがとうございました」と表示されている', []],
  ['メールに「{{random.email}}」と入力', []],
  ['ステンレス電気ケトルをカートに追加', []],
  // 動作の語がなく、黙ってクリックになる
  ['ヘッダーのログイン', ['implicit-click']],
  // 値を「」で囲んでいないので、入力・選択ではなくクリックになる
  ['性別を女性にする', ['value-without-quotes']],
  ['並び順で安い順を選ぶ', ['value-without-quotes']],
  ['ユーザー名にAdminを入れる', ['value-without-quotes']],
  ['安い順に並べる', ['value-without-quotes']],
  ['ユーザー名で「Admin」を検索する欄に入れる', ['value-without-quotes']],
  // 部品を名指ししていて、動かす意味の動詞がない。流すと、押さずに止まる
  ['「追加」ボタンをつつく', ['unknown-verb']],
  ['「削除」ボタンを把握する', ['unknown-verb']],
  ['Read the "Delete" link', ['unknown-verb']],
  ['「追加」ボタンを使う', []],
  // 空文字の入力と解釈される（ボタンを押すつもりかもしれない）
  ['検索条件をクリアする', ['empty-fill']],
  // 1つの文に動作が2つ
  ['ユーザー名をクリックしてメニューを開く', ['two-actions']],
  // 過去の操作は画面から確かめられない
  ['確認: ログアウトして戻っている', ['past-action']],
  // mikiwame にない操作
  ['写真をアップロードする', ['unsupported-action']],
  ['ファイルのアップロード練習ページへ行く', []],
  ['ドラッグしてカードを移す', ['unsupported-action']],
  // 書き方に当てはまる戻る・読み込み直し・アップロードは、対応している操作
  ['前のページに戻る', []],
  ['画面を読み込み直す', []],
  ['「写真を選ぶ」で「fixtures/a.png」をアップロードする', []],
  // 文字の有無だけなら、モデルを使わない規則の検証で書ける
  ['確認: 「完了」という文字が含まれている', ['rule-check-possible']],
];

for (const [step, want] of cases) {
  test(`点検: ${step}`, () => {
    assert.deepEqual(codes(step).sort(), [...want].sort());
  });
}

test('定義していない変数は、実行前にエラーとして出す', () => {
  const [sc] = parseScenarioDocs('name: t\nvars: { email: a@b.c }\nsteps:\n  - メールに「{{email}}」と入力\n  - パスワードに「{{password}}」と入力\n', 't.yaml');
  const r = lintScenario(sc);
  assert.deepEqual(r.steps[0].issues, []);
  const [issue] = r.steps[1].issues;
  assert.equal(issue.code, 'undefined-var');
  assert.equal(issue.level, 'error');
});

test('vars の値の中の変数と、設定されていない環境変数も知らせる', () => {
  delete process.env.MIKI_LINT_UNSET;
  assert.deepEqual(codes('合言葉に「{{pw}}」と入力', { pw: '{{env.MIKI_LINT_UNSET}}' }), ['unset-env']);
  assert.deepEqual(codes('合言葉に「{{メール}}」と入力'), ['undefined-var']);
  process.env.MIKI_LINT_SET = 'x';
  assert.deepEqual(codes('合言葉に「{{env.MIKI_LINT_SET}}」と入力'), []);
});

test('各手順の解釈（種類・対象・値）を返す', () => {
  const [sc] = parseScenarioDocs('name: t\nsteps:\n  - 都道府県で「東京都」を選択\n', 't.yaml');
  const [s] = lintScenario(sc).steps;
  assert.equal(s.kind, 'select');
  assert.equal(s.target, '都道府県');
  assert.equal(s.value, '東京都');
});
