// HTTP で起動した mikiwame の MCP サーバー（mikiwame mcp --http）の道具を1回呼び、答えの本文を出す。
// 計測用に、道具の名前・答えの文字数・かかった時間を、環境変数 MIKIWAME_CALL_LOG のファイルに1行ずつ足す。
//
//   node scripts/mcp-call.ts http://127.0.0.1:4180/mcp open_page '{"url":"/"}'

import { appendFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const [url, name, json = '{}'] = process.argv.slice(2);
if (!url || !name) {
  console.error('使い方: node scripts/mcp-call.ts <URL> <道具の名前> [引数のJSON]');
  process.exit(2);
}
const t0 = performance.now();
const client = new Client({ name: 'mcp-call', version: '0' });
await client.connect(new StreamableHTTPClientTransport(new URL(url)));
// 手順をまとめて渡すと1分を超えることがある。SDK の既定（60秒）では途中で待つのをやめてしまうので、10分まで待つ
const r = (await client.callTool({ name, arguments: JSON.parse(json) }, undefined, { timeout: 600_000 })) as { content: { text: string }[]; isError?: boolean };
await client.close();
const text = r.content.map((c) => c.text).join('\n');
const ms = performance.now() - t0;
console.log(text);
if (process.env.MIKIWAME_CALL_LOG) appendFileSync(process.env.MIKIWAME_CALL_LOG, `${JSON.stringify({ name, args: JSON.parse(json), chars: text.length, ms: Math.round(ms), error: Boolean(r.isError) })}\n`);
process.exitCode = r.isError ? 1 : 0;
