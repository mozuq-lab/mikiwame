// 画面を読むだけの命令（outline・inspect・triage）でも、許可していないサイト（--allow-origin の外）の画面と枠を出さないこと

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { captureOutline } from '../src/capture.ts';
import { LexicalDecider } from '../src/decider.ts';
import type { DecisionRequest } from '../src/decider.ts';
import { DEFAULT_GROUND } from '../src/ground.ts';
import { inspect } from '../src/inspect.ts';
import { triage } from '../src/triage.ts';
import { projectTmp } from './project-tmp.ts';

const servers: Server[] = [];
let home = '';
let other = '';
const doc = (title: string, body: string) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title><link rel="icon" href="data:,"></head><body><main>${body}</main></body></html>`;
const serve = async (pages: (path: string) => string | { to: string }): Promise<string> => {
  const s = createServer((req, res) => {
    const got = pages(req.url ?? '/');
    if (typeof got !== 'string') return void res.writeHead(302, { Location: got.to }).end();
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(got);
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  servers.push(s);
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`;
};
before(async () => {
  other = await serve(() => doc('外', '<h1>外のサイト</h1><button>外のボタン</button>'));
  home = await serve((path) => (path.startsWith('/go') ? { to: `${other}/` }
    : path === '/frame' ? doc('枠', `<h1>家</h1><button>家のボタン</button><iframe title="外の枠" src="${other}/" width="600" height="300"></iframe>`)
    : path === '/hop' ? doc('移る', `<h1>家</h1><script>addEventListener('load', () => location.replace('/go'))</script>`)
    : doc('家', '<h1>家</h1><a href="/frame">枠の画面</a>')));
});
after(() => { for (const s of servers) { s.closeAllConnections(); s.close(); } });

const outline = (url: string, allowOrigins?: string[]) => captureOutline({ url, baseUrl: home, cookies: {}, agent: { allowOrigins } });

test('outline は、開いた画面が許可していないサイトへ移ったら、その画面を出さずに断る', async () => {
  for (const path of ['/go', '/hop']) await assert.rejects(() => outline(path, [home]), /許可していないサイトは開かない/, path);
  // 許可を指定しなければ、これまでどおり出す
  assert.match(JSON.stringify(await outline('/go')), /外のボタン/);
});

test('outline は、許可していないサイトの枠の中を出さない', async () => {
  const out = JSON.stringify(await outline('/frame', [home]));
  assert.match(out, /家のボタン/);
  assert.doesNotMatch(out, /外のボタン|外のサイト/);
  assert.match(JSON.stringify(await outline('/frame', [home, other])), /外のボタン/);
});

test('inspect も、許可していないサイトの画面と枠を出さない', async () => {
  const said: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void said.push(a.join(' '));
  const run = (path: string) => inspect(`${home}${path}`, '「外のボタン」をクリック', { decider: new LexicalDecider(), cookies: {}, ground: DEFAULT_GROUND, headed: false, allowOrigins: [home] });
  try {
    await run('/frame');
    await assert.rejects(() => run('/go'), /許可していないサイトは開かない/);
  } finally {
    console.log = log;
  }
  assert.match(said.join('\n'), /家のボタン/);
  assert.doesNotMatch(said.join('\n').replaceAll('「外のボタン」をクリック', '').replaceAll('「外のボタン」"', ''), /外のサイト|ボタン「外のボタン」/);
});

test('triage は、許可していないサイトの枠の中を、モデルに見せない', async () => {
  const states: string[] = [];
  class Seen extends LexicalDecider {
    override async decide(req: DecisionRequest) {
      states.push(req.state);
      return { answers: Object.fromEntries(Object.keys(req.questions).map((k) => [k, { type: 'noul' as const, noul: 0.1 }])), ms: 1, model: this.name };
    }
  }
  const go = (allowOrigins?: string[]) => triage(`${home}/`, { decider: new Seen(), maxPages: 5, cookies: {}, workers: 1, reportDir: projectTmp('origins-read-'), allowOrigins });
  await go([home]);
  assert.ok(states.some((s) => s.includes('家')));
  assert.ok(!states.some((s) => s.includes('外のサイト')));
  states.length = 0;
  await go();
  assert.ok(states.some((s) => s.includes('外のサイト')));
});

test('画面を読む所は、許可したサイトの指定を渡し忘れない（takeAllowed を通す）', () => {
  const dir = new URL('../src/', import.meta.url);
  const direct = readdirSync(dir).filter((f) => f.endsWith('.ts') && /\btakeSnapshot\((?![^)]*allowOrigins)/.test(readFileSync(new URL(f, dir), 'utf8').replace(/export async function takeSnapshot\(/, '')));
  assert.deepEqual(direct, []);
});
