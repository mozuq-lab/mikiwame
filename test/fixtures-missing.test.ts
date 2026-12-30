// 外のサイトから記録した画面は、公開しない（.gitignore）。手元にないときは、取り方を添えて止まる

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url).pathname;

test('記録した画面がないときは、記録のしかたを1行で伝えて終わる（計測のロックは取らない）', () => {
  for (const script of ['run', 'prune-eval']) {
    const r = spawnSync(process.execPath, [`bench/public/${script}.ts`, '--fixtures', 'bench/public/nai-fixtures.json'], { cwd: root, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 1, `${script}: ${r.stderr}`);
    assert.match(r.stderr, /^記録した画面（bench\/public\/nai-fixtures\.json）がありません。.*node bench\/public\/capture\.ts/, script);
    assert.ok(!/\n\s+at /.test(r.stderr), `${script}: ${r.stderr}`);
  }
});

test('外のサイトから記録した画面は、Git に入れない', () => {
  const ignored = readFileSync(new URL('../.gitignore', import.meta.url), 'utf8').split('\n');
  for (const f of ['fixtures', 'unseen-fixtures', 'business-fixtures']) assert.ok(ignored.includes(`bench/public/${f}.json`), f);
});
