// こもれび雑貨店（テスト対象のデモECサイト）
//
//   node demo-app/server.ts [port]
//
// 状態はメモリ上にだけ持つ。Cookieで画面の版と仕込みバグを切り替えられる。
//   demo_variant=b  … ラベルとDOMを変えた「改修後」の画面
//   demo_bugs=1     … 仕込みバグを有効にする（トリアージ機能の検証用）
//   demo_nopopup=1  … 商品詳細のメルマガポップアップを出さない
//   consent=all     … Cookie同意ダイアログを出さない
// クエリ ?__variant=b / ?__bugs=1 でも同じCookieを設定できる。
// 通信エラーの出ない不具合は、立てるときに1つだけ指定する（startDemoServer の defect。中身は defects.ts）。

import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { COUPONS, DEMO_USER, LABELS, PRODUCTS } from './data.ts';
import type { Variant } from './data.ts';
import { DEFECTS } from './defects.ts';
import type { Defect } from './defects.ts';
import * as V from './views.ts';
import type { Ctx, Order, Session, User } from './views.ts';

const PUBLIC = new URL('./public/', import.meta.url);
const ASSETS: Record<string, [string, string]> = {
  '/app.js': ['application/javascript; charset=utf-8', readFileSync(new URL('app.js', PUBLIC), 'utf8')],
  '/style.css': ['text/css; charset=utf-8', readFileSync(new URL('style.css', PUBLIC), 'utf8')],
};

type State = { sessions: Map<string, Session>; users: Map<string, User>; orderSeq: number; ticketSeq: number };

function freshState(): State {
  const users = new Map<string, User>();
  users.set(DEMO_USER.email, {
    ...DEMO_USER, newsletter: false,
    orders: [{
      id: 'ORD-1000', date: '2026-11-20', lines: [{ id: 12, color: 'ブラウン', qty: 1 }], total: 5280,
      name: DEMO_USER.name, address: '東京都 千代田区千代田1-1', delivery: '通常配送', payment: 'クレジットカード', status: '発送済み',
    }],
  });
  return { sessions: new Map(), users, orderSeq: 1001, ticketSeq: 5001 };
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

async function readBody(req: IncomingMessage): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  if ((req.headers['content-type'] ?? '').includes('application/json')) return raw ? JSON.parse(raw) : {};
  return Object.fromEntries(new URLSearchParams(raw));
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE = /^[\d-]{10,13}$/;

export type DemoServer = { url: string; close: () => Promise<void>; reset: () => void };

export async function startDemoServer(port = 0, { defect }: { defect?: Defect } = {}): Promise<DemoServer> {
  if (defect !== undefined && !Object.hasOwn(DEFECTS, defect)) throw new Error(`知らない不具合です: ${defect}（使えるのは ${Object.keys(DEFECTS).join('・')}）`);
  let state = freshState();

  const server = createServer(async (req, res) => {
    try {
      await handle(req, res);
    } catch (err) {
      console.error(err);
      res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(V.serverErrorPage());
    }
  });

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    if (ASSETS[path]) {
      const [type, body] = ASSETS[path];
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }
    const image = V.thumbSvg(Number(path.match(/^\/thumbs\/(\d+)\.svg$/)?.[1]), defect);
    if (image) {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(image);
      return;
    }
    if (path === '/favicon.ico') {
      res.writeHead(204).end();
      return;
    }
    if (path === '/__reset' && method === 'POST') {
      state = freshState();
      res.writeHead(204).end();
      return;
    }

    const cookies = parseCookies(req);
    const setCookies: string[] = [];
    // ?__variant=b などのデモ切り替え
    const toggles: [string, string][] = [['__variant', 'demo_variant'], ['__bugs', 'demo_bugs'], ['__nopopup', 'demo_nopopup']];
    let redirect = false;
    for (const [q, c] of toggles) {
      const val = url.searchParams.get(q);
      if (val !== null) {
        setCookies.push(`${c}=${val}; Path=/`);
        cookies[c] = val;
        url.searchParams.delete(q);
        redirect = true;
      }
    }
    if (redirect) {
      res.writeHead(302, { Location: url.pathname + url.search, 'Set-Cookie': setCookies });
      res.end();
      return;
    }

    let sid = cookies.sid;
    if (!sid || !state.sessions.has(sid)) {
      sid = randomUUID();
      state.sessions.set(sid, { cart: [] });
      setCookies.push(`sid=${sid}; Path=/; HttpOnly; SameSite=Lax`);
    }
    const session = state.sessions.get(sid)!;
    const v: Variant = cookies.demo_variant === 'b' ? 'b' : 'a';
    const ctx: Ctx = { v, L: LABELS[v], bugs: cookies.demo_bugs === '1', session, path, consent: Boolean(cookies.consent), defect };

    const send = (status: number, html: string) => {
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': setCookies, 'Cache-Control': 'no-store' });
      res.end(html);
    };
    const go = (location: string) => {
      res.writeHead(303, { Location: location, 'Set-Cookie': setCookies });
      res.end();
    };
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': setCookies });
      res.end(JSON.stringify(body));
    };
    const requireLogin = () => {
      if (session.user) return false;
      go('/login?next=' + encodeURIComponent(path));
      return true;
    };

    // ---- ルーティング ----
    if (path === '/' && method === 'GET') return send(200, V.homePage(ctx));

    if (path === '/products' && method === 'GET') {
      const q = url.searchParams.get('q') ?? '';
      return send(200, V.productsPage(ctx, q.trim(), url.searchParams.get('category') ?? '', url.searchParams.get('sort') ?? '', Number(url.searchParams.get('page') ?? 1)));
    }

    const pm = path.match(/^\/products\/(\d+)$/);
    if (pm && method === 'GET') {
      const p = PRODUCTS.find((x) => x.id === Number(pm[1]));
      return p ? send(200, V.productPage(ctx, p)) : send(404, V.notFoundPage(ctx));
    }

    if (path === '/api/cart' && method === 'POST') {
      const body = (await readBody(req)) as unknown as { id: number; qty?: number; color?: string };
      const p = PRODUCTS.find((x) => x.id === Number(body.id));
      if (!p || p.stock === 0) return json(400, { error: 'unavailable' });
      const color = body.color ?? p.colors[0];
      const qty = Math.max(1, Math.min(10, Number(body.qty) || 1));
      const line = session.cart.find((l) => l.id === p.id && l.color === color);
      if (line) line.qty = Math.min(10, line.qty + qty);
      else session.cart.push({ id: p.id, color, qty });
      return json(200, { count: V.cartCount(session), name: p.name });
    }

    if (path === '/cart' && method === 'GET') return send(200, V.cartPage(ctx));

    if (path === '/cart/update' && method === 'POST') {
      const body = await readBody(req);
      if (body.remove !== undefined) {
        const at = Number(body.remove);
        const removed = session.cart[at];
        if (defect === 'badge-stale') session.staleCount ??= V.cartCount(session);
        session.cart.splice(defect === 'remove-wrong-row' ? (at + 1 < session.cart.length ? at + 1 : Math.max(0, at - 1)) : at, 1);
        if (removed) session.flash = { kind: 'status', text: `「${PRODUCTS.find((p) => p.id === removed.id)!.name}」をカートから削除しました` };
      } else {
        session.cart.forEach((l, i) => {
          const q = Number(body[`qty_${i}`]);
          if (Number.isFinite(q)) l.qty = Math.max(0, Math.min(10, q));
        });
        session.cart = session.cart.filter((l) => l.qty > 0);
        session.flash = { kind: 'status', text: 'カートを更新しました' };
      }
      return go('/cart');
    }

    if (path === '/cart/coupon' && method === 'POST') {
      const code = (await readBody(req)).code?.trim().toUpperCase() ?? '';
      if (COUPONS[code]) {
        session.coupon = code;
        session.flash = { kind: 'status', text: `クーポン「${code}」を適用しました（${Math.round(COUPONS[code] * 100)}%OFF）` };
      } else {
        session.coupon = undefined;
        session.flash = { kind: 'alert', text: '無効なクーポンコードです' };
      }
      return go('/cart');
    }

    if (path === '/login' && method === 'GET') {
      if (session.user) return go('/mypage');
      return send(200, V.loginPage(ctx, url.searchParams.get('next') ?? '/mypage'));
    }
    if (path === '/login' && method === 'POST') {
      const body = await readBody(req);
      const user = state.users.get((body.email ?? '').trim());
      if (!user || user.password !== body.password) {
        return send(401, V.loginPage(ctx, body.next ?? '/mypage', 'メールアドレスまたはパスワードが正しくありません', body.email));
      }
      session.user = user;
      session.flash = { kind: 'status', text: 'ログインしました' };
      return go(body.next?.startsWith('/') ? body.next : '/mypage');
    }
    if (path === '/logout' && method === 'POST') {
      session.user = undefined;
      session.flash = { kind: 'status', text: 'ログアウトしました' };
      return go('/');
    }

    if (path === '/signup' && method === 'GET') return send(200, V.signupPage(ctx));
    if (path === '/signup' && method === 'POST') {
      const b = await readBody(req);
      const errors: string[] = [];
      if (!b.name?.trim()) errors.push('お名前を入力してください');
      if (!EMAIL.test(b.email ?? '')) errors.push('メールアドレスの形式が正しくありません');
      else if (state.users.has(b.email)) errors.push('このメールアドレスはすでに登録されています');
      if ((b.password ?? '').length < 8) errors.push('パスワードは8文字以上で入力してください');
      else if (b.password !== b.password2) errors.push('確認用パスワードが一致しません');
      if (!b.agree) errors.push('利用規約への同意が必要です');
      if (errors.length) return send(422, V.signupPage(ctx, errors, b));
      const user: User = { name: b.name.trim(), email: b.email, password: b.password, phone: '', newsletter: Boolean(b.newsletter), orders: [] };
      state.users.set(user.email, user);
      session.user = user;
      session.flash = { kind: 'status', text: '会員登録が完了しました' };
      return go('/mypage');
    }

    if (path === '/password-reset') {
      if (method === 'POST') {
        await readBody(req);
        return send(200, V.passwordResetPage(ctx, true));
      }
      return send(200, V.passwordResetPage(ctx, false));
    }

    if (path === '/checkout' && method === 'GET') {
      if (requireLogin()) return;
      if (!session.cart.length) return go('/cart');
      return send(200, V.checkoutPage(ctx));
    }
    if (path === '/checkout' && method === 'POST') {
      if (requireLogin()) return;
      const b = await readBody(req);
      const errors: string[] = [];
      if (!session.cart.length) errors.push('カートが空です');
      if (!b.name?.trim()) errors.push('お名前を入力してください');
      if (!/^\d{3}-?\d{4}$/.test(b.zip ?? '')) errors.push('郵便番号は「123-4567」の形式で入力してください');
      if (!b.pref) errors.push('都道府県を選択してください');
      if (!b.address?.trim()) errors.push('市区町村・番地を入力してください');
      if (!PHONE.test(b.phone ?? '')) errors.push('電話番号を正しく入力してください');
      if (b.payment === 'card') {
        if (!/^\d{16}$/.test((b.cc ?? '').replace(/[\s-]/g, ''))) errors.push('カード番号は16桁で入力してください');
        if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(b.exp ?? '')) errors.push('有効期限は「MM/YY」の形式で入力してください');
        if (!/^\d{3,4}$/.test(b.cvc ?? '')) errors.push('セキュリティコードを正しく入力してください');
      }
      if (!b.confirm) errors.push('「注文内容を確認しました」にチェックを入れてください');
      if (errors.length) return send(422, V.checkoutPage(ctx, errors, b));
      const t = V.cartTotals(ctx);
      const extra = V.feeOf(ctx, b.delivery) + V.feeOf(ctx, b.payment);
      const order: Order = {
        id: `ORD-${state.orderSeq++}`, date: today(), lines: session.cart.map((l) => ({ ...l })), total: t.total + extra,
        name: b.name.trim(), address: `${b.pref} ${b.address}${b.building ? ' ' + b.building : ''}`,
        delivery: { normal: '通常配送', express: 'お急ぎ便', scheduled: `日時指定（${b.slot ?? ''}）` }[(defect === 'delivery-wrong' ? 'normal' : b.delivery) as 'normal'] ?? '通常配送',
        payment: { card: 'クレジットカード', cod: '代金引換', konbini: 'コンビニ払い' }[b.payment as 'card'] ?? 'クレジットカード',
        status: '受付済み',
      };
      session.user!.orders.push(order);
      session.cart = [];
      session.coupon = undefined;
      return go(`/orders/${order.id}?done=1`);
    }

    const om = path.match(/^\/orders\/(ORD-\d+)$/);
    if (om && method === 'GET') {
      if (requireLogin()) return;
      const o = session.user!.orders.find((x) => x.id === om[1]);
      return o ? send(200, V.orderPage(ctx, o, url.searchParams.get('done') === '1')) : send(404, V.notFoundPage(ctx));
    }

    if (path === '/mypage' && method === 'GET') {
      if (requireLogin()) return;
      return send(200, V.mypage(ctx));
    }
    if (path === '/mypage/profile') {
      if (requireLogin()) return;
      if (method === 'POST') {
        const b = await readBody(req);
        const u = session.user!;
        const errors: string[] = [];
        const email = b.email?.trim() ?? '';
        if (!b.name?.trim()) errors.push('お名前を入力してください');
        if (!EMAIL.test(email)) errors.push('メールアドレスの形式が正しくありません');
        else if (email !== u.email && state.users.has(email)) errors.push('このメールアドレスはすでに登録されています');
        if (b.phone && !PHONE.test(b.phone)) errors.push('電話番号を正しく入力してください');
        if (errors.length) return send(422, V.profilePage(ctx, errors, b));
        u.name = b.name!.trim();
        state.users.delete(u.email);
        u.email = email;
        state.users.set(email, u);
        if (defect !== 'phone-not-saved') u.phone = b.phone ?? u.phone;
        u.newsletter = defect === 'newsletter-turned-on' || Boolean(b.newsletter);
        session.flash = { kind: 'status', text: 'プロフィールを更新しました' };
        return go('/mypage/profile');
      }
      return send(200, V.profilePage(ctx));
    }

    if (path === '/contact' && method === 'GET') return send(200, V.contactPage(ctx));
    if (path === '/contact' && method === 'POST') {
      const b = await readBody(req);
      if (ctx.bugs) {
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(V.serverErrorPage());
        return;
      }
      const errors: string[] = [];
      if (!b.kind) errors.push('お問い合わせの種類を選択してください');
      if (!b.name?.trim()) errors.push('お名前を入力してください');
      if (!EMAIL.test(b.email ?? '')) errors.push('メールアドレスの形式が正しくありません');
      if (!b.subject?.trim()) errors.push('件名を入力してください');
      if (!b.body?.trim()) errors.push('お問い合わせ内容を入力してください');
      if (!b.agree) errors.push('個人情報の取り扱いへの同意が必要です');
      if (errors.length) return send(422, V.contactPage(ctx, errors, b));
      return send(200, V.contactDonePage(ctx, `T-${state.ticketSeq++}`));
    }

    if (path === '/admin/products' && method === 'GET') return send(200, V.adminProductsPage(ctx));
    const am = path.match(/^\/admin\/products\/(\d+|new)(?:\/edit)?$/);
    if (am) {
      const p = am[1] === 'new' ? undefined : PRODUCTS.find((x) => x.id === Number(am[1]));
      if (am[1] !== 'new' && !p) return send(404, V.notFoundPage(ctx));
      if (method === 'POST') await readBody(req);
      return send(200, V.adminEditPage(ctx, p, method === 'POST'));
    }

    const statics: Record<string, [string, string]> = {
      '/about': ['会社概要', 'こもれび雑貨店は、暮らしの道具をセレクトするオンラインショップです（このサイトはテスト用のデモです）。'],
      '/terms': ['利用規約', '本サイトはテスト用のデモであり、実際の取引は行われません。'],
      '/privacy': ['プライバシーポリシー', '入力された情報はサーバーのメモリ上にのみ保存され、再起動で消去されます。'],
    };
    if (statics[path] && method === 'GET') return send(200, V.staticPage(ctx, ...statics[path]));

    return send(404, V.notFoundPage(ctx));
  }

  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  return {
    url: `http://127.0.0.1:${actualPort}`,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
    reset: () => { state = freshState(); },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? process.env.PORT ?? 4173);
  const s = await startDemoServer(port);
  console.log(`こもれび雑貨店（デモ）: ${s.url}`);
}
