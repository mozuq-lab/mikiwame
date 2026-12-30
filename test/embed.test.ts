// 埋め込みによる絞り込み（Ollama 不要。埋め込みは決まった値を返す偽物を使う）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DEFAULT_EMBED_LOAD_TIMEOUT_MS, DEFAULT_EMBED_TIMEOUT_MS, EmbedError, OllamaEmbedder, cosine, embedText, semanticBoost } from '../src/embed.ts';
import type { Embedder } from '../src/embed.ts';
import { DEFAULT_GROUND, semanticExtra } from '../src/ground.ts';
import { pruneCandidates } from '../src/prune.ts';
import type { Candidate } from '../src/snapshot.ts';
import { parseStep } from '../src/steps.ts';
import { fakeOllama } from './helpers/fake-ollama.ts';

let n = 0;
const C = (p: Partial<Candidate>): Candidate => ({
  id: `e${++n}`, role: 'button', name: '', tag: 'button', context: '', section: '', region: 'メイン', states: [],
  inModal: false, blocked: false, order: n, ...p,
});

/** 説明に特定の語を含む要素だけを「近い」とみなす偽の埋め込み */
function fakeEmbedder(word: string, calls = { n: 0 }): Embedder {
  const v = (hit: boolean) => Float32Array.from(hit ? [1, 0] : [0, 1]);
  return {
    model: 'fake',
    query: async () => {
      calls.n++;
      return v(true);
    },
    documents: async (texts) => texts.map((t) => v(t.includes(word))),
  };
}

test('コサイン類似度と、ページ内の偏差への変換', () => {
  assert.equal(cosine(Float32Array.from([1, 0]), Float32Array.from([1, 0])), 1);
  const boost = semanticBoost(new Map([['a', 0.9], ['b', 0.5], ['c', 0.1]]), 1);
  assert.ok(boost.get('a')! > 1 && boost.get('c')! < -1);
  assert.ok(Math.abs(boost.get('b')!) < 1e-9);
});

test('埋め込みに使う説明には、名前・開発者の付けた名前・周辺の文字が入る', () => {
  const t = embedText(C({ role: 'link', name: 'Add to cart', hints: ['add-to-cart'], context: 'Rs. 500 Blue Top', href: '/view_cart' }));
  assert.match(t, /^link: Add to cart \| add-to-cart \| Rs\. 500 Blue Top \| \/view_cart$/);
});

test('字句が一致しない英語の画面でも、意味の近さで正解が上位に残る', async () => {
  // 「カートに入れる」は英語の Add to cart と字句が重ならない。日本語の名前の要素を大量に並べて押し出させる
  const noise = Array.from({ length: 30 }, (_, i) => C({ name: `カートの説明 ${i}`, context: 'カート 入れる' }));
  const target = C({ name: 'Add to cart', context: 'Blue Top' });
  const cands = [...noise, target];
  const step = parseStep('青いトップスをカートに入れる');
  assert.ok(!pruneCandidates(step, cands, 18).includes(target), '字句だけでは落ちる前提');
  const { extra } = await semanticExtra(step, cands, { ...DEFAULT_GROUND, embedder: fakeEmbedder('Add to cart') });
  assert.ok(extra);
  assert.ok(pruneCandidates(step, cands, 18, extra).includes(target));
});

test('候補が少なく絞り込まない画面では埋め込みモデルを呼ばない', async () => {
  const calls = { n: 0 };
  const cands = [C({ name: 'ログイン' }), C({ name: '会員登録' })];
  const r = await semanticExtra(parseStep('ログインする'), cands, { ...DEFAULT_GROUND, embedder: fakeEmbedder('x', calls) });
  assert.equal(r.extra, undefined);
  assert.equal(calls.n, 0);
});

test('埋め込みモデルが使えなくても、警告を1回だけ出して字句の一致で続ける', async () => {
  const broken: Embedder = {
    model: 'missing-model',
    query: async () => {
      throw new Error('埋め込みモデル missing-model: HTTP 404');
    },
    documents: async () => [],
  };
  const cands = Array.from({ length: 30 }, (_, i) => C({ name: `ボタン${i}` }));
  const warnings: string[] = [];
  const orig = console.warn;
  console.warn = (m: string) => warnings.push(m);
  try {
    for (let i = 0; i < 3; i++) {
      const r = await semanticExtra(parseStep('ボタン3を押す'), cands, { ...DEFAULT_GROUND, embedder: broken });
      assert.equal(r.extra, undefined);
    }
  } finally {
    console.warn = orig;
  }
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /missing-model/);
});

test('埋め込みモデルは、1回失敗したら次の読み込みまで呼ばない', async () => {
  const o = await fakeOllama({ broken: ['emb'] });
  try {
    const e = new OllamaEmbedder('emb', { baseUrl: o.url });
    await assert.rejects(e.query('a'), EmbedError);
    await assert.rejects(e.query('b'), EmbedError);
    assert.equal(o.calls.filter((c) => c.path === '/api/embed').length, 1, '2回目は Ollama を呼ばない');
    o.set({ broken: [] });
    await e.warmup();
    assert.equal((await e.query('b')).length, 2);
  } finally {
    o.close();
  }
});

test('埋め込みの打ち切りは15秒・読み込み60秒が既定で、時間切れは種類で分かる', async () => {
  assert.equal(DEFAULT_EMBED_TIMEOUT_MS, 15_000);
  assert.equal(DEFAULT_EMBED_LOAD_TIMEOUT_MS, 60_000);
  const o = await fakeOllama({ hang: ['emb'] });
  try {
    // まだ答えていない間の1回は、読み込みの時間（loadTimeoutMs）で切る
    await assert.rejects(new OllamaEmbedder('emb', { baseUrl: o.url, timeoutMs: 200, loadTimeoutMs: 200 }).query('a'), (e: Error) => e instanceof EmbedError && e.reason === 'timeout');
  } finally {
    o.close();
  }
});

test('まだ1回も答えていない埋め込みは、最初の1回を読み込みの時間まで待ち、そのあとは短い時間で切る', async () => {
  // 計測のスクリプトや inspect は、始める前の点検（読み込み）を通らずに、いきなり問い合わせる
  const o = await fakeOllama({ delayMs: 300 });
  try {
    const e = new OllamaEmbedder('emb', { baseUrl: o.url, timeoutMs: 100, loadTimeoutMs: 3000 });
    assert.equal((await e.query('a')).length, 2, '最初の1回は、モデルの読み込みを含むので長く待つ');
    await assert.rejects(e.query('b'), (err: Error) => err instanceof EmbedError && err.reason === 'timeout');
  } finally {
    o.close();
  }
});

test('読み込み（warmup）を済ませた埋め込みは、最初の問い合わせから短い時間で切る', async () => {
  const o = await fakeOllama();
  try {
    const e = new OllamaEmbedder('emb', { baseUrl: o.url, timeoutMs: 100, loadTimeoutMs: 3000 });
    await e.warmup();
    o.set({ delayMs: 300 });
    await assert.rejects(e.query('a'), (err: Error) => err instanceof EmbedError && err.reason === 'timeout');
  } finally {
    o.close();
  }
});

test('小数のミリ秒になる打ち切りや、大きすぎる打ち切りでも、埋め込みを呼べる', async () => {
  const o = await fakeOllama({ delayMs: 50 });
  try {
    const e = new OllamaEmbedder('emb', { baseUrl: o.url, timeoutMs: (16.1 * 1000) / 2, loadTimeoutMs: (9999999 * 1000) / 2 });
    await e.warmup();
    assert.equal((await e.query('a')).length, 2);
    const big = new OllamaEmbedder('emb', { baseUrl: o.url, timeoutMs: 3_000_000 * 1000, loadTimeoutMs: 3_000_000 * 1000 });
    assert.equal((await big.query('b')).length, 2);
  } finally {
    o.close();
  }
});

test('覚えておく数の上限を超えても、同じ呼び出しで返すものは欠けない', async (t) => {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => res.end(JSON.stringify({ embeddings: (JSON.parse(body).input as string[]).map((s) => [s.length, 1]) })));
  }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((r) => server.once('listening', r));
  const e = new OllamaEmbedder('embed', { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, cacheSize: 3 });
  const texts = ['あ', 'いい', 'ううう', 'ええええ', 'おおおおお'];
  await e.documents(texts.slice(0, 3));
  // 覚えているもの（3つ）と、新しいもの（2つ）を一緒に頼む。問い合わせの文も同時に走る
  const [q, docs] = await Promise.all([e.query('問い'), e.documents(texts)]);
  assert.ok(q);
  assert.equal(docs.filter(Boolean).length, 5);
});
