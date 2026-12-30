// Claude に操作させる計測がロックを取る入口（取れないときに、利用者に見せる理由を返す）。
// ロックそのもの（同時に始めたときの取り合い、古いロックの置き換え）は、test/lock.test.ts で確かめる

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { takeLock } from '../bench/detect/lock.ts';

let dir: string;
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'mikiwame-detect-lock-'));
});
after(() => rmSync(dir, { recursive: true, force: true }));

function place(name: string, body?: string): string {
  const file = join(dir, name, 'measure.lock');
  mkdirSync(dirname(file), { recursive: true });
  if (body !== undefined) writeFileSync(file, body);
  return file;
}

test('ロックを取れないときは、利用者に見せる理由を返す（ほかの計測が動いている／ロックの形でないファイルがある）', () => {
  const file = place('take');
  const first = takeLock('1つ目の計測', file);
  assert.ok('release' in first);
  const second = takeLock('2つ目の計測', file);
  assert.ok('refused' in second);
  assert.match(second.refused, new RegExp(`ほかの計測が動いています（pid ${process.pid}、.+ から: 1つ目の計測）`));
  first.release();
  assert.ok(!existsSync(file));

  const notes = place('take-notes', 'メモ');
  const third = takeLock('3つ目の計測', notes);
  assert.ok('refused' in third);
  assert.ok(third.refused.includes(notes) && third.refused.includes('ロックの形'));
  assert.equal(readFileSync(notes, 'utf8'), 'メモ');
  // 一時ファイルや、置き換えの番のファイルを残さない
  assert.deepEqual(readdirSync(dirname(notes)), ['measure.lock']);
});

test('ロックの置き場所が、行き先のないリンクのときも、待ち続けずに、取れない理由を返す（リンクは変えない）', () => {
  const file = place('dangling');
  symlinkSync(join(dir, 'dangling', 'どこにもない'), file);
  // 取りにいく処理が返ってこないと、テスト全体が止まるので、子プロセスで呼んで、時間で打ち切る
  const lockTs = pathToFileURL(join(import.meta.dirname, '..', 'bench', 'detect', 'lock.ts')).href;
  const code = `import { takeLock } from ${JSON.stringify(lockTs)}; console.log(JSON.stringify(takeLock('試し', process.argv[1])));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, file], { encoding: 'utf8', timeout: 6000 });
  assert.equal(r.signal, null, '6秒たっても返ってこなかった');
  assert.equal(r.status, 0, r.stderr);
  const got = JSON.parse(r.stdout) as { refused?: string };
  assert.ok(got.refused?.includes(file), r.stdout);
  assert.equal(readlinkSync(file), join(dir, 'dangling', 'どこにもない'));
  assert.deepEqual(readdirSync(dirname(file)), ['measure.lock']);
});
