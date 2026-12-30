// 公開されているテスト自動化の練習用サイトのうち、ベンチマークに使う画面
//
// どのサイトも「自動テストの練習に使ってよい」と公開されているもの。
// 画面を開いて状態を記録するだけで、記録の後に何かを送信・変更することはない
// （ログインと、カートに入れるなどの準備操作だけは行う）。

import type { BrowserContext, Page } from 'playwright';

export type Site = {
  id: string;
  name: string;
  base: string;
  lang: 'ja' | 'en';
  /** ログインが必要な画面のために、別のコンテキストで1回だけ行う */
  login?: (page: Page) => Promise<void>;
};

export type PublicPage = {
  id: string;
  site: string;
  path: string;
  auth?: boolean;
  /** 画面を開いたあと、記録の前に行う操作 */
  prepare?: (page: Page) => Promise<void>;
  /** 画面が描画し終わったとみなす要素 */
  ready?: string;
};

export const SITES: Site[] = [
  {
    id: 'hotel', name: 'HOTEL PLANISPHERE', base: 'https://hotel-example-site.takeyaqa.dev', lang: 'ja',
    login: async (p) => {
      await p.goto('https://hotel-example-site.takeyaqa.dev/ja/login.html');
      await p.fill('#email', 'ichiro@example.com');
      await p.fill('#password', 'password');
      await p.click('#login-button');
      await p.waitForURL(/mypage/);
    },
  },
  {
    id: 'toolshop', name: 'Practice Software Testing (Toolshop)', base: 'https://practicesoftwaretesting.com', lang: 'en',
    login: async (p) => {
      await p.goto('https://practicesoftwaretesting.com/auth/login');
      await p.fill('[data-test=email]', 'customer@practicesoftwaretesting.com');
      await p.fill('[data-test=password]', 'welcome01');
      await p.click('[data-test=login-submit]');
      await p.waitForURL(/account/, { timeout: 20000 });
    },
  },
  {
    id: 'orangehrm', name: 'OrangeHRM（デモ）', base: 'https://opensource-demo.orangehrmlive.com', lang: 'en',
    login: async (p) => {
      await p.goto('https://opensource-demo.orangehrmlive.com/web/index.php/auth/login');
      await p.fill('input[name=username]', 'Admin');
      await p.fill('input[name=password]', 'admin123');
      await p.click('button[type=submit]');
      await p.waitForURL(/dashboard/, { timeout: 30000 });
    },
  },
  {
    id: 'sauce', name: 'Sauce Demo', base: 'https://www.saucedemo.com', lang: 'en',
    login: async (p) => {
      await p.goto('https://www.saucedemo.com/');
      await p.fill('#user-name', 'standard_user');
      await p.fill('#password', 'secret_sauce');
      await p.click('#login-button');
      await p.waitForURL(/inventory/);
    },
  },
  { id: 'autoex', name: 'Automation Exercise', base: 'https://automationexercise.com', lang: 'en' },
  { id: 'demoqa', name: 'DemoQA', base: 'https://demoqa.com', lang: 'en' },
];

const click = (sel: string) => async (p: Page) => {
  await p.locator(sel).first().click();
  await p.waitForLoadState('domcontentloaded');
};

export const PAGES: PublicPage[] = [
  // ---- HOTEL PLANISPHERE（日本語） ----
  { id: 'hotel-top', site: 'hotel', path: '/ja/index.html' },
  { id: 'hotel-plans', site: 'hotel', path: '/ja/plans.html', ready: '.card-title' },
  { id: 'hotel-reserve', site: 'hotel', path: '/ja/reserve.html?plan-id=0', ready: '#date' },
  { id: 'hotel-login', site: 'hotel', path: '/ja/login.html' },
  { id: 'hotel-signup', site: 'hotel', path: '/ja/signup.html' },
  { id: 'hotel-mypage', site: 'hotel', path: '/ja/mypage.html', auth: true, ready: '#email' },
  { id: 'hotel-plans-member', site: 'hotel', path: '/ja/plans.html', auth: true, ready: '.card-title' },

  // ---- Toolshop ----
  { id: 'toolshop-home', site: 'toolshop', path: '/', ready: '[data-test=product-name]' },
  {
    id: 'toolshop-product', site: 'toolshop', path: '/', ready: '[data-test=product-name]',
    prepare: async (p) => {
      await p.locator('[data-test=product-name]').first().click();
      await p.waitForSelector('[data-test=add-to-cart]');
    },
  },
  { id: 'toolshop-login', site: 'toolshop', path: '/auth/login', ready: '[data-test=email]' },
  { id: 'toolshop-register', site: 'toolshop', path: '/auth/register', ready: '[data-test=first-name]' },
  { id: 'toolshop-contact', site: 'toolshop', path: '/contact', ready: '[data-test=first-name], [data-test=subject]' },
  { id: 'toolshop-account', site: 'toolshop', path: '/account', auth: true, ready: '[data-test=nav-profile]' },

  // ---- OrangeHRM ----
  { id: 'hrm-login', site: 'orangehrm', path: '/web/index.php/auth/login', ready: 'input[name=username]' },
  { id: 'hrm-dashboard', site: 'orangehrm', path: '/web/index.php/dashboard/index', auth: true, ready: '.orangehrm-quick-launch-card' },
  { id: 'hrm-pim', site: 'orangehrm', path: '/web/index.php/pim/viewEmployeeList', auth: true, ready: '.oxd-table-card' },
  { id: 'hrm-admin', site: 'orangehrm', path: '/web/index.php/admin/viewSystemUsers', auth: true, ready: '.oxd-table-card' },
  { id: 'hrm-leave', site: 'orangehrm', path: '/web/index.php/leave/viewLeaveList', auth: true, ready: '.oxd-table-filter' },
  { id: 'hrm-addemp', site: 'orangehrm', path: '/web/index.php/pim/addEmployee', auth: true, ready: 'input[name=firstName]' },

  // ---- Sauce Demo ----
  { id: 'sauce-login', site: 'sauce', path: '/', ready: '#user-name' },
  { id: 'sauce-inventory', site: 'sauce', path: '/inventory.html', auth: true, ready: '.inventory_item' },
  {
    id: 'sauce-cart', site: 'sauce', path: '/inventory.html', auth: true, ready: '.inventory_item',
    prepare: async (p) => {
      await p.click('#add-to-cart-sauce-labs-backpack');
      await p.click('#add-to-cart-sauce-labs-bolt-t-shirt');
      await click('.shopping_cart_link')(p);
      await p.waitForSelector('.cart_item');
    },
  },
  {
    id: 'sauce-checkout', site: 'sauce', path: '/cart.html', auth: true, ready: '#checkout',
    prepare: async (p) => {
      await p.click('#checkout');
      await p.waitForSelector('#first-name');
    },
  },
  {
    id: 'sauce-menu', site: 'sauce', path: '/inventory.html', auth: true, ready: '.inventory_item',
    prepare: async (p) => {
      await p.click('#react-burger-menu-btn');
      await p.waitForSelector('#logout_sidebar_link', { state: 'visible' });
    },
  },

  // ---- Automation Exercise（商品数が多く、広告がある） ----
  { id: 'autoex-home', site: 'autoex', path: '/', ready: '.features_items' },
  { id: 'autoex-products', site: 'autoex', path: '/products', ready: '#search_product' },
  { id: 'autoex-login', site: 'autoex', path: '/login', ready: '[data-qa=login-email]' },
  { id: 'autoex-contact', site: 'autoex', path: '/contact_us', ready: '[data-qa=name]' },
  { id: 'autoex-detail', site: 'autoex', path: '/product_details/1', ready: '#quantity' },

  // ---- DemoQA（独自の部品が多い） ----
  { id: 'demoqa-form', site: 'demoqa', path: '/automation-practice-form', ready: '#firstName' },
  { id: 'demoqa-webtables', site: 'demoqa', path: '/webtables', ready: '#searchBox' },
  { id: 'demoqa-textbox', site: 'demoqa', path: '/text-box', ready: '#userName' },
  { id: 'demoqa-books', site: 'demoqa', path: '/books', ready: '#searchBox' },
];

/** 広告・計測のスクリプトは読み込まない（記録を安定させ、相手サイトの負荷も減らす） */
export async function blockThirdParty(context: BrowserContext): Promise<void> {
  const BLOCK = /(googlesyndication|doubleclick|adservice|googletagservices|google-analytics|googletagmanager|adsystem|amazon-adsystem|criteo|taboola|outbrain|pubmatic|rubiconproject|adnxs|moatads|fundingchoices|plausible\.io|hotjar|clarity\.ms|facebook\.net)/;
  await context.route(BLOCK, (r) => r.abort());
}
