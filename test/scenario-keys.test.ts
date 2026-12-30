// シナリオのファイルの書き誤りを、黙って受け取らない
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lintScenario, formatLint } from '../src/lint.ts';
import { loadScenarios, parseScenarioDocs } from '../src/scenario.ts';
import { projectTmp } from './project-tmp.ts';

const STEPS = 'steps:\n  - 「入口」と表示されている\n';
const read = (head: string) => parseScenarioDocs(`${head}\n${STEPS}`, 'a.yaml')[0];

test('知らないキー、値のない変数、形の違う cookies は、書き方を添えて断る', () => {
  assert.throws(() => read('nmae: x'), /a\.yaml: 知らないキーがあります: nmae（書けるキー: name・url・tags・cookies・vars・steps・description）/);
  assert.throws(() => read('vars: { memo: }'), /a\.yaml: vars の memo に値がない（空の文字なら "" と書く）/);
  assert.throws(() => read('cookies: { sid: }'), /a\.yaml: cookies の sid に値がない/);
  assert.throws(() => read('vars: { a: { b: 1 } }'), /a\.yaml: vars の a は、文字か数で書く/);
  assert.throws(() => read('vars: [a, b]'), /a\.yaml: vars は、名前と値の組（\{ 名前: 値 \}）で書く/);
  assert.throws(() => read('cookies: sid=1'), /a\.yaml: cookies は、名前と値の組/);
  assert.deepEqual(read('vars: { a: "", b: 0123, c: true }').vars, { a: '', b: '0123', c: 'true' });
  // 中身を書いていないキーは、書いていないのと同じ
  assert.deepEqual(read('vars:\ncookies:\ntags:\ndescription: 説明').vars, {});
});

test('tags は、リストでなく文字で書いても読む', () => {
  assert.deepEqual(read('tags: smoke').tags, ['smoke']);
  assert.deepEqual(read('tags: smoke, checkout').tags, ['smoke', 'checkout']);
  assert.deepEqual(read('tags: [smoke, 2]').tags, ['smoke', '2']);
});

test('大文字の拡張子（.YAML）のシナリオも読む', () => {
  const dir = projectTmp('upper-');
  mkdirSync(join(dir, 's'));
  writeFileSync(join(dir, 's', 'A.YAML'), STEPS);
  assert.equal(loadScenarios([join(dir, 's')]).length, 1);
});

test('lint は、url と cookies の変数も見る', () => {
  const r = lintScenario(read('url: /items/{{id}}\ncookies: { sid: "{{env.MIKIWAME_LINT_NONE}}", t: "{{tkn}}" }'));
  assert.deepEqual(r.issues?.map((i) => [i.code, i.level]), [['undefined-var', 'error'], ['unset-env', 'warning'], ['undefined-var', 'error']]);
  assert.match(formatLint([r]), /url・cookies[\s\S]*変数 \{\{id\}\} が vars に定義されていない/);
});

test('リポジトリの .gitignore は、ログインの状態のファイルを入れない', () => {
  assert.ok(readFileSync(new URL('../.gitignore', import.meta.url), 'utf8').split('\n').includes('*.state.json'));
});
