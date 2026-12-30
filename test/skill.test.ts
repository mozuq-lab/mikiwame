// Claude 向けの短い説明（スキル）の形と、書いてあること

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseStep } from '../src/steps.ts';

const md = readFileSync(new URL('../skills/mikiwame/SKILL.md', import.meta.url), 'utf8');

test('スキルは60行以内で、名前と説明を持つ', () => {
  assert.ok(md.trimEnd().split('\n').length <= 60);
  assert.match(md, /^---\nname: mikiwame\ndescription: .+\n---\n/);
});

test('スキルは、進め方・読み方・詰まったとき・保存と流し直しに触れている', () => {
  for (const word of ['open_page', 'run_steps', 'look', 'save_scenario', 'mikiwame doctor', '注意:', '%', 'mikiwame run', '--json', '結論']) assert.ok(md.includes(word), word);
});

test('スキルは、モデルが答えなかった注意の扱いと、点検の文のコマンドを自分で実行しないことに触れている', () => {
  assert.match(md, /段目のモデル/);
  assert.match(md, /ollama stop/);
  assert.match(md, /自分で(は)?実行しない/);
});

test('スキルは、画面が変わるのを待つ書き方と、sleep や look の繰り返しで待たないことに触れている', () => {
  const example = md.match(/`(「[^」`]+」と表示されるまで待つ)`/);
  assert.ok(example, '待つ書き方の例がある');
  assert.equal((parseStep(example![1]) as { timeoutMs?: number }).timeoutMs, 30000, '例は、そのまま待つ手順として読める');
  assert.match(md, /sleep/);
  assert.match(md, /30秒/);
});

test('スキルは、画面が変わらなかったクリックの注意と、頼んでいない「削除」を押さずに止めた失敗の読み方に触れている', () => {
  assert.match(md, /画面が変わらなかった/);
  assert.match(md, /消す操作に見えます|「削除」などと書/);
});

test('スキルは、ほかの要素が上に重なって押せなかった失敗の読み方に触れている', () => {
  assert.match(md, /理由: ほかの要素が上に重なっている/);
  assert.match(md, /閉じるか答える手順を先に入れ/);
  assert.match(md, /理由: 操作できない状態になっている/);
});

test('スキルは、結果の行の「（表記が一致）」の意味に触れている', () => {
  assert.match(md, /`（表記が一致）` は、「」の表記と名前が同じ要素が1つだけだったので、モデルを呼ばずに選んだ/);
});

test('スキルは、ページの本文を読む look の text: true と、その使いどころに触れている', () => {
  const line = md.split('\n').find((l) => l.includes('text: true'));
  assert.ok(line, 'text: true の行がある');
  assert.match(line!, /本文/);
  assert.match(line!, /offset/);
  assert.match(line!, /と表示されている/, '表示を確かめるだけなら、本文を読まない書き方を使うと書く');
});

test('スキルは、頼まれた操作のほかで気づいた明らかな誤りも結論に数え、仕様かもしれないことは数えないことに触れている', () => {
  const report = md.slice(md.indexOf('## 結論の伝え方'));
  assert.match(report, /頼まれた操作のほかでも、.*明らかな誤り.*「不具合あり」とし、頼まれた操作が動いたかどうかと分けて書きます/);
  assert.match(report, /仕様かもしれないことは、結論に数えず/);
});
