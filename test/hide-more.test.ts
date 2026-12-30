// 秘密の値を伏せる（設定の cookies に使った環境変数、二重に % の形になった URL）と、書き間違いの受け止め方
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { httpUrl } from '../src/config.ts';
import { LexicalDecider } from '../src/decider.ts';
import { MASKED, createRedactor, hideEncoded } from '../src/redact.ts';
import { BrowserSession } from '../src/session.ts';
import { triage } from '../src/triage.ts';
import { openSite } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { runCli } from './helpers/cli.ts';
import { projectTmp } from './project-tmp.ts';

const dir = projectTmp('hide-more-');
let site: Site;
before(async () => void (site = await openSite()));
after(() => site.close());

test('設定の cookies に使った環境変数の値を、run・outline・triage・inspect の結果に出さない', async () => {
  const SECRET = 'tok-9f8e7d6c5b4a';
  site.pages['/me'] = (q, r) => {
    r.setHeader('content-type', 'text/html; charset=utf-8');
    const who = (q.headers.cookie ?? '').replace('sid=', '');
    r.end(`<!doctype html><title>会員 ${who}</title><h1>会員 ${who}</h1><a href="/me?s=${who}">次へ</a><script>console.error('だめ ${who}')</script>`);
  };
  writeFileSync(join(dir, 'mikiwame.config.yaml'), 'cookies: { sid: "{{env.MIKIWAME_T_SESS}}" }\n');
  writeFileSync(join(dir, 'a.yaml'), 'name: 会員\nurl: /me\nsteps:\n  - 「次へ」をクリック\n  - 「ようこそ」と表示されている\n');
  const env = { MIKIWAME_USAGE: 'off', MIKIWAME_T_SESS: SECRET };
  const common = ['--model', 'lexical', '--min-probability', '0'];
  const outs = {
    run: await runCli(dir, ['run', 'a.yaml', '--no-cache', '--base-url', site.base, ...common], env),
    outline: await runCli(dir, ['outline', '/me', '--base-url', site.base, ...common], env),
    triage: await runCli(dir, ['triage', `${site.base}/me`, '--max-pages', '1', ...common], env),
    inspect: await runCli(dir, ['inspect', `${site.base}/me`, '「次へ」をクリック', '--model', 'lexical'], env),
  };
  for (const [name, r] of Object.entries(outs)) {
    assert.ok(!(r.stdout + r.stderr).includes(SECRET), `${name}: ${r.stdout + r.stderr}`);
    if (name !== 'triage') assert.match(r.stdout + r.stderr, /会員/, `${name}: ${r.stdout + r.stderr}`);
  }
  for (const f of ['results.json', 'summary.json', 'triage.json']) {
    const path = join(dir, 'reports/latest', f);
    assert.ok(existsSync(path), f);
    assert.ok(!readFileSync(path, 'utf8').includes(SECRET), f);
  }
});

test('二重・三重に % の形になった値も伏せる', () => {
  const to = createRedactor(['PW'], { PW: 'p@ss/word 1' });
  const mask = (s: string) => s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, MASKED);
  const wrap = (v: string, n: number): string => (n ? encodeURIComponent(wrap(v, n - 1)) : v);
  for (const n of [1, 2, 3]) {
    assert.equal(decodeURIComponent(to.exact(`/login?next=${wrap('p@ss/word 1', n)}&x=1`)), '/login?next={{env.PW}}&x=1', `${n}重`);
    assert.equal(hideEncoded(`/login?next=${wrap('taro@example.com', n)}&x=1`, mask), `/login?next=${MASKED}&x=1`, `${n}重`);
  }
  assert.match(to.exact(`/login?next=${encodeURIComponent(`/my?pw=${encodeURIComponent('p@ss/word 1')}`)}`), /\{\{env\.PW\}\}/);
  // 値のない URL は、書き換えない
  for (const u of ['/a?next=%252Fmy%253Fa%253D1', '/100%25%E3%81%82', '/x?q=50%2525']) assert.equal(to.exact(u), u);
});

test('スラッシュを書き落とした URL でも、エラーの文にパスワードを出さない', () => {
  for (const u of ['http:/user:pa55word@example.com/', 'user:pa55word@example.com', 'htp://user:pa55word@example.com', 'http:/user:pa55/word@example.com/']) {
    assert.throws(() => httpUrl('--base-url', u), (e: Error) => !/pa55|word@/.test(e.message) && /example\.com/.test(e.message), u);
  }
});

test('改行の書き方だけが変わったシナリオは、手で直したものとみなさない', async () => {
  site.pages['/top'] = '<h1>入口</h1>';
  const session = new BrowserSession({ baseUrl: site.base, decider: new LexicalDecider(), agent: {} });
  const file = join(dir, 'crlf.yaml');
  await session.open('/top');
  await session.act(['「入口」と表示されている']);
  session.save('一', file);
  writeFileSync(file, readFileSync(file, 'utf8').replace(/\n/g, '\r\n'));
  session.save('二', file);
  assert.match(readFileSync(file, 'utf8'), /name: 二/);
  writeFileSync(file, readFileSync(file, 'utf8').replace('name: 二', 'name: 手で直した'));
  assert.throws(() => session.save('三', file), /書き換えられている/);
  await session.close();
});

test('巡回は、題や絵の説明が消す操作のリンクを踏まず、案内の画面は開く', async () => {
  const SKIP: [string, string][] = [
    ['/items/3/d', '<i class="trash"></i>'], ['/items/4/x', '<img src="data:," alt="削除">'], ['/items/5/y', '<svg><title>削除</title><path/></svg>'],
    ['/orders/3/cancel', '戻す'], ['/cart/clear', '空に'], ['/orders/cancel/3', '次'], ['/cart?action=empty', '次'],
    ...['/orders/7/cancel?page=1', '/notifications/clear?page=3', '/orders/8/cancel?state=x1', '/orders/7/status/cancel', '/orders/5/state/cancel'].map((u): [string, string] => [u, '次へ']),
    ...['/cancel-order/3', '/orders/3/cancel.php', '/cancel_order?id=3', '/cancelOrder?id=3', '/clear-cart', '/cart/empty-cart', '/cart/clear-all', '/subscription/cancel-now', '/cart?empty-cart=1', '/cart?cancel_order=true&order=1', '/cart?action=clear_cart', '/orders/9?a=1&mode=cancel'].map((u): [string, string] => [u, '次へ']),
  ];
  const OPEN: [string, string][] = [
    ['/help/cancel-policy', 'キャンセルポリシー'], ['/products/clear-file', 'クリアファイル'], ['/guide/empty-state', '空の画面の見本'], ['/orders?status=cancel', '取り消した注文'], ['/orders?order_status=cancel&page=2', '取り消した注文'], ['/faq/cancel-fee', '取り消しの料金'],
  ];
  const opened: string[] = [];
  site.pages['/entry'] = `<h1>入口</h1>${[...SKIP, ...OPEN].map(([h, t], i) => `<p><a href="${h}"${i === 0 ? ' title="削除"' : ''}>${t}</a></p>`).join('')}`;
  for (const [h] of [...SKIP, ...OPEN]) site.pages[h] = (q, r) => { opened.push(q.url!); r.setHeader('content-type', 'text/html; charset=utf-8'); r.end('<!doctype html><title>t</title><h1>画面</h1>'); };
  const r = await triage(`${site.base}/entry`, { decider: new LexicalDecider(), maxPages: 40, cookies: {}, workers: 2, reportDir: join(dir, 'triage') } as Parameters<typeof triage>[1]);
  assert.deepEqual(opened.sort(), OPEN.map(([h]) => h).sort());
  assert.deepEqual(r.skipped.map((u) => u.replace(site.base, '')).sort(), SKIP.map(([h]) => h).sort());
});
