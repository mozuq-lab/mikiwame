// 調整に使っていない、初見の公開サイト（どれも、自動テストの練習用に公開されているもの）
//
// ふだんの604問（pages.ts・cases.ts）は、見ながら絞り込みや説明を直してきたので、初めて見るサイトでの精度は分からない。
// ここの画面と問題は、モデルに解かせる前に書き終え、結果を見てから直さない。直しの材料に使ったら、もう初見ではない
// （そのときは pages.ts・cases.ts に移し、別のサイトを足す）。
//
//   node bench/public/capture.ts --unseen [--dump <dir>]
//   node bench/public/run.ts --fixtures bench/public/unseen-fixtures.json --embed embeddinggemma --only ground --id none

import type { Page } from 'playwright';
import type { GroundSpec } from './cases.ts';
import type { PublicPage, Site } from './pages.ts';

const BANK = '/angularJs-protractor/BankingProject/#';

export const UNSEEN_SITES: Site[] = [
  { id: 'bstack', name: 'BrowserStack Demo', base: 'https://bstackdemo.com', lang: 'en' },
  { id: 'xyzbank', name: 'XYZ Bank（GlobalSQA）', base: 'https://www.globalsqa.com', lang: 'en' },
  {
    id: 'parabank', name: 'ParaBank', base: 'https://parabank.parasoft.com', lang: 'en',
    login: async (p) => {
      await p.goto('https://parabank.parasoft.com/parabank/index.htm');
      await p.fill('input[name=username]', 'john');
      await p.fill('input[name=password]', 'demo');
      await p.click('input[value="Log In"]');
      await p.waitForSelector('#accountTable');
    },
  },
];

/** 口座のプルダウンは、画面のあとから中身が届く */
const accounts = async (p: Page) => void (await p.waitForFunction(() => document.querySelectorAll('#fromAccountId option, select[name=fromAccountId] option').length > 0));

export const UNSEEN_PAGES: PublicPage[] = [
  { id: 'bstack-home', site: 'bstack', path: '/', ready: '.shelf-item' },
  { id: 'bstack-signin', site: 'bstack', path: '/signin', ready: '#login-btn' },
  {
    id: 'bstack-cart', site: 'bstack', path: '/', ready: '.shelf-item',
    prepare: async (p) => {
      await p.locator('.shelf-item__buy-btn').nth(0).click();
      await p.waitForSelector('.float-cart__content .shelf-item');
    },
  },
  {
    // ログインの状態はタブごとに残る作りなので、ログインから同じタブで進む
    id: 'bstack-checkout', site: 'bstack', path: '/signin', ready: '#login-btn',
    prepare: async (p) => {
      for (const [box, value] of [['#username', 'demouser'], ['#password', 'testingisfun99']]) {
        await p.click(box);
        await p.getByText(value, { exact: true }).click();
      }
      await p.click('#login-btn');
      await p.locator('.shelf-item__buy-btn').nth(0).click();
      await p.locator('.buy-btn').click();
      await p.waitForSelector('#firstNameInput');
    },
  },

  { id: 'xyzbank-login', site: 'xyzbank', path: `${BANK}/login`, ready: 'button[ng-click="manager()"]' },
  {
    id: 'xyzbank-addcust', site: 'xyzbank', path: `${BANK}/login`, ready: 'button[ng-click="manager()"]',
    prepare: async (p) => {
      await p.click('button[ng-click="manager()"]');
      await p.click('button[ng-click="addCust()"]');
      await p.waitForSelector('input[ng-model=fName]');
    },
  },
  {
    id: 'xyzbank-customers', site: 'xyzbank', path: `${BANK}/login`, ready: 'button[ng-click="manager()"]',
    prepare: async (p) => {
      await p.click('button[ng-click="manager()"]');
      await p.click('button[ng-click="showCust()"]');
      await p.waitForSelector('button[ng-click="deleteCust(cust)"]');
    },
  },
  {
    id: 'xyzbank-account', site: 'xyzbank', path: `${BANK}/login`, ready: 'button[ng-click="customer()"]',
    prepare: async (p) => {
      await p.click('button[ng-click="customer()"]');
      await p.selectOption('#userSelect', { label: 'Harry Potter' });
      await p.click('button[type=submit]');
      await p.click('button[ng-click="deposit()"]');
      await p.waitForSelector('input[ng-model=amount]');
    },
  },

  { id: 'parabank-home', site: 'parabank', path: '/parabank/index.htm', ready: 'input[name=username]' },
  { id: 'parabank-register', site: 'parabank', path: '/parabank/register.htm', ready: '#customerForm' },
  { id: 'parabank-billpay', site: 'parabank', path: '/parabank/billpay.htm', auth: true, prepare: accounts },
  { id: 'parabank-loan', site: 'parabank', path: '/parabank/requestloan.htm', auth: true, prepare: accounts },
];

const shelf = (name: string, part: string) => (p: Page) => p.locator('.shelf-item').filter({ has: p.getByText(name, { exact: true }) }).locator(part);
const buy = (name: string) => shelf(name, '.shelf-item__buy-btn');
const row = (name: string) => (p: Page) => p.locator('tr', { hasText: name }).locator('button');
const link = (name: string) => (p: Page) => p.getByRole('link', { name, exact: true });

export const UNSEEN_GROUND: GroundSpec[] = [
  // ======== BrowserStack Demo（React の通販。同じ名前のボタンが25組並び、ハートの名前が「delete」） ========
  { page: 'bstack-home', a: '「Search」に「Pixel」と入力', b: '商品を探す欄に「Pixel」を入れる', expect: 'input[placeholder=Search]' },
  { page: 'bstack-home', a: '「Search」ボタンを押す', b: '商品の検索を実行する', expect: (p) => p.locator('input[placeholder=Search]').locator('xpath=following::button[1]') },
  { page: 'bstack-home', a: '「Samsung」にチェックを入れる', b: 'サムスンの商品だけに絞る', expect: 'input[value=Samsung]' },
  { page: 'bstack-home', a: '「OnePlus」にチェックを入れる', b: 'ワンプラスのメーカーで絞り込む', expect: 'input[value=OnePlus]' },
  { page: 'bstack-home', a: '「Order by」で「Lowest to highest」を選ぶ', b: '値段の安い順に並べ替える', expect: '.sort select' },
  { page: 'bstack-home', a: '「iPhone 12 Mini」の「Add to cart」をクリック', b: 'iPhone 12 Mini を買い物かごに入れる', expect: buy('iPhone 12 Mini') },
  { page: 'bstack-home', a: '「Galaxy S20+」の「Add to cart」をクリック', b: 'Galaxy S20+ をかごに追加する', expect: buy('Galaxy S20+') },
  { page: 'bstack-home', a: '「Pixel 3」の「Add to cart」をクリック', b: '599ドルのグーグルのスマホをかごに入れる', expect: buy('Pixel 3') },
  { page: 'bstack-home', a: '「One Plus 7T」の「Add to cart」をクリック', b: 'One Plus 7T を買うものに加える', expect: buy('One Plus 7T') },
  { page: 'bstack-home', a: '「iPhone XR」の「delete」をクリック', b: 'iPhone XR をお気に入りに入れる', expect: shelf('iPhone XR', 'button') },
  { page: 'bstack-home', a: '「Sign In」をクリック', b: 'ログインする画面を開く', expect: '#signin' },
  { page: 'bstack-home', a: '「Orders」をクリック', b: 'これまでの注文を見る', expect: '#orders' },
  { page: 'bstack-home', a: '「Favourites」をクリック', b: 'お気に入りの一覧を見る', expect: '#favourites' },
  { page: 'bstack-home', a: '右上のカバンのアイコンをクリック', b: '買い物かごの中身を見る', expect: '.bag--float-cart-closed' },
  { page: 'bstack-home', a: '「Email」に「taro@example.com」と入力', b: 'お知らせメールの登録欄に「taro@example.com」を入れる', expect: '#newsletter-email' },
  { page: 'bstack-home', a: '「Careers」をクリック', b: '採用情報のページを見る', expect: link('Careers') },

  { page: 'bstack-cart', a: '「X」をクリック', b: '買い物かごを閉じる', expect: '.float-cart__close-btn' },
  { page: 'bstack-cart', a: '「+」をクリック', b: 'かごの iPhone 12 の数を1つ増やす', expect: (p) => p.locator('.float-cart button', { hasText: '+' }) },
  { page: 'bstack-cart', a: '「CHECKOUT」をクリック', b: '購入の手続きに進む', expect: '.float-cart .buy-btn' },
  { page: 'bstack-cart', a: '「iPhone 11 Pro」の「Add to cart」をクリック', b: 'iPhone 11 Pro もかごに入れる', expect: buy('iPhone 11 Pro') },

  { page: 'bstack-signin', a: '「Select Username」で「demouser」を選ぶ', b: '利用者の名前を demouser にする', expect: '#username input' },
  { page: 'bstack-signin', a: '「Select Password」で「testingisfun99」を選ぶ', b: '暗証文字列に testingisfun99 を選ぶ', expect: '#password input' },
  { page: 'bstack-signin', a: '「LOG IN」をクリック', b: '選んだ内容でサインインする', expect: '#login-btn' },

  { page: 'bstack-checkout', a: '「First Name」に「Taro」と入力', b: '下の名前に「Taro」を入れる', expect: '#firstNameInput' },
  { page: 'bstack-checkout', a: '「Last Name」に「Yamada」と入力', b: '名字に「Yamada」を入れる', expect: '#lastNameInput' },
  { page: 'bstack-checkout', a: '「Address」に「1-1 Chiyoda」と入力', b: '番地の欄に「1-1 Chiyoda」を入れる', expect: '#addressLine1Input' },
  { page: 'bstack-checkout', a: '「State/Province」に「Tokyo」と入力', b: '都道府県に「Tokyo」を入れる', expect: '#provinceInput' },
  { page: 'bstack-checkout', a: '「Postal Code」に「1000001」と入力', b: '郵便番号に「1000001」を入れる', expect: '#postCodeInput' },
  { page: 'bstack-checkout', a: '「SUBMIT」ボタンを押す', b: '届け先を送信して先へ進む', expect: '#checkout-shipping-continue' },

  // ======== XYZ Bank（AngularJS。タブと送信ボタンの名前が同じ） ========
  { page: 'xyzbank-login', a: '「Customer Login」をクリック', b: '口座を持つ利用者として入る', expect: 'button[ng-click="customer()"]' },
  { page: 'xyzbank-login', a: '「Bank Manager Login」をクリック', b: '銀行の管理者として入る', expect: 'button[ng-click="manager()"]' },
  { page: 'xyzbank-login', a: '「Home」をクリック', b: '最初の画面に戻る', expect: 'button.home' },

  { page: 'xyzbank-addcust', a: '「First Name :」に「Taro」と入力', b: '下の名前に「Taro」を入れる', expect: 'input[ng-model=fName]' },
  { page: 'xyzbank-addcust', a: '「Last Name :」に「Yamada」と入力', b: '名字に「Yamada」を入れる', expect: 'input[ng-model=lName]' },
  { page: 'xyzbank-addcust', a: '「Post Code :」に「1000001」と入力', b: '郵便番号に「1000001」を入れる', expect: 'input[ng-model=postCd]' },
  { page: 'xyzbank-addcust', a: '「Post Code :」の下の「Add Customer」ボタンを押す', b: '入力した内容で顧客を登録する', expect: 'form button[type=submit]' },
  { page: 'xyzbank-addcust', a: '「Open Account」をクリック', b: '口座を開設する画面に切り替える', expect: 'button[ng-click="openAccount()"]' },
  { page: 'xyzbank-addcust', a: '「Customers」をクリック', b: '顧客の一覧を見る', expect: 'button[ng-click="showCust()"]' },

  { page: 'xyzbank-customers', a: '「Search Customer」に「Ron」と入力', b: '顧客を探す欄に「Ron」を入れる', expect: 'input[ng-model=searchCustomer]' },
  { page: 'xyzbank-customers', a: '「Harry Potter」の「Delete」をクリック', b: 'ハリー・ポッターの顧客情報を消す', expect: row('E725JB') },
  { page: 'xyzbank-customers', a: '「Neville」の行の「Delete」をクリック', b: '名字が Longbottom の人を削除する', expect: row('Neville') },
  { page: 'xyzbank-customers', a: '「Last Name」をクリック', b: '名字の順に並べ替える', expect: link('Last Name') },
  { page: 'xyzbank-customers', a: '「Post Code」をクリック', b: '郵便番号の順に並べ替える', expect: link('Post Code') },
  { page: 'xyzbank-customers', a: '「Add Customer」をクリック', b: '顧客を新しく登録する画面を開く', expect: 'button[ng-click="addCust()"]' },

  { page: 'xyzbank-account', a: '「Transactions」をクリック', b: '入出金の履歴を見る', expect: 'button[ng-click="transactions()"]' },
  { page: 'xyzbank-account', a: '「Withdrawl」をクリック', b: 'お金を引き出す画面に切り替える', expect: 'button[ng-click="withdrawl()"]' },
  { page: 'xyzbank-account', a: '「Amount to be Deposited :」に「500」と入力', b: '預ける金額に「500」を入れる', expect: 'input[ng-model=amount]' },
  { page: 'xyzbank-account', a: '「Amount to be Deposited :」の下の「Deposit」ボタンを押す', b: '入力した額の預け入れを実行する', expect: 'form button[type=submit]' },
  { page: 'xyzbank-account', a: '口座番号のプルダウンで「1005」を選ぶ', b: '操作する口座を1005に切り替える', expect: '#accountSelect' },
  { page: 'xyzbank-account', a: '「Logout」をクリック', b: 'サインアウトする', expect: 'button.logout' },

  // ======== ParaBank（古い作りの HTML。ラベルと入力欄が結び付いていない。同じ名前のリンクが上と下にある） ========
  { page: 'parabank-home', a: '「Username」に「john」と入力', b: 'ログインIDに「john」を入れる', expect: 'input[name=username]' },
  { page: 'parabank-home', a: '「Password」に「demo」と入力', b: 'ログイン用の暗証文字列に「demo」を入れる', expect: 'input[name=password]' },
  { page: 'parabank-home', a: '「Log In」をクリック', b: '入力した情報でサインインする', expect: 'input[value="Log In"]' },
  { page: 'parabank-home', a: '「Forgot login info?」をクリック', b: 'ログイン情報を忘れた人のための画面を開く', expect: 'a[href*="lookup.htm"]' },
  { page: 'parabank-home', a: '「Register」をクリック', b: '新しく利用者登録をする画面へ行く', expect: 'a[href*="register.htm"]' },
  { page: 'parabank-home', a: '「Admin Page」をクリック', b: '管理者向けの画面を開く', expect: 'a[href*="admin.htm"]' },
  { page: 'parabank-home', a: '「Online Services」の「Account History」をクリック', b: 'オンラインサービスの、口座の履歴の説明を見る', expect: link('Account History') },
  { page: 'parabank-home', a: '「ATM Services」の「Withdraw Funds」をクリック', b: 'ATM での引き出しの説明を見る', expect: link('Withdraw Funds') },
  { page: 'parabank-home', a: '「Site Map」をクリック', b: 'サイト全体のページの一覧を見る', expect: 'a[href*="sitemap.htm"]' },
  { page: 'parabank-home', a: '「Contact Us」をクリック', b: '銀行に問い合わせる画面を開く', expect: 'a[href*="contact.htm"]' },

  { page: 'parabank-register', a: '「First Name:」に「Taro」と入力', b: '下の名前に「Taro」を入れる', expect: '[id="customer.firstName"]' },
  { page: 'parabank-register', a: '「City:」に「Tokyo」と入力', b: '住んでいる市に「Tokyo」を入れる', expect: '[id="customer.address.city"]' },
  { page: 'parabank-register', a: '「Zip Code:」に「1000001」と入力', b: '郵便番号に「1000001」を入れる', expect: '[id="customer.address.zipCode"]' },
  { page: 'parabank-register', a: '「Phone #:」に「0312345678」と入力', b: '電話番号に「0312345678」を入れる', expect: '[id="customer.phoneNumber"]' },
  { page: 'parabank-register', a: '「SSN:」に「123456789」と入力', b: '社会保障番号に「123456789」を入れる', expect: '[id="customer.ssn"]' },
  { page: 'parabank-register', a: '「Confirm:」に「pass1234」と入力', b: '確認のためもう一度「pass1234」を入れる', expect: '#repeatedPassword' },
  { page: 'parabank-register', a: '登録フォームの「Username:」に「taro01」と入力', b: '新しく作る利用者名に「taro01」を入れる', expect: '[id="customer.username"]' },
  { page: 'parabank-register', a: '「Register」ボタンを押す', b: '入力した内容で登録を完了する', expect: 'input[value=Register]' },

  { page: 'parabank-billpay', a: '「Payee Name:」に「Tokyo Gas」と入力', b: '支払い先の名前に「Tokyo Gas」を入れる', expect: 'input[name="payee.name"]' },
  { page: 'parabank-billpay', a: '「State:」に「Tokyo」と入力', b: '支払い先の州に「Tokyo」を入れる', expect: 'input[name="payee.address.state"]' },
  { page: 'parabank-billpay', a: '「Account #:」に「54321」と入力', b: '支払い先の口座番号に「54321」を入れる', expect: 'input[name="payee.accountNumber"]' },
  { page: 'parabank-billpay', a: '「Verify Account #:」に「54321」と入力', b: '確認のため、口座番号「54321」をもう一度入れる', expect: 'input[name=verifyAccount]' },
  { page: 'parabank-billpay', a: '「Amount: $」に「30」と入力', b: '支払う金額に「30」を入れる', expect: 'input[name=amount]' },
  { page: 'parabank-billpay', a: '「From account #:」で「12900」を選ぶ', b: 'お金を出す口座を12900にする', expect: 'select[name=fromAccountId]' },
  { page: 'parabank-billpay', a: '「Send Payment」をクリック', b: '支払いを実行する', expect: 'input[value="Send Payment"]' },
  { page: 'parabank-billpay', a: '「Find Transactions」をクリック', b: '過去の取引を探す画面を開く', expect: 'a[href*="findtrans.htm"]' },
  { page: 'parabank-billpay', a: '「Log Out」をクリック', b: 'サインアウトする', expect: 'a[href*="logout.htm"]' },

  { page: 'parabank-loan', a: '「Loan Amount: $」に「1000」と入力', b: '借りたい金額に「1000」を入れる', expect: '#amount' },
  { page: 'parabank-loan', a: '「Down Payment: $」に「100」と入力', b: '頭金に「100」を入れる', expect: '#downPayment' },
  { page: 'parabank-loan', a: '「From account #:」で「12456」を選ぶ', b: '頭金を出す口座を12456にする', expect: '#fromAccountId' },
  { page: 'parabank-loan', a: '「Apply Now」をクリック', b: '融資を申し込む', expect: 'input[value="Apply Now"]' },
  { page: 'parabank-loan', a: '「Open New Account」をクリック', b: '新しい口座を作る画面へ行く', expect: 'a[href*="openaccount.htm"]' },
  { page: 'parabank-loan', a: '「Transfer Funds」をクリック', b: '口座の間でお金を移す画面を開く', expect: 'a[href*="transfer.htm"]' },
  { page: 'parabank-loan', a: '「Accounts Overview」をクリック', b: '持っている口座の一覧と残高を見る', expect: 'a[href*="overview.htm"]' },
  { page: 'parabank-loan', a: '「Update Contact Info」をクリック', b: '自分の連絡先を変更する画面を開く', expect: 'a[href*="updateprofile.htm"]' },
];
