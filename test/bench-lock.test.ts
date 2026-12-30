// Ollama に問い合わせる計測スクリプトは、どれも、ほかの計測が動いていれば始めない（Ollama にも、公開のサイトにも届かない）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deadUrl } from './helpers/fake-ollama.ts';

const ROOT = join(import.meta.dirname, '..');

test('計測のスクリプトは、ほかの計測が動いていれば、持ち主を伝えて、測らずに終わる', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'jev-bench-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lock = join(dir, 'measure.lock');
  writeFileSync(lock, JSON.stringify({ pid: process.pid, what: '別の計測', startedAt: '2026-12-20T00:00:00.000Z' }));
  const env = { ...process.env, MIKIWAME_MEASURE_LOCK: lock, MIKIWAME_OLLAMA_URL: await deadUrl() };
  // live.ts の --site none は、ロックを見ずに進んでも公開のサイトに届かないようにするため
  // 外のサイトの画面の記録は同梱していないので、デモサイトの記録を渡す
  const demo = ['--fixtures', 'bench/public/demo-fixtures.json'];
  for (const args of [['bench/e2e.ts'], ['bench/run.ts', '--limit', '0', '--out', dir], ['bench/session.ts'], ['bench/public/run.ts', ...demo], ['bench/public/live.ts', '--site', 'none', '--out', dir], ['bench/public/prune-eval.ts', ...demo]]) {
    const r = spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: 'utf8', timeout: 30_000 });
    assert.equal(r.status, 2, `${args[0]}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /ほかの計測が動いているので、始めません/, args[0]);
    assert.match(r.stderr, /別の計測/, args[0]);
  }
});

test('bench/e2e.ts は、回数が数でないときと、--layouts に --baseline を付けたときは、測らずに終わる', () => {
  for (const [args, message] of [[['--rounds', '三'], /--rounds は1以上の整数/], [['--baseline', 'lexical'], /--baseline は/]] as const) {
    const r = spawnSync(process.execPath, ['bench/e2e.ts', '--layouts', 'current', ...args], { cwd: ROOT, env: { ...process.env, MIKIWAME_MEASURE_LOCK: join(tmpdir(), `jev-none-${process.pid}.lock`), MIKIWAME_OLLAMA_URL: 'http://127.0.0.1:9' }, encoding: 'utf8', timeout: 30_000 });
    assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
    assert.match(r.stderr, message);
  }
});
