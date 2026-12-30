import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newRandom, parseStep, resolveStep, substitute } from '../src/steps.ts';

const cases: [string, Record<string, unknown>][] = [
  ['ヘッダーのログインをクリック', { kind: 'click', target: 'ヘッダーのログイン' }],
  ['ログインボタンを押す', { kind: 'click', target: 'ログインボタン' }],
  ['お急ぎ便を選ぶ', { kind: 'click', target: 'お急ぎ便' }],
  ['メールアドレスに「taro@example.com」と入力', { kind: 'fill', target: 'メールアドレス', value: 'taro@example.com' }],
  ['商品検索に「hammer」と入れる', { kind: 'fill', target: '商品検索', value: 'hammer' }],
  ['備考欄に「禁煙室希望」と書く', { kind: 'fill', target: '備考', value: '禁煙室希望' }],
  ['社員番号を「9999」にする', { kind: 'fill', target: '社員番号', value: '9999' }],
  ['確認のためもう一度「abc12345」を入れる', { kind: 'fill', target: '確認のためもう一度', value: 'abc12345' }],
  ['数量に「2」と入力', { kind: 'fill', target: '数量', value: '2' }],
  ['「佐藤」をお名前に入力する', { kind: 'fill', target: 'お名前', value: '佐藤' }],
  ['都道府県で「東京都」を選択', { kind: 'select', target: '都道府県', value: '東京都' }],
  ['「代金引換」を選ぶ', { kind: 'select', target: '', value: '代金引換' }],
  ['注文内容を確認しましたにチェックを入れる', { kind: 'check', target: '注文内容を確認しました', checked: true }],
  ['メールマガジンを受け取るのチェックを外す', { kind: 'check', target: 'メールマガジンを受け取る', checked: false }],
  ['ウールマフラーの公開をオフにする', { kind: 'check', target: 'ウールマフラーの公開', checked: false }],
  ['Enterキーを押す', { kind: 'press', key: 'Enter' }],
  ['/cart を開く', { kind: 'goto', url: '/cart' }],
  ['2秒待つ', { kind: 'wait', ms: 2000 }],
  ['確認: 注文が完了している', { kind: 'expect', assertion: '注文が完了している' }],
  ['「ご注文ありがとうございました」と表示されている', { kind: 'expectText', value: 'ご注文ありがとうございました', negate: false }],
  ['「マイページ」が表示されていない', { kind: 'expectText', value: 'マイページ', negate: true }],
  ['URLが「q=」を含む', { kind: 'expectUrl', pattern: 'q=' }],
  ['注文番号が表示されていること', { kind: 'expect', assertion: '注文番号が表示されていること' }],
  ['click the login button', { kind: 'click', target: 'the login button' }],
  ['type "abc" into search box', { kind: 'fill', target: 'search box', value: 'abc' }],
  ['select "Tokyo" from prefecture', { kind: 'select', target: 'prefecture', value: 'Tokyo' }],
  ['「支払記録」と表示されるまで待つ', { kind: 'expectText', value: '支払記録', negate: false, timeoutMs: 30000 }],
  ['「完了」が表示されるまで60秒待つ', { kind: 'expectText', value: '完了', negate: false, timeoutMs: 60000 }],
  ['「完了」と表示されるまで、最大2分待つ', { kind: 'expectText', value: '完了', negate: false, timeoutMs: 120000 }],
  ['「完了」と出るまで1.5秒待つ', { kind: 'expectText', value: '完了', negate: false, timeoutMs: 1500 }],
  ['「完了」が現れるまで0秒待つ。', { kind: 'expectText', value: '完了', negate: false, timeoutMs: 0 }],
  ['「読み込み中」が消えるまで待つ', { kind: 'expectText', value: '読み込み中', negate: true, timeoutMs: 30000 }],
  ['「読み込み中」が表示されなくなるまで10秒待つ', { kind: 'expectText', value: '読み込み中', negate: true, timeoutMs: 10000 }],
  ['「入力してください」と表示されるまで待つ', { kind: 'expectText', value: '入力してください', negate: false, timeoutMs: 30000 }],
  ['wait for "Done"', { kind: 'expectText', value: 'Done', negate: false, timeoutMs: 30000 }],
  ['wait up to 5s for "Done"', { kind: 'expectText', value: 'Done', negate: false, timeoutMs: 5000 }],
  ['wait for "Loading" to disappear', { kind: 'expectText', value: 'Loading', negate: true, timeoutMs: 30000 }],
];

for (const [text, want] of cases) {
  test(`手順の解釈: ${text}`, () => {
    const got = parseStep(text) as Record<string, unknown>;
    for (const [k, v] of Object.entries(want)) assert.deepEqual(got[k], v, `${k}`);
  });
}

test('YAMLのオブジェクト形式', () => {
  assert.deepEqual(parseStep({ fill: 'パスワード', value: 'x' }), { kind: 'fill', text: 'パスワードに「x」と入力', target: 'パスワード', value: 'x' });
  assert.equal(parseStep({ expect_text: '完了' }).kind, 'expectText');
  assert.equal(parseStep({ uncheck: '同意' }).kind, 'check');
  assert.throws(() => parseStep({ a: 1, b: 2 }));
});

test('いまの文字の確かめは、待つ上限を持たない（3秒のまま）', () => {
  assert.equal('timeoutMs' in parseStep('「完了」と表示されている'), false);
  assert.equal('timeoutMs' in parseStep('「完了」が表示されていない'), false);
  assert.equal('timeoutMs' in parseStep({ expect_text: '完了' }), false);
});

test('待つ手順のオブジェクト形式（timeout は秒）', () => {
  assert.deepEqual(parseStep({ wait_text: '完了' }), { kind: 'expectText', text: '「完了」と表示されるまで待つ', value: '完了', negate: false, timeoutMs: 30000 });
  assert.deepEqual(parseStep({ wait_text: '完了', timeout: 5 }), { kind: 'expectText', text: '「完了」と表示されるまで5秒待つ', value: '完了', negate: false, timeoutMs: 5000 });
  assert.deepEqual(parseStep({ wait_no_text: '読み込み中' }), { kind: 'expectText', text: '「読み込み中」が消えるまで待つ', value: '読み込み中', negate: true, timeoutMs: 30000 });
  // 文にした形を読み直しても、同じ手順になる
  for (const o of [{ wait_text: '完了', timeout: 5 }, { wait_no_text: '読み込み中', timeout: 1.5 }]) assert.deepEqual(parseStep(parseStep(o).text), parseStep(o));
});

test('待つ上限は、変数を置き換えても残る', () => {
  assert.equal((resolveStep(parseStep('「{{name}}」と表示されるまで5秒待つ'), { name: '完了' }) as { timeoutMs?: number }).timeoutMs, 5000);
});

test('「待つ」で終わるのに、待つ書き方に当てはまらない文は、クリックにせず、書き方を添えたエラーにする', () => {
  for (const text of ['「支払記録」になるまで待つ', 'ボタンが押せるようになるまで待つ', '「送信」をクリックして「完了」と表示されるまで待つ', '少し待つ', 'wait for the page to load', 'wait until done']) {
    assert.throws(() => parseStep(text), (e: Error) => e.message.startsWith('待つ手順として読めません: ') && e.message.includes('と表示されるまで待つ') && !e.message.includes('\n'), text);
  }
  // 文末が「待つ」でなくても、「」の外に待つ言い回しがあれば同じ（「…が消えるまで待ちます」が、その名前のボタンのクリックにならないように）
  for (const text of ['「完了」になるまで待ちます', '「完了」と表示されるまで待機する', '「完了」と表示されるまで待つ（最大60秒）', '「完了」と表示されるまで待ってから「次へ」をクリック', '読み込みが終わるのを待ってから送信を押す', 'wait for “Done”', 'wait for 「完了」', 'wait until 「完了」 appears']) {
    assert.throws(() => parseStep(text), /^Error: 待つ手順として読めません: /, text);
  }
  // 「待ちます」は、「待つ」と同じに読む
  assert.deepEqual(parseStep('「注文を取り消す」が消えるまで待ちます'), { ...parseStep('「注文を取り消す」が消えるまで待つ'), text: '「注文を取り消す」が消えるまで待ちます' });
  // 「待」の字があるだけの文や、「」の中の待つ言い回しは、いままでどおりに読む
  assert.equal(parseStep('キャンセル待ちに登録する').kind, 'click');
  assert.equal(parseStep('待合室を開く').kind, 'click');
  assert.equal(parseStep('テーマパークの優待が付くプランを予約する').kind, 'click');
  assert.equal(parseStep('「完了するまで待つ」をクリック').kind, 'click');
  assert.equal(parseStep('「しばらくお待ちください」と表示されている').kind, 'expectText');
  // 決めた時間だけ待つ書き方と、「待つ」という名前のボタンのクリックは、いままでどおり
  assert.deepEqual(parseStep('2秒待つ'), { kind: 'wait', text: '2秒待つ', ms: 2000 });
  assert.equal(parseStep('wait 500ms').kind, 'wait');
  assert.equal(parseStep('「待つ」をクリック').kind, 'click');
});

test('変数の置き換え', () => {
  assert.equal(substitute('{{a}} と {{ b }}', { a: '1', b: '2' }), '1 と 2');
  assert.match(substitute('{{random.email}}', {}), /^user-.+@example\.com$/);
  assert.throws(() => substitute('{{nope}}', {}));
  const s = resolveStep(parseStep('メールに「{{email}}」と入力'), { email: 'a@b.c' });
  assert.equal((s as { value: string }).value, 'a@b.c');
  assert.equal(s.text, 'メールに「a@b.c」と入力');
});

test('「- 確認: 〜」がYAMLの連想配列になっても検証として読める', () => {
  assert.deepEqual(parseStep({ '確認': '注文が完了している' }), { kind: 'expect', text: '確認: 注文が完了している', assertion: '注文が完了している' });
  assert.equal(parseStep({ 'メールアドレスに「a': 'b」と入力' }).kind, 'fill');
});

test('同じシナリオの中では、{{random.email}} を何度書いても同じ値になる', () => {
  const random = newRandom();
  const fill = resolveStep(parseStep('メールに「{{random.email}}」と入力'), {}, { random }) as { text: string; value: string };
  const seen = resolveStep(parseStep('「{{random.email}}」と表示されている'), {}, { random }) as { value: string };
  assert.match(fill.value, /^user-.+@example\.com$/);
  assert.equal(fill.text, `メールに「${fill.value}」と入力`);
  assert.equal(seen.value, fill.value);
  const other = resolveStep(parseStep('メールに「{{random.email}}」と入力'), {}, { random: newRandom() }) as { value: string };
  assert.notEqual(other.value, fill.value);
});
