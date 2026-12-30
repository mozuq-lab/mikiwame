// ページの異常（500番台の応答、JavaScript のエラー）を起こすための小さなサイト（テスト用）

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export type TinySite = { url: string; close(): Promise<void> };

// どの画面にも、押したボタンの名前と回数を出す欄（#pushed）を置く。押しても画面が何も変わらないと「効いていない可能性」の注意が付くため
const PUSHED = `<output id="pushed"></output><script>function pushedBy(name) { window.pushes = (window.pushes || 0) + 1; pushed.textContent = name + '（' + pushes + '回目）'; }</script>`;
const html = (body: string) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>小さなサイト</title></head><body><main>${body}${PUSHED}</main></body></html>`;

const TOP = html(`<h1>小さなサイト</h1>
<button onclick="pushedBy('500を起こす'); fetch('/api/fail')">500を起こす</button>
<button onclick="pushedBy('エラーを投げる'); throw new Error('壊れた')">エラーを投げる</button>
<button onclick="pushedBy('404と出力'); fetch('/api/missing'); console.error('ただの出力')">404と出力</button>
<button onclick="pushedBy('遅れて500'); setTimeout(() => fetch('/api/fail'), 1500)">遅れて500</button>
<button onclick="pushedBy('広告を読む'); fetch('/ads/fail')">広告を読む</button>
<button onclick="pushedBy('検索する'); fetch('/api/fail' + location.search)">検索する</button>
<button onclick="pushedBy('何もしない')">何もしない</button>
<a href="/" target="_blank">新しいタブ</a>
<a href="/broken">壊れたページ</a>
<a href="/broken" target="_blank">壊れた別タブ</a>`);

// 読み込みの途中で、同期の通信が500で返る（開く間に必ず起きるようにするため、同期にしている）
const NOISY = html(`<h1>開くときに500が起きる画面</h1>
<script>const x = new XMLHttpRequest(); x.open('GET', '/api/fail', false); x.send();</script>
<button onclick="pushedBy('何もしない')">何もしない</button>`);

// 止めた通信（/ads/）を、fetch 以外の形で読む画面（トップページのボタンを増やすと、字句一致の確率が変わるので分けている）
const ADS = html(`<h1>広告を読む画面</h1>
<button onclick="pushedBy('広告の部品を読む'); import('/ads/mod.js')">広告の部品を読む</button>
<button onclick="pushedBy('広告を同期で読む'); const x = new XMLHttpRequest(); x.open('GET', '/ads/fail', false); x.send()">広告を同期で読む</button>
<button onclick="pushedBy('エラーを投げる'); throw new Error('壊れた')">エラーを投げる</button>`);

// 1.5秒後に、自分で別の画面（/titled?t=完了）に移る画面（画面が変わるのを待つ手順のため）
const LATER = html(`<h1>処理中の画面</h1><button onclick="pushedBy('何もしない')">何もしない</button>
<script>setTimeout(() => { location.href = '/titled?t=' + encodeURIComponent('完了'); }, 1500)</script>`);

export async function tinySite(): Promise<TinySite> {
  // /poll を、k ごとに何回読み込んだか
  const polls = new Map<string, number>();
  const server = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0];
    const send = (status: number, type: string, body: string) => {
      res.statusCode = status;
      res.setHeader('Content-Type', `${type}; charset=utf-8`);
      res.end(body);
    };
    if (path === '/') return send(200, 'text/html', TOP);
    if (path === '/noisy') return send(200, 'text/html', NOISY);
    if (path === '/ads-page') return send(200, 'text/html', ADS);
    if (path === '/later') return send(200, 'text/html', LATER);
    // 0.3秒ごとに自分を読み込み直す「処理中」の画面。同じ k の6回目の読み込みで「完了」になる（サーバーで描く、結果待ちの画面）
    if (path === '/poll') {
      const k = new URL(req.url ?? '', 'http://localhost').searchParams.get('k') ?? '';
      const n = (polls.get(k) ?? 0) + 1;
      polls.set(k, n);
      return send(200, 'text/html', n < 6 ? html('<h1>処理中</h1><script>setTimeout(() => location.reload(), 300)</script>') : html(`<h1>完了</h1><button onclick="pushedBy('何もしない')">何もしない</button>`));
    }
    // タイトルと見出しに、URL の t の値が入る画面
    if (path === '/titled') {
      const t = (new URL(req.url ?? '', 'http://localhost').searchParams.get('t') ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
      return send(200, 'text/html', html(`<h1>${t} の画面</h1><button onclick="pushedBy('何もしない')">何もしない</button>`).replace('<title>小さなサイト</title>', `<title>${t} の画面</title>`));
    }
    if (path === '/broken') return send(500, 'text/html', html('<h1>サーバーのエラー</h1>'));
    if (path === '/api/fail' || path === '/ads/fail') return send(500, 'application/json', '{"error":"boom"}');
    return send(404, 'application/json', '{"error":"not found"}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((r) => {
      server.closeAllConnections();
      server.close(() => r());
    }),
  };
}
