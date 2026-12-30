// 指定した画面の要素について、キャッシュ用のロケータ戦略がどう作られるかを表示する（開発用）
import { chromium } from 'playwright';
import { startDemoServer } from '../demo-app/server.ts';
import { takeSnapshot } from '../src/snapshot.ts';
import { buildStrategies, describeStrategy } from '../src/cache.ts';
import { describe } from '../src/prune.ts';

const [path = '/cart', qa = 'cart-remove-10', hint = ''] = process.argv.slice(2);
const server = await startDemoServer(0);
const browser = await chromium.launch();
const ctx = await browser.newContext();
await ctx.addCookies([{ name: 'consent', value: 'all', url: server.url }]);
for (const id of [4, 10]) await ctx.request.post(`${server.url}/api/cart`, { data: { id, qty: 1 } });
const page = await ctx.newPage();
await page.goto(server.url + path);
const snap = await takeSnapshot(page);
const c = snap.candidates.find((x) => x.qa === qa)!;
console.log(describe(c));
const s = await buildStrategies(page, c, hint);
console.log(s.map(describeStrategy));
await browser.close();
server.close();
