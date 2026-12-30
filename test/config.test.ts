// 設定ファイルの読み込み

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONFIG_KEYS, parseConfig } from '../src/config.ts';

const doc = readFileSync(new URL('../docs/commands.md', import.meta.url), 'utf8');
const sample = doc.match(/`mikiwame\.config\.yaml` にも書けます[\s\S]*?```yaml\n([\s\S]*?)```/)?.[1] ?? '';

test('文書の設定の例は、そのまま読める。注釈にしてある行も、注釈を外せば読める', () => {
  assert.equal(parseConfig(sample, 'c.yaml').baseUrl, 'http://localhost:3000');
  const all = parseConfig(sample.replace(/^# (?=\w+:)/gm, ''), 'c.yaml');
  // 書けるキーは、どれも例にある
  assert.deepEqual(CONFIG_KEYS.filter((k) => !(k in all)), []);
});

test('空の設定ファイルや、値を書いていないキーは、設定なしとして読む', () => {
  assert.deepEqual(parseConfig('', 'c.yaml'), {});
  assert.deepEqual(parseConfig('# 何も書いていない\n', 'c.yaml'), {});
  assert.deepEqual(parseConfig('baseUrl:\nworkers: 2\n', 'c.yaml'), { workers: '2' });
  assert.deepEqual(parseConfig('{"workers": 2, "cookies": {"a": 1}}', 'c.json'), { workers: 2, cookies: { a: '1' } });
});

test('設定ファイルの誤りの知らせに、Cookie の値（秘密のことがある）を出さない', () => {
  for (const [body, file, says] of [
    ['cookies: [sid=dummySecret1]\n', 'c.yaml', /cookies は、名前と値の組/],
    ['cookies: dummySecret1\n', 'c.yaml', /cookies は、名前と値の組/],
    ['cookies: { sid: { v: dummySecret1 } }\n', 'c.yaml', /cookies は、名前と値の組/],
    ['cookies: { sid: *dummySecret1 }\n', 'c.yaml', /設定ファイルを読めません/],
    ['cookies: { sid: "dummySecret1 }\n', 'c.yaml', /設定ファイルを読めません: c\.yaml（.*(\d+行目|line \d+)/],
    ['cookies:\n  sid: `dummySecret1\n', 'c.yaml', /設定ファイルを読めません/],
    ['{"cookies": {"sid": dummySecret1}}', 'c.json', /設定ファイルを読めません/],
    ['{"cookies": {"sid": "dummySecret1"}, }', 'c.json', /設定ファイルを読めません: c\.json（.*(\d+行目|line \d+)/],
    ['{"cookies": {"sid": "dummySecret1"} "a": 1}', 'c.json', /設定ファイルを読めません/],
  ] as [string, string, RegExp][]) {
    assert.throws(() => parseConfig(body, file), (e: Error) => says.test(e.message) && !/ummySecret/.test(e.message) || assert.fail(`${body} → ${e.message}`));
  }
});
