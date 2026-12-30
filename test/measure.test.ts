// 計測スクリプトに共通の道具（重なりを防ぐロック、計測ID、載っているモデル）を確かめる（Ollama 不要）。
// ロックを同時に取り合う場面と、置き場所にロックでないファイルがあるときの扱いは、test/lock.test.ts にある

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireMeasureLock, defaultE2eIdMode, layoutName, layoutPassTables, loadedModels, median, missingModels, modelsOf, otherModels, parseIdMode, parseLayouts, rotation, spread, withMeasureId } from '../bench/measure.ts';
import type { LayoutPass } from '../bench/measure.ts';
import type { Decider, DecisionRequest } from '../src/decider.ts';
import { fake } from './fakes.ts';

const MEASURE = fileURLToPath(new URL('../bench/measure.ts', import.meta.url));

/** テストごとのロックの置き場所（本物の ~/.mikiwame には触らない）。フォルダはまだない状態にしておく */
function tmpLock(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'mikiwame', 'measure.lock');
}

/** すでに終わっているプロセスの番号 */
const deadPid = (): number => spawnSync(process.execPath, ['-e', '']).pid;

const lockBody = (pid: number, what: string) => JSON.stringify({ pid, what, startedAt: '2026-12-19T12:00:00.000Z' }) + '\n';

/** ロックを置く（フォルダも作る） */
function putLock(file: string, body: string) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
}

/** bench/measure.ts の lockOrExit を呼んでから body を実行する子プロセスのコード */
const child = (body: string) => `import { readFileSync } from 'node:fs'; import { lockOrExit } from ${JSON.stringify(MEASURE)}; const file = process.argv[1]; lockOrExit('子プロセスの計測', file); console.log('locked ' + readFileSync(file, 'utf8').trim()); ${body}`;

test('計測のロックには、プロセス番号・何の計測か・始めた時刻が JSON で書かれ、release で消える', (t) => {
  const file = tmpLock(t);
  const before = Date.now();
  const lock = acquireMeasureLock('604問の精度（strands-decider）', file);
  assert.ok('release' in lock);
  const body = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(body).sort(), ['pid', 'startedAt', 'what']);
  assert.equal(body.pid, process.pid);
  assert.equal(body.what, '604問の精度（strands-decider）');
  assert.match(body.startedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.ok(Date.parse(body.startedAt) >= before - 1000 && Date.parse(body.startedAt) <= Date.now() + 1000, body.startedAt);
  lock.release();
  assert.equal(existsSync(file), false);
});

test('生きているプロセスのロックがあれば、取れない（持ち主を返し、ファイルは変えない）', (t) => {
  const file = tmpLock(t);
  putLock(file, lockBody(process.ppid, '見つける力の計測'));
  const lock = acquireMeasureLock('604問の精度', file);
  assert.deepEqual(lock, { held: { pid: process.ppid, what: '見つける力の計測', startedAt: '2026-12-19T12:00:00.000Z' } });
  assert.equal(readFileSync(file, 'utf8'), lockBody(process.ppid, '見つける力の計測'));
});

test('持ち主のプロセスが死んでいるロックは、置き換える', (t) => {
  const file = tmpLock(t);
  putLock(file, lockBody(deadPid(), '途中で落ちた計測'));
  const lock = acquireMeasureLock('604問の精度', file);
  assert.ok('release' in lock);
  const body = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(body.pid, process.pid);
  assert.equal(body.what, '604問の精度');
});

test('release は、ほかのプロセスのロックに替わっていたら消さない', (t) => {
  const file = tmpLock(t);
  const lock = acquireMeasureLock('604問の精度', file);
  assert.ok('release' in lock);
  writeFileSync(file, lockBody(process.ppid, 'あとから始まった計測'));
  lock.release();
  assert.equal(readFileSync(file, 'utf8'), lockBody(process.ppid, 'あとから始まった計測'));
});

test('計測が最後まで流れても、エラーで落ちても、自分で終わっても、ロックは消える', (t) => {
  for (const [body, status] of [['', 0], ['throw new Error("計測の途中のエラー");', 1], ['await Promise.reject(new Error("待っていた処理のエラー"));', 1], ['process.exit(3);', 3]] as const) {
    const file = tmpLock(t);
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', child(body), file], { encoding: 'utf8' });
    assert.equal(r.status, status, `${body}\n${r.stderr}`);
    // 流れている間は、子プロセスの番号でロックがあった
    assert.match(r.stdout, /^locked \{"pid":\d+,"what":"子プロセスの計測","startedAt":"[^"]+"\}$/m, body);
    assert.equal(existsSync(file), false, body);
  }
});

test('計測を途中で止めても、ロックは消える', async (t) => {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    const file = tmpLock(t);
    const proc = spawn(process.execPath, ['--input-type=module', '-e', child('setInterval(() => {}, 1000);'), file], { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((resolve) => proc.stdout.once('data', () => resolve()));
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).pid, proc.pid);
    proc.kill(signal);
    const code = await new Promise<number | null>((resolve) => proc.once('exit', (c) => resolve(c)));
    assert.equal(code, signal === 'SIGINT' ? 130 : 143);
    assert.equal(existsSync(file), false, signal);
  }
});

test('ほかの計測が動いているときは、持ち主を伝えて、測らずに終わる', (t) => {
  const file = tmpLock(t);
  putLock(file, lockBody(process.pid, '見つける力の計測'));
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', child('console.log("測った");'), file], { encoding: 'utf8' });
  assert.equal(r.status, 2, r.stderr);
  assert.ok(r.stderr.includes('見つける力の計測') && r.stderr.includes(`pid ${process.pid}`) && r.stderr.includes('2026-12-19T12:00:00.000Z'), r.stderr);
  assert.equal(r.stdout, '');
  assert.equal(readFileSync(file, 'utf8'), lockBody(process.pid, '見つける力の計測'));
});

const ask = (state: string): DecisionRequest => ({ state, questions: { target: { type: 'choice', instructions: 'どれか', criteria: { e1: 'ボタン「保存」', none: '該当する要素がない' } } } });

test('計測IDは、each なら問い合わせごとに違い、run なら1回の計測で同じものを、state の先頭に付ける', async () => {
  const sent: DecisionRequest[] = [];
  const inner = fake(sent, { name: 'inner' });
  const each = withMeasureId(inner, 'each', 'abc123');
  const original = ask('画面A');
  await each.decide(original);
  await each.decide(ask('画面A'));
  const run = withMeasureId(inner, 'run', 'xyz789');
  await run.decide(ask('画面A'));
  await run.decide(ask('画面B'));
  assert.deepEqual(sent.map((r) => r.state), ['計測ID abc123-0\n画面A', '計測ID abc123-1\n画面A', '計測ID xyz789\n画面A', '計測ID xyz789\n画面B']);
  assert.equal(original.state, '画面A', '渡した問い合わせは書き換えない');
  assert.deepEqual(sent[0].questions, original.questions);
});

test('計測IDは、none なら付けない。ID を決めて渡さなければ、包むたびに違う ID になる', async () => {
  const sent: DecisionRequest[] = [];
  const inner = fake(sent);
  assert.equal(withMeasureId(inner, 'none'), inner);
  await withMeasureId(inner, 'run').decide(ask('画面A'));
  await withMeasureId(inner, 'run').decide(ask('画面A'));
  assert.match(sent[0].state, /^計測ID [0-9a-z]+\n画面A$/);
  assert.notEqual(sent[0].state, sent[1].state);
});

test('計測IDを付けても、モデルの名前・入力の上限・読み込みは、元のモデルのものを使う', async () => {
  let warmed = 0;
  const inner: Decider & { contextTokens: number } = {
    name: 'strands-decider→d3:4b', vision: false, contextTokens: 4096,
    decide: async () => ({ answers: {}, ms: 0, model: 'x' }),
    // 読み込みのときに、入力の上限が実際の値に変わる（SystemOneDecider と同じ）
    warmup: async () => {
      warmed++;
      inner.contextTokens = 8192;
    },
  };
  const wrapped = withMeasureId(inner, 'each');
  assert.equal(wrapped.name, 'strands-decider→d3:4b');
  assert.equal(wrapped.contextTokens, 4096);
  await wrapped.warmup?.();
  assert.equal(warmed, 1);
  assert.equal(wrapped.contextTokens, 8192);
});

test('ID の付け方と並べ方の指定は、知らない名前があればエラーにする', () => {
  assert.equal(parseIdMode('run'), 'run');
  assert.throws(() => parseIdMode('always'), /always/);
  assert.deepEqual(parseLayouts('current,pruned'), ['current', 'pruned']);
  assert.deepEqual(parseLayouts(' pruned , current '), ['pruned', 'current']);
  assert.throws(() => parseLayouts('current,full'), /full/);
  assert.throws(() => parseLayouts(''), /並べ方/);
});

test('並べ方を回して初回の時間を比べるときは、ID を指定しなければ run になる（--fresh なら each。並べ方を回さないときは、いままでどおり none）', () => {
  assert.equal(defaultE2eIdMode({ layouts: true, fresh: false }), 'run');
  assert.equal(defaultE2eIdMode({ layouts: true, fresh: true }), 'each');
  assert.equal(defaultE2eIdMode({ layouts: false, fresh: false }), 'none');
  assert.equal(defaultE2eIdMode({ layouts: false, fresh: true }), 'each');
});

// 「画面の一覧」（screen）は、試して採用せず、コードから消した並べ方
test('並べ方に screen を指定すると、知らない名前としてエラーになる', () => {
  assert.throws(() => parseLayouts('screen'), /並べ方は current・pruned のどれか（指定: screen）/);
  assert.throws(() => parseLayouts('current,screen,pruned'), /並べ方は current・pruned のどれか（指定: screen）/);
});

test('記録にある並べ方の名前は、消した並べ方（screen）も、表に出す名前にできる。知らない名前は、そのまま出す', () => {
  assert.deepEqual(['current', 'pruned', 'screen', 'full'].map(layoutName), ['いまの形', '絞った一覧', '画面の一覧', 'full']);
});

test('計測に使うモデルの名前を、モデルの指定と埋め込みの指定から取り出す', () => {
  assert.deepEqual(modelsOf('strands-decider>d3:4b', 'embeddinggemma'), ['strands-decider', 'd3:4b', 'embeddinggemma']);
  assert.deepEqual(modelsOf('d3:4b', 'none'), ['d3:4b']);
  assert.deepEqual(modelsOf('gen:qwen3.5:4b', 'embeddinggemma'), ['qwen3.5:4b', 'embeddinggemma']);
  // モデルを使わない設定（字句の一致だけ）では、何も要らない
  assert.deepEqual(modelsOf('lexical', 'none'), []);
});

test('載っていないモデルと、mikiwame のもの以外に載っているモデルを、:latest の有無を無視して見つける', () => {
  const loaded = ['strands-decider:latest', 'embeddinggemma:latest', 'qwen3.5:4b'];
  assert.deepEqual(missingModels(['strands-decider', 'd3:4b', 'embeddinggemma'], loaded), ['d3:4b']);
  assert.deepEqual(missingModels(['strands-decider', 'embeddinggemma:latest'], loaded), []);
  assert.deepEqual(otherModels(loaded), ['qwen3.5:4b']);
  assert.deepEqual(otherModels(['d3:4b', 'strands-decider:latest', 'embeddinggemma:latest']), []);
});

test('載っているモデルを Ollama に聞く。聞けなければ undefined を返す', async () => {
  let status = 200;
  const server = createServer((req, res) => {
    res.statusCode = req.url === '/api/ps' ? status : 404;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ models: [{ name: 'strands-decider:latest', size: 1954913024 }, { name: 'embeddinggemma:latest', size: 679844249 }] }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.deepEqual(await loadedModels(url), ['strands-decider:latest', 'embeddinggemma:latest']);
    assert.deepEqual(await loadedModels(url + '/'), ['strands-decider:latest', 'embeddinggemma:latest']);
    status = 500;
    assert.equal(await loadedModels(url), undefined);
  } finally {
    server.closeAllConnections();
    server.close();
  }
  // サーバーが止まっている
  assert.equal(await loadedModels(url), undefined);
});

test('並べ方を、順番を回しながら、決めた回数だけ並べる', () => {
  assert.deepEqual(rotation(['いまの形', '絞った一覧'], 3).map((x) => `${x.item}・${x.round}回目`), [
    'いまの形・1回目', '絞った一覧・1回目', 'いまの形・2回目', '絞った一覧・2回目', 'いまの形・3回目', '絞った一覧・3回目',
  ]);
  assert.deepEqual(rotation(['いまの形'], 1), [{ item: 'いまの形', round: 1 }]);
});

test('中央値と、ばらつき（最大と最小の差を中央値で割ったもの）', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.ok(Math.abs(spread([104, 110, 100]) - 10 / 104) < 1e-12);
  assert.equal(spread([100]), 0);
});

// ---- シナリオ全体の計測（並べ方ごとの初回）のまとめ ----

const ALL = ['strands-decider:latest', 'd3:4b', 'embeddinggemma:latest'];
const NEEDED = ['strands-decider', 'd3:4b', 'embeddinggemma'];
const pass = (layout: LayoutPass['layout'], round: number, modelMs: number, p: Partial<LayoutPass> = {}): LayoutPass => ({
  layout, round, passed: 11, scenarios: 11, modelMs, durationMs: modelMs + 30000, modelCalls: 240, escalations: 90, loadedEnd: ALL, ...p,
});

test('並べ方ごとの初回の計測は、1回ごとの表と、並べ方ごとのまとめ（中央値・いまの形との比・ばらつき）を出す', () => {
  const lines = layoutPassTables([
    pass('current', 1, 50000), pass('pruned', 1, 44000, { passed: 10, modelCalls: 238, escalations: 55 }),
    pass('current', 2, 52000), pass('pruned', 2, 43000),
    pass('current', 3, 54000), pass('pruned', 3, 45000),
  ], NEEDED, 'run');
  assert.deepEqual(lines, [
    '| 並べ方 | 回 | 成功 | モデルの時間の合計 | 全体の時間 | モデル呼び出し | 2段目に回した | 終わったとき載っていたモデル |',
    '|---|---|---|---|---|---|---|---|',
    '| いまの形 | 1 | 11/11 | 50.0秒 | 80.0秒 | 240 | 90 | strands-decider:latest、d3:4b、embeddinggemma:latest |',
    '| 絞った一覧 | 1 | 10/11 | 44.0秒 | 74.0秒 | 238 | 55 | strands-decider:latest、d3:4b、embeddinggemma:latest |',
    '| いまの形 | 2 | 11/11 | 52.0秒 | 82.0秒 | 240 | 90 | strands-decider:latest、d3:4b、embeddinggemma:latest |',
    '| 絞った一覧 | 2 | 11/11 | 43.0秒 | 73.0秒 | 240 | 90 | strands-decider:latest、d3:4b、embeddinggemma:latest |',
    '| いまの形 | 3 | 11/11 | 54.0秒 | 84.0秒 | 240 | 90 | strands-decider:latest、d3:4b、embeddinggemma:latest |',
    '| 絞った一覧 | 3 | 11/11 | 45.0秒 | 75.0秒 | 240 | 90 | strands-decider:latest、d3:4b、embeddinggemma:latest |',
    '',
    '| 並べ方 | 成功（各回） | モデルの時間の合計（中央値） | いまの形との比 | 最小〜最大 | ばらつき |',
    '|---|---|---|---|---|---|',
    '| いまの形 | 11/11・11/11・11/11 | 52.0秒 | - | 50.0〜54.0秒 | 7.7% |',
    '| 絞った一覧 | 10/11・11/11・11/11 | 44.0秒 | 84.6% | 43.0〜45.0秒 | 4.5% |',
    '',
    'この機械の時間を判定に使えるか（3つとも「はい」なら使える）:',
    '- 計測に使うモデル（strands-decider、d3:4b、embeddinggemma）が、毎回の終わりに同時に載っていた: はい',
    '- 「いまの形」が、毎回全部のシナリオを通った: はい',
    '- 「いまの形」のモデルの時間の合計のばらつき（最大と最小の差÷中央値）が10%以下: はい（7.7%）',
    '→ 使える',
  ]);
});

test('並べ方ごとの初回の計測は、モデルが載っていない・いまの形が通らない・ばらつきが大きいとき、時間を判定に使えないと書く', () => {
  const tail = (passes: LayoutPass[]) => layoutPassTables(passes, NEEDED, 'run').slice(-5);
  // d3:4b が外れていた回がある
  assert.deepEqual(tail([pass('current', 1, 50000), pass('pruned', 1, 46000, { loadedEnd: ['strands-decider:latest', 'embeddinggemma:latest'] }), pass('current', 2, 52000), pass('pruned', 2, 45000)]), [
    'この機械の時間を判定に使えるか（3つとも「はい」なら使える）:',
    '- 計測に使うモデル（strands-decider、d3:4b、embeddinggemma）が、毎回の終わりに同時に載っていた: いいえ（絞った一覧 1回目: d3:4b が載っていなかった）',
    '- 「いまの形」が、毎回全部のシナリオを通った: はい',
    '- 「いまの形」のモデルの時間の合計のばらつき（最大と最小の差÷中央値）が10%以下: はい（3.9%）',
    '→ 使えない（36GBの Mac で測り直す）',
  ]);
  // いまの形が通らない回がある。ばらつきも大きい（(60−50)÷55 = 18.2%）。載っているモデルは聞けなかった
  assert.deepEqual(tail([pass('current', 1, 50000, { passed: 10, loadedEnd: undefined }), pass('current', 2, 60000)]), [
    'この機械の時間を判定に使えるか（3つとも「はい」なら使える）:',
    '- 計測に使うモデル（strands-decider、d3:4b、embeddinggemma）が、毎回の終わりに同時に載っていた: いいえ（いまの形 1回目: Ollama に聞けなかった）',
    '- 「いまの形」が、毎回全部のシナリオを通った: いいえ（1回目 10/11）',
    '- 「いまの形」のモデルの時間の合計のばらつき（最大と最小の差÷中央値）が10%以下: いいえ（18.2%）',
    '→ 使えない（36GBの Mac で測り直す）',
  ]);
  // いまの形を1回しか測っていなければ、ばらつきは分からない
  assert.deepEqual(tail([pass('current', 1, 50000), pass('pruned', 1, 46000)]).slice(3), [
    '- 「いまの形」のモデルの時間の合計のばらつき（最大と最小の差÷中央値）が10%以下: 分からない（「いまの形」を2回以上測っていない）',
    '→ 使えない（36GBの Mac で測り直す）',
  ]);
});

test('並べ方ごとの初回の計測は、計測ID が run でなければ、時間を判定に使えないと書く', () => {
  // 3つの条件（モデルが載っていた・いまの形が通った・ばらつきが小さい）は、どれも満たしている計測
  const passes = [pass('current', 1, 50000), pass('pruned', 1, 44000), pass('current', 2, 52000), pass('pruned', 2, 43000)];
  const wobble = '- 「いまの形」のモデルの時間の合計のばらつき（最大と最小の差÷中央値）が10%以下: はい（3.9%）';
  const run = layoutPassTables(passes, NEEDED, 'run');
  assert.deepEqual(run.slice(-2), [wobble, '→ 使える']);
  // ID を付けずに回すと、2巡目からは、1巡目と同じ問い合わせをもう一度送ることになる（初回の時間ではなくなる）
  const none = layoutPassTables(passes, NEEDED, 'none');
  assert.deepEqual(none.slice(-3), [
    wobble,
    '- 計測ID が run でない（none）ので、この計測の時間は判定に使えない: 2巡目からは、前の巡と同じ問い合わせをもう一度送るので、Ollama に残った計算や答えが効きうる',
    '→ 使えない（--id run で測り直す）',
  ]);
  const each = layoutPassTables(passes, NEEDED, 'each');
  assert.deepEqual(each.slice(-3), [
    wobble,
    '- 計測ID が run でない（each）ので、この計測の時間は判定に使えない: 問い合わせごとに ID が違うので、その回の中での、前の問い合わせの計算の使い回しも効かない',
    '→ 使えない（--id run で測り直す）',
  ]);
  // 表と、3つの条件の行は、ID の付け方に依らない
  assert.deepEqual(none.slice(0, -2), run.slice(0, -1));
  assert.deepEqual(each.slice(0, -2), run.slice(0, -1));
  // 3つの条件を満たしていなくても、ID が run でなければ、まず ID を直して測り直す
  const unloaded = layoutPassTables([pass('current', 1, 50000, { loadedEnd: [] }), pass('current', 2, 52000)], NEEDED, 'none');
  assert.equal(unloaded.at(-1), '→ 使えない（--id run で測り直す）');
});

test('並べ方ごとの初回の計測は、モデルを使わない設定（時間が0）でも、表が崩れない', () => {
  const lines = layoutPassTables([pass('current', 1, 0, { loadedEnd: [] }), pass('pruned', 1, 0, { loadedEnd: [] }), pass('current', 2, 0, { loadedEnd: [] }), pass('pruned', 2, 0, { loadedEnd: [] })], [], 'run');
  assert.deepEqual(lines.slice(7), [
    '| 並べ方 | 成功（各回） | モデルの時間の合計（中央値） | いまの形との比 | 最小〜最大 | ばらつき |',
    '|---|---|---|---|---|---|',
    '| いまの形 | 11/11・11/11 | 0.0秒 | - | 0.0〜0.0秒 | - |',
    '| 絞った一覧 | 11/11・11/11 | 0.0秒 | - | 0.0〜0.0秒 | - |',
    '',
    'この機械の時間を判定に使えるか（3つとも「はい」なら使える）:',
    '- 計測に使うモデル（なし）が、毎回の終わりに同時に載っていた: はい',
    '- 「いまの形」が、毎回全部のシナリオを通った: はい',
    '- 「いまの形」のモデルの時間の合計のばらつき（最大と最小の差÷中央値）が10%以下: 分からない（モデルの時間が0）',
    '→ 使えない（36GBの Mac で測り直す）',
  ]);
});
