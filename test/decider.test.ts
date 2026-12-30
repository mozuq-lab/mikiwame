// 意思決定モデルへの問い合わせの中身を、偽のサーバーで受けて確かめる（Ollama 不要）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CascadeDecider, DEFAULT_LOAD_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, DeciderError, DeciderTimeoutError, DeciderUnreachableError, SystemOneDecider, createDecider, troubleLine } from '../src/decider.ts';
import type { ChoiceAnswer, Decider, DecisionRequest, DecisionResult, NoulAnswer } from '../src/decider.ts';
import { HANG, deadUrl, fakeOllama } from './helpers/fake-ollama.ts';

const ask = (d: SystemOneDecider) => d.decide({ state: '画面', questions: { q: { type: 'noul', instructions: '正しいか' } } });

test('意思決定モデルを、使わない間も30分は読み込んだままにさせる', async () => {
  const o = await fakeOllama();
  try {
    await ask(new SystemOneDecider('strands-decider', { baseUrl: o.url }));
    assert.equal(o.bodies[0].keep_alive, '30m');
  } finally {
    o.close();
  }
});

test('読み込んだままにする時間は環境変数で変えられる', async () => {
  const o = await fakeOllama();
  process.env.MIKIWAME_KEEP_ALIVE = '2h';
  try {
    await ask(new SystemOneDecider('strands-decider', { baseUrl: o.url }));
    assert.equal(o.bodies[0].keep_alive, '2h');
  } finally {
    delete process.env.MIKIWAME_KEEP_ALIVE;
    o.close();
  }
});

test('答えが時間内に返らなければ、つながらないときとは別のエラーにして、doctor を案内する', async () => {
  const o = await fakeOllama({ hang: ['slow'] });
  try {
    await assert.rejects(ask(new SystemOneDecider('slow', { baseUrl: o.url, timeoutMs: 200 })), (e: Error) => {
      assert.ok(e instanceof DeciderTimeoutError, e.message);
      assert.match(e.message, /slow が 0\.2 秒以内に答えません/);
      assert.match(e.message, /mikiwame doctor/);
      return true;
    });
  } finally {
    o.close();
  }
});

test('Ollama につながらなければ、接続のエラーにする', async () => {
  await assert.rejects(ask(new SystemOneDecider('x', { baseUrl: await deadUrl() })), (e: Error) => e instanceof DeciderUnreachableError && /接続できません/.test(e.message));
});

test('HTTP のエラーは、状態コードを持つ', async () => {
  const o = await fakeOllama({ installed: [] });
  try {
    await assert.rejects(ask(new SystemOneDecider('none', { baseUrl: o.url })), (e: Error) => e instanceof DeciderError && e.status === 404);
  } finally {
    o.close();
  }
});

test('打ち切りは、問い合わせ30秒・読み込み120秒が既定で、読み込みには長いほうを使う', async () => {
  assert.equal(DEFAULT_TIMEOUT_MS, 30_000);
  assert.equal(DEFAULT_LOAD_TIMEOUT_MS, 120_000);
  const o = await fakeOllama({ delayMs: 300 });
  try {
    const d = new SystemOneDecider('m', { baseUrl: o.url, timeoutMs: 100, loadTimeoutMs: 2000 });
    await d.warmup();
    await assert.rejects(ask(d), DeciderTimeoutError);
  } finally {
    o.close();
  }
});

// ── 二段構え：2段目が答えないとき ──

const REQ: DecisionRequest = { state: '画面', questions: { target: { type: 'choice', instructions: 'どれか', criteria: { a: 'A', b: 'B' } } } };
/** 1位が a で確率 p の答え（p が 0.85 未満なら、1位と2位の差が 0.7 未満になり、2段目に回る） */
const choice = (p: number): DecisionResult => ({ answers: { target: { type: 'choice', choice: 'a', probabilities: { a: p, b: 1 - p }, confidence: p } }, ms: 5, model: 'first' });
type Stub = Decider & { calls: number };
/** 呼ばれた回数を数えるだけの意思決定モデル */
function stub(name: string, fn: (n: number) => Promise<DecisionResult>): Stub {
  const d: Stub = { name, vision: false, calls: 0, decide: () => fn(++d.calls) };
  return d;
}
const timeout = (): never => {
  throw new DeciderTimeoutError('d3:4b が 30 秒以内に答えません');
};
const pA = (r: DecisionResult) => (r.answers.target as ChoiceAnswer).probabilities.a;
/** 2段目が答えなければ1段目の答えで続ける二段構え（mikiwame run・mcp と同じ指定） */
const goesOn = (first: Decider, second: Decider) => new CascadeDecider(first, second, { continueOnNoAnswer: true });

test('2段目が答えなければ、1段目の答えを返して注意を付ける', async () => {
  const c = goesOn(stub('first', async () => choice(0.6)), stub('d3:4b', async () => timeout()));
  const r = await c.decide(REQ);
  assert.equal(pA(r), 0.6);
  assert.equal(r.model, 'first');
  assert.deepEqual(r.notes, ['2段目のモデル（d3:4b）が答えなかったので、1段目の答えで進めた']);
});

test('2段目が2回続けて答えなければ、以降は呼ばず、知らせるのは1回だけ', async () => {
  const second = stub('d3:4b', async () => timeout());
  const c = goesOn(stub('first', async () => choice(0.6)), second);
  await c.decide(REQ);
  const r2 = await c.decide(REQ);
  const r3 = await c.decide(REQ);
  assert.equal(second.calls, 2);
  assert.deepEqual(r2.notes, ['2段目のモデル（d3:4b）が2回続けて答えなかったので、1段目の答えで進めた。この実行では、以降は2段目を呼ばない']);
  assert.equal(r3.notes, undefined);
  assert.equal(pA(r3), 0.6);
});

test('並列の問い合わせが同時に時間切れになっても、「以降は呼ばない」の知らせは1回だけ', async () => {
  const slow = stub('d3:4b', async () => {
    await new Promise((r) => setTimeout(r, 30));
    return timeout();
  });
  const c = goesOn(stub('first', async () => choice(0.6)), slow);
  const rs = await Promise.all([1, 2, 3, 4].map(() => c.decide(REQ)));
  assert.ok(rs.every((r) => pA(r) === 0.6), 'どの問い合わせも1段目の答えで続く');
  assert.equal(rs.filter((r) => /以降は2段目を呼ばない/.test(r.notes?.[0] ?? '')).length, 1);
});

test('2段目が1回答えれば、続けて失敗した回数は数え直す', async () => {
  const second = stub('d3:4b', async (n) => (n === 2 ? { ...choice(0.95), model: 'd3:4b' } : timeout()));
  const c = goesOn(stub('first', async () => choice(0.6)), second);
  await c.decide(REQ);
  await c.decide(REQ);
  await c.decide(REQ);
  await c.decide(REQ);
  assert.equal(second.calls, 4, '失敗・成功・失敗では止めない。4回目も呼ぶ');
});

test('数え直す（resetHealth）と、止めていた2段目をまた呼ぶ', async () => {
  const second = stub('d3:4b', async () => timeout());
  const c = goesOn(stub('first', async () => choice(0.6)), second);
  await c.decide(REQ);
  await c.decide(REQ);
  await c.decide(REQ);
  c.resetHealth();
  await c.decide(REQ);
  assert.equal(second.calls, 3);
});

test('入力が長すぎるという2段目のエラー（HTTP 400）は、そのまま投げる', async () => {
  const c = goesOn(stub('first', async () => choice(0.6)), stub('d3:4b', async () => {
    throw new DeciderError('d3:4b: HTTP 400 too long', 400);
  }));
  await assert.rejects(c.decide(REQ), /HTTP 400/);
});

test('2段目が HTTP 500 を返したときも、1段目の答えで続ける', async () => {
  const c = goesOn(stub('first', async () => choice(0.6)), stub('d3:4b', async () => {
    throw new DeciderError('d3:4b: HTTP 500 x', 500);
  }));
  assert.equal((await c.decide(REQ)).notes?.length, 1);
});

test('自然文の検証でも、2段目が答えなければ1段目の確率を返して注意を付ける', async () => {
  const first = stub('first', async () => ({ answers: { q0: { type: 'noul' as const, noul: 0.6 } }, ms: 5, model: 'first' }));
  const r = await goesOn(first, stub('d3:4b', async () => timeout())).decide({ state: '画面', questions: { q0: { type: 'noul', instructions: '正しいか' } } });
  assert.equal((r.answers.q0 as NoulAnswer).noul, 0.6);
  assert.equal(r.notes?.length, 1);
});

test('答えなかった2段目を待った時間も、かかった時間に入れる', async () => {
  const slow = stub('d3:4b', async () => {
    await new Promise((r) => setTimeout(r, 40));
    return timeout();
  });
  const r = await goesOn(stub('first', async () => choice(0.6)), slow).decide(REQ);
  assert.ok(r.ms >= 5 + 35, `ms=${r.ms}`);
});

test('二段構えの読み込みは、1つずつ順に行う', async () => {
  const order: string[] = [];
  const w = (name: string): Decider => ({
    ...stub(name, async () => choice(0.9)),
    warmup: async () => {
      order.push(`${name}:start`);
      await new Promise((r) => setTimeout(r, 20));
      order.push(`${name}:end`);
    },
  });
  await new CascadeDecider(w('a'), w('b')).warmup();
  assert.deepEqual(order, ['a:start', 'a:end', 'b:start', 'b:end']);
});

test('二段構えは、使う Ollama のモデルを1段目から順に返す', () => {
  const c = new CascadeDecider(new SystemOneDecider('m1'), new SystemOneDecider('m2'));
  assert.deepEqual(c.stages().map((d) => d.name), ['m1', 'm2']);
  assert.deepEqual(new CascadeDecider(stub('lexical', async () => choice(0.9)), new SystemOneDecider('m2')).stages().map((d) => d.name), ['m2']);
});

test('3段の構成では、答えなかった段を、その番号で書く', async () => {
  const two: Decider = { ...stub('m1→m2', async () => choice(0.6)), stages: () => [new SystemOneDecider('m1'), new SystemOneDecider('m2')] };
  const r = await goesOn(two, stub('m3', async () => timeout())).decide(REQ);
  assert.deepEqual(r.notes, ['3段目のモデル（m3）が答えなかったので、2段目までの答えで進めた']);
});

// ── 答えなかった段を、実行のあとで読む（要約・端末の集計・計測のスクリプトが使う） ──

test('二段構えは、答えなかった段について、答えなかった回数・聞かなかった回数・止めているかを返す', async () => {
  const c = goesOn(stub('first', async () => choice(0.6)), stub('d3:4b', async () => timeout()));
  assert.deepEqual(c.troubles(), [], '何も起きていなければ空');
  await c.decide(REQ);
  assert.deepEqual(c.troubles(), [{ stage: 2, model: 'd3:4b', unanswered: 1, notAsked: 0, off: false }]);
  await c.decide(REQ);
  await c.decide(REQ);
  await c.decide(REQ);
  assert.deepEqual(c.troubles(), [{ stage: 2, model: 'd3:4b', unanswered: 2, notAsked: 2, off: true }]);
  c.resetHealth();
  assert.deepEqual(c.troubles(), [], '数え直したら空に戻る');
});

test('1段目が確信していた問いは、2段目を止めていても「聞かなかった回数」に数えない', async () => {
  let p = 0.6;
  const c = goesOn(stub('first', async () => choice(p)), stub('d3:4b', async () => timeout()));
  await c.decide(REQ);
  await c.decide(REQ);
  p = 0.95;
  await c.decide(REQ);
  assert.equal(c.troubles()[0].notAsked, 0);
});

test('3段の構成では、答えなかった段を、その番号で返す', async () => {
  const two = goesOn(stub('m1', async () => choice(0.6)), stub('m2', async () => ({ ...choice(0.6), model: 'm2' })));
  const three = goesOn(two, stub('m3', async () => timeout()));
  await three.decide(REQ);
  assert.deepEqual(three.troubles(), [{ stage: 3, model: 'm3', unanswered: 1, notAsked: 0, off: false }]);
});

test('答えなかった段の1行は、止めたかどうかで書き分け、どちらも doctor を案内する', () => {
  assert.equal(
    troubleLine({ stage: 2, model: 'd3:4b', unanswered: 2, notAsked: 5, off: true }),
    '2段目のモデル（d3:4b）が2回答えなかったので、途中から呼ぶのをやめた（そのあと、1段目の答えだけで進めた問いが5回）。mikiwame doctor で確かめる',
  );
  assert.equal(
    troubleLine({ stage: 2, model: 'd3:4b', unanswered: 1, notAsked: 0, off: false }),
    '2段目のモデル（d3:4b）が1回答えなかった（その問いは、1段目の答えで進めた）。続くなら mikiwame doctor で確かめる',
  );
  assert.match(troubleLine({ stage: 3, model: 'm3', unanswered: 2, notAsked: 0, off: true }), /^3段目のモデル（m3）が2回答えなかったので、途中から呼ぶのをやめた（そのあと、2段目までの答えだけで進めた問いが0回）/);
});

// ── 続けるのは、頼まれたときだけ（計測のスクリプトは、答えなかった問いをエラーとして数える） ──

test('二段構えは、指定しなければ、2段目が答えないときにエラーにする（1段目だけの答えを、二段構えの結果として返さない）', async () => {
  const c = new CascadeDecider(stub('first', async () => choice(0.6)), stub('d3:4b', async () => timeout()));
  await assert.rejects(c.decide(REQ), DeciderTimeoutError);
  await assert.rejects(c.decide(REQ), DeciderTimeoutError);
  await assert.rejects(c.decide(REQ), DeciderTimeoutError, '何回続いても、呼ぶのをやめない');
  assert.deepEqual(c.troubles(), []);
});

test('createDecider で組んだ二段構えも同じ。continueOnNoAnswer を指定したときだけ、1段目の答えで続ける', async () => {
  // 1段目は 0.6 対 0.4 で迷い、2段目は読み込みには答えるが、問い合わせには答えない
  const o = await fakeOllama({
    answer: (model, body) => {
      if (body.state === 'warmup') return { w: { type: 'noul', noul: 0.9 } };
      if (model === 'm2') return HANG;
      return { target: { type: 'choice', choice: 'a', probabilities: { a: 0.6, b: 0.4 }, confidence: 0.6 } };
    },
  });
  try {
    await assert.rejects(createDecider('m1>m2', { baseUrl: o.url, timeoutMs: 100 }).decide(REQ), DeciderTimeoutError);
    const r = await createDecider('m1>m2', { baseUrl: o.url, timeoutMs: 100, continueOnNoAnswer: true }).decide(REQ);
    assert.equal(pA(r), 0.6);
    assert.deepEqual(r.notes, ['2段目のモデル（m2）が答えなかったので、1段目の答えで進めた']);
  } finally {
    o.close();
  }
});

// ── 打ち切りの時間の値 ──

test('小数のミリ秒になる打ち切り（16.1秒など）や、大きすぎる打ち切りでも、接続できないエラーにしない', async () => {
  const o = await fakeOllama();
  try {
    // 16.1 * 1000 は 16100.000000000002。AbortSignal.timeout は、整数でない値と 2^32 以上の値で例外を投げる
    const d = new SystemOneDecider('m', { baseUrl: o.url, timeoutMs: 16.1 * 1000, loadTimeoutMs: 9999999 * 1000 });
    await d.warmup();
    assert.equal((await ask(d)).model, 'm');
  } finally {
    o.close();
  }
});

test('setTimeout の上限（約24.8日）を超える打ち切りは、上限に丸める（すぐに時間切れにしない）', async () => {
  // 2^31 ミリ秒以上を渡すと、Node は打ち切りを1ミリ秒にする
  const o = await fakeOllama({ delayMs: 50 });
  try {
    const d = new SystemOneDecider('m', { baseUrl: o.url, timeoutMs: 3_000_000 * 1000, loadTimeoutMs: 3_000_000 * 1000 });
    await d.warmup();
    assert.equal((await ask(d)).model, 'm');
  } finally {
    o.close();
  }
});

test('生成型のモデルも、答えなければ時間切れにする（いつまでも待たない）', async () => {
  const server = createServer(() => {}).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const d = createDecider('gen:slow', { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, timeoutMs: 200, loadTimeoutMs: 300 });
  const t0 = performance.now();
  await assert.rejects(d.decide({ state: 's', questions: { q: { type: 'noul', instructions: 'i' } } }), DeciderTimeoutError);
  assert.ok(performance.now() - t0 < 5000);
  server.closeAllConnections();
  server.close();
});

test('生成型のモデルの答えが、空・壊れた JSON・選択肢にない・形が違うときは、先頭の選択肢や「いいえ」とみなさず、エラーにする', async () => {
  let content = '';
  const server = createServer((_req, res) => void res.end(JSON.stringify({ message: { content } }))).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const d = createDecider('gen:m', { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  const answer = async (q: DecisionRequest['questions'][string], reply: string) => {
    content = reply;
    return (await d.decide({ state: 's', questions: { q } })).answers.q;
  };
  const choice = { type: 'choice' as const, instructions: 'i', criteria: { e1: '退会する', e2: '保存', none: 'ない' } };
  const noul = { type: 'noul' as const, instructions: 'i' };
  const score = { type: 'score' as const, instructions: 'i', criteria: ['低い', '高い'] };
  try {
    for (const [q, replies] of [
      [choice, ['', '{"answer":', '{"answer":"e9"}', '{"answer":null}', '[]', 'null']],
      [noul, ['', '{"answer":"たぶん"}', '{}']],
      [score, ['', '{"answer":"高い"}', '{"answer":5}', '{"answer":-1}', '{"answer":0.5}']],
    ] as const) {
      for (const reply of replies) await assert.rejects(answer(q, reply), (e) => e instanceof DeciderError && /モデル gen:m の答えを読めない/.test(e.message), `${q.type} ${reply}`);
    }
    assert.equal((await answer(choice, '{"answer":"e2"}') as ChoiceAnswer).choice, 'e2');
    assert.equal((await answer(noul, '{"answer":false}') as NoulAnswer).noul, 0);
    assert.equal((await answer(noul, '{"answer":true}') as NoulAnswer).noul, 1);
    assert.deepEqual(await answer(score, '{"answer":0}'), { type: 'score', score: 0, probabilities: { 0: 1 }, confidence: 1 });
  } finally {
    server.close();
  }
});

test('答えの一部が欠けた返事は、内部のエラーにせず、モデルの答えを読めないと伝える', async () => {
  let answers: unknown;
  const server = createServer((_req, res) => void res.end(JSON.stringify({ answers }))).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const d = new SystemOneDecider('m', { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  const questions: DecisionRequest['questions'] = { q: { type: 'choice', instructions: 'i', criteria: { a: 'A', b: 'B' } }, n: { type: 'noul', instructions: 'i' }, s: { type: 'score', instructions: 'i', criteria: ['低い', '高い'] } };
  const good = { q: { type: 'choice', choice: 'a', probabilities: { a: 0.9, b: 0.1 }, confidence: 0.9 }, n: { type: 'noul', noul: 0.5 }, s: { type: 'score', score: 1, probabilities: { 1: 1 }, confidence: 1 } };
  try {
    for (const bad of [{}, { ...good, q: undefined }, { ...good, q: null }, { ...good, q: { choice: 'a' } }, { ...good, q: { choice: 'z', probabilities: { a: 1 } } }, { ...good, n: {} }, { ...good, n: { noul: null } }, { ...good, s: { score: '1' } }]) {
      answers = bad;
      await assert.rejects(d.decide({ state: 's', questions }), (e) => e instanceof DeciderError && /モデル m の答えを読めない/.test(e.message), JSON.stringify(bad));
    }
    answers = good;
    assert.deepEqual((await d.decide({ state: 's', questions })).answers, good);
  } finally {
    server.close();
  }
});

test('生成型のモデルが、答えの代わりに失敗の知らせを返したら、その文を添えて止める', async () => {
  let body: unknown;
  const server = createServer((_req, res) => void res.end(JSON.stringify(body))).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const d = createDecider('gen:m', { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  try {
    for (const [reply, why] of [[{ error: 'model requires more memory' }, /モデル gen:m .*model requires more memory/], [{}, /モデル gen:m の答えを読めない/], [null, /モデル gen:m の答えを読めない/]] as const) {
      body = reply;
      await assert.rejects(d.decide({ state: 's', questions: { q: { type: 'noul', instructions: 'i' } } }), (e) => e instanceof DeciderError && why.test(e.message), JSON.stringify(reply));
    }
  } finally {
    server.close();
  }
});

test('モデルの返事が、JSON でない・失敗の知らせ・答えのないものなら、どちらの型のモデルでも、内部のエラーにせず、返事を添えて止める', async () => {
  let body = '';
  const server = createServer((_req, res) => void res.end(body)).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    for (const model of ['gen:m', 'd3:4b']) {
      const d = createDecider(model, { baseUrl });
      for (const [reply, why] of [['', /読めない/], ['<html>502 Bad Gateway</html>', /読めない.*502 Bad Gateway/], ['{"error":{"message":"out of memory"}}', /失敗を返した（out of memory）/], ['{"error":"busy"}', /失敗を返した（busy）/], ['{}', /読めない/], ['null', /読めない/]] as const) {
        body = reply;
        await assert.rejects(d.decide({ state: 's', questions: { q: { type: 'noul', instructions: 'i' } } }), (e) => e instanceof DeciderError && e.message.includes(model) && why.test(e.message), `${model} ${reply}`);
      }
    }
  } finally {
    server.close();
  }
});
