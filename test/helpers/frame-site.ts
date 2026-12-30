// 埋め込みの枠（iframe）のテストの部品。別々のサイト（オリジン）を2つ立てる

import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { LexicalDecider } from '../../src/decider.ts';
import { BrowserSession } from '../../src/session.ts';
import type { SessionOptions } from '../../src/session.ts';

/** 画面の代わりにこれを置いたパスは、応答を返さない */
export const HANG = '（応答なし）';
/** パスごとの画面（どちらのサイトも、同じものを返す） */
export const pages: Record<string, string> = {};
export const url = { site: '', other: '' };
let servers: Server[] = [];
const doc = (body: string, title = '画面') => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

export async function startFrames(): Promise<void> {
  const start = async () => {
    const s = createServer((req, res) => {
      const path = (req.url ?? '/').split('?')[0];
      if (pages[path]?.includes(HANG)) return;
      res.writeHead(pages[path] === undefined ? 404 : 200, { 'Content-Type': 'text/html; charset=utf-8' }).end(pages[path] ?? '');
    });
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  };
  // ポートだけが違うサイトは、枠ごとにプロセスを分ける設定でも、同じプロセスで動く。名前も変えておく
  [url.site, url.other] = [await start(), (await start()).replace('127.0.0.1', 'localhost')];
}
export function stopFrames(): void {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
  servers = [];
}

/** 画面を1つ開いて試す。body の中の OTHER は、別のサイトの URL に替わる */
export async function withFrames(body: string, inner: Record<string, string>, opts: Partial<SessionOptions>, fn: (s: BrowserSession) => Promise<void>): Promise<void> {
  for (const k of Object.keys(pages)) delete pages[k];
  for (const [k, v] of Object.entries({ '/': body, ...inner })) pages[k] = doc(v.replaceAll('OTHER', url.other), k === '/' ? '外側' : `中${k}`);
  const s = new BrowserSession({ baseUrl: url.site, decider: new LexicalDecider(), agent: { minProbability: 0 }, viewport: { width: 1000, height: 800 }, ...opts });
  try {
    await s.open('/');
    await fn(s);
  } finally {
    await s.close();
  }
}
