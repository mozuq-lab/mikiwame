// mikiwame doctor：この機械で動くかの確認と、動かないときに変える設定（偽の Ollama を使う）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doctorTitle, formatCheck, runDoctor } from '../src/doctor.ts';
import type { DoctorReport } from '../src/doctor.ts';
import { deadUrl, fakeOllama } from './helpers/fake-ollama.ts';

// 機械の事実（Node の版、Chromium、メモリ、ディスク）は、テストでは決まった値にする
const probe = { nodeVersion: '24.1.0', chromiumPath: () => '/x/chromium', machine: () => ({ memGb: 16, swapUsedGb: 1 }), diskFreeGb: () => 50 };
/** 端末に出るもの（題、終わった確認を1行ずつ、最後の1行） */
const formatDoctor = (r: DoctorReport) => [doctorTitle(r.model, r.embed), ...r.checks.map(formatCheck), r.verdict].join('\n');
const status = (r: DoctorReport, key: string) => r.checks.find((c) => c.key === key)?.status;

test('動かせる構成では、すべて ✓ で、20行以内に収まり、動かせると答える', async () => {
  const o = await fakeOllama();
  try {
    const r = await runDoctor({ model: 'm1>m2', embed: 'emb', baseUrl: o.url, probe });
    assert.equal(r.ok, true);
    assert.deepEqual(r.checks.map((c) => [c.key, c.status]), [['node', 'ok'], ['chromium', 'ok'], ['ollama', 'ok'], ['installed', 'ok'], ['latency:m1', 'ok'], ['latency:m2', 'ok'], ['latency:emb', 'ok'], ['coload', 'ok'], ['memory', 'ok'], ['disk', 'ok']]);
    const lines = formatDoctor(r).split('\n');
    assert.ok(lines.length <= 20);
    assert.equal(lines[0], 'mikiwame doctor（モデル m1>m2、埋め込み emb）');
    assert.equal(lines.at(-1), '✓ この構成で動かせます');
    assert.ok(lines.slice(1, -1).every((l) => l.startsWith('✓ ')));
  } finally {
    o.close();
  }
});
test('同時に載せられなければ、動かせないと答え、1段だけの設定を勧める', async () => {
  const o = await fakeOllama({ capacity: 2 });
  try {
    const r = await runDoctor({ model: 'm1>m2', embed: 'emb', baseUrl: o.url, probe });
    assert.equal(r.ok, false);
    assert.equal(status(r, 'coload'), 'fail');
    assert.equal(r.recommend, '--model m1');
    assert.equal(formatDoctor(r).split('\n').at(-1), '✗ この構成では動かせません。この機械で勧める設定: --model m1');
  } finally {
    o.close();
  }
});
test('1段目と埋め込みも同時に載らなければ、埋め込みなしを勧める', async () => {
  const o = await fakeOllama({ capacity: 1 });
  try {
    assert.equal((await runDoctor({ model: 'm1>m2', embed: 'emb', baseUrl: o.url, probe })).recommend, '--model m1 --embed none');
  } finally {
    o.close();
  }
});
test('Ollama に届かなければ、モデルの確認は出さずに、起動のしかたを出す', async () => {
  const r = await runDoctor({ model: 'm1>m2', embed: 'emb', baseUrl: await deadUrl(), probe });
  assert.equal(r.ok, false);
  assert.deepEqual(r.checks.map((c) => c.key), ['node', 'chromium', 'ollama', 'memory', 'disk']);
  assert.match(formatDoctor(r), /^✗ Ollama に接続できない.* → ollama serve$/m);
});
test('入っていないモデルは、入れ方を出す', async () => {
  const o = await fakeOllama({ installed: ['m1'] });
  try {
    const r = await runDoctor({ model: 'm1>m2', embed: 'emb', baseUrl: o.url, probe });
    const c = r.checks.find((x) => x.key === 'installed')!;
    assert.equal(c.status, 'fail');
    assert.equal(c.fix, 'ollama pull m2 && ollama pull emb');
    assert.ok(!r.checks.some((x) => x.key === 'coload'));
  } finally {
    o.close();
  }
});
test('Node が古い・Chromium がないときは ✗、ディスクが少ないときは ⚠ で、⚠ だけなら動かせる', async () => {
  const o = await fakeOllama();
  try {
    const bad = await runDoctor({ model: 'm1', baseUrl: o.url, probe: { ...probe, nodeVersion: '22.3.0', chromiumPath: () => undefined } });
    assert.equal(status(bad, 'node'), 'fail');
    assert.equal(bad.checks.find((c) => c.key === 'chromium')?.fix, 'npx playwright install chromium');
    assert.equal(bad.ok, false);
    const low = await runDoctor({ model: 'm1', baseUrl: o.url, probe: { ...probe, diskFreeGb: () => 4 } });
    assert.equal(status(low, 'disk'), 'warn');
    assert.equal(low.ok, true);
    assert.match(formatDoctor(low), /^⚠ ディスクの空き 4GB/m);
    assert.equal(low.embed, null);
  } finally {
    o.close();
  }
});

test('一度外れたモデルを読み込み直して載ったときは、動かせると答え、そのことを ⚠ で知らせる', async () => {
  const o = await fakeOllama({ evictsOnLoad: { m2: ['m1'] } });
  try {
    const r = await runDoctor({ model: 'm1>m2', embed: 'emb', baseUrl: o.url, probe });
    assert.equal(r.ok, true);
    assert.equal(r.verdict, '✓ この構成で動かせます');
    const c = r.checks.find((x) => x.key === 'coload')!;
    assert.equal(c.status, 'warn');
    assert.equal(c.text, '同時に載る: m1、m2、emb（m1 は一度外れ、読み込み直して載った）');
    assert.equal(c.fix, '遅くなるときは、ほかのアプリを閉じる');
    assert.deepEqual(r.checks.filter((x) => x.key.startsWith('latency:')).map((x) => x.status), ['ok', 'ok', 'ok']);
  } finally {
    o.close();
  }
});

test('読み込みが終わらないモデルは ✗ にして、それより後の確認は出さない', async () => {
  const o = await fakeOllama({ hang: ['m2'] });
  try {
    const r = await runDoctor({ model: 'm1>m2', embed: 'emb', baseUrl: o.url, loadTimeoutMs: 300, probe });
    assert.equal(r.ok, false);
    assert.deepEqual(r.checks.map((c) => [c.key, c.status]), [['node', 'ok'], ['chromium', 'ok'], ['ollama', 'ok'], ['installed', 'ok'], ['latency:m1', 'ok'], ['latency:m2', 'fail'], ['memory', 'ok'], ['disk', 'ok']]);
    assert.match(r.checks.find((c) => c.key === 'latency:m2')!.text, /^モデル m2 の読み込みが 0\.3 秒で終わりません/);
    assert.equal(r.checks.find((c) => c.key === 'latency:m2')!.fix, 'ほかのアプリを閉じてメモリを空けるか、待つ時間を延ばす（--load-timeout 1）');
    assert.equal(r.recommend, '--model m1');
  } finally {
    o.close();
  }
});

test('確認の結果は、終わったものから知らせる（モデルの読み込みに数分かかることがあり、その間、何も出ないと固まって見える）', async () => {
  const o = await fakeOllama();
  try {
    const seen: string[] = [];
    let atLoad: string[] | undefined;
    const r = await runDoctor({ model: 'm1', baseUrl: o.url, probe: { ...probe, machine: () => { atLoad = [...seen]; return probe.machine(); } }, onCheck: (c) => void seen.push(c.key) });
    assert.deepEqual(seen, r.checks.map((c) => c.key));
    assert.deepEqual(atLoad, ['node', 'chromium', 'ollama', 'installed', 'latency:m1', 'coload'], 'あとの確認を待たずに知らせる');
  } finally {
    o.close();
  }
});

test('1段だけ・埋め込みなしの構成が動かないときは、勧める設定を出さない', async () => {
  const o = await fakeOllama({ hang: ['m1'] });
  try {
    const r = await runDoctor({ model: 'm1', baseUrl: o.url, loadTimeoutMs: 300, probe });
    assert.equal(r.recommend, undefined);
    assert.equal(formatDoctor(r).split('\n').at(-1), '✗ この構成では動かせません。上の ✗ を直してください');
  } finally {
    o.close();
  }
});

test('ほかのモデルが載っていて同時に載らないときは、外し方を直し方に出す', async () => {
  const o = await fakeOllama({ capacity: 2, pinned: ['qwen3.5:4b'] });
  try {
    const r = await runDoctor({ model: 'm1>m2', baseUrl: o.url, probe });
    assert.equal(r.checks.find((c) => c.key === 'coload')?.fix, 'ollama stop qwen3.5:4b');
  } finally {
    o.close();
  }
});

test('Ollama のモデルを使わない設定では、モデルの確認を省いて、動かせると答える', async () => {
  const r = await runDoctor({ model: 'lexical', baseUrl: await deadUrl(), probe });
  assert.equal(r.ok, true);
  assert.deepEqual(r.checks.map((c) => c.key), ['node', 'chromium', 'memory', 'disk']);
});

// ── 勧める設定は、止まった原因のモデルを外したものにする ──

/** そのモデルに届いた、読み込みと問い合わせの回数 */
const asked = (o: { calls: { path: string; model?: string }[] }, model: string) => o.calls.filter((c) => c.model === model && (c.path === '/v1/systemone' || c.path === '/api/embed')).length;

test('1段目が読み込めないときは、1段目を含む設定を試さない（読み込みの打ち切りを何度も待たない）', async () => {
  const o = await fakeOllama({ hang: ['m1'] });
  try {
    const r = await runDoctor({ model: 'm1>m2', embed: 'emb', baseUrl: o.url, loadTimeoutMs: 300, probe });
    assert.equal(r.ok, false);
    assert.equal(r.recommend, undefined);
    assert.equal(asked(o, 'm1'), 1, '読み込みを試すのは、最初の1回だけ');
    assert.equal(formatDoctor(r).split('\n').at(-1), '✗ この構成では動かせません。上の ✗ を直してください');
  } finally {
    o.close();
  }
});

test('埋め込みだけが読み込めないときは、段はそのままで、埋め込みなしを勧める', async () => {
  const o = await fakeOllama({ hang: ['emb'] });
  try {
    const r = await runDoctor({ model: 'm1>m2', embed: 'emb', baseUrl: o.url, loadTimeoutMs: 300, probe });
    assert.equal(r.ok, false);
    assert.equal(r.recommend, '--embed none');
    assert.equal(asked(o, 'emb'), 1, '埋め込みを含む設定は試さない');
  } finally {
    o.close();
  }
});

test('点検は通ったが1問が返らないモデルがあれば、そのモデルを外した設定を勧める', async () => {
  for (const [slow, recommend] of [['m2', '--model m1'], ['emb', '--embed none'], ['m1', undefined]] as const) {
    const o = await fakeOllama({ hangAfterLoad: [slow] });
    try {
      const r = await runDoctor({ model: 'm1>m2', embed: 'emb', baseUrl: o.url, timeoutMs: 300, probe });
      assert.equal(r.ok, false, slow);
      assert.equal(status(r, `latency:${slow}`), 'fail', slow);
      assert.equal(status(r, 'coload'), 'ok', slow);
      assert.equal(r.recommend, recommend, `${slow} が答えないとき`);
    } finally {
      o.close();
    }
  }
});

// ── Ollama の意思決定モデルを使わない構成（gen:、lexical と埋め込み） ──

test('生成モデル（gen:）の構成でも、Ollama に届かなければ、動かせると答えない', async () => {
  const r = await runDoctor({ model: 'gen:foo', embed: 'emb', baseUrl: await deadUrl(), probe });
  assert.equal(r.ok, false);
  assert.equal(status(r, 'ollama'), 'fail');
});

test('生成モデル（gen:）の構成では、入っているかと埋め込みを確かめ、生成モデルの応答は確かめていないと ⚠ で知らせる', async () => {
  const o = await fakeOllama();
  try {
    const r = await runDoctor({ model: 'gen:foo', embed: 'emb', baseUrl: o.url, probe });
    assert.deepEqual(r.checks.map((c) => [c.key, c.status]), [['node', 'ok'], ['chromium', 'ok'], ['ollama', 'ok'], ['installed', 'ok'], ['latency:emb', 'ok'], ['unchecked', 'warn'], ['memory', 'ok'], ['disk', 'ok']]);
    assert.equal(r.checks.find((c) => c.key === 'installed')!.text, 'モデルが入っている: foo、emb');
    assert.match(r.checks.find((c) => c.key === 'unchecked')!.text, /^gen:foo の読み込みと応答は確かめていない/);
    assert.equal(r.ok, true);
    assert.equal(formatDoctor(r).split('\n').at(-1), '✓ 確かめた範囲では動かせます（⚠ の行は確かめていません）');
  } finally {
    o.close();
  }
});

test('生成モデル（gen:）が入っていなければ、入れ方を出す', async () => {
  const o = await fakeOllama({ installed: ['emb'] });
  try {
    const r = await runDoctor({ model: 'gen:foo', embed: 'emb', baseUrl: o.url, probe });
    assert.equal(r.ok, false);
    assert.equal(r.checks.find((c) => c.key === 'installed')?.fix, 'ollama pull foo');
  } finally {
    o.close();
  }
});

test('字句一致（lexical）と埋め込みの構成では、埋め込みが読み込めなければ ✗ にする', async () => {
  const o = await fakeOllama({ hang: ['emb'] });
  try {
    const r = await runDoctor({ model: 'lexical', embed: 'emb', baseUrl: o.url, loadTimeoutMs: 300, probe });
    assert.equal(r.ok, false);
    assert.equal(status(r, 'latency:emb'), 'fail');
  } finally {
    o.close();
  }
});

test('同じモデルを2回読み込み直しても、知らせには名前を1つだけ書く', async () => {
  const o = await fakeOllama({ evictsOnLoad: { m2: ['m1'], emb: ['m1'] } });
  try {
    const r = await runDoctor({ model: 'm1>m2', embed: 'emb', baseUrl: o.url, probe });
    assert.equal(r.checks.find((x) => x.key === 'coload')?.text, '同時に載る: m1、m2、emb（m1 は一度外れ、読み込み直して載った）');
  } finally {
    o.close();
  }
});
