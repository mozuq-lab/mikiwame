import { chromium } from 'playwright';
import { startDemoServer } from '../demo-app/server.ts';
import { applySetup } from '../bench/setup.ts';
import { takeSnapshot } from '../src/snapshot.ts';
import { describe, pruneCandidates } from '../src/prune.ts';
import { parseStep } from '../src/steps.ts';
const server = await startDemoServer(0);
const browser = await chromium.launch();
for (const [setup, step] of [[{ path: '/', variant: 'b' }, 'ワイヤレスイヤホンをカートに追加'], [{ path: '/cart', cart: [1, 4, 10] }, '撥水トートバッグを削除'], [{ path: '/checkout', login: true, cart: [1], variant: 'b' }, '支払い方法で「代金引換」を選ぶ'], [{ path: '/products/2', popup: true }, 'この商品をカートに追加']] as const) {
  const ctx = await browser.newContext({ locale: 'ja-JP' });
  const page = await applySetup(ctx, server.url, setup as any);
  const t = performance.now();
  const s = await takeSnapshot(page);
  console.log(`\n== ${setup.path} (${setup.variant ?? 'a'}) ${s.candidates.length} candidates, ${(performance.now() - t).toFixed(0)}ms, modal=${JSON.stringify(s.modal)}`);
  console.log('step:', step, JSON.stringify(parseStep(step)));
  for (const c of pruneCandidates(parseStep(step), s.candidates, 12)) console.log(`  ${c.id} [${c.qa}]${c.blocked ? ' BLOCKED' : ''} ${describe(c)}`);
  await ctx.close();
}
await browser.close(); await server.close();
