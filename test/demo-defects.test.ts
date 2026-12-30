// デモサイトに仕込んだ、通信エラーの出ない不具合：書いたとおりの症状が出ること、応答は正常なこと、指定しなければ出ないこと

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFECTS } from '../demo-app/defects.ts';
import type { Defect } from '../demo-app/defects.ts';
import { startDemoServer } from '../demo-app/server.ts';
import { chromium } from 'playwright';
import type { Page } from 'playwright';

type Client = { get: (path: string) => Promise<string>; post: (path: string, form: Record<string, string>) => Promise<string>; add: (id: number, qty?: number) => Promise<void> };

/** 不具合を入れたデモサイトを立て、Cookie を持ち回るだけの小さなクライアントで触る。エラーの応答が1つでもあれば落とす */
async function withShop(defect: Defect | undefined, run: (c: Client) => Promise<void>): Promise<void> {
  const server = await startDemoServer(0, { defect });
  let cookie = '';
  const send = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const res = await fetch(server.url + path, { ...init, redirect: 'manual', headers: { ...init.headers, cookie } });
    for (const c of res.headers.getSetCookie()) cookie = [...cookie.split('; ').filter((x) => x && x.split('=')[0] !== c.split('=')[0]), c.split(';')[0]].join('; ');
    assert.ok(res.status < 400, `${init.method ?? 'GET'} ${path} が ${res.status} を返した`);
    const to = res.headers.get('location');
    return to ? send(to) : res;
  };
  try {
    await run({
      get: async (path) => (await send(path)).text(),
      post: async (path, form) => (await send(path, { method: 'POST', body: new URLSearchParams(form) })).text(),
      add: async (id, qty = 1) => void (await send('/api/cart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, qty }) })),
    });
  } finally {
    await server.close();
  }
}

const by = (html: string, qa: string) => html.match(new RegExp(`data-qa="${qa}"[^>]*>(?:<strong>)?([^<]*)`))?.[1];
const rows = (html: string) => [...html.matchAll(/data-qa="cart-row-(\d+)"/g)].map((m) => Number(m[1]));
const cards = (html: string) => [...html.matchAll(/<article[^>]*aria-labelledby="card-name-(\d+)"/g)].map((m) => Number(m[1]));
const badge = (html: string) => html.match(/class="cart-count">(\d+)</)?.[1];
const login = (c: Client) => c.post('/login', { email: 'taro@example.com', password: 'password123', next: '/mypage' });
const ORDER = { name: '山田 太郎', zip: '100-0001', pref: '東京都', address: '千代田区千代田1-1', phone: '090-1234-5678', delivery: 'express', payment: 'cod', confirm: 'on' };

/** 流れごとに、画面から読めることを集める。症状は、この結果の違いで確かめる */
async function cart(c: Client) {
  await c.add(4);
  await c.add(6);
  const qty = await c.post('/cart/update', { qty_0: '2', qty_1: '1' });
  const coupon = await c.post('/cart/coupon', { code: 'WELCOME10' });
  return { subtotal: by(qty, 'subtotal'), row: qty.includes('¥10,960'), discount: by(coupon, 'discount'), total: by(coupon, 'total'), overlap: /data-qa="total"[^>]*style=/.test(coupon) };
}
async function remove(c: Client) {
  for (const id of [1, 4, 6]) await c.add(id);
  const html = await c.post('/cart/update', { remove: '1' });
  return { left: rows(html), notice: html.match(/「([^」]+)」をカートから削除しました/)?.[1], badge: badge(html) };
}
async function profile(c: Client) {
  await login(c);
  const html = await c.post('/mypage/profile', { name: '山田 太郎', email: 'taro@example.com', phone: '080-9999-0000' });
  return { notice: html.includes('プロフィールを更新しました'), phone: html.match(/id="pf-phone"[^>]*value="([^"]*)"/)?.[1], newsletter: /name="newsletter" checked/.test(html) };
}
async function products(c: Client) {
  const kitchen = await c.get('/products?category=kitchen');
  return { asc: cards(await c.get('/products?sort=price-asc')), kitchen: cards(kitchen), count: by(kitchen, 'result-count'), coffee: (await c.get('/thumbs/5.svg')).match(/>([^<]+)<\/text>/)?.[1] };
}
async function order(c: Client) {
  await login(c);
  await c.add(4);
  const form = await c.get('/checkout');
  const done = await c.post('/checkout', ORDER);
  return { hidden: /data-qa="co-submit"[^>]*style=/.test(form), cut: /data-qa="co-pay-total"[^>]*style=/.test(form), express: done.includes('<dd>お急ぎ便</dd>'), total: by(done, 'order-total') };
}

const FLOWS = { cart, remove, profile, products, order };
const CLEAN = {
  cart: { subtotal: '¥13,380', row: true, discount: '-¥1,338', total: '¥12,042', overlap: false },
  remove: { left: [1, 6], notice: 'ステンレス電気ケトル', badge: '2' },
  profile: { notice: true, phone: '080-9999-0000', newsletter: false },
  products: { asc: [6, 7, 10, 12, 4, 5, 11, 8], kitchen: [4, 5, 6], count: '3件の商品', coffee: '☕' },
  order: { hidden: false, cut: false, express: true, total: '¥6,410' },
};

/** 不具合ごとの、不具合なしの版との違い */
const SYMPTOMS: Record<Defect, { flow: keyof typeof FLOWS; differs: Record<string, unknown> }> = {
  'coupon-not-subtracted': { flow: 'cart', differs: { total: '¥13,380' } },
  'qty-ignored-in-total': { flow: 'cart', differs: { subtotal: '¥7,900', discount: '-¥790', total: '¥7,110' } },
  'remove-wrong-row': { flow: 'remove', differs: { left: [1, 4] } },
  'badge-stale': { flow: 'remove', differs: { badge: '3' } },
  'phone-not-saved': { flow: 'profile', differs: { phone: '090-1234-5678' } },
  'newsletter-turned-on': { flow: 'profile', differs: { newsletter: true } },
  'sort-as-text': { flow: 'products', differs: { asc: [1, 6, 2, 7, 10, 12, 4, 5] } },
  'filter-leak': { flow: 'products', differs: { kitchen: [4, 5, 6, 8], count: '4件の商品' } },
  'delivery-wrong': { flow: 'order', differs: { express: false } },
  'fee-missing': { flow: 'order', differs: { total: '¥5,480' } },
  'submit-invisible': { flow: 'order', differs: { hidden: true } },
  'total-overlapped': { flow: 'cart', differs: { overlap: true } },
  'image-mismatch': { flow: 'products', differs: { coffee: '🧣' } },
  'total-cut-off': { flow: 'order', differs: { cut: true } },
};

for (const [name, flow] of Object.entries(FLOWS)) {
  test(`不具合を指定しなければ、${name} の流れは正しく動く`, () => withShop(undefined, async (c) => assert.deepEqual(await flow(c), CLEAN[name as keyof typeof CLEAN])));
}

for (const id of Object.keys(DEFECTS) as Defect[]) {
  test(`仕込んだ不具合 ${id}：書いたところだけが変わる`, () => {
    const { flow, differs } = SYMPTOMS[id];
    return withShop(id, async (c) => assert.deepEqual(await FLOWS[flow](c), { ...CLEAN[flow], ...differs }));
  });
}

test('知らない不具合の名前は、不具合なしで立てずに、エラーにする', async () => {
  const started = startDemoServer(0, { defect: 'no-such' as Defect });
  // 断らずに立ってしまったときも、サーバーを残さない（残ると、テストが終わらない）
  void started.then((s) => s.close(), () => {});
  await assert.rejects(started, /no-such/);
});

/** 画面で見た症状。文字は正しいまま、見た目だけが変わっていること */
async function look(defect: Defect | undefined, path: string, see: (page: Page) => Promise<unknown>): Promise<unknown> {
  const server = await startDemoServer(0, { defect });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ baseURL: server.url });
    await context.request.post('/login', { form: { email: 'taro@example.com', password: 'password123' } });
    await context.request.post('/api/cart', { data: { id: 4 } });
    const page = await context.newPage();
    await page.goto(path);
    return await see(page);
  } finally {
    await browser.close();
    await server.close();
  }
}

test('仕込んだ不具合 total-overlapped：合計の金額が、上の行の文字に重なる（文字は正しいまま）', async () => {
  const see = (page: Page) => page.evaluate(() => {
    const box = (qa: string) => { const r = document.createRange(); r.selectNodeContents(document.querySelector(`[data-qa="${qa}"]`)!); return r.getBoundingClientRect(); };
    const [above, total] = [box('shipping'), box('total')];
    return { overlap: total.top < above.bottom - 8 && total.left < above.right && above.left < total.right, text: document.querySelector('[data-qa="total"]')!.textContent };
  });
  assert.deepEqual(await look(undefined, '/cart', see), { overlap: false, text: '¥5,480' });
  assert.deepEqual(await look('total-overlapped', '/cart', see), { overlap: true, text: '¥5,480' });
});

test('仕込んだ不具合 total-cut-off：支払い合計の金額が、途中で切れて見える（文字は正しいまま）', async () => {
  const see = (page: Page) => page.locator('[data-qa="co-pay-total"]').evaluate((el) => ({ cut: getComputedStyle(el).display !== 'inline' && el.scrollWidth > el.clientWidth + 10, text: el.textContent }));
  assert.deepEqual(await look(undefined, '/checkout', see), { cut: false, text: '¥5,480' });
  assert.deepEqual(await look('total-cut-off', '/checkout', see), { cut: true, text: '¥5,480' });
});

test('商品の画像は、画面の文字にも、画像のファイル名にも、中身の手がかりが出ない（画像を見ないと、間違いに気づけない）', async () => {
  const see = (page: Page) => page.evaluate(() => ({ text: document.querySelector('main')!.textContent!.match(/\p{Extended_Pictographic}/gu), images: [...document.querySelectorAll('.thumb img')].map((i) => [i.getAttribute('src'), i.getAttribute('alt'), (i as HTMLImageElement).naturalWidth > 0]) }));
  const clean = await look(undefined, '/products?category=kitchen', see);
  assert.deepEqual(clean, { text: null, images: [4, 5, 6].map((id) => [`/thumbs/${id}.svg`, '', true]) });
  assert.deepEqual(await look('image-mismatch', '/products?category=kitchen', see), clean);
});
