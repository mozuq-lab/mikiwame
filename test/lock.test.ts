// 計測のロック（bench/lock.ts）：同時に始めた複数のプロセスが取り合う場面と、取れないときの扱いを確かめる（Ollama 不要）。
// 1つのプロセスの中での動き（取る・放す・古いロックの置き換え・途中で止めたとき）は、test/measure.test.ts にある。
// 本物の ~/.mikiwame には触らない（どれも、一時フォルダの中に置く）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { MeasureLockError, acquireMeasureLock } from '../bench/lock.ts';

const LOCK_TS = fileURLToPath(new URL('../bench/lock.ts', import.meta.url));
const CHILD = fileURLToPath(new URL('./helpers/measure-lock-child.ts', import.meta.url));

type T = { after: (fn: () => void) => void };

/** テストごとの一時フォルダの中の、ロックの置き場所。body を渡すと、その中身のファイルを先に置いておく */
function place(t: T, body?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'mikiwame', 'measure.lock');
  mkdirSync(dirname(file), { recursive: true });
  if (body !== undefined) writeFileSync(file, body);
  return file;
}

/** すでに終わっているプロセスの番号 */
const deadPid = (): number => spawnSync(process.execPath, ['-e', '']).pid;

/** 落ちた計測が残した、古いロックの中身 */
const staleBody = () => JSON.stringify({ pid: deadPid(), what: '途中で落ちた計測', startedAt: '2026-12-19T12:00:00.000Z' }) + '\n';

/** ロックの置き場所のフォルダにあるファイルの名前（一時ファイルや、置き換えの番のファイルが残っていないかを見る） */
const filesBeside = (file: string): string[] => readdirSync(dirname(file)).sort();

/** 子プロセスを1つ始める。next() は、子が次に出す1行（出す前に終わったら「exit 終了コード」） */
function startChild(file: string): { proc: ChildProcess; next: () => Promise<string> } {
  const proc = spawn(process.execPath, [CHILD, file], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines: string[] = [];
  const waiting: ((line: string) => void)[] = [];
  const push = (line: string) => {
    const w = waiting.shift();
    if (w) w(line);
    else lines.push(line);
  };
  createInterface({ input: proc.stdout! }).on('line', push);
  proc.once('exit', (code, signal) => {
    for (let i = 0; i < 2; i++) push(`exit ${code ?? signal}`);
  });
  const next = () => new Promise<string>((resolve) => {
    const line = lines.shift();
    if (line !== undefined) resolve(line);
    else waiting.push(resolve);
  });
  return { proc, next };
}

/**
 * n 個の子プロセスに、同じ時刻にロックを取りにいかせる。
 * 返すのは、子ごとの答え（got／held／error: …）、子のプロセス番号、全部が答えたときのロックの持ち主と、フォルダの中身
 */
async function race(file: string, n: number): Promise<{ answers: string[]; pids: number[]; owner: number | undefined; files: string[] }> {
  const children = Array.from({ length: n }, () => startChild(file));
  try {
    // 全部の子が待ちに入ってから、同じ時刻を知らせる（起動の速さの違いで、ずれないように）
    assert.deepEqual(await Promise.all(children.map((c) => c.next())), Array.from({ length: n }, () => 'ready'));
    const at = Date.now() + 150;
    for (const c of children) c.proc.stdin!.write(`${at}\n`);
    const answers = await Promise.all(children.map((c) => c.next()));
    let owner: number | undefined;
    try {
      owner = (JSON.parse(readFileSync(file, 'utf8')) as { pid?: number }).pid;
    } catch {
      owner = undefined;
    }
    return { answers, pids: children.map((c) => c.proc.pid!), owner, files: filesBeside(file) };
  } finally {
    await Promise.all(children.map((c) => new Promise<void>((resolve) => {
      if (c.proc.exitCode !== null || c.proc.signalCode !== null) return resolve();
      c.proc.once('exit', () => resolve());
      c.proc.kill('SIGKILL');
    })));
  }
}

/** 取れたと答えた子が1つだけで、ロックの持ち主がその子で、ほかのファイルが残っていないこと */
function assertOnlyOne(r: Awaited<ReturnType<typeof race>>, label: string) {
  assert.deepEqual(r.answers.filter((a) => a !== 'got' && a !== 'held'), [], `${label}: エラーになった子がいる`);
  assert.equal(r.answers.filter((a) => a === 'got').length, 1, `${label}: ${r.answers.join('、')}`);
  assert.equal(r.owner, r.pids[r.answers.indexOf('got')], `${label}: ロックの持ち主が、取れたと答えた子ではない`);
  assert.deepEqual(r.files, ['measure.lock'], `${label}: 一時ファイルか、置き換えの番のファイルが残っている`);
}

test('落ちた計測の古いロックが残っているところに、同時に始めた6つのプロセスのうち、ロックを取れるのは1つだけ（10回くり返す）', async (t) => {
  for (let i = 0; i < 10; i++) assertOnlyOne(await race(place(t, staleBody()), 6), `${i + 1}回目`);
});

// 直す前のロックは、作る（'wx'）のと中身を書くのが別で、その間の空のファイルを、ほかのプロセスが「壊れたロック」として消していた。
// 12個を同時に始めると、20回のうち4回で、3〜5個が取れた（6個では出なかった）。このテストは、直す前でも、通ることのほうが多い
test('ロックがないところに、同時に始めた12のプロセスのうち、ロックを取れるのは1つだけ（5回くり返す）', async (t) => {
  for (let i = 0; i < 5; i++) assertOnlyOne(await race(place(t), 12), `${i + 1}回目`);
});

/** ロックの形でないファイルの中身（空、ふつうの文書、JSON でない、pid がない・数でない） */
const NOT_LOCKS = ['', '計測のメモ\n1行目\n', 'JSON ではない', '{"memo":"ロックではない"}\n', '{"pid":"12","what":"番号が数でない"}', '{"what":"番号がない"}', 'null', '[]'];

test('置き場所に、ロックの形でないファイル（空のファイル、ふつうの文書）があるときは、取らずにエラーにし、そのファイルを変えない', (t) => {
  for (const body of NOT_LOCKS) {
    const file = place(t, body);
    assert.throws(() => acquireMeasureLock('604問の精度', file), (e: Error) => e instanceof MeasureLockError && e.message.includes(file) && e.message.includes('ロックの形ではありません'), JSON.stringify(body));
    assert.equal(readFileSync(file, 'utf8'), body, JSON.stringify(body));
    assert.deepEqual(filesBeside(file), ['measure.lock'], JSON.stringify(body));
  }
});

test('置き場所が、ファイルでなくフォルダのときも、取らずに、その場所を書いたエラーにし、フォルダを変えない', (t) => {
  const file = place(t);
  mkdirSync(file);
  writeFileSync(join(file, 'notes.txt'), '計測のメモ\n');
  assert.throws(() => acquireMeasureLock('604問の精度', file), (e: Error) => e instanceof MeasureLockError && e.message.includes(file) && e.message.includes('読めません'));
  assert.deepEqual(filesBeside(file), ['measure.lock']);
  assert.deepEqual(readdirSync(file), ['notes.txt']);
  assert.equal(readFileSync(join(file, 'notes.txt'), 'utf8'), '計測のメモ\n');
});

test('置き場所が、行き先のないリンクのときは、待ち続けずに、そのことを書いたエラーにし、リンクを変えない', (t) => {
  // その名前は「すでにある」ので置けず、読もうとすると「ない」になる。古いロックがあるわけではない
  const file = place(t);
  const nowhere = join(dirname(file), 'nowhere');
  symlinkSync(nowhere, file);
  const started = Date.now();
  assert.throws(() => acquireMeasureLock('604問の精度', file), (e: Error) => e instanceof MeasureLockError && e.message.includes(file) && e.message.includes('リンク') && !e.message.includes('古いロック'));
  const waited = Date.now() - started;
  assert.ok(waited >= 500 && waited < 5000, `${waited}ms`);
  assert.equal(readlinkSync(file), nowhere);
  assert.deepEqual(filesBeside(file), ['measure.lock']);
});

test('空のファイルが残っているところに、同時に始めた6つのプロセスは、どれもロックを取らず、ファイルも変えない', async (t) => {
  const file = place(t, '');
  const r = await race(file, 6);
  assert.deepEqual(r.answers.map((a) => (a.startsWith('error: ') && a.includes('ロックの形ではありません') ? 'error' : a)), Array.from({ length: 6 }, () => 'error'));
  assert.equal(readFileSync(file, 'utf8'), '');
  assert.deepEqual(r.files, ['measure.lock']);
});

test('置き換えの番のファイル（.break）が残り続けているときは、取らずに、その場所を書いたエラーにする', (t) => {
  const stale = staleBody();
  const file = place(t, stale);
  const breaker = `${file}.break`;
  writeFileSync(breaker, stale);
  const started = Date.now();
  assert.throws(() => acquireMeasureLock('604問の精度', file), (e: Error) => e instanceof MeasureLockError && e.message.includes(breaker) && e.message.includes('消してから'));
  // 少し待ってから、あきらめる（待ち続けない）
  const waited = Date.now() - started;
  assert.ok(waited >= 500 && waited < 5000, `${waited}ms`);
  // 古いロックも、置き換えの番のファイルも、そのまま（自動では消さない）
  assert.equal(readFileSync(file, 'utf8'), stale);
  assert.equal(readFileSync(breaker, 'utf8'), stale);
  assert.deepEqual(filesBeside(file), ['measure.lock', 'measure.lock.break']);
});

test('置き換えの番のファイルが残っていても、古いロックがなければ、ふつうに取れる（生きているプロセスのロックがあれば、取れない）', (t) => {
  const free = place(t);
  writeFileSync(`${free}.break`, staleBody());
  const lock = acquireMeasureLock('604問の精度', free);
  assert.ok('release' in lock);
  assert.equal(JSON.parse(readFileSync(free, 'utf8')).pid, process.pid);
  lock.release();
  assert.deepEqual(filesBeside(free), ['measure.lock.break']);

  const live = JSON.stringify({ pid: process.ppid, what: '見つける力の計測', startedAt: '2026-12-19T12:00:00.000Z' }) + '\n';
  const held = place(t, live);
  writeFileSync(`${held}.break`, staleBody());
  assert.deepEqual(acquireMeasureLock('604問の精度', held), { held: { pid: process.ppid, what: '見つける力の計測', startedAt: '2026-12-19T12:00:00.000Z' } });
  assert.equal(readFileSync(held, 'utf8'), live);
});

test('ロックを取るところでエラーになったときは、スタックトレースではなく、その文面だけを伝えて、測らずに終わる（ファイルは変えない）', (t) => {
  // bench/lock.ts の lockOrExit を呼んでから「測った」と出す子プロセス
  const code = `import { lockOrExit } from ${JSON.stringify(LOCK_TS)}; lockOrExit('子プロセスの計測', process.argv[1]); console.log('測った');`;
  const run = (file: string) => spawnSync(process.execPath, ['--input-type=module', '-e', code, file], { encoding: 'utf8' });

  // 置き場所に、ロックの形でないファイルがある
  const notes = place(t, '計測のメモ\n');
  const a = run(notes);
  assert.equal(a.status, 2, a.stderr);
  assert.equal(a.stdout, '', '測っていない');
  assert.ok(a.stderr.includes(notes) && a.stderr.includes('ロックの形ではありません'), a.stderr);
  assert.ok(!/^\s+at /m.test(a.stderr) && !a.stderr.includes('Node.js v'), `スタックトレースが出ている:\n${a.stderr}`);
  assert.equal(readFileSync(notes, 'utf8'), '計測のメモ\n');
  assert.deepEqual(filesBeside(notes), ['measure.lock']);

  // 置き換えの番のファイルが残り続けている
  const stale = staleBody();
  const stuck = place(t, stale);
  writeFileSync(`${stuck}.break`, stale);
  const b = run(stuck);
  assert.equal(b.status, 2, b.stderr);
  assert.equal(b.stdout, '', '測っていない');
  assert.ok(b.stderr.includes(`${stuck}.break`), b.stderr);
  assert.ok(!/^\s+at /m.test(b.stderr) && !b.stderr.includes('Node.js v'), `スタックトレースが出ている:\n${b.stderr}`);
  assert.equal(readFileSync(stuck, 'utf8'), stale);
  assert.equal(readFileSync(`${stuck}.break`, 'utf8'), stale);
  assert.equal(existsSync(`${stuck}.break`), true);
});
