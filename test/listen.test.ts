// 待ち受けられないとき（ポートが使われているなど）は、理由のエラーを返す。放っておくと、プロセスごと落ちる

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { startDemoServer } from '../demo-app/server.ts';
import { LexicalDecider } from '../src/decider.ts';
import { serveHttp } from '../src/mcp.ts';
import { BrowserSession } from '../src/session.ts';

test('ポートが使われていたら、デモサイトも MCP のサーバーも、EADDRINUSE のエラーにする', async () => {
  const other = createServer();
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
  const { port } = other.address() as AddressInfo;
  try {
    await assert.rejects(startDemoServer(port), { code: 'EADDRINUSE' });
    await assert.rejects(serveHttp(new BrowserSession({ decider: new LexicalDecider() }), port), { code: 'EADDRINUSE' });
  } finally {
    other.close();
  }
});
