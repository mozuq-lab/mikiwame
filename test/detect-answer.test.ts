// Claude の答えの1行目からの、結論の読み取り

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conclusionOf } from '../bench/detect/answer.ts';

test('結論は、答えの1行目からだけ読み取る', () => {
  assert.equal(conclusionOf('結果: 問題なし\n最後まで通った'), '問題なし');
  assert.equal(conclusionOf('\n\n**結果: 不具合あり**\n500が返る'), '不具合あり');
  assert.equal(conclusionOf('結果：不具合あり'), '不具合あり');
  assert.equal(conclusionOf('## 結果: 問題なし'), '問題なし');
  assert.equal(conclusionOf('確認しました。\n結果: 問題なし'), undefined);
  assert.equal(conclusionOf('結果: 不具合ありとは言えず、問題なし'), undefined);
  assert.equal(conclusionOf(''), undefined);
});

test('結論のあとの句点は、形式違いにしない', () => {
  assert.equal(conclusionOf('結果: 問題なし。\n以上です'), '問題なし');
  assert.equal(conclusionOf('**結果: 不具合あり。**'), '不具合あり');
});
