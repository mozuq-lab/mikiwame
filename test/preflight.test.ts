// 始める前の点検：使うモデルが同時に載らない構成を、ブラウザを開く前に止める（偽の Ollama を使う）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDecider } from '../src/decider.ts';
import type { DecisionRequest } from '../src/decider.ts';
import { createEmbedder } from '../src/embed.ts';
import { PreflightError, preflight, sameModel } from '../src/preflight.ts';
import { deadUrl, fakeOllama } from './helpers/fake-ollama.ts';
import type { FakeOllama } from './helpers/fake-ollama.ts';

const two = (o: FakeOllama, extra: { timeoutMs?: number; loadTimeoutMs?: number; continueOnNoAnswer?: boolean } = {}) => createDecider('m1>m2', { baseUrl: o.url, ...extra });
const emb = (o: FakeOllama) => createEmbedder('emb', { baseUrl: o.url });

/** 点検が止まり、その文が3〜5行であることを確かめてから、中身を確かめる */
const stops = (p: Promise<unknown>, check: (e: PreflightError, lines: string[]) => void) =>
  assert.rejects(p, (e: Error) => {
    assert.ok(e instanceof PreflightError, e.message);
    const lines = e.message.split('\n');
    assert.ok(lines.length >= 3 && lines.length <= 5, e.message);
    check(e, lines);
    return true;
  });

test('全部のモデルが同時に載っていれば通り、1つずつ順に読み込む', async () => {
  const o = await fakeOllama();
  try {
    const r = await preflight(two(o), { embedder: emb(o) });
    assert.equal(r.skipped, false);
    assert.deepEqual(r.models.map((m) => [m.name, m.kind]), [['m1', 'decider'], ['m2', 'decider'], ['emb', 'embedder']]);
    assert.deepEqual(o.loaded, ['m1', 'm2', 'emb']);
    assert.deepEqual(r.reloaded, []);
    assert.deepEqual(o.calls.filter((c) => c.path === '/v1/systemone').map((c) => c.model), ['m1', 'm2']);
  } finally {
    o.close();
  }
});

test('あとのモデルを読み込むときに一度外れても、読み込み直して全部が載れば通す', async () => {
  // 実機（メモリ16GB）で起きた。大きいモデルを読み込むときに小さいモデルが外れるが、読み込み直すと3つとも載ったままになる
  const o = await fakeOllama({ evictsOnLoad: { m2: ['m1'] } });
  try {
    const r = await preflight(two(o), { embedder: emb(o) });
    assert.deepEqual([...o.loaded].sort(), ['emb', 'm1', 'm2']);
    assert.deepEqual(r.reloaded, ['m1']);
    assert.deepEqual(r.models.map((m) => m.name), ['m1', 'm2', 'emb']);
  } finally {
    o.close();
  }
});

test('読み込み直すと別のモデルが外れるなら、止める（読み込み直すのは1回だけ）', async () => {
  const o = await fakeOllama({ capacity: 1 });
  try {
    await stops(preflight(two(o)), (e, lines) => {
      assert.equal(e.reason, 'not-coloaded');
      assert.match(lines[0], /m2 を読み込むと m1 が外れます/);
    });
    // m1 → m2（m1 が外れる）→ m1 を読み込み直す（m2 が外れる）で、やめる
    assert.deepEqual(o.calls.filter((c) => c.path === '/v1/systemone').map((c) => c.model), ['m1', 'm2', 'm1']);
  } finally {
    o.close();
  }
});

test('あとのモデルを読み込むと前のモデルが外れるなら、名前を出して止まる', async () => {
  const o = await fakeOllama({ capacity: 1 });
  try {
    await stops(preflight(two(o)), (e, lines) => {
      assert.equal(e.reason, 'not-coloaded');
      assert.match(lines[0], /^✗ モデルを同時に載せられません：m2 を読み込むと m1 が外れます（メモリ\d+GB/);
      assert.ok(lines.includes('  1段だけで動かす: --model m1'));
      assert.equal(lines.at(-1), '  詳しく調べる: mikiwame doctor');
    });
  } finally {
    o.close();
  }
});

test('埋め込みモデルで外れるなら、埋め込みを使わない設定を案内する', async () => {
  const o = await fakeOllama({ capacity: 2 });
  try {
    await stops(preflight(two(o), { embedder: emb(o) }), (_e, lines) => {
      assert.match(lines[0], /emb を読み込むと m1 が外れます/);
      assert.ok(lines.includes('  埋め込みを使わない: --embed none'));
    });
  } finally {
    o.close();
  }
});

test('ほかのモデルが載っていて外れるなら、外し方も出す', async () => {
  const o = await fakeOllama({ capacity: 2, pinned: ['qwen3.5:4b'] });
  try {
    await stops(preflight(two(o)), (_e, lines) => assert.ok(lines.includes('  ほかのモデルが載っています: ollama stop qwen3.5:4b'), lines.join('\n')));
  } finally {
    o.close();
  }
});

test('モデルが入っていなければ、入れ方を出して止まる', async () => {
  const o = await fakeOllama({ installed: ['m1'] });
  try {
    await stops(preflight(two(o)), (e, lines) => {
      assert.equal(e.reason, 'not-installed');
      assert.equal(e.model, 'm2');
      assert.equal(lines[0], '✗ モデル m2 が Ollama に入っていません');
      assert.ok(lines.includes('  入れる: ollama pull m2'));
      assert.ok(lines.includes('  1段だけで動かす: --model m1'));
    });
  } finally {
    o.close();
  }
});

test('1段だけの構成で、モデルが入っていないときも、3行で直し方を出す', async () => {
  const o = await fakeOllama({ installed: [] });
  try {
    await stops(preflight(createDecider('m1', { baseUrl: o.url })), (_e, lines) => {
      assert.deepEqual(lines, ['✗ モデル m1 が Ollama に入っていません', '  入れる: ollama pull m1', '  入っているモデルを見る: ollama list']);
    });
  } finally {
    o.close();
  }
});

test('埋め込みモデルが入っていなければ、入れ方と、埋め込みを使わない設定を出す', async () => {
  const o = await fakeOllama({ installed: ['m1', 'm2'] });
  try {
    await stops(preflight(two(o), { embedder: emb(o) }), (e, lines) => {
      assert.equal(e.reason, 'not-installed');
      assert.equal(e.model, 'emb');
      assert.ok(lines.includes('  入れる: ollama pull emb'));
      assert.ok(lines.includes('  埋め込みを使わない: --embed none'));
      assert.ok(!lines.some((l) => l.includes('1段だけで動かす')), '埋め込みの問題なので、段を減らす案内は出さない');
    });
  } finally {
    o.close();
  }
});

test('読み込みが返らなければ、時間切れで止まる（5秒以内）', async () => {
  const o = await fakeOllama({ hang: ['m2'] });
  const t0 = Date.now();
  try {
    await stops(preflight(two(o, { loadTimeoutMs: 300 })), (e, lines) => {
      assert.equal(e.reason, 'load-timeout');
      assert.match(lines[0], /^✗ モデル m2 の読み込みが 0\.3 秒で終わりません（メモリ\d+GB/);
      assert.ok(lines.includes('  1段だけで動かす: --model m1'));
      // 遅いディスクにモデルを置いていると、メモリが足りていても終わらない。待つ時間の延ばし方も出す
      assert.ok(lines.includes('  メモリが足りないか、モデルを置いたディスクが遅い可能性があります。ほかのアプリを閉じるか、待つ時間を延ばしてください: --load-timeout 1'), lines.join('\n'));
    });
    assert.ok(Date.now() - t0 < 5000);
  } finally {
    o.close();
  }
});

test('1段目の読み込みが返らないときは、同じモデルの1段だけの設定を勧めない', async () => {
  const o = await fakeOllama({ hang: ['m1'] });
  try {
    await stops(preflight(two(o, { loadTimeoutMs: 300 })), (e, lines) => {
      assert.equal(e.model, 'm1');
      assert.ok(!lines.some((l) => l.includes('1段だけで動かす')));
    });
  } finally {
    o.close();
  }
});

test('読み込みでエラーが返れば、その内容を出して止まる', async () => {
  const o = await fakeOllama({ broken: ['m2'] });
  try {
    await stops(preflight(two(o)), (e, lines) => {
      assert.equal(e.reason, 'load-failed');
      assert.match(lines[0], /^✗ モデル m2 を読み込めません: m2: HTTP 500/);
      assert.equal(lines.at(-1), '  詳しく調べる: mikiwame doctor');
    });
  } finally {
    o.close();
  }
});

test('Ollama に届かなければ、起動のしかたを出して止まる', async () => {
  const url = await deadUrl();
  await stops(preflight(createDecider('m1>m2', { baseUrl: url })), (e, lines) => {
    assert.equal(e.reason, 'unreachable');
    assert.equal(lines[0], `✗ Ollama に接続できません（${url}）`);
    assert.ok(lines.includes('  起動する: ollama serve'));
  });
});

test('Ollama のモデルを使わない設定では、何も確かめない', async () => {
  const o = await fakeOllama();
  try {
    assert.equal((await preflight(createDecider('lexical'), { embedder: emb(o) })).skipped, true);
    assert.equal(o.calls.length, 0);
  } finally {
    o.close();
  }
});

test('載っているモデルの一覧を返さない相手（LM Studio など）では、モデルが答えれば通す', async () => {
  const o = await fakeOllama({ noPs: true, capacity: 1 });
  try {
    assert.equal((await preflight(two(o))).skipped, false);
  } finally {
    o.close();
  }
});

test('一覧に別の名前で載るモデルは、外れたとみなさない', async () => {
  const o = await fakeOllama({ listAs: { m1: 'registry.example/team/m1:q4' } });
  try {
    assert.equal((await preflight(two(o), { embedder: emb(o) })).skipped, false);
  } finally {
    o.close();
  }
});

test('モデルの名前は、「:latest」の有無を無視して照合する', () => {
  assert.ok(sameModel('strands-decider', 'strands-decider:latest'));
  assert.ok(sameModel('d3:4b', 'd3:4b'));
  assert.ok(!sameModel('d3:4b', 'd3:2b'));
  assert.ok(!sameModel('d3', 'd3:4b'));
});

test('点検が通ると、止めていた2段目をまた呼ぶ', async () => {
  const REQ: DecisionRequest = { state: '画面', questions: { target: { type: 'choice', instructions: 'どれか', criteria: { a: 'A', b: 'B' } } } };
  const o = await fakeOllama({ hang: ['m2'], answer: (_m, body) => (body.state === 'warmup' ? { w: { type: 'noul', noul: 0.9 } } : { target: { type: 'choice', choice: 'a', probabilities: { a: 0.6, b: 0.4 }, confidence: 0.6 } }) });
  const asked = () => o.calls.filter((c) => c.model === 'm2' && c.path === '/v1/systemone').length;
  try {
    // mikiwame run・mcp と同じく、2段目が答えなければ1段目の答えで続ける指定
    const d = two(o, { timeoutMs: 100, continueOnNoAnswer: true });
    await d.decide(REQ);
    await d.decide(REQ);
    await d.decide(REQ);
    assert.equal(asked(), 2, '2回続けて答えなかったので、3回目は呼ばない');
    o.set({ hang: [] });
    await preflight(d);
    await d.decide(REQ);
    assert.equal(asked(), 4, '読み込みの1回と、そのあとの問い合わせの1回');
  } finally {
    o.close();
  }
});

test('点検にかかる時間は、モデルが載っていれば1秒未満', async () => {
  const o = await fakeOllama();
  try {
    await preflight(two(o), { embedder: emb(o) });
    const r = await preflight(two(o), { embedder: emb(o) });
    assert.ok(r.ms < 1000, `ms=${r.ms}`);
  } finally {
    o.close();
  }
});
