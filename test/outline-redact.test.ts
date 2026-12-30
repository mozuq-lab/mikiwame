// outline --after（シナリオを途中まで進めた画面の説明）と inspect は、手順で使った環境変数の値を出さず、{{env.NAME}} に戻す。
// docs/scenarios.md は、Claude にシナリオを書かせるときに outline --after を使う流れを勧めているので、値が Claude に渡らないようにする
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { captureOutline } from '../src/capture.ts';
import { formatOutline } from '../src/outline.ts';
import { inspect } from '../src/inspect.ts';
import { DEFAULT_GROUND } from '../src/ground.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseScenarioDocs } from '../src/scenario.ts';

let server: Server;
let base = '';
before(async () => {
  process.env.MIKIWAME_T_APIKEY = 'dummy-api-key-value-987654';
  server = createServer((_, res) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>設定</title><main><h1>設定</h1><label>APIキー <input id="k"></label><p id="echo"></p><button onclick="echo.textContent = \'入力済み: \' + k.value">確かめる</button></main>'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => {
  delete process.env.MIKIWAME_T_APIKEY;
  server.close();
});

test('outline --after の画面の説明（入力欄の値・本文・手順）に、環境変数の値を出さない', async () => {
  const [scenario] = parseScenarioDocs('name: キーを入れる\nurl: /\nsteps:\n  - APIキーに「{{env.MIKIWAME_T_APIKEY}}」と入力\n  - 「確かめる」をクリック\n', 'inline.yaml');
  const out = await captureOutline({ baseUrl: base, after: { scenario }, decider: new LexicalDecider(), agent: { minProbability: 0 }, cookies: {} });
  const json = JSON.stringify(out);
  const text = formatOutline(out);
  for (const [what, s] of [['json', json], ['text', text]] as const) {
    assert.ok(!s.includes('dummy-api-key'), `${what}: ${s.match(/.{40}dummy-api-key.{10}/)?.[0]}`);
  }
  assert.ok(json.includes('{{env.MIKIWAME_T_APIKEY}}'), json);
});

test('inspect の手順の解釈は、環境変数の値ではなく {{env.NAME}} のまま出す', async () => {
  const lines: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void lines.push(a.map(String).join(' '));
  try {
    // 要素を特定しない手順なので、ブラウザもモデルも使わずに終わる
    await inspect(base, '「{{env.MIKIWAME_T_APIKEY}}」と表示されている', { decider: new LexicalDecider(), cookies: {}, ground: DEFAULT_GROUND, headed: false });
  } finally {
    console.log = log;
  }
  const out = lines.join('\n');
  assert.ok(!out.includes('dummy-api-key'), out);
  assert.match(out, /\{\{env\.MIKIWAME_T_APIKEY\}\}/);
});

test('inspect の、モデルに見せる state と候補の行にも、環境変数の値を出さない', async () => {
  const lines: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void lines.push(a.map(String).join(' '));
  try {
    await inspect(base, 'APIキーに「{{env.MIKIWAME_T_APIKEY}}」と入力', { decider: new LexicalDecider(), cookies: {}, ground: DEFAULT_GROUND, headed: false });
  } finally {
    console.log = log;
  }
  const out = lines.join('\n');
  assert.match(out, /--- state ---/);
  assert.ok(!out.includes('dummy-api-key'), out);
});
