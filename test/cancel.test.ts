// 途中でやめる: MCP の呼び出しを取り消した、接続が切れた、画面を待っている間にブラウザが閉じた
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { LexicalDecider } from '../src/decider.ts';
import { createMcpServer, serveHttp } from '../src/mcp.ts';
import { BrowserSession } from '../src/session.ts';
import { openSite } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';

let site: Site;
let orders = 0;
before(async () => {
  site = await openSite();
  site.pages['/shop'] = `<h1>店</h1><button onclick="fetch('/order');n.textContent=+n.textContent+1">注文する</button><p id=n>0</p>`;
  site.pages['/order'] = (_q, r) => { orders++; r.end('ok'); };
});
after(() => site.close());

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const textOf = (r: unknown) => (r as { content: { text: string }[] }).content.map((c) => c.text).join('\n');
const STEPS = ['「注文する」をクリック', '「届かない文字」と表示されるまで20秒待つ', '「注文する」をクリック', '「注文する」をクリック'];
const newSession = () => new BrowserSession({ baseUrl: site.base, decider: new LexicalDecider(), agent: { minProbability: 0 } });

for (const how of ['標準入出力の取り消し', 'HTTP の取り消し', 'HTTP の接続を切る']) {
  test(`呼び出しを途中でやめたら、残りの手順を実行しない（${how}）`, async () => {
    orders = 0;
    const session = newSession();
    let client = new Client({ name: 't', version: '0' });
    let http: Awaited<ReturnType<typeof serveHttp>> | undefined;
    if (how === '標準入出力の取り消し') {
      const [a, b] = InMemoryTransport.createLinkedPair();
      await createMcpServer(session).connect(b);
      await client.connect(a);
    } else {
      http = await serveHttp(session, 0);
      await client.connect(new StreamableHTTPClientTransport(new URL(http.url)));
    }
    try {
      await client.callTool({ name: 'open_page', arguments: { url: '/shop' } });
      const stop = new AbortController();
      const running = client.callTool({ name: 'run_steps', arguments: { steps: STEPS } }, undefined, { signal: stop.signal });
      const queued = client.callTool({ name: 'run_steps', arguments: { steps: ['「注文する」をクリック'] } }, undefined, { signal: stop.signal });
      running.catch(() => {});
      queued.catch(() => {});
      while (!orders) await sleep(50);
      await sleep(400);
      if (how === 'HTTP の接続を切る') {
        await client.close();
        client = new Client({ name: 't2', version: '0' });
        await client.connect(new StreamableHTTPClientTransport(new URL(http!.url)));
      } else stop.abort(new Error('利用者が止めた'));
      await assert.rejects(running);
      const t0 = performance.now();
      const next = textOf(await client.callTool({ name: 'look', arguments: {} }));
      assert.ok(performance.now() - t0 < 5000, '待つ手順も、すぐにやめる');
      assert.equal(orders, 1);
      // どこまで実行したかは、次の呼び出しで分かる
      assert.match(next, /注意: 前の run_steps は取り消されたので、途中でやめた（1手順は実行し終えている: 「注文する」をクリック）/);
      assert.doesNotMatch(textOf(await client.callTool({ name: 'look', arguments: {} })), /取り消された/);
    } finally {
      await client.close();
      await http?.close();
      await session.close();
    }
  });
}

test('待つ手順の間にブラウザが閉じたら、通ったことにしない', async () => {
  const { page, agent } = await site.run('<h1>画面</h1>', []);
  const { parseStep } = await import('../src/steps.ts');
  const running = agent.run(parseStep('1秒待つ'), '1秒待つ', 0);
  await sleep(200);
  await page.close();
  const r = await running;
  assert.equal(r.status, 'failed');
  assert.match(r.error!, /待っている間に、画面が閉じた/);
});
