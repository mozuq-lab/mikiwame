// 画面の画像（look の image: true）のテストの部品
//
// 伏せる文字は、どの画面でも真っ赤にする。返った画像に赤が残っていれば、漏れている。

import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { LexicalDecider } from '../../src/decider.ts';
import { BrowserSession } from '../../src/session.ts';
import type { SessionOptions } from '../../src/session.ts';

export const MAIL = 'taro.yamada@example.com';
export const MASK = ['[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+'];
export const RED = 'color:rgb(255,0,0)';
export const html = (body: string, head = '') => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>会員</title>
<style>body{margin:0;font:bold 20px sans-serif;color:#000}</style>${head}</head><body>${body}</body></html>`;
export const svg = (w: number, h: number) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="rgb(255,0,0)"/></svg>`)}`;

let server: Server;
let other: Server;
/** 立てたサイトの URL（外のサイトは other） */
export const site = { url: '', other: '' };
let browser: Browser;
let reader: Page;
let body = '';
const listen = (s: Server) => new Promise<string>((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));
export async function startSites(): Promise<void> {
  server = createServer((req, res) => {
    if (req.url === '/missing.png') return void res.writeHead(404).end();
    if (req.url === '/slow.svg') return void setTimeout(() => res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(decodeURIComponent(svg(300, 60).split(',')[1])), 400);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(body);
  });
  other = createServer((_req, res) => void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<body style="margin:0;background:rgb(255,0,0)">外のサイト</body>'));
  site.url = await listen(server);
  site.other = await listen(other);
  browser = await chromium.launch();
  reader = await browser.newPage();
}
export async function stopSites(): Promise<void> {
  await browser.close();
  server.close();
  other.close();
}

/** 画像の中の、赤・青・マゼンタの点の数と、大きさ */
export function colorsOf(jpeg: Buffer): Promise<{ red: number; blue: number; painted: number; width: number; height: number }> {
  return reader.evaluate(async (src) => {
    const i = new Image();
    i.src = src;
    await i.decode();
    const c = document.createElement('canvas');
    c.width = i.width;
    c.height = i.height;
    const g = c.getContext('2d')!;
    g.drawImage(i, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const n = { red: 0, blue: 0, painted: 0, width: i.width, height: i.height };
    for (let k = 0; k < d.length; k += 4) {
      const [r, gr, b] = [d[k], d[k + 1], d[k + 2]];
      if (r > 170 && gr < 120 && b < 120) n.red++;
      if (b > 170 && gr < 120 && r < 120) n.blue++;
      if (r > 220 && gr < 60 && b > 220) n.painted++;
    }
    return n;
  }, `data:image/jpeg;base64,${jpeg.toString('base64')}`);
}

const sessionWith = (opts: Partial<SessionOptions>) => new BrowserSession({ baseUrl: site.url, decider: new LexicalDecider(), agent: { minProbability: 0 }, viewport: { width: 800, height: 600 }, ...opts });

export async function withPage(page: string, opts: Partial<SessionOptions>, fn: (s: BrowserSession) => Promise<void>): Promise<void> {
  body = page;
  const s = sessionWith(opts);
  try {
    await s.open('/');
    await fn(s);
  } finally {
    await s.close();
  }
}

/** 伏せる設定のないものとあるもので、同じ画面を1枚ずつ撮る（ブラウザは使い回す） */
export async function bothWays(fn: (shoot: (page: string) => Promise<{ bare: Buffer; masked: Buffer; text: string }>) => Promise<void>): Promise<void> {
  const [bare, masked] = [sessionWith({}), sessionWith({ mask: MASK })];
  const one = async (s: BrowserSession) => {
    await s.open('/');
    // 塗ったあとの画像が、前の画面と同じになることがある（同じ画像は送らない）。続けて頼めば返る
    const got = await s.shoot();
    return got.images.length ? got : s.shoot();
  };
  try {
    await fn(async (page) => {
      body = page;
      const [a, b] = [await one(bare), await one(masked)];
      return { bare: a.images[0], masked: b.images[0], text: b.text };
    });
  } finally {
    await Promise.all([bare.close(), masked.close()]);
  }
}
