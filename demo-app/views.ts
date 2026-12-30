// こもれび雑貨店のHTMLテンプレート
// data-qa 属性はベンチマークの正解判定専用。エージェントはこの属性を読まない。

import { CATEGORIES, COUPONS, FEATURED_IDS, PREFECTURES, PRODUCTS, RELATED, yen } from './data.ts';
import type { CategoryId, Labels, Product, Variant } from './data.ts';
import type { Defect } from './defects.ts';

export type CartLine = { id: number; color: string; qty: number };
export type Order = {
  id: string; date: string; lines: CartLine[]; total: number; name: string; address: string;
  delivery: string; payment: string; status: string;
};
export type User = { name: string; email: string; password: string; phone: string; newsletter: boolean; orders: Order[] };
export type Session = { cart: CartLine[]; /** 仕込んだ不具合（badge-stale）で、減らさずに出す、削除の前の数 */ staleCount?: number; coupon?: string; user?: User; flash?: { kind: 'status' | 'alert'; text: string } };

export type Ctx = {
  v: Variant; L: Labels; bugs: boolean; session: Session; path: string; consent: boolean;
  /** 仕込んだ、通信エラーの出ない不具合（defects.ts） */
  defect?: Defect;
};

export function esc(s: unknown): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const THUMBS: Record<number, string> = { 1: '🎧', 2: '🎧', 3: '🔊', 4: '🫖', 5: '☕', 6: '🍵', 7: '🛋️', 8: '🪔', 9: '💡', 10: '👜', 11: '🧣', 12: '🔑' };
/** 商品の画像。文字で書くと、画像を見なくても中身が分かってしまうので、画像のファイルにする */
const thumb = (p: Product): string => `<img src="/thumbs/${p.id}.svg" alt="">`;
/** 画像の中身。ない番号なら undefined */
export function thumbSvg(id: number, defect?: Defect): string | undefined {
  const mark = THUMBS[defect === 'image-mismatch' && id === 5 ? 11 : id];
  return mark && `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text x="50" y="54" font-size="80" text-anchor="middle" dominant-baseline="middle">${mark}</text></svg>`;
}

export function cartCount(s: Session): number {
  return s.cart.reduce((n, l) => n + l.qty, 0);
}

function flash(ctx: Ctx): string {
  const f = ctx.session.flash;
  if (!f) return '';
  ctx.session.flash = undefined;
  return `<div class="flash ${f.kind}" role="${f.kind}">${esc(f.text)}</div>`;
}

function header(ctx: Ctx): string {
  const { L, v, session } = ctx;
  const count = session.staleCount ?? cartCount(session);
  const account = session.user
    ? `<a href="/mypage" data-qa="nav-mypage">${L.mypage}</a>
       <form method="post" action="/logout" class="inline"><button class="link" data-qa="nav-logout">${L.logout}</button></form>`
    : `<a href="/login" data-qa="nav-login">${L.login}</a>`;
  const nav = v === 'a'
    ? `<nav aria-label="メインメニュー" class="main-nav">
         <a href="/" data-qa="nav-home">${L.home}</a>
         <a href="/products" data-qa="nav-products">${L.products}</a>
         <a href="/contact" data-qa="nav-contact">${L.contact}</a>
       </nav>`
    : `<nav class="main-nav b">
         <a href="/products" data-qa="nav-products">${L.products}</a>
         <a href="/contact" data-qa="nav-contact">${L.contact}</a>
         <a href="/" data-qa="nav-home">${L.home}</a>
       </nav>`;
  const search = v === 'a'
    ? `<form role="search" action="/products" class="header-search">
         <input type="search" name="q" aria-label="サイト内検索" placeholder="商品を検索" data-qa="header-search-input">
         <button data-qa="header-search-btn">${L.search}</button>
       </form>`
    : `<form action="/products" class="header-search b">
         <input type="text" name="q" placeholder="キーワード" data-qa="header-search-input">
         <button class="icon" data-qa="header-search-btn">${L.search}</button>
       </form>`;
  const cart = v === 'a'
    ? `<a href="/cart" data-qa="nav-cart">${L.cart} (<span class="cart-count">${count}</span>)</a>`
    : `<a href="/cart" data-qa="nav-cart">🛒 ${L.cart}（<span class="cart-count">${count}</span>）</a>`;
  const parts = v === 'a' ? [nav, search, `<div class="account">${cart}${account}</div>`] : [search, nav, `<div class="account">${account}${cart}</div>`];
  return `<header class="site-header"><a href="/" class="logo" data-qa="logo">こもれび雑貨店</a>${parts.join('')}</header>`;
}

function footer(ctx: Ctx): string {
  return `<footer class="site-footer">
    <nav aria-label="フッター">
      <a href="/about" data-qa="footer-about">会社概要</a>
      <a href="/terms" data-qa="footer-terms">利用規約</a>
      <a href="/privacy" data-qa="footer-privacy">プライバシーポリシー</a>
      <a href="/contact" data-qa="footer-contact">${ctx.L.contact}</a>
    </nav>
    <p>© 2026 こもれび雑貨店（デモサイト）</p>
  </footer>`;
}

function consentDialog(ctx: Ctx): string {
  if (ctx.consent) return '';
  return `<div class="overlay" data-consent>
    <div role="dialog" aria-modal="true" aria-labelledby="consent-title" class="dialog" data-qa="consent-dialog">
      <h2 id="consent-title">Cookieの利用について</h2>
      <p>当サイトでは利便性の向上とアクセス解析のためにCookieを使用します。</p>
      <div class="actions">
        <button data-consent-value="min" data-qa="consent-min">${ctx.L.consentMin}</button>
        <button class="primary" data-consent-value="all" data-qa="consent-all">${ctx.L.consentAll}</button>
      </div>
    </div>
  </div>`;
}

export function layout(ctx: Ctx, title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | こもれび雑貨店</title>
<link rel="stylesheet" href="/style.css">
</head>
<body data-variant="${ctx.v}"${ctx.bugs ? ' data-bugs="1"' : ''}>
${header(ctx)}
<main id="main">
${flash(ctx)}
${body}
</main>
${footer(ctx)}
${consentDialog(ctx)}
<div id="toast" role="status" aria-live="polite"></div>
<script src="/app.js"></script>
</body>
</html>`;
}

function stockLabel(p: Product): string {
  if (p.stock === 0) return '在庫切れ';
  if (p.stock < 10) return `残りわずか（${p.stock}点）`;
  return '在庫あり';
}

export function card(ctx: Ctx, p: Product, qa = 'card'): string {
  const { L, v } = ctx;
  const add = p.stock === 0
    ? `<button disabled data-qa="${qa}-add-${p.id}">在庫切れ</button>`
    : `<button type="button" class="primary" data-add-to-cart="${p.id}" data-qa="${qa}-add-${p.id}">${L.addToCart}</button>`;
  const detail = `<a href="/products/${p.id}" class="btn" data-qa="${qa}-detail-${p.id}">${L.detail}</a>`;
  if (v === 'a') {
    return `<article class="card" aria-labelledby="${qa}-name-${p.id}">
      <div class="thumb" aria-hidden="true">${thumb(p)}</div>
      <h3 id="${qa}-name-${p.id}">${esc(p.name)}</h3>
      <p class="price">${yen(p.price)}</p>
      <div class="actions">${detail}${add}</div>
    </article>`;
  }
  return `<div class="card b">
    <div class="actions">${add}</div>
    <div class="thumb" aria-hidden="true">${thumb(p)}</div>
    <div class="title">${esc(p.name)}</div>
    <span class="price">${yen(p.price)}</span>
    ${detail}
  </div>`;
}

export function homePage(ctx: Ctx): string {
  const featured = FEATURED_IDS.map((id) => card(ctx, PRODUCTS.find((p) => p.id === id)!)).join('');
  return layout(ctx, 'トップ', `
    <section class="hero">
      <h1>暮らしに、木もれ日のような心地よさを。</h1>
      <p>毎日使いたくなる雑貨をセレクトしています。5,000円以上のお買い上げで送料無料。</p>
      <a href="/products" class="btn primary" data-qa="hero-cta">商品をさがす</a>
    </section>
    <section aria-labelledby="featured-h">
      <h2 id="featured-h">おすすめ商品</h2>
      <div class="grid">${featured}</div>
    </section>`);
}

export function productsPage(ctx: Ctx, q: string, category: string, sort: string, page: number): string {
  const { L } = ctx;
  const inCategory = (p: Product) => !category || p.category === category || (ctx.defect === 'filter-leak' && category === 'kitchen' && p.id === 8);
  let list = PRODUCTS.filter((p) => (!q || p.name.includes(q) || p.description.includes(q)) && inCategory(p));
  if (sort === 'price-asc') list = ctx.defect === 'sort-as-text' ? [...list].sort((a, b) => (String(a.price) < String(b.price) ? -1 : 1)) : [...list].sort((a, b) => a.price - b.price);
  if (sort === 'price-desc') list = [...list].sort((a, b) => b.price - a.price);
  if (sort === 'rating') list = [...list].sort((a, b) => b.rating - a.rating);
  const perPage = 8;
  const pages = Math.max(1, Math.ceil(list.length / perPage));
  page = Math.min(Math.max(1, page), pages);
  const shown = list.slice((page - 1) * perPage, page * perPage);
  const catName = category ? (ctx.bugs && category === 'kitchen' ? undefined : CATEGORIES[category as CategoryId]) : 'すべて';
  const qs = (p: number) => {
    const u = new URLSearchParams();
    if (q) u.set('q', q);
    if (category) u.set('category', category);
    if (sort) u.set('sort', sort);
    u.set('page', String(p));
    return '/products?' + u.toString();
  };
  const pager = pages > 1 ? `<nav aria-label="ページ送り" class="pager">
      ${page > 1 ? `<a href="${qs(page - 1)}" data-qa="pager-prev">${L.prev}</a>` : ''}
      ${Array.from({ length: pages }, (_, i) => i + 1).map((n) => `<a href="${qs(n)}"${n === page ? ' aria-current="page"' : ''} data-qa="pager-${n}">${n}</a>`).join('')}
      ${page < pages ? `<a href="${qs(page + 1)}" data-qa="pager-next">${L.next}</a>` : ''}
    </nav>` : '';
  const opt = (value: string, label: string, cur: string) => `<option value="${value}"${value === cur ? ' selected' : ''}>${label}</option>`;
  return layout(ctx, L.products, `
    <h1>${esc(catName)}の商品</h1>
    <form class="filters" action="/products">
      <label>キーワード <input type="text" name="q" value="${esc(q)}" data-qa="filter-q"></label>
      <label>カテゴリ <select name="category" data-qa="filter-category">
        ${opt('', 'すべて', category)}${Object.entries(CATEGORIES).map(([k, v]) => opt(k, v, category)).join('')}
      </select></label>
      <label>並び替え <select name="sort" data-qa="filter-sort">
        ${opt('', 'おすすめ順', sort)}${opt('price-asc', '価格の安い順', sort)}${opt('price-desc', '価格の高い順', sort)}${opt('rating', '評価の高い順', sort)}
      </select></label>
      <button data-qa="filter-submit">${L.filter}</button>
    </form>
    <p class="count" data-qa="result-count">${list.length}件の商品</p>
    ${shown.length ? `<div class="grid">${shown.map((p) => card(ctx, p)).join('')}</div>` : '<p class="empty">条件に合う商品が見つかりませんでした。</p>'}
    ${pager}`);
}

export function productPage(ctx: Ctx, p: Product): string {
  const { L, v } = ctx;
  const desc = ctx.bugs && p.id === 4 ? '{{product.description}}' : esc(p.description);
  const colors = p.colors.map((c, i) => `<label class="radio"><input type="radio" name="color" value="${esc(c)}"${i === 0 ? ' checked' : ''} data-qa="color-${i}"> ${esc(c)}</label>`).join('');
  const related = (RELATED[p.id] ?? []).map((id) => card(ctx, PRODUCTS.find((x) => x.id === id)!, 'related')).join('');
  const addBtn = p.stock === 0
    ? `<button type="button" disabled data-qa="detail-add">在庫切れ</button>`
    : `<button type="button" class="primary" data-add-to-cart="${p.id}" data-from-form data-qa="detail-add">${L.addToCart}</button>`;
  const qtyLabel = v === 'a' ? '<label for="qty">数量</label>' : '<span class="label">数量</span>';
  const qtyAttrs = v === 'a' ? 'id="qty"' : 'aria-label="個数"';
  return layout(ctx, p.name, `
    <nav aria-label="パンくずリスト" class="breadcrumb"><ol>
      <li><a href="/" data-qa="bc-home">${L.home}</a></li>
      <li><a href="/products" data-qa="bc-products">${L.products}</a></li>
      <li><a href="/products?category=${p.category}" data-qa="bc-category">${CATEGORIES[p.category]}</a></li>
      <li aria-current="page">${esc(p.name)}</li>
    </ol></nav>
    <section class="detail">
      <div class="thumb big" aria-hidden="true">${thumb(p)}</div>
      <div>
        <h1>${esc(p.name)}</h1>
        <p class="price">${yen(p.price)}<small>（税込）</small></p>
        <p>評価 ★${p.rating.toFixed(1)}　<span class="stock">${stockLabel(p)}</span></p>
        <form class="buy" onsubmit="return false">
          <fieldset><legend>カラー</legend>${colors}</fieldset>
          <div class="qty">${qtyLabel}<input ${qtyAttrs} name="qty" type="number" min="1" max="10" value="1" data-qa="qty"></div>
          <div class="actions">
            ${addBtn}
            <button type="button" aria-pressed="false" data-favorite data-label-on="${L.favorited}" data-qa="detail-fav">${L.favorite}</button>
          </div>
        </form>
      </div>
    </section>
    <section class="tabs">
      <div role="tablist" aria-label="商品情報">
        <button role="tab" id="tab-desc" aria-selected="true" aria-controls="panel-desc" data-qa="tab-desc">商品説明</button>
        <button role="tab" id="tab-spec" aria-selected="false" aria-controls="panel-spec" data-qa="tab-spec">仕様</button>
        <button role="tab" id="tab-review" aria-selected="false" aria-controls="panel-review" data-qa="tab-review">レビュー（3件）</button>
      </div>
      <div role="tabpanel" id="panel-desc" aria-labelledby="tab-desc"><p data-qa="description">${desc}</p></div>
      <div role="tabpanel" id="panel-spec" aria-labelledby="tab-spec" hidden><table>${p.specs.map(([k, val]) => `<tr><th>${esc(k)}</th><td>${esc(val)}</td></tr>`).join('')}</table></div>
      <div role="tabpanel" id="panel-review" aria-labelledby="tab-review" hidden>
        <ul class="reviews"><li>★5 毎日使っています。</li><li>★4 色がとても素敵です。</li><li>★4 思ったより小さめでした。</li></ul>
      </div>
    </section>
    <section aria-labelledby="related-h">
      <h2 id="related-h">関連商品</h2>
      <div class="grid small">${related}</div>
    </section>`);
}

export function cartTotals(ctx: Ctx): { subtotal: number; discount: number; shipping: number; total: number } {
  const s = ctx.session;
  const subtotal = s.cart.reduce((n, l) => n + PRODUCTS.find((p) => p.id === l.id)!.price * (ctx.defect === 'qty-ignored-in-total' ? 1 : l.qty), 0);
  const rate = s.coupon ? (COUPONS[s.coupon] ?? 0) : 0;
  const discount = Math.floor(subtotal * rate);
  const shipping = subtotal - discount >= 5000 || subtotal === 0 ? 0 : 550;
  return { subtotal, discount, shipping, total: subtotal - (ctx.defect === 'coupon-not-subtracted' ? 0 : discount) + shipping };
}

/** 配送方法と支払い方法でかかる手数料（円） */
const FEES: Record<string, number> = { express: 600, scheduled: 300, cod: 330 };
/** 選んだものの手数料。画面の表示にも、注文の合計にも、これを使う */
export function feeOf(ctx: Ctx, choice: string | undefined): number {
  return ctx.defect === 'fee-missing' ? 0 : (FEES[choice ?? ''] ?? 0);
}

export function cartPage(ctx: Ctx): string {
  const { L, v, session } = ctx;
  if (!session.cart.length) {
    return layout(ctx, L.cart, `<h1>${L.cart}</h1><p class="empty" data-qa="cart-empty">カートに商品が入っていません。</p>
      <a href="/products" class="btn" data-qa="cart-continue">${L.continueShopping}</a>`);
  }
  const rows = session.cart.map((l, i) => {
    const p = PRODUCTS.find((x) => x.id === l.id)!;
    const qtyAria = v === 'a' ? `${p.name}の数量` : '数量';
    return `<tr data-qa="cart-row-${p.id}">
      <td><a href="/products/${p.id}">${esc(p.name)}</a><br><small>カラー: ${esc(l.color)}</small></td>
      <td>${yen(p.price)}</td>
      <td><input type="number" name="qty_${i}" value="${l.qty}" min="0" max="10" aria-label="${esc(qtyAria)}" data-qa="cart-qty-${p.id}"></td>
      <td>${yen(p.price * l.qty)}</td>
      <td><button name="remove" value="${i}" class="link danger" data-qa="cart-remove-${p.id}">${L.remove}</button></td>
    </tr>`;
  }).join('');
  const t = cartTotals(ctx);
  const showTotal = ctx.bugs && session.cart.some((l) => l.id === 5) ? '¥NaN' : yen(t.total);
  const overlapped = ctx.defect === 'total-overlapped' ? ' style="margin-top:-1.9em"' : '';
  return layout(ctx, L.cart, `
    <h1>${L.cart}</h1>
    <form method="post" action="/cart/update">
      <table class="cart">
        <thead><tr><th>商品</th><th>単価</th><th>数量</th><th>小計</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <button data-qa="cart-update">${L.updateQty}</button>
    </form>
    <form method="post" action="/cart/coupon" class="coupon">
      <label for="coupon">クーポンコード</label>
      <input id="coupon" name="code" value="${esc(session.coupon ?? '')}" data-qa="coupon-input">
      <button data-qa="coupon-apply">${L.apply}</button>
    </form>
    <dl class="totals">
      <dt>小計</dt><dd data-qa="subtotal">${yen(t.subtotal)}</dd>
      ${t.discount ? `<dt>割引</dt><dd data-qa="discount">-${yen(t.discount)}</dd>` : ''}
      <dt>送料</dt><dd data-qa="shipping">${t.shipping ? yen(t.shipping) : '無料'}</dd>
      <dt${overlapped}>合計</dt><dd data-qa="total"${overlapped}><strong>${showTotal}</strong></dd>
    </dl>
    <div class="actions">
      <a href="/products" class="btn" data-qa="cart-continue">${L.continueShopping}</a>
      <a href="/checkout" class="btn primary" data-qa="cart-checkout">${L.checkout}</a>
    </div>`);
}

export function loginPage(ctx: Ctx, next: string, error?: string, email = ''): string {
  const { L, v } = ctx;
  const emailId = v === 'a' ? 'email' : 'login-email';
  return layout(ctx, L.login, `
    <section class="narrow">
      <h1>${L.login}</h1>
      ${error ? `<div class="flash alert" role="alert">${esc(error)}</div>` : ''}
      <form method="post" action="/login" class="stack">
        <input type="hidden" name="next" value="${esc(next)}">
        <label for="${emailId}">${L.email}</label>
        <input id="${emailId}" name="email" type="email" autocomplete="username" value="${esc(email)}" data-qa="login-email">
        <label for="password">${L.password}</label>
        <input id="password" name="password" type="password" autocomplete="current-password" data-qa="login-password">
        <label class="check"><input type="checkbox" name="remember" data-qa="login-remember"> ログイン状態を保持する</label>
        <button class="primary" data-qa="login-submit">${L.login}</button>
      </form>
      <p><a href="/password-reset" data-qa="login-forgot">パスワードをお忘れの方はこちら</a></p>
      <p>はじめての方は <a href="/signup" data-qa="login-signup">${L.signup}</a></p>
    </section>`);
}

export function signupPage(ctx: Ctx, errors: string[] = [], values: Record<string, string> = {}): string {
  const { L } = ctx;
  return layout(ctx, L.signup, `
    <section class="narrow">
      <h1>${L.signup}</h1>
      ${errors.length ? `<div class="flash alert" role="alert"><ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : ''}
      <form method="post" action="/signup" class="stack">
        <label for="su-name">${L.fullName}</label><input id="su-name" name="name" value="${esc(values.name ?? '')}" data-qa="signup-name">
        <label for="su-email">${L.email}</label><input id="su-email" name="email" type="email" value="${esc(values.email ?? '')}" data-qa="signup-email">
        <label for="su-pass">${L.password}（8文字以上）</label><input id="su-pass" name="password" type="password" data-qa="signup-password">
        <label for="su-pass2">${L.password}（確認用）</label><input id="su-pass2" name="password2" type="password" data-qa="signup-password2">
        <label class="check"><input type="checkbox" name="agree" data-qa="signup-agree"> <span><a href="/terms" target="_blank">利用規約</a>に同意する</span></label>
        <label class="check"><input type="checkbox" name="newsletter" data-qa="signup-newsletter"> メールマガジンを受け取る</label>
        <button class="primary" data-qa="signup-submit">${L.register}</button>
      </form>
    </section>`);
}

export function checkoutPage(ctx: Ctx, errors: string[] = [], values: Record<string, string> = {}): string {
  const { L, session } = ctx;
  const u = session.user!;
  const val = (k: string, d = '') => esc(values[k] ?? d);
  const t = cartTotals(ctx);
  const radio = (name: string, value: string, label: string, def: string, qa: string) =>
    `<label class="radio"><input type="radio" name="${name}" value="${value}"${(values[name] ?? def) === value ? ' checked' : ''} data-fee="${feeOf(ctx, value)}" data-qa="${qa}"> ${label}</label>`;
  const fee = feeOf(ctx, values.delivery) + feeOf(ctx, values.payment);
  return layout(ctx, 'ご注文手続き', `
    <h1>ご注文手続き</h1>
    ${errors.length ? `<div class="flash alert" role="alert"><p>入力内容を確認してください。</p><ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : ''}
    <form method="post" action="/checkout" class="checkout">
      <fieldset>
        <legend>お届け先</legend>
        <label for="co-name">${L.fullName}</label><input id="co-name" name="name" value="${val('name', u.name)}" data-qa="co-name">
        <label for="co-zip">${L.zip}</label><input id="co-zip" name="zip" placeholder="123-4567" value="${val('zip')}" data-qa="co-zip">
        <label for="co-pref">都道府県</label>
        <select id="co-pref" name="pref" data-qa="co-pref">
          <option value="">選択してください</option>
          ${PREFECTURES.map((p) => `<option${values.pref === p ? ' selected' : ''}>${p}</option>`).join('')}
        </select>
        <label for="co-addr">市区町村・番地</label><input id="co-addr" name="address" value="${val('address')}" data-qa="co-address">
        <label for="co-bldg">建物名・部屋番号（任意）</label><input id="co-bldg" name="building" value="${val('building')}" data-qa="co-building">
        <label for="co-tel">${L.phone}</label><input id="co-tel" name="phone" type="tel" value="${val('phone', u.phone)}" data-qa="co-phone">
      </fieldset>
      <fieldset>
        <legend>配送方法</legend>
        ${radio('delivery', 'normal', '通常配送（3〜5日）', 'normal', 'co-delivery-normal')}
        ${radio('delivery', 'express', 'お急ぎ便（翌日お届け・+¥600）', 'normal', 'co-delivery-express')}
        ${radio('delivery', 'scheduled', '日時指定（+¥300）', 'normal', 'co-delivery-scheduled')}
        <div class="when-scheduled" hidden>
          <label for="co-slot">お届け時間帯</label>
          <select id="co-slot" name="slot" data-qa="co-slot">
            <option>午前中</option><option>14〜16時</option><option>16〜18時</option><option>18〜20時</option><option>19〜21時</option>
          </select>
        </div>
      </fieldset>
      <fieldset>
        <legend>お支払い方法</legend>
        ${radio('payment', 'card', 'クレジットカード', 'card', 'co-pay-card')}
        ${radio('payment', 'cod', '代金引換（手数料+¥330）', 'card', 'co-pay-cod')}
        ${radio('payment', 'konbini', 'コンビニ払い', 'card', 'co-pay-konbini')}
        <div class="when-card">
          <label for="co-cc">カード番号</label><input id="co-cc" name="cc" inputmode="numeric" placeholder="1234 5678 9012 3456" value="${val('cc')}" data-qa="co-cc">
          <label for="co-exp">有効期限（MM/YY）</label><input id="co-exp" name="exp" placeholder="MM/YY" value="${val('exp')}" data-qa="co-exp">
          <label for="co-cvc">セキュリティコード</label><input id="co-cvc" name="cvc" inputmode="numeric" value="${val('cvc')}" data-qa="co-cvc">
        </div>
      </fieldset>
      <section class="summary" aria-labelledby="sum-h">
        <h2 id="sum-h">ご注文内容</h2>
        <ul>${session.cart.map((l) => { const p = PRODUCTS.find((x) => x.id === l.id)!; return `<li>${esc(p.name)}（${esc(l.color)}）× ${l.qty}</li>`; }).join('')}</ul>
        <p>商品合計（割引・送料込み）: <span data-qa="co-total">${yen(t.total)}</span></p>
        <p>配送方法・お支払い方法の手数料: <span data-qa="co-fee" data-fee-total>${yen(fee)}</span></p>
        <p>お支払い合計: <strong data-qa="co-pay-total" data-pay-total="${t.total}"${ctx.defect === 'total-cut-off' ? ' style="display:inline-block;width:2.2em;overflow:hidden;white-space:nowrap;vertical-align:bottom"' : ''}>${yen(t.total + fee)}</strong></p>
      </section>
      <label class="check"><input type="checkbox" name="confirm" data-qa="co-confirm"> 注文内容を確認しました</label>
      <button class="primary big" data-qa="co-submit"${ctx.defect === 'submit-invisible' ? ' style="background:#fff;color:#fff;border-color:#fff"' : ''}>${L.placeOrder}</button>
    </form>`);
}

export function orderPage(ctx: Ctx, o: Order, done: boolean): string {
  return layout(ctx, done ? 'ご注文完了' : `注文詳細 ${o.id}`, `
    <section class="narrow">
      <h1>${done ? 'ご注文ありがとうございました' : `注文詳細 ${esc(o.id)}`}</h1>
      ${done ? '<p>ご登録のメールアドレスに確認メールをお送りしました。</p>' : ''}
      <dl class="order">
        <dt>注文番号</dt><dd data-qa="order-id">${esc(o.id)}</dd>
        <dt>注文日</dt><dd>${esc(o.date)}</dd>
        <dt>お届け先</dt><dd>${esc(o.name)} 様　${esc(o.address)}</dd>
        <dt>配送方法</dt><dd>${esc(o.delivery)}</dd>
        <dt>お支払い方法</dt><dd>${esc(o.payment)}</dd>
        <dt>合計</dt><dd data-qa="order-total">${yen(o.total)}</dd>
      </dl>
      <ul>${o.lines.map((l) => { const p = PRODUCTS.find((x) => x.id === l.id)!; return `<li>${esc(p.name)}（${esc(l.color)}）× ${l.qty}</li>`; }).join('')}</ul>
      <p><a href="/mypage" data-qa="order-to-mypage">マイページで注文履歴を見る</a>　<a href="/" data-qa="order-to-top">トップへ戻る</a></p>
    </section>`);
}

export function mypage(ctx: Ctx): string {
  const { L, session } = ctx;
  const u = session.user!;
  const orders = ctx.bugs ? [] : u.orders;
  const table = orders.length
    ? `<table class="orders"><thead><tr><th>注文番号</th><th>注文日</th><th>合計</th><th>状態</th><th></th></tr></thead><tbody>
        ${[...orders].reverse().map((o) => `<tr><td>${esc(o.id)}</td><td>${esc(o.date)}</td><td>${yen(o.total)}</td><td>${esc(o.status)}</td>
          <td><a href="/orders/${esc(o.id)}" data-qa="order-detail-${esc(o.id)}">詳細</a></td></tr>`).join('')}
      </tbody></table>`
    : '<p class="empty" data-qa="orders-empty">注文履歴はありません。</p>';
  return layout(ctx, L.mypage, `
    <h1>${L.mypage}</h1>
    <p data-qa="greeting">${esc(u.name)} さん、こんにちは。</p>
    <nav aria-label="マイページメニュー" class="sub-nav">
      <a href="/mypage/profile" data-qa="mypage-profile">プロフィール編集</a>
      <a href="/cart" data-qa="mypage-cart">${L.cart}を見る</a>
    </nav>
    <section aria-labelledby="orders-h">
      <h2 id="orders-h">注文履歴</h2>
      ${table}
    </section>`);
}

/** values は、入力の誤りで戻すときの、入れた値 */
export function profilePage(ctx: Ctx, errors: string[] = [], values?: Record<string, string>): string {
  const { L, session } = ctx;
  const u = session.user!;
  const val = (k: 'name' | 'email' | 'phone') => esc(values ? values[k] ?? '' : u[k]);
  return layout(ctx, 'プロフィール編集', `
    <section class="narrow">
      <h1>プロフィール編集</h1>
      ${errors.length ? `<div class="flash alert" role="alert"><ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : ''}
      <form method="post" action="/mypage/profile" class="stack">
        <label for="pf-name">${L.fullName}</label><input id="pf-name" name="name" value="${val('name')}" data-qa="pf-name">
        <label for="pf-email">${L.email}</label><input id="pf-email" name="email" type="email" value="${val('email')}" data-qa="pf-email">
        <label for="pf-phone">${L.phone}</label><input id="pf-phone" name="phone" value="${val('phone')}" data-qa="pf-phone">
        <label class="check"><input type="checkbox" name="newsletter"${(values ? values.newsletter : u.newsletter) ? ' checked' : ''} data-qa="pf-newsletter"> メールマガジンを受け取る</label>
        <button class="primary" data-qa="pf-save">${L.save}</button>
      </form>
      <p><a href="/mypage" data-qa="pf-back">マイページに戻る</a></p>
    </section>`);
}

export function contactPage(ctx: Ctx, errors: string[] = [], values: Record<string, string> = {}): string {
  const { L } = ctx;
  const val = (k: string) => esc(values[k] ?? '');
  const kinds = ['商品について', '注文・配送について', '返品・交換について', 'その他'];
  return layout(ctx, L.contact, `
    <section class="narrow">
      <h1>${L.contact}</h1>
      ${errors.length ? `<div class="flash alert" role="alert"><ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : ''}
      <form method="post" action="/contact" class="stack">
        <label for="ct-kind">お問い合わせの種類</label>
        <select id="ct-kind" name="kind" data-qa="ct-kind">
          <option value="">選択してください</option>${kinds.map((k) => `<option${values.kind === k ? ' selected' : ''}>${k}</option>`).join('')}
        </select>
        <label for="ct-name">${L.fullName}</label><input id="ct-name" name="name" value="${val('name')}" data-qa="ct-name">
        <label for="ct-email">${L.email}</label><input id="ct-email" name="email" type="email" value="${val('email')}" data-qa="ct-email">
        <label for="ct-order">注文番号（お持ちの場合）</label><input id="ct-order" name="order" value="${val('order')}" data-qa="ct-order">
        <label for="ct-subject">件名</label><input id="ct-subject" name="subject" value="${val('subject')}" data-qa="ct-subject">
        <label for="ct-body">お問い合わせ内容</label><textarea id="ct-body" name="body" rows="6" data-qa="ct-body">${val('body')}</textarea>
        <label class="check"><input type="checkbox" name="agree" data-qa="ct-agree"> 個人情報の取り扱いに同意する</label>
        <button class="primary" data-qa="ct-submit">${L.send}</button>
      </form>
    </section>`);
}

export function contactDonePage(ctx: Ctx, ticket: string): string {
  return layout(ctx, 'お問い合わせ完了', `
    <section class="narrow">
      <h1>お問い合わせを受け付けました</h1>
      <p>受付番号 <strong data-qa="ticket">${esc(ticket)}</strong>。2営業日以内に担当者よりご連絡します。</p>
      <a href="/" class="btn" data-qa="ct-done-top">トップへ戻る</a>
    </section>`);
}

export function adminProductsPage(ctx: Ctx): string {
  const { L, v } = ctx;
  const rows = PRODUCTS.map((p) => `<tr data-qa="admin-row-${p.id}">
      <td>${p.id}</td><td>${esc(p.name)}</td><td>${yen(p.price)}</td><td>${p.stock}</td>
      <td><button role="switch" aria-checked="true" aria-label="${v === 'a' ? esc(p.name) + 'を公開' : '公開'}" class="switch" data-qa="admin-publish-${p.id}"></button></td>
      <td><a href="/admin/products/${p.id}/edit" data-qa="admin-edit-${p.id}">${L.edit}</a>
          <button class="link danger" data-delete="${p.id}" data-name="${esc(p.name)}" data-qa="admin-delete-${p.id}">${L.remove}</button></td>
    </tr>`).join('');
  return layout(ctx, '商品管理', `
    <h1>商品管理</h1>
    <p><a href="/admin/products/new" class="btn primary" data-qa="admin-new">${L.addProduct}</a></p>
    <table class="admin">
      <thead><tr><th>ID</th><th>商品名</th><th>価格</th><th>在庫</th><th>公開</th><th>操作</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="overlay" hidden data-delete-dialog>
      <div role="alertdialog" aria-modal="true" aria-labelledby="del-title" aria-describedby="del-desc" class="dialog" data-qa="delete-dialog">
        <h2 id="del-title">商品の削除</h2>
        <p id="del-desc">本当に削除しますか？</p>
        <div class="actions">
          <button data-delete-cancel data-qa="delete-cancel">${L.cancel}</button>
          <button class="danger" data-delete-confirm data-qa="delete-confirm">${L.confirmDelete}</button>
        </div>
      </div>
    </div>`);
}

export function adminEditPage(ctx: Ctx, p: Product | undefined, saved: boolean): string {
  const { L } = ctx;
  const title = p ? `「${p.name}」の編集` : '商品の新規作成';
  return layout(ctx, title, `
    <section class="narrow">
      <h1>${esc(title)}</h1>
      ${saved ? '<div class="flash status" role="status">保存しました</div>' : ''}
      <form method="post" class="stack">
        <label for="ad-name">商品名</label><input id="ad-name" name="name" value="${esc(p?.name ?? '')}" data-qa="ad-name">
        <label for="ad-price">価格（円）</label><input id="ad-price" name="price" type="number" value="${p?.price ?? ''}" data-qa="ad-price">
        <label for="ad-stock">在庫数</label><input id="ad-stock" name="stock" type="number" value="${p?.stock ?? ''}" data-qa="ad-stock">
        <label for="ad-cat">カテゴリ</label>
        <select id="ad-cat" name="category" data-qa="ad-category">${Object.entries(CATEGORIES).map(([k, n]) => `<option value="${k}"${p?.category === k ? ' selected' : ''}>${n}</option>`).join('')}</select>
        <label for="ad-desc">説明</label><textarea id="ad-desc" name="description" rows="4" data-qa="ad-description">${esc(p?.description ?? '')}</textarea>
        <button class="primary" data-qa="ad-save">${L.save}</button>
      </form>
      <p><a href="/admin/products" data-qa="ad-back">商品管理に戻る</a></p>
    </section>`);
}

export function staticPage(ctx: Ctx, title: string, text: string): string {
  return layout(ctx, title, `<section class="narrow"><h1>${esc(title)}</h1><p>${esc(text)}</p></section>`);
}

export function passwordResetPage(ctx: Ctx, sent: boolean): string {
  return layout(ctx, 'パスワード再設定', `
    <section class="narrow">
      <h1>パスワード再設定</h1>
      ${sent ? '<div class="flash status" role="status">再設定用のメールを送信しました。</div>' : ''}
      <form method="post" action="/password-reset" class="stack">
        <label for="pr-email">${ctx.L.email}</label><input id="pr-email" name="email" type="email" data-qa="pr-email">
        <button class="primary" data-qa="pr-submit">再設定メールを送る</button>
      </form>
    </section>`);
}

export function notFoundPage(ctx: Ctx): string {
  return layout(ctx, 'ページが見つかりません', `
    <section class="narrow">
      <h1>ページが見つかりません</h1>
      <p>お探しのページは移動または削除された可能性があります。</p>
      <a href="/" class="btn" data-qa="nf-top">トップへ戻る</a>
    </section>`);
}

export function serverErrorPage(): string {
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>500 Internal Server Error</title></head>
<body><h1>Internal Server Error</h1><p>The server encountered an unexpected condition. (TypeError: Cannot read properties of undefined (reading 'trim'))</p></body></html>`;
}
