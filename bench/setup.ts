// ベンチマークの問題ごとに、ブラウザを決まった状態にする

import type { BrowserContext, Page } from 'playwright';
import type { Setup } from './cases.ts';

export async function applySetup(context: BrowserContext, baseUrl: string, setup: Setup): Promise<Page> {
  const host = new URL(baseUrl).hostname;
  const cookies = [
    { name: 'demo_variant', value: setup.variant ?? 'a', domain: host, path: '/' },
    { name: 'demo_nopopup', value: setup.popup ? '0' : '1', domain: host, path: '/' },
  ];
  if (!setup.consentDialog) cookies.push({ name: 'consent', value: 'all', domain: host, path: '/' });
  if (setup.bugs) cookies.push({ name: 'demo_bugs', value: '1', domain: host, path: '/' });
  await context.addCookies(cookies);

  const req = context.request;
  if (setup.login) await req.post(`${baseUrl}/login`, { form: { email: 'taro@example.com', password: 'password123', next: '/mypage' } });
  for (const id of setup.cart ?? []) await req.post(`${baseUrl}/api/cart`, { data: { id, qty: 1 } });

  const page = await context.newPage();
  let target = baseUrl + setup.path;
  if (setup.post) {
    const res = await req.post(`${baseUrl}${setup.post.path}`, { form: setup.post.form, maxRedirects: 0 });
    const loc = res.headers()['location'];
    if (loc) target = new URL(loc, baseUrl).toString();
    else {
      // リダイレクトしない応答（エラー画面など）はそのまま表示する
      const html = await res.text();
      await page.goto(baseUrl + '/__blank').catch(() => {});
      await page.setContent(html, { waitUntil: 'domcontentloaded' });
      return page;
    }
  }
  await page.goto(target, { waitUntil: 'domcontentloaded' });
  if (setup.popup) await page.waitForSelector('[data-qa=nl-dialog]', { timeout: 5000 });
  if (setup.clickQa) await page.click(`[data-qa="${setup.clickQa}"]`);
  return page;
}
