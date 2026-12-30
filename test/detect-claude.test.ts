// Claude に操作させる計測で、claude を起動し、記録を残し、上限で止める部分。本物の claude の代わりに、決まった行を出す小さなスクリプトを使う

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runClaude } from '../bench/detect/claude.ts';

let root = '';
let fake = '';
before(() => {
  root = mkdtempSync(join(tmpdir(), 'mikiwame-detect-claude-'));
  fake = join(root, 'fake-claude.mjs');
  // 引数: 動き方（ok・hang・mcp-failed・mcp-failed-ok・no-init・result-hang・stubborn）と、孫プロセスの番号を書くファイル
  writeFileSync(fake, `
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const [mode, pidFile] = process.argv.slice(2);
const say = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const init = (status) => say({ type: 'system', subtype: 'init', model: 'm', cwd: process.cwd(), mcp_servers: [{ name: 'mikiwame', status }], marker: process.env.MARKER ?? null, text: '日本語の行' });
const result = () => say({ type: 'result', subtype: 'success', is_error: false, result: '結果: 問題なし', total_cost_usd: 0.01 });
const hang = () => setInterval(() => {}, 1000);
if (mode === 'ok') { init('connected'); result(); }
else if (mode === 'hang') {
  // MCP サーバーの代わりの、孫プロセス
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  writeFileSync(pidFile, String(child.pid));
  init('connected'); say({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: '途中' }] } }); hang();
}
else if (mode === 'mcp-failed') { init('failed'); hang(); }
else if (mode === 'mcp-failed-ok') { init('failed'); result(); }
else if (mode === 'no-init') { process.stderr.write('error: unknown option\\n'); process.exit(1); }
else if (mode === 'result-hang') { init('connected'); result(); hang(); }
else if (mode === 'stubborn') { process.on('SIGTERM', () => {}); init('connected'); hang(); }
`);
});
after(() => rmSync(root, { recursive: true, force: true }));

let n = 0;
function run(mode: string, o: { limitMs?: number; graceMs?: number; killAfterMs?: number; stopOnMcpFailure?: boolean; bin?: string; pidFile?: string; onChild?: (stop: () => void) => void } = {}) {
  const dir = join(root, `out-${++n}`);
  mkdirSync(dir);
  return runClaude({
    bin: o.bin ?? process.execPath, args: [fake, mode, o.pidFile ?? ''], cwd: root, dir, env: { ...process.env, MARKER: 'child-env' },
    limitMs: o.limitMs ?? 10_000, graceMs: o.graceMs ?? 10_000, killAfterMs: o.killAfterMs, stopOnMcpFailure: o.stopOnMcpFailure ?? true,
    onChild: (stop) => { if (stop) o.onChild?.(stop); },
  }).then((outcome) => ({ outcome, dir, lines: readFileSync(join(dir, 'log.jsonl'), 'utf8').split('\n').filter(Boolean) }));
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** いま流している回の記録（log.jsonl）に、その文字が出るまで待つ */
async function logHas(text: string): Promise<void> {
  const file = join(root, `out-${n}`, 'log.jsonl');
  for (let i = 0; i < 80 && !(existsSync(file) && readFileSync(file, 'utf8').includes(text)); i++) await sleep(50);
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('ふつうに終わったら、記録を残し、init と、答えが出るまでの時間を返す', async () => {
  const { outcome, lines } = await run('ok');
  assert.equal(outcome.exitCode, 0);
  assert.equal(outcome.timedOut, false);
  assert.equal(outcome.aborted, undefined);
  assert.equal(lines.length, 2);
  // 渡した環境変数と作業フォルダで動いている
  assert.equal(outcome.init?.marker, 'child-env');
  assert.equal(outcome.init?.text, '日本語の行');
  assert.ok(typeof outcome.resultAtMs === 'number' && outcome.resultAtMs <= outcome.wallMs);
  assert.ok(Date.parse(outcome.endedAt) >= Date.parse(outcome.startedAt));
});

test('上限を過ぎたら止めて、打ち切りにする。そこまでの記録は残り、子や孫のプロセスも残らない', async () => {
  const pidFile = join(root, 'grandchild.pid');
  const { outcome, lines } = await run('hang', { limitMs: 600, pidFile });
  assert.equal(outcome.timedOut, true);
  assert.equal(outcome.aborted, undefined);
  assert.equal(outcome.resultAtMs, undefined);
  assert.equal(lines.length, 2);
  assert.ok(outcome.wallMs >= 600 && outcome.wallMs < 5000, String(outcome.wallMs));
  const grandchild = Number(readFileSync(pidFile, 'utf8'));
  // 止めた直後は、まだ片づけの途中のことがある
  for (let i = 0; i < 20 && alive(grandchild); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(alive(grandchild), false);
});

test('init で MCP サーバーがつながっていなければ、すぐ止める（回数に入れない回）', async () => {
  const { outcome } = await run('mcp-failed', { limitMs: 8000 });
  assert.equal(outcome.aborted, 'mcp');
  assert.equal(outcome.timedOut, false);
  assert.ok(outcome.wallMs < 6000, String(outcome.wallMs));
});

test('つながっていなくても止めない指定（接続の確認のとき）では、最後まで流す', async () => {
  const { outcome, lines } = await run('mcp-failed-ok', { stopOnMcpFailure: false });
  assert.equal(outcome.aborted, undefined);
  assert.equal(outcome.exitCode, 0);
  assert.equal(lines.length, 2);
});

test('init が出ないまま終わったら、始まらなかった回にして、エラー出力を残す', async () => {
  const { outcome, dir } = await run('no-init');
  assert.equal(outcome.aborted, 'start');
  assert.equal(outcome.exitCode, 1);
  assert.match(readFileSync(join(dir, 'stderr.txt'), 'utf8'), /unknown option/);
});

test('実行ファイルがなければ、始まらなかった回にする', async () => {
  const { outcome, dir } = await run('ok', { bin: join(root, 'ない実行ファイル') });
  assert.equal(outcome.aborted, 'start');
  assert.match(outcome.error ?? '', /ENOENT/);
  assert.ok(existsSync(join(dir, 'log.jsonl')));
});

test('答えを出したあとも終わらなければ、少し待って止める。打ち切りにはしない', async () => {
  const { outcome } = await run('result-hang', { graceMs: 300, limitMs: 8000 });
  assert.equal(outcome.timedOut, false);
  assert.equal(outcome.aborted, undefined);
  assert.ok(typeof outcome.resultAtMs === 'number');
  assert.ok(outcome.wallMs < 6000, String(outcome.wallMs));
});

// ── 途中で止める（Ctrl-C など）──

test('途中で止めた回は「中断」にする（打ち切りにも、ふつうに終わった回にもしない）。子や孫のプロセスも残らない', async () => {
  const pidFile = join(root, 'grandchild-interrupted.pid');
  let stop: (() => void) | undefined;
  const running = run('hang', { limitMs: 8000, pidFile, onChild: (s) => { stop = s; } });
  await logHas('途中');
  stop!();
  const { outcome, lines } = await running;
  assert.equal(outcome.aborted, 'interrupted');
  assert.equal(outcome.timedOut, false);
  // そこまでの記録は残る
  assert.equal(lines.length, 2);
  assert.ok(outcome.wallMs < 6000, String(outcome.wallMs));
  const grandchild = Number(readFileSync(pidFile, 'utf8'));
  for (let i = 0; i < 20 && alive(grandchild); i++) await sleep(100);
  assert.equal(alive(grandchild), false);
});

test('答えが出たあとに止めた回は、中断にしない（答えは記録に残っている）', async () => {
  let stop: (() => void) | undefined;
  const running = run('result-hang', { limitMs: 8000, onChild: (s) => { stop = s; } });
  await logHas('"type":"result"');
  // 記録に書いた行を、読み取りの側が処理し終えるのを待つ
  await sleep(100);
  stop!();
  const { outcome } = await running;
  assert.equal(outcome.aborted, undefined);
  assert.equal(outcome.timedOut, false);
  assert.ok(typeof outcome.resultAtMs === 'number');
  assert.ok(outcome.wallMs < 6000, String(outcome.wallMs));
});

test('止めても終わらない子（SIGTERM を無視する）は、少し待ってから、強制的に止める', async () => {
  let stop: (() => void) | undefined;
  const running = run('stubborn', { limitMs: 8000, killAfterMs: 300, onChild: (s) => { stop = s; } });
  await logHas('"subtype":"init"');
  stop!();
  const { outcome } = await running;
  assert.equal(outcome.aborted, 'interrupted');
  assert.ok(outcome.wallMs >= 300 && outcome.wallMs < 4000, String(outcome.wallMs));
});

test('終わった回を、あとから止めても、何も起きない（強制的に止めるための待ちを、残さない）', async () => {
  let stop: (() => void) | undefined;
  const { outcome } = await run('ok', { onChild: (s) => { stop = s; } });
  assert.equal(outcome.aborted, undefined);
  const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
  const before = timers();
  // 終わったあとの子の番号は、別のプロセスに使い回されることがある。数秒後に SIGKILL を送る待ちが残ってはいけない
  stop!();
  assert.equal(timers(), before);
});
