// 開けなかった画面・閉じたブラウザ・読めない状態のファイルのあとも、セッションを続けられること。
// 開けなかった画面を記録に残さないこと、保存したシナリオが同じ画面から始まること
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser, Page } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { LexicalDecider } from '../src/decider.ts';
import { createMcpServer } from '../src/mcp.ts';
import { loadScenarios } from '../src/scenario.ts';
import { BrowserSession } from '../src/session.ts';
import type { SessionOptions } from '../src/session.ts';
import { projectTmp } from './project-tmp.ts';

const servers: Server[] = [];
const serve = async (body: (path: string, cookie: string) => string | { location: string }): Promise<string> => {
  const s = createServer((req, res) => {
    // いつまでも応答しない画面
    if (req.url === '/hang') return;
    const out = body((req.url ?? '').split('?')[0], req.headers.cookie ?? '');
    if (typeof out !== 'string') return res.writeHead(302, { Location: out.location }).end();
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="ja"><title>家</title>${out}`);
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  servers.push(s);
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`;
};
let home = '';
let other = '';
/** 応答しないサイト（閉じたポート） */
let dead = '';
let dir = '';
before(async () => {
  dir = projectTmp('mikiwame-recover-');
  other = await serve(() => '<h1>外のサイト</h1>');
  dead = await serve(() => '');
  const closed = servers.pop()!;
  await new Promise<void>((r) => closed.close(() => r()));
  home = await serve((path, cookie) => {
    if (path === '/go') return { location: `${other}/` };
    // 開いたあとで、自分で外のサイトへ移る画面
    if (path === '/leave') return `<meta http-equiv="refresh" content="0;url=${other}/"><h1>移ります</h1>`;
    return `<h1>家の画面</h1><p id="place"></p><p>${cookie.includes('sid=dummy') ? 'ログイン中' : 'ログインしていない'}</p><button onclick="this.after('押した')">押す</button>
<script>const show = () => { place.textContent = '場所 ' + location.hash; }; addEventListener('hashchange', show); show()</script>`;
  });
});
after(() => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
});

const session = (opts: Partial<SessionOptions> = {}) => new BrowserSession({ baseUrl: home, decider: new LexicalDecider(), agent: { minProbability: 0 }, ...opts });
/** セッションの中のもの（ブラウザが落ちた、タブが閉じた、を起こすため） */
const inner = (s: BrowserSession) => s as unknown as { browser: Browser; agent: { page: Page; run: (...a: unknown[]) => Promise<unknown> } };

test('画面の中の場所（#/settings など）も、記録と保存するシナリオに残す', async () => {
  const s = session();
  const file = join(dir, 'hash.yaml');
  try {
    await s.open('/#/settings');
    await s.act(['「場所 #/settings」と表示されている']);
    await s.open('/#/list');
    await s.act(['「場所 #/list」と表示されている']);
    s.save('場所', file);
    const [sc] = loadScenarios([file]);
    assert.equal(sc.url, '/#/settings');
    assert.equal(sc.steps[1].template, '/#/list を開く');
    assert.match(await s.runScenario(file), /^✓ /);
  } finally {
    await s.close();
  }
});

test('最初の画面が開けなかったら、次の open_page で始め直す。開けなかった画面から始まるシナリオにせず、頼んだ状態のファイルは引き継ぐ', async () => {
  const state = join(dir, 'login.state.json');
  writeFileSync(state, JSON.stringify({ cookies: [{ name: 'sid', value: 'dummy', domain: '127.0.0.1', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }], origins: [] }));
  const s = session();
  const file = join(dir, 'first.yaml');
  try {
    await assert.rejects(s.open(`${dead}/`, false, state), /ERR_CONNECTION_REFUSED/);
    // 開けていないあいだは、手順を動かさない（開けなかった画面から始まる記録を作らない）
    await assert.rejects(s.act(['「押す」をクリック']), /まだ画面を開いていません/);
    assert.match(await s.open('/'), /ログイン中/);
    await s.act(['「押す」をクリック']);
    s.save('押す', file);
    assert.equal(loadScenarios([file])[0].url, '/');
  } finally {
    await s.close();
  }
});

test('開けなかった画面と、許可していないサイトへ転送した画面は、手順として記録しない。すぐ開き直せる', async () => {
  const s = session({ agent: { minProbability: 0, allowOrigins: [home, dead] } });
  const file = join(dir, 'refused.yaml');
  try {
    await s.open('/');
    await assert.rejects(s.open('/go'), /許可していないサイト/);
    await assert.rejects(s.open(`${dead}/`), /ERR_CONNECTION_REFUSED/);
    await s.open('/#/list');
    await s.act(['「押す」をクリック']);
    s.save('押す', file);
    assert.deepEqual(loadScenarios([file])[0].steps.map((x) => x.template), ['/#/list を開く', '「押す」をクリック']);
  } finally {
    await s.close();
  }
});

test('応答しない画面を開こうとしたあとも、もとの画面を look で読める', { timeout: 30_000 }, async () => {
  const s = session({ agent: { minProbability: 0, navTimeout: 400, pageTimeout: 1500 } });
  try {
    await s.open('/');
    await assert.rejects(s.open('/hang'), /400ms/);
    assert.match(await s.look(), /家の画面/);
  } finally {
    await s.close();
  }
});

test('まだないフォルダの中にも、シナリオを保存できる', async () => {
  const s = session();
  try {
    await s.open('/');
    await s.act(['「押す」をクリック']);
    const file = join(dir, 'scenarios', 'まだない', 'a.yaml');
    s.save('押す', file);
    assert.match(readFileSync(file, 'utf8'), /「押す」をクリック/);
  } finally {
    await s.close();
  }
});

test('手順の実行中に save_scenario を呼んでも、実行が終わるのを待って、通った手順をすべて保存する', async () => {
  const s = session();
  const client = new Client({ name: 'test', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const file = join(dir, 'queued.yaml');
  try {
    await createMcpServer(s).connect(a);
    await client.connect(b);
    await s.open('/');
    const running = client.callTool({ name: 'run_steps', arguments: { steps: ['「押す」をクリック', '「押した」と表示されている', '「家の画面」と表示されている'] } });
    const saved = await client.callTool({ name: 'save_scenario', arguments: { name: '押す', file } }) as { content: { text: string }[]; isError?: boolean };
    await running;
    assert.ok(!saved.isError, saved.content[0].text);
    assert.equal(loadScenarios([file])[0].steps.length, 3);
  } finally {
    await client.close();
    await s.close();
  }
});

test('開いた画面が、許可していないサイトへ自分で移ろうとして止められたら、空の画面を返さずに、開けていないと知らせる', async () => {
  const s = session({ agent: { minProbability: 0, allowOrigins: [home] } });
  try {
    await s.open('/');
    // 移る前に読み終えることもあるので、開いたあと、止めた移動の代わりの画面（ブラウザの失敗の画面）が出るまで待ってから読む
    const { page } = inner(s).agent;
    const failed = new Promise<void>((r) => page.on('framenavigated', (f) => f.url().startsWith('chrome-error:') && r()));
    await s.open('/leave').catch(() => undefined);
    await failed;
    await assert.rejects(s.look(), /画面が開けていない.*open_page で開き直す/);
    await assert.rejects(s.readText(), /画面が開けていない/);
    assert.match((await s.act(['「家の画面」と表示されている'])).screen, /^画面が開けていない/);
    assert.match(await s.open('/'), /家の画面/);
  } finally {
    await s.close();
  }
});

test('ブラウザの状態でないファイルを open_page の state に渡されたら、中身を返さずに断り、前の画面は使えるまま', async () => {
  const notes = join(dir, 'notes.txt');
  writeFileSync(notes, 'TOKEN=dummy-xyz789');
  const s = session();
  try {
    await s.open('/');
    await assert.rejects(s.open('/', false, notes), (e: Error) => /ブラウザの状態のファイルではない/.test(e.message) && !e.message.includes('dummy-xyz789'));
    assert.match(await s.look(), /家の画面/);
    await s.act(['「押す」をクリック']);
    assert.equal(s.steps, 1, '記録も続いている');
  } finally {
    await s.close();
  }
});

test('ブラウザやタブが閉じていたら、次の open_page で新しく始め、そのことを知らせる', async () => {
  const s = session();
  try {
    for (const close of [() => inner(s).browser.close(), () => inner(s).agent.page.close()]) {
      await s.open('/', true);
      await s.act(['「押す」をクリック']);
      await close();
      const again = await s.open('/');
      assert.match(again, /^注意: ブラウザかタブが閉じていたので、新しいブラウザで始めた/);
      assert.match(again, /家の画面/);
      assert.equal(s.steps, 0);
    }
  } finally {
    await s.close();
  }
});

test('画面だけが落ちたとき（ブラウザは動いている）も、次の open_page で新しく始める', async () => {
  const s = session();
  try {
    await s.open('/');
    await Promise.all([s.page!.waitForEvent('crash'), s.page!.goto('chrome://crash').catch(() => undefined)]);
    const again = await s.open('/');
    assert.match(again, /^注意: ブラウザかタブが閉じていたので、新しいブラウザで始めた/);
    assert.match(again, /家の画面/);
    assert.equal((await s.act(['「押す」をクリック'])).steps[0].status, 'passed');
  } finally {
    await s.close();
  }
});

test('手順のあとで画面が読めなくなっても、手順の結果を返す（実行した手順を、もう一度実行させない）', async () => {
  const s = session();
  try {
    await s.open('/');
    const { agent } = inner(s);
    const run = agent.run.bind(agent);
    agent.run = async (...a: unknown[]) => {
      const r = await run(...a);
      await agent.page.close();
      return r;
    };
    const r = await s.act(['「押す」をクリック']);
    assert.match(r.text, /^✓ 1\. 「押す」をクリック/, r.text);
    assert.match(r.screen, /手順は実行し終えているが、そのあとの画面を読めなかった/);
    assert.equal(s.steps, 1);
    assert.match(await s.open('/'), /家の画面/);
  } finally {
    await s.close();
  }
});

test('標準入出力でつないだ MCP サーバーは、SIGTERM を受けたら、ブラウザを閉じて終わる', async () => {
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const child = spawn(process.execPath, [cli, 'mcp', '--base-url', home, '--model', 'lexical', '--embed', 'none', '--no-cache'], { cwd: dir, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, MIKIWAME_USAGE: 'off' } });
  const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
  try {
    let out = '';
    const opened = new Promise<void>((resolve) => child.stdout.on('data', (d) => (out += d).includes('"id":2') && resolve()));
    for (const m of [
      { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } },
      { method: 'notifications/initialized' },
      { id: 2, method: 'tools/call', params: { name: 'open_page', arguments: { url: '/' } } },
    ]) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    await opened;
    assert.match(out, /家の画面/);
    child.kill('SIGTERM');
    const late = new Promise<string>((resolve) => setTimeout(() => resolve('まだ動いている'), 5000).unref());
    assert.notEqual(await Promise.race([exited, late]), 'まだ動いている');
  } finally {
    child.kill('SIGKILL');
  }
});
