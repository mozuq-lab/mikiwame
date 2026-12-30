// シナリオのファイルの読み込み（YAML の値を書いたとおりに読むか、フォルダの外を読まないか）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadScenarios, parseScenarioDocs } from '../src/scenario.ts';

test('囲まずに書いた数字は、書いたとおりの文字で読む（電話番号や郵便番号の先頭の0、1.0 の .0 を落とさない）', () => {
  const [sc] = parseScenarioDocs(`name: 007
tags: [001]
cookies: { pin: 0042 }
vars: { tel: 09012345678, zip: 0600001, rate: 1.10, big: 12345678901234567890 }
steps:
  - { fill: 電話番号, value: 09012345678 }
  - { expect_text: 1.0 }
  - 合計: 0100
`, 't.yaml');
  assert.equal(sc.name, '007');
  assert.deepEqual(sc.tags, ['001']);
  assert.deepEqual(sc.cookies, { pin: '0042' });
  assert.deepEqual(sc.vars, { tel: '09012345678', zip: '0600001', rate: '1.10', big: '12345678901234567890' });
  assert.deepEqual(sc.steps[0].step, { kind: 'fill', text: '電話番号に「09012345678」と入力', target: '電話番号', value: '09012345678' });
  assert.equal((sc.steps[1].step as { value: string }).value, '1.0');
  assert.equal(sc.steps[2].step.text, '合計: 0100');
});

test('同じ値を YAML の別名（&・*）で使い回しても、書いたとおりに読む', () => {
  const [sc] = parseScenarioDocs('name: t\nvars: { tel: &tel 0312345678, fax: *tel }\nsteps:\n  - { fill: FAX, value: *tel }\n', 't.yaml');
  assert.deepEqual(sc.vars, { tel: '0312345678', fax: '0312345678' });
  assert.equal((sc.steps[0].step as { value: string }).value, '0312345678');
});

test('秒数やミリ秒の数字、引用符で囲んだ値、真偽の値は、これまでどおりに読む', () => {
  const [sc] = parseScenarioDocs(`name: t
vars: { quoted: "012", on: true, none: "" }
steps:
  - { wait: 1500 }
  - { wait_text: 完了, timeout: 2.5 }
  - { dialog: false }
`, 't.yaml');
  assert.deepEqual(sc.vars, { quoted: '012', on: 'true', none: '' });
  assert.equal((sc.steps[0].step as { ms: number }).ms, 1500);
  assert.equal((sc.steps[1].step as { timeoutMs: number }).timeoutMs, 2500);
  assert.equal((sc.steps[2].step as { accept: boolean }).accept, false);
  // 数字だけの手順は、何をするか分からないので、これまでどおり断る
  assert.throws(() => parseScenarioDocs('name: t\nsteps:\n  - 123\n', 't.yaml'), /1番目の手順: 解釈できない手順です: 123/);
});

/** シナリオを1本書く */
const write = (file: string, name: string) => writeFileSync(file, `name: ${name}\nsteps:\n  - 「OK」と表示されている\n`);

test('フォルダを読むとき、フォルダの外を指すリンクは読まずに止める（外のファイルを、シナリオとして流さない）', () => {
  // macOS の一時フォルダは /var → /private/var のリンクなので、リンクのままの場所でも、中のファイルは読めること
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-scenario-'));
  try {
    const inside = join(dir, 'scenarios');
    const outside = join(dir, 'outside');
    mkdirSync(join(inside, 'sub'), { recursive: true });
    mkdirSync(outside);
    write(join(inside, 'sub', 'a.yaml'), 'なか');
    write(join(outside, 'secret.yaml'), 'そと');
    // 中のファイルを指すリンクは読む
    symlinkSync(join(inside, 'sub', 'a.yaml'), join(inside, 'b.yaml'));
    assert.deepEqual(loadScenarios([inside]).map((s) => s.name), ['なか', 'なか']);
    // ファイルのリンクも、フォルダのリンクも断る
    symlinkSync(join(outside, 'secret.yaml'), join(inside, 'c.yaml'));
    assert.throws(() => loadScenarios([inside]), (e: Error) => /フォルダの外を指すリンク/.test(e.message) && e.message.includes('c.yaml') && !e.message.includes('secret'));
    rmSync(join(inside, 'c.yaml'));
    symlinkSync(outside, join(inside, 'linked'));
    assert.throws(() => loadScenarios([inside]), /フォルダの外を指すリンク/);
    // 名前の先頭が同じだけの、隣のフォルダも外
    rmSync(join(inside, 'linked'));
    mkdirSync(join(dir, 'scenarios-old'));
    symlinkSync(join(dir, 'scenarios-old'), join(inside, 'old'));
    assert.throws(() => loadScenarios([inside]), /フォルダの外を指すリンク/);
    rmSync(join(inside, 'old'));
    // パスを直に渡したものは、リンクでも読む（読む人が選んだもの）
    symlinkSync(join(outside, 'secret.yaml'), join(dir, 'direct.yaml'));
    assert.deepEqual(loadScenarios([join(dir, 'direct.yaml')], realpathSync(dir)).map((s) => s.name), ['そと']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ないファイルやフォルダは、何がないかを日本語で知らせる', () => {
  assert.throws(() => loadScenarios(['no-such-folder']), /シナリオのファイルもフォルダもありません: no-such-folder（手順を書いた YAML を、ここに作ってください。/);
});

test('フォルダの中のリンクが、そのフォルダ自身や親を指していても（輪になっていても）、1回ずつ読んで終わる', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-scenario-'));
  try {
    mkdirSync(join(dir, 'sub'));
    write(join(dir, 'sub', 'a.yaml'), 'なか');
    symlinkSync(dir, join(dir, 'self'));
    symlinkSync('..', join(dir, 'sub', 'up'));
    assert.deepEqual(loadScenarios([dir]).map((s) => s.name), ['なか']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('手順が1つもないシナリオは、何も確かめずに成功にならないよう、読むときに断る', () => {
  assert.throws(() => parseScenarioDocs('name: 書きかけ\nsteps: []\n', 'a.yaml'), /a\.yaml: 手順が1つもありません/);
});
