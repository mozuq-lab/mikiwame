// デモサイトの問題集（bench/cases.ts）を、公開サイトと同じ形式の記録にする
//
//   node bench/public/capture-demo.ts
//
// 絞り込みを変えたときに、デモサイトでの成績が落ちていないかを同じ評価スクリプトで確かめるため。

import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { startDemoServer } from '../../demo-app/server.ts';
import { GROUND_CASES, JUDGE_CASES } from '../cases.ts';
import type { Setup } from '../cases.ts';
import { applySetup } from '../setup.ts';
import { takeSnapshot } from '../../src/snapshot.ts';
import type { Fixture } from './capture.ts';

export const DEMO_FIXTURES = new URL('./demo-fixtures.json', import.meta.url).pathname;

const server = await startDemoServer(0);
const browser = await chromium.launch();
const byKey = new Map<string, Fixture>();
const keyOf = (s: Setup) => JSON.stringify(s);
for (const c of [...GROUND_CASES, ...JUDGE_CASES]) {
  const key = keyOf(c.setup);
  if (byKey.has(key)) continue;
  const context = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1280, height: 900 } });
  const page = await applySetup(context, server.url, c.setup);
  const snapshot = await takeSnapshot(page, { maxText: 4000 });
  await context.close();
  byKey.set(key, { page: `demo${byKey.size + 1}`, site: 'demo', lang: 'ja', snapshot, capturedAt: new Date().toISOString(), cases: [], judge: [] });
}
for (const c of GROUND_CASES) {
  const f = byKey.get(keyOf(c.setup))!;
  const expect = f.snapshot.candidates.filter((x) => x.qa && c.expect.includes(x.qa)).map((x) => x.id);
  f.cases.push({ id: c.id, step: c.step, variant: c.setup.variant ?? 'a', expect });
}
for (const c of JUDGE_CASES) byKey.get(keyOf(c.setup))!.judge.push({ id: c.id, assertion: c.assertion, expect: c.expect });
await browser.close();
await server.close();
const all = [...byKey.values()];
writeFileSync(DEMO_FIXTURES, JSON.stringify(all));
console.log(`デモサイト ${all.length} 画面・${all.reduce((s, f) => s + f.cases.length, 0)} 問を ${DEMO_FIXTURES} に保存`);
