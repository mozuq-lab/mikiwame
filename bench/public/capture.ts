// 公開の練習用サイトの画面を記録し、問題の正解（要素の data-jev-id）を解決して保存する
//
//   node bench/public/capture.ts [--site hotel,sauce] [--page hotel-top] [--dump <dir>] [--unseen | --business]
//
// 記録した画面（bench/public/fixtures.json）を使えば、絞り込みやモデルの比較を
// 相手のサイトに何度もアクセスせずに繰り返せる。記録には相手のサイトの文章が入るので、公開しない（.gitignore）。--dump は問題づくり用に要素の一覧を書き出す。
// --unseen は、調整に使っていない初見のサイト（unseen.ts）を、別のファイル（unseen-fixtures.json）に記録する。
// --business は、業務ソフトの公開デモ（business.ts）を、business-fixtures.json に記録する。

import { chromium } from 'playwright';
import type { Browser, BrowserContext, Page } from 'playwright';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import * as usual from './pages.ts';
import { blockThirdParty } from './pages.ts';
import type { PublicPage, Site } from './pages.ts';
import * as asked from './cases.ts';
import { UNSEEN_GROUND, UNSEEN_PAGES, UNSEEN_SITES } from './unseen.ts';
import { BUSINESS_GROUND, BUSINESS_PAGES, BUSINESS_SITES } from './business.ts';
import type { Target } from './cases.ts';
import { settle, takeSnapshot } from '../../src/snapshot.ts';
import type { PageSnapshot } from '../../src/snapshot.ts';
import { describe } from '../../src/prune.ts';

export type FixtureCase = { id: string; step: string; variant: 'a' | 'b'; expect: string[] };
export type FixtureJudge = { id: string; assertion: string; expect: boolean };
export type Fixture = { page: string; site: string; lang: 'ja' | 'en'; snapshot: PageSnapshot; capturedAt: string; cases: FixtureCase[]; judge: FixtureJudge[] };

const { values: args } = parseArgs({
  options: {
    site: { type: 'string' },
    page: { type: 'string' },
    dump: { type: 'string' },
    headed: { type: 'boolean', default: false },
    unseen: { type: 'boolean', default: false },
    business: { type: 'boolean', default: false },
  },
});

const { SITES, PAGES, GROUND, JUDGE } = args.unseen ? { SITES: UNSEEN_SITES, PAGES: UNSEEN_PAGES, GROUND: UNSEEN_GROUND, JUDGE: [] }
  : args.business ? { SITES: BUSINESS_SITES, PAGES: BUSINESS_PAGES, GROUND: BUSINESS_GROUND, JUDGE: [] }
  : { ...usual, ...asked };
const FIXTURES = new URL(args.unseen ? './unseen-fixtures.json' : args.business ? './business-fixtures.json' : './fixtures.json', import.meta.url).pathname;

const sites = args.site ? args.site.split(',') : undefined;
const only = args.page ? args.page.split(',') : undefined;
const pages = PAGES.filter((p) => (!sites || sites.includes(p.site)) && (!only || only.includes(p.id)));

async function resolveTargets(page: Page, targets: Target[]): Promise<string[]> {
  const ids = new Set<string>();
  for (const t of targets) {
    const loc = typeof t === 'string' ? page.locator(t) : t(page);
    for (const el of await loc.all()) {
      const id = await el.evaluate((n) => {
        // 正解の要素そのもの（または内側の文字などを指したときはそれを含む要素）が候補になっているか。
        // 外枠を指したときは、内側の候補がちょうど1つならそれを正解とする
        const self = n.closest('[data-jev-id]');
        if (self) return self.getAttribute('data-jev-id');
        const inner = n.querySelectorAll('[data-jev-id]');
        return inner.length === 1 ? inner[0].getAttribute('data-jev-id') : null;
      }).catch(() => null);
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

async function open(context: BrowserContext, site: Site, p: PublicPage): Promise<Page> {
  const page = await context.newPage();
  await page.goto(site.base + p.path, { waitUntil: 'domcontentloaded', timeout: 45000 });
  if (p.ready) await page.waitForSelector(p.ready, { timeout: 30000 }).catch(() => console.warn(`  ${p.id}: ready (${p.ready}) が見つからない`));
  await settle(page, { quietMs: 300, maxMs: 5000 });
  if (p.prepare) {
    await p.prepare(page);
    await settle(page, { quietMs: 300, maxMs: 5000 });
  }
  return page;
}

const prev: Fixture[] = existsSync(FIXTURES) ? JSON.parse(readFileSync(FIXTURES, 'utf8')) : [];
const out = new Map(prev.map((f) => [f.page, f]));
if (args.dump) mkdirSync(args.dump, { recursive: true });

const browser: Browser = await chromium.launch({ headless: !args.headed });
const t0 = performance.now();
for (const site of SITES) {
  const mine = pages.filter((p) => p.site === site.id);
  if (!mine.length) continue;
  const newContext = async () => {
    const c = await browser.newContext({ locale: site.lang === 'ja' ? 'ja-JP' : 'en-US', viewport: { width: 1280, height: 900 } });
    await blockThirdParty(c);
    return c;
  };
  const anon = await newContext();
  let authed: BrowserContext | undefined;
  for (const p of mine) {
    let context = anon;
    if (p.auth) {
      if (!authed) {
        authed = await newContext();
        const lp = await authed.newPage();
        for (let attempt = 1; ; attempt++) {
          try {
            await site.login!(lp);
            break;
          } catch (e) {
            if (attempt >= 3) throw e;
            console.warn(`  ${site.id}: ログインに失敗（${attempt}回目）。やり直す`);
          }
        }
        await lp.close();
      }
      context = authed;
    }
    const started = performance.now();
    let page: Page | undefined;
    try {
      page = await open(context, site, p);
      const snapshot = await takeSnapshot(page, { maxText: 4000 });
      const cases: FixtureCase[] = [];
      let n = 0;
      for (const c of GROUND.filter((g) => g.page === p.id)) {
        n++;
        const expect = await resolveTargets(page, Array.isArray(c.expect) ? c.expect : [c.expect]);
        if (!expect.length) console.warn(`  ${p.id}-${n}: 正解の要素が見つからない（${c.a}）`);
        cases.push({ id: `${p.id}-${n}a`, step: c.a, variant: 'a', expect });
        if (c.b) cases.push({ id: `${p.id}-${n}b`, step: c.b, variant: 'b', expect });
      }
      const judge = JUDGE.filter((j) => j.page === p.id).map((j, i) => ({ id: `${p.id}-j${i + 1}`, assertion: j.assertion, expect: j.expect }));
      out.set(p.id, { page: p.id, site: site.id, lang: site.lang, snapshot, capturedAt: new Date().toISOString(), cases, judge });
      console.log(`${p.id.padEnd(22)} 要素 ${String(snapshot.candidates.length).padStart(3)}  問題 ${String(cases.length).padStart(2)}  ${((performance.now() - started) / 1000).toFixed(1)}s  ${snapshot.url}`);
      if (args.dump) {
        const lines = [`# ${p.id} ${snapshot.url}`, `title: ${snapshot.title}`, `headings: ${snapshot.headings.join(' / ')}`, `modal: ${snapshot.modal?.title ?? '-'}`, ''];
        for (const c of snapshot.candidates) lines.push(`${c.id.padEnd(5)} ${describe(c, 200)}${c.attrId ? `  #${c.attrId}` : ''}`);
        lines.push('', '---- text ----', snapshot.text);
        writeFileSync(`${args.dump}/${p.id}.txt`, lines.join('\n'));
      }
    } catch (e) {
      console.error(`${p.id}: 記録に失敗 ${(e as Error).message.split('\n')[0]}`);
    } finally {
      await page?.close();
    }
  }
  await anon.close();
  await authed?.close();
}
await browser.close();

const all = PAGES.map((p) => out.get(p.id)).filter(Boolean) as Fixture[];
writeFileSync(FIXTURES, JSON.stringify(all));
const nCases = all.reduce((s, f) => s + f.cases.length, 0);
console.log(`\n${all.length} 画面・${nCases} 問を ${FIXTURES} に保存（${((performance.now() - t0) / 1000).toFixed(0)} 秒）`);
