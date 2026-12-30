// 途中でやめたときの後始末: やめた run の結果、取り消しの相手、取り消しの知らせ
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { LexicalDecider } from '../src/decider.ts';
import { createMcpServer, serveHttp } from '../src/mcp.ts';
import { runScenarios } from '../src/runner.ts';
import type { RunEvent, RunOptions } from '../src/runner.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { BrowserSession } from '../src/session.ts';
import { openSite } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { projectTmp } from './project-tmp.ts';

const dir = projectTmp('stop-midway-');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let site: Site;
let orders = 0;
before(async () => {
  site = await openSite();
  site.pages['/shop'] = `<h1>店</h1><button onclick="fetch('/order');n.textContent=+n.textContent+1">注文する</button><p id=n>0</p>`;
  site.pages['/order'] = (_q, r) => { orders++; r.end('ok'); };
  site.pages['/slow'] = (_q, r) => void setTimeout(() => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end('<h1>遅い画面</h1>'); }, 6000);
});
after(() => site.close());

/** 答えるまで ms かかるモデル */
class Slow extends LexicalDecider {
  asking = 0;
  ms: number;
  constructor(ms: number) { super(); this.ms = ms; }
  override async decide(r: Parameters<LexicalDecider['decide']>[0]) { this.asking++; await sleep(this.ms); return super.decide(r); }
}

/** 手順を流し、when が true を返した記録のところで、やめる合図を送る */
async function stopped(yaml: string, when: (e: RunEvent) => boolean, opts: Partial<RunOptions> = {}) {
  const stop = new AbortController();
  const events: RunEvent[] = [];
  const t0 = performance.now();
  let at = 0;
  const run = await runScenarios(parseScenarioDocs(yaml, 'scenarios/a.yaml'), {
    baseUrl: site.base, decider: new LexicalDecider(), workers: 1, headed: false, cookies: {}, reportDir: join(dir, `r${Math.random()}`), screenshots: false, trace: false, agent: { minProbability: 0 }, signal: stop.signal, ...opts,
    onEvent: (e) => { events.push(e); if (when(e)) { at = performance.now(); stop.abort(); } },
  } as RunOptions);
  await sleep(300);
  return { run, sc: run.scenarios[0], events, ms: performance.now() - (at || t0) - 300 };
}
const MANY = `name: 注文\nurl: /shop\nsteps:\n${'  - 「注文する」をクリック\n'.repeat(6)}  - 「この文字は出ない」と表示されている\n`;

test('手順の途中でやめたシナリオは、失敗にして、残りを「流していない」にする', async () => {
  const state = join(dir, 'after.state.json');
  let seen = 0;
  const { sc, run } = await stopped(MANY, (e) => e.type === 'step' && ++seen === 3, { saveStorageState: state });
  assert.equal(sc.status, 'failed');
  assert.match(sc.error!, /途中でやめた/);
  assert.equal(sc.steps.length + sc.skipped.length, 7);
  assert.ok(sc.steps.length >= 3, '流した手順は残す');
  assert.equal(run.stats.failed, 1);
  assert.ok(!existsSync(state), '途中のブラウザの状態を残さない');
});

test('モデルの答えを待つ間にやめても、すぐに終わり、流した手順を残し、シナリオの終わりを1回だけ知らせる', async () => {
  const slow = new Slow(8000);
  const yaml = 'name: 注文\nurl: /shop\nsteps:\n  - 「店」と表示されている\n  - 注文のためのものを押す\n  - 「1」と表示されている\n';
  const stop = new AbortController();
  const waiting = (async () => { while (!slow.asking) await sleep(20); await sleep(100); stop.abort(); return performance.now(); })();
  const { sc, events } = await stopped(yaml, () => false, { decider: slow, signal: stop.signal });
  const ms = performance.now() - await waiting;
  assert.ok(ms < 4000, `${ms}ms かかった`);
  assert.equal(sc.status, 'failed');
  assert.match(sc.error!, /途中でやめた/);
  assert.equal(sc.steps[0]?.text, '「店」と表示されている');
  assert.equal(events.filter((e) => e.type === 'scenario-end').length, 1);
});

test('--server で起動していても、止める合図で、そこまでの結果を書いてから終わり、サーバーも止める', async () => {
  const work = join(dir, 'cli');
  mkdirSync(work, { recursive: true });
  const probe = createServer().listen(0, '127.0.0.1');
  await new Promise((r) => probe.once('listening', r));
  const { port } = probe.address() as AddressInfo;
  await new Promise((r) => probe.close(r));
  writeFileSync(join(work, 'srv.mjs'), `import { createServer } from 'node:http';createServer((q,r)=>{r.setHeader('content-type','text/html; charset=utf-8');r.end('<!doctype html><h1>店</h1>')}).listen(${port},'127.0.0.1')`);
  writeFileSync(join(work, 'a.yaml'), 'name: 待つ\nurl: /\nsteps:\n  - 「店」と表示されている\n  - 60秒待つ\n  - 「店」と表示されている\n');
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const child = spawn(process.execPath, [cli, 'run', 'a.yaml', '--model', 'lexical', '--no-cache', '--base-url', `http://127.0.0.1:${port}`, '--server', 'node srv.mjs'], { cwd: work, env: { ...process.env, MIKIWAME_USAGE: 'off' } });
  let out = '';
  child.stdout.on('data', (b) => (out += b));
  child.stderr.on('data', (b) => (out += b));
  const ended = new Promise<number | null>((r) => child.once('exit', (code) => r(code)));
  while (!/シナリオを実行します/.test(out)) await sleep(50);
  await sleep(2500);
  const t0 = performance.now();
  child.kill('SIGTERM');
  // npm や timeout から流すと、同じ合図が続けて2回届く
  await sleep(5);
  child.kill('SIGTERM');
  assert.equal(await ended, 143, out);
  assert.ok(performance.now() - t0 < 8000);
  const [sc] = JSON.parse(readFileSync(join(work, 'reports/latest/results.json'), 'utf8')).scenarios;
  assert.equal(sc.status, 'failed');
  assert.match(sc.error, /途中でやめた/);
  assert.equal(sc.steps[0].text, '「店」と表示されている');
  await assert.rejects(fetch(`http://127.0.0.1:${port}/`), 'サーバーが残っている');
});

test('モデルの読み込みを待つ間でも、止める合図で、サーバーを止めてすぐに終わる', async () => {
  const work = join(dir, 'loading');
  mkdirSync(work, { recursive: true });
  const probe = createServer().listen(0, '127.0.0.1');
  await new Promise((r) => probe.once('listening', r));
  const { port } = probe.address() as AddressInfo;
  await new Promise((r) => probe.close(r));
  // 読み込みに答えない、偽の Ollama
  let asked = 0;
  const ollama = createServer((q, r) => { if (/api\/(ps|tags|version)/.test(q.url!)) return void r.end('{"models":[]}'); asked++; }).listen(0, '127.0.0.1');
  await new Promise((r) => ollama.once('listening', r));
  writeFileSync(join(work, 'srv.mjs'), `import { createServer } from 'node:http';createServer((q,r)=>r.end('ok')).listen(${port},'127.0.0.1')`);
  writeFileSync(join(work, 'a.yaml'), 'name: 待つ\nurl: /\nsteps:\n  - 「店」と表示されている\n');
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/cli.ts', import.meta.url)), 'run', 'a.yaml', '--no-cache', '--base-url', `http://127.0.0.1:${port}`, '--server', 'node srv.mjs'], { cwd: work, env: { ...process.env, MIKIWAME_USAGE: 'off', MIKIWAME_OLLAMA_URL: `http://127.0.0.1:${(ollama.address() as AddressInfo).port}` } });
  let out = '';
  child.stdout.on('data', (b) => (out += b));
  child.stderr.on('data', (b) => (out += b));
  const ended = new Promise<number | null>((r) => child.once('exit', (code) => r(code)));
  while (!asked) await sleep(50);
  const t0 = performance.now();
  child.kill('SIGTERM');
  const code = await Promise.race([ended, sleep(6000).then(() => 'まだ終わらない')]);
  if (code !== 143) child.kill('SIGKILL');
  ollama.closeAllConnections();
  ollama.close();
  assert.equal(code, 143, out);
  assert.ok(performance.now() - t0 < 5000);
  const summary = JSON.parse(readFileSync(join(work, 'reports/latest/summary.json'), 'utf8'));
  assert.equal(summary.ok, false);
  await assert.rejects(fetch(`http://127.0.0.1:${port}/`), 'サーバーが残っている');
});

const textOf = (r: unknown) => (r as { content: { text: string }[] }).content.map((c) => c.text).join('\n');
const newSession = (decider = new LexicalDecider()) => new BrowserSession({ baseUrl: site.base, decider, agent: { minProbability: 0 } });
/** 標準入出力と同じつなぎ方の相手。errors は、相手の側で起きたエラー（知らない番号の返事など） */
async function linked(session: BrowserSession) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer(session).connect(b);
  const client = new Client({ name: 't', version: '0' });
  await client.connect(a);
  const errors: string[] = [];
  client.onerror = (e) => void errors.push(e.message);
  return { client, errors };
}

test('HTTP で、ほかの相手が自分の呼び出しを取り消しても、別の相手の手順は止まらない', async () => {
  orders = 0;
  const session = newSession();
  const http = await serveHttp(session, 0);
  const [a, b] = [new Client({ name: 'A', version: '0' }), new Client({ name: 'B', version: '0' })];
  const errors: string[] = [];
  b.onerror = (e) => void errors.push(e.message);
  try {
    for (const c of [a, b]) await c.connect(new StreamableHTTPClientTransport(new URL(http.url)));
    await a.callTool({ name: 'open_page', arguments: { url: '/shop' } });
    // 呼び出しの番号をそろえる
    await b.callTool({ name: 'look', arguments: {} });
    const running = a.callTool({ name: 'run_steps', arguments: { steps: ['「注文する」をクリック', '2秒待つ', '「注文する」をクリック'] } });
    while (!orders) await sleep(20);
    const stop = new AbortController();
    const look = b.callTool({ name: 'look', arguments: {} }, undefined, { signal: stop.signal });
    look.catch(() => {});
    await sleep(200);
    stop.abort(new Error('B がやめた'));
    await assert.rejects(look);
    assert.match(textOf(await running), /3手順中3手順が通過/);
    assert.equal(orders, 2);
    assert.deepEqual(errors, [], '取り消した呼び出しには、返事を送らない');
  } finally {
    await a.close();
    await b.close();
    await http.close();
    await session.close();
  }
});

test('一緒に取り消した look が、取り消しの知らせを持っていかない', async () => {
  orders = 0;
  const session = newSession();
  const { client, errors } = await linked(session);
  await client.callTool({ name: 'open_page', arguments: { url: '/shop' } });
  const stop = new AbortController();
  const calls = [['run_steps', { steps: ['「注文する」をクリック', '20秒待つ'] }], ['look', {}]].map(([name, args]) => client.callTool({ name: name as string, arguments: args as Record<string, unknown> }, undefined, { signal: stop.signal }).catch(() => 'やめた'));
  while (!orders) await sleep(20);
  await sleep(300);
  stop.abort(new Error('Esc'));
  assert.deepEqual(await Promise.all(calls), ['やめた', 'やめた']);
  assert.match(textOf(await client.callTool({ name: 'look', arguments: {} })), /注意: 前の run_steps は取り消された/);
  assert.deepEqual(errors, [], '取り消した呼び出しには、返事を送らない');
  await client.close();
  await session.close();
});

test('手順を終えて画面の説明を作る間や、画面を開く間に取り消しても、次の呼び出しで知らせる', async () => {
  const session = newSession();
  await session.open('/shop');
  // 手順のあと、画面の説明を作るところで取り消す
  const inner = session as unknown as { screen(): Promise<string> };
  const screen = inner.screen.bind(session);
  const stop = new AbortController();
  inner.screen = async () => { stop.abort(); return screen(); };
  await assert.rejects(session.act(['「注文する」をクリック'], stop.signal), /取り消された/);
  inner.screen = screen;
  assert.match(await session.look(), /前の run_steps は取り消されたので、途中でやめた（1手順は実行し終えている: 「注文する」をクリック）/);
  const opening = new AbortController();
  const t0 = performance.now();
  const open = session.open('/slow', false, undefined, opening.signal);
  setTimeout(() => opening.abort(), 300);
  await assert.rejects(open, /取り消された/);
  assert.ok(performance.now() - t0 < 3500, '開くのを、すぐにやめる');
  assert.match(await session.look(), /前の open_page は取り消された/);
  await session.close();
});

test('モデルが考えている間に取り消したら、すぐに次の呼び出しを受け、押さない', async () => {
  orders = 0;
  const slow = new Slow(5000);
  const session = newSession(slow);
  await session.open('/shop');
  const stop = new AbortController();
  const acting = session.act(['注文のためのボタンをクリック'], stop.signal);
  while (!slow.asking) await sleep(20);
  stop.abort();
  const t0 = performance.now();
  await assert.rejects(acting, /取り消された/);
  assert.match(await session.look(), /前の run_steps は取り消された/);
  assert.ok(performance.now() - t0 < 2500);
  await sleep(300);
  assert.equal(orders, 0);
  await session.close();
});
