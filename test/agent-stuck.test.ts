// 画面のスクリプトが止まったとき、移動先が応答しないときに、手順がいつまでも終わらないことがないか
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSite } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { cancelNavigation } from '../src/browser.ts';
import { LocatorCache } from '../src/cache.ts';

let site: Site;
before(async () => {
  site = await openSite();
  site.pages['/hang'] = () => {};
});
after(() => site.close());

const LIMITS = { navTimeout: 1000, pageTimeout: 1000, actionTimeout: 1000, visualCheck: false };
const FREEZE = 'for (;;);';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** ms のうちに終わらなければ失敗 */
async function within<T>(what: Promise<T>, ms: number, name: string): Promise<T> {
  what.catch(() => {});
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([what, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${name}: ${ms}ミリ秒たっても終わらない`)), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

test('記録したロケータを使う手順は、止まった画面でも時間内に終わる', { timeout: 40_000 }, async () => {
  const cache = new LocatorCache('/nonexistent/stuck.json');
  const plain = `<h1>元</h1><button onclick="this.after('押した')">押す</button>`;
  const first = await site.run(plain, ['「押す」をクリック'], { ...LIMITS, cache });
  assert.equal(first.recs[0].status, 'passed', first.recs[0].error);
  await Promise.all([FREEZE, `location.href = '/hang';`].map(async (late, i) => {
    const html = `${plain}<script>if (location.search) setTimeout(() => { ${late} }, 500);</script>`;
    site.pages[`/late${i}`] = html;
    const seen = new LocatorCache('/nonexistent/stuck2.json');
    await site.run('', ['「押す」をクリック'], { ...LIMITS, cache: seen, path: `/late${i}` });
    // 同じ記録が当たるように、URL の問い合わせの部分だけを足した記録にする
    const entry = seen.get(LocatorCache.key(`${site.base}/late${i}`, '「押す」をクリック'))!;
    seen.set(LocatorCache.key(`${site.base}/late${i}?x`, '「押す」をクリック'), entry);
    const { recs } = await within(site.run('', ['0.8秒待つ', '「押す」をクリック'], { ...LIMITS, cache: seen, path: `/late${i}?x` }), 15_000, late);
    if (late === FREEZE) {
      assert.equal(recs[1].status, 'failed');
      assert.match(recs[1].error!, /応答しない/);
    }
  }));
});

test('キーを押す手順は、止まった画面でも時間内に終わる', { timeout: 40_000 }, async () => {
  const [a, b] = await Promise.all([
    within(site.run(`<label>名前 <input></label><script>setTimeout(() => { ${FREEZE} }, 900);</script>`, ['「名前」に「あ」と入力', '1.2秒待つ', 'Enterキーを押す'], { ...LIMITS, path: '/key1' }), 15_000, '入力欄へのキー'),
    within(site.run(`<h1>x</h1><script>setTimeout(() => { ${FREEZE} }, 400);</script>`, ['0.7秒待つ', 'Enterキーを押す'], { ...LIMITS, path: '/key2' }), 15_000, '画面へのキー'),
  ]);
  for (const recs of [a.recs, b.recs]) {
    assert.equal(recs.at(-1)!.status, 'failed');
    assert.match(recs.at(-1)!.error!, /応答しない/);
  }
});

test('移動の取り消しは、スクリプトの止まった画面でも、待ち続けない', { timeout: 30_000 }, async () => {
  site.pages['/go'] = `<button onclick="location.href = '/hang'; setTimeout(() => { ${FREEZE} }, 150)">進む</button>`;
  const page = await site.browser.newPage();
  await page.goto(`${site.base}/go`);
  await page.locator('button').click({ noWaitAfter: true });
  await sleep(600);
  await within(cancelNavigation(page), 6000, '取り消し');
  void page.close().catch(() => {});
});

test('開いた新しいタブが応答しないときは、そのことを知らせる', { timeout: 30_000 }, async () => {
  const { recs } = await within(site.run('<h1>元</h1><a href="/hang" target="_blank">別タブ</a>', ['「別タブ」をクリック'], { ...LIMITS, path: '/tab' }), 20_000, '新しいタブ');
  assert.match(`${recs[0].error ?? ''} ${recs[0].warnings?.join(' ') ?? ''}`, /新しいタブ.*(応答しない|開かなかった|読み込みが終わらない)/);
});
