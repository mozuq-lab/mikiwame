// デモサイトの注文手続きとプロフィール編集：不具合を仕込んでいないときは、画面に出る欄・金額・保存の結果が正しいこと。
// ここに元からの不具合が残っていると、「不具合なし」の版で誤報を数えられない（bench/detect/）

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import type { Defect } from '../demo-app/defects.ts';
import { startDemoServer } from '../demo-app/server.ts';

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(() => browser.close());

/** ログインして、ケトル（¥5,480）を1つカートに入れた状態で path を開く */
async function shop(path: string, use: (page: Page) => Promise<void>, defect?: Defect) {
  const server = await startDemoServer(0, { defect });
  const context = await browser.newContext({ baseURL: server.url });
  try {
    context.setDefaultTimeout(3000);
    await context.addCookies([{ name: 'consent', value: 'min', url: server.url }]);
    await context.request.post('/login', { form: { email: 'taro@example.com', password: 'password123' } });
    await context.request.post('/api/cart', { data: { id: 4 } });
    const page = await context.newPage();
    await page.goto(path);
    await use(page);
  } finally {
    await context.close();
    await server.close();
  }
}
const qa = (page: Page, name: string) => page.locator(`[data-qa="${name}"]`);
const fields = async (page: Page) => ({ card: await qa(page, 'co-cc').isVisible(), slot: await qa(page, 'co-slot').isVisible() });

test('注文手続き：カード番号の欄はカード払いのときだけ、お届け時間帯の欄は日時指定のときだけ出る', () => shop('/checkout', async (page) => {
  assert.deepEqual(await fields(page), { card: true, slot: false });
  await qa(page, 'co-pay-cod').check();
  await qa(page, 'co-delivery-scheduled').check();
  assert.deepEqual(await fields(page), { card: false, slot: true });
}));

test('注文手続き：選んだ配送と支払いの手数料を足した支払い合計が、確定の前に出て、注文の合計と同じになる', () => shop('/checkout', async (page) => {
  assert.equal(await qa(page, 'co-pay-total').innerText(), '¥5,480');
  await qa(page, 'co-delivery-express').check();
  await qa(page, 'co-pay-cod').check();
  assert.equal(await qa(page, 'co-fee').innerText(), '¥930');
  assert.equal(await qa(page, 'co-pay-total').innerText(), '¥6,410');
  // 入力の誤りで戻された画面でも、選んだ内容の合計のまま
  await qa(page, 'co-submit').click();
  await page.getByRole('alert').waitFor();
  assert.equal(await qa(page, 'co-pay-total').innerText(), '¥6,410');
  await qa(page, 'co-zip').fill('100-0001');
  await qa(page, 'co-pref').selectOption('東京都');
  await qa(page, 'co-address').fill('千代田区架空町1-1');
  await qa(page, 'co-confirm').check();
  await qa(page, 'co-submit').click();
  assert.equal(await qa(page, 'order-total').innerText(), '¥6,410');
}));

test('仕込んだ不具合 fee-missing では、確定の前の支払い合計にも手数料が入らない（画面の表記の +¥600 と合わない）', () => shop('/checkout', async (page) => {
  await qa(page, 'co-delivery-express').check();
  assert.equal(await qa(page, 'co-pay-total').innerText(), '¥5,480');
  assert.match(await page.locator('form.checkout').innerText(), /お急ぎ便（翌日お届け・\+¥600）/);
}, 'fee-missing'));

test('プロフィール：正しくない電話番号・メールアドレス・空の名前は、保存せずに知らせる', () => shop('/mypage/profile', async (page) => {
  for (const [name, bad, message] of [['pf-phone', 'abc', '電話番号を正しく入力してください'], ['pf-email', 'taro', 'メールアドレスの形式が正しくありません'], ['pf-name', ' ', 'お名前を入力してください']] as const) {
    await page.goto('/mypage/profile');
    const was = await qa(page, name).inputValue();
    // ブラウザの入力チェックで止まらないようにして、サーバーの確かめを見る
    await page.locator('form.stack').evaluate((f) => { (f as HTMLFormElement).noValidate = true; });
    await qa(page, name).fill(bad);
    await qa(page, 'pf-save').click();
    assert.match(await page.getByRole('alert').innerText(), new RegExp(message));
    assert.equal(await qa(page, name).inputValue(), bad, '直せるように、入れた値を残す');
    await page.goto('/mypage/profile');
    assert.equal(await qa(page, name).inputValue(), was);
  }
}));

test('プロフィール：メールアドレスを変えると保存され、新しいアドレスでログインできる。電話番号は空でもよい', () => shop('/mypage/profile', async (page) => {
  await qa(page, 'pf-email').fill('hanako@example.com');
  await qa(page, 'pf-phone').fill('');
  await qa(page, 'pf-save').click();
  assert.match(await page.getByRole('status').first().innerText(), /プロフィールを更新しました/);
  assert.deepEqual([await qa(page, 'pf-email').inputValue(), await qa(page, 'pf-phone').inputValue()], ['hanako@example.com', '']);
  const login = async (email: string) => (await page.request.post('/login', { form: { email, password: 'password123' } })).status();
  await qa(page, 'nav-logout').click();
  assert.deepEqual([await login('taro@example.com'), await login('hanako@example.com')], [401, 200]);
}));
