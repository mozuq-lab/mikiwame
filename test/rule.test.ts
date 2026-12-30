// 画面の表記どおりに書いた手順を、モデルを呼ばずに決める規則（src/rule.ts）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rewriteFor, ruleChoice } from '../src/rule.ts';
import { needsTarget, parseStep } from '../src/steps.ts';
import { exactLabelMatch } from '../src/ground.ts';
import type { PageSnapshot } from '../src/snapshot.ts';
import { C, snap } from './fakes.ts';

const pick = (s: PageSnapshot, text: string) => {
  const step = parseStep(text);
  if (!needsTarget(step)) throw new Error('要素を使う手順ではない');
  return ruleChoice(s, step)?.candidate.id;
};

test('画面の説明の例をそのまま写した手順は、その例を作った要素に決まる', () => {
  const s = snap([
    C({ id: 'a1', role: 'textbox', name: '招待コード', tag: 'input' }),
    C({ id: 'a2', role: 'button', name: '会員として接続' }),
    C({ id: 'a3', role: 'checkbox', name: '利用規約を確認しました', tag: 'input' }),
    C({ id: 'a4', role: 'combobox', name: '判定結果', tag: 'select', options: ['達成', '未達'] }),
    C({ id: 'a5', role: 'radio', name: '代金引換', tag: 'input' }),
  ]);
  assert.equal(pick(s, '招待コードに「cccc」と入力'), 'a1');
  assert.equal(pick(s, '「会員として接続」をクリック'), 'a2');
  assert.equal(pick(s, '利用規約を確認しましたにチェックを入れる'), 'a3');
  assert.equal(pick(s, '利用規約を確認しましたのチェックを外す'), 'a3');
  assert.equal(pick(s, '判定結果で「未達」を選択'), 'a4');
  assert.equal(pick(s, '「代金引換」を選ぶ'), 'a5');
});

test('同じ名前の要素は、例に添えた見分けの語まで一致したときだけ決まる', () => {
  const s = snap([
    C({ id: 'b1', name: 'カートに追加', context: 'ワイヤレスイヤホン ¥12,800' }),
    C({ id: 'b2', name: 'カートに追加', context: '撥水トートバッグ ¥3,200' }),
  ]);
  assert.equal(pick(s, 'ワイヤレスイヤホンの「カートに追加」をクリック'), 'b1');
  assert.equal(pick(s, '撥水トートバッグの「カートに追加」をクリック'), 'b2');
  assert.equal(pick(s, '「カートに追加」をクリック'), undefined);
});

test('デモサイトの記録の158問で、例の規則と表記の一致で決めた要素に誤りがなく、両方が決めた問いでは同じ要素を選ぶ', () => {
  let fired = 0;
  const wrong: string[] = [];
  for (const file of ['bench/public/demo-fixtures.json']) {
    for (const fx of JSON.parse(readFileSync(file, 'utf8'))) {
      for (const c of fx.cases as { id: string; step: string; expect: string[] }[]) {
        const step = parseStep(c.step);
        if (!needsTarget(step)) continue;
        const byExample = ruleChoice(fx.snapshot, step)?.candidate.id;
        const byLabel = exactLabelMatch(step, fx.snapshot.candidates)?.id;
        if (byExample && byLabel && byExample !== byLabel) wrong.push(`${c.id}: ${c.step} 例=${byExample} 表記=${byLabel}`);
        const got = byExample ?? byLabel;
        if (!got) continue;
        fired++;
        if (!c.expect.includes(got)) wrong.push(`${c.id}: ${c.step} → ${got}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
  // 2026-12-30 の時点で、40問がモデルを呼ばずに決まる
  assert.ok(fired >= 38, `モデルを呼ばずに決まったのは ${fired}問`);
});

test('モデルで決めた要素は、次からモデルを呼ばずに同じ要素に決まる書き方を出す（値は手順のまま）', () => {
  const s = snap([
    C({ id: 'a1', role: 'textbox', name: '招待コード', tag: 'input' }),
    C({ id: 'a2', role: 'button', name: '会員として接続' }),
    C({ id: 'a3', role: 'checkbox', name: '利用規約を確認しました', tag: 'input', states: ['チェックあり'] }),
    C({ id: 'a4', role: 'combobox', name: '判定結果', tag: 'select', options: ['達成', '未達'] }),
    C({ id: 'b1', name: 'カートに追加', context: 'ワイヤレスイヤホン ¥12,800' }),
    C({ id: 'b2', name: 'カートに追加', context: '撥水トートバッグ ¥3,200' }),
  ]);
  const of = (text: string, id: string) => {
    const step = parseStep(text);
    if (!needsTarget(step)) throw new Error('要素を使う手順ではない');
    return rewriteFor(s, step, s.candidates.find((c) => c.id === id)!);
  };
  assert.equal(of('接続ボタンを押す', 'a2'), '「会員として接続」をクリック');
  assert.equal(of('コード欄に「ab12」と入力', 'a1'), '招待コードに「ab12」と入力');
  assert.equal(of('結果のプルダウンで「未達」を選択', 'a4'), '判定結果で「未達」を選択');
  // 今の状態ではなく、手順のとおりの向き（チェックを入れる）で書く
  assert.equal(of('利用規約の確認にチェックを入れる', 'a3'), '利用規約を確認しましたにチェックを入れる');
  assert.equal(of('トートバッグをカートに入れる', 'b2'), '撥水トートバッグの「カートに追加」をクリック');
  // 書き換えても同じ書き方なら出さない。操作の種類が変わる書き方（クリック→チェック）も出さない
  assert.equal(of('「会員として接続」をクリック', 'a2'), undefined);
  assert.equal(of('利用規約の確認をクリック', 'a3'), undefined);
});

test('デモサイトの記録の158問で、モデルが要った問いの書き換えは、どれもモデルを呼ばずに正解の要素に決まる', () => {
  let model = 0;
  let rewritten = 0;
  const wrong: string[] = [];
  for (const file of ['bench/public/demo-fixtures.json']) {
    for (const fx of JSON.parse(readFileSync(file, 'utf8'))) {
      for (const c of fx.cases as { id: string; step: string; expect: string[] }[]) {
        const step = parseStep(c.step);
        if (!needsTarget(step)) continue;
        if (ruleChoice(fx.snapshot, step) || exactLabelMatch(step, fx.snapshot.candidates)) continue;
        model++;
        const chosen = fx.snapshot.candidates.find((x: { id: string }) => x.id === c.expect[0]);
        const text = rewriteFor(fx.snapshot, step, chosen);
        if (!text) continue;
        rewritten++;
        const again = parseStep(text);
        if (!needsTarget(again)) throw new Error(text);
        const got = ruleChoice(fx.snapshot, again)?.candidate.id ?? exactLabelMatch(again, fx.snapshot.candidates)?.id;
        if (!got || !c.expect.includes(got)) wrong.push(`${c.id}: ${c.step} → ${text} → ${got}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
  // 2026-12-30 の時点で、モデルが要った118問のうち、103問に書き換えを出せる
  assert.ok(rewritten >= 98, `書き換えを出せたのは ${rewritten}/${model}問`);
});
