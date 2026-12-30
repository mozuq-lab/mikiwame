// 計測の費用の記録（budget.json）。読めないときに、0 から数え直さない
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBudget } from '../bench/detect/budget.ts';

test('費用の記録は、なければ空。あるのに読めなければ、0 から数え直さずにエラーにし、ファイルは変えない', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'jev-budget-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'budget.json');
  assert.deepEqual(readBudget(file), []);
  const entry = { costUsd: 0.12, at: '2026-12-20T00:00:00.000Z', set: 'measure', dir: 'a' };
  writeFileSync(file, JSON.stringify({ sessions: [entry] }));
  assert.deepEqual(readBudget(file), [entry]);
  for (const broken of ['', '{"sessions": [', '{}', '{"sessions":[{"costUsd":"x"}]}']) {
    writeFileSync(file, broken);
    assert.throws(() => readBudget(file), (e: Error) => e.message.includes(file) && /費用の記録/.test(e.message), broken);
    assert.equal(readFileSync(file, 'utf8'), broken);
  }
});
