// サイトをまたぐときの「〜を開く」、URL に入った伏せる値、巡回で踏まないリンク
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LexicalDecider } from '../src/decider.ts';
import { createRedactor, readable } from '../src/redact.ts';
import { BrowserSession } from '../src/session.ts';
import { formatTriage, triage } from '../src/triage.ts';
import { projectTmp } from './project-tmp.ts';
import { openSite } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';

let shop: Site;
let pay: Site;
const dir = projectTmp('mikiwame-boundary-');
before(async () => {
  [shop, pay] = await Promise.all([openSite(), openSite()]);
  shop.pages['/'] = `<h1>店</h1><a href="${pay.base}/pay">支払いへ</a>`;
  shop.pages['/orders'] = '<h1>店の注文</h1>';
  pay.pages['/pay'] = '<h1>支払い</h1>';
  pay.pages['/orders'] = '<h1>外の注文</h1>';
});
after(() => Promise.all([shop.close(), pay.close()]));

const newSession = (o = {}) => new BrowserSession({ decider: new LexicalDecider(), agent: { minProbability: 0, expectTimeout: 300 }, ...o });

for (const based of [true, false]) {
  test(`別のサイトに移ったあとの「/… を開く」は、対象のサイトの画面を開く。流し直しても同じ（--base-url ${based ? 'あり' : 'なし'}）`, async () => {
    const s = newSession(based ? { baseUrl: shop.base } : {});
    try {
      await s.open(based ? '/' : `${shop.base}/`);
      const r = await s.act(['「支払いへ」をクリック', '「支払い」と表示されている', '/orders を開く', '「店の注文」と表示されている']);
      assert.deepEqual(r.steps.map((x) => x.error), [undefined, undefined, undefined, undefined]);
      await s.act(['「支払い」が表示されていない']);
      const file = join(dir, `a${based}.yaml`);
      s.save('支払い', file);
      assert.match(await s.runScenario(file), /5手順すべて通過/);
    } finally {
      await s.close();
    }
  });
}

test('--base-url がないときの、最初のパスだけの URL は、書き方を案内して断る', async () => {
  const s = newSession();
  await assert.rejects(s.open('/orders'), /開く URL を読めない: \/orders（--base-url がないときは、https:\/\/… から書く）/);
  await s.close();
});

for (const secret of ['P@ss word1', 'ひみつの@合言葉', 'pa"ss^wo@/rd1', 'Abc%41def+9']) {
  test(`URL に入った環境変数の値は、どの書き方でも伏せる（${secret}）`, async () => {
    process.env.MIKIWAME_T_URL = secret;
    const to = createRedactor(['MIKIWAME_T_URL']);
    const u = new URL('http://h/r');
    u.searchParams.set('q', secret);
    const all = [u.href, encodeURI(secret), encodeURIComponent(secret)];
    for (const s of all) {
      for (const t of [s, s.replace(/%[0-9A-F]{2}/g, (x) => x.toLowerCase()), readable(s)]) assert.match(to.text(`前 ${t} 後`), /^前 (http:\/\/h\/r\?q=)?\{\{env\.MIKIWAME_T_URL\}\} 後$/, t);
    }
    shop.pages['/r'] = '<h1>結果</h1>';
    shop.pages['/form'] = '<form action="/r"><label>合言葉 <input name=q></label><button>送る</button></form>';
    const s = newSession({ baseUrl: shop.base, envAllow: ['MIKIWAME_T_URL'] });
    try {
      await s.open('/form');
      const r = await s.act(['合言葉に「{{env.MIKIWAME_T_URL}}」と入力', '「送る」をクリック', 'URLが「/done」を含む']);
      assert.match(r.steps[2].error!, /（今は http:\/\/127\.0\.0\.1:\d+\/r\?q=\{\{env\.MIKIWAME_T_URL\}\}）/);
    } finally {
      await s.close();
    }
  });
}

test('伏せる指定（mask）は、URL の中で % の形になった文字にも当たる', async () => {
  const s = newSession({ baseUrl: shop.base, mask: ['[\\w.+-]+@[\\w-]+\\.[\\w.]+'] });
  assert.equal(s.hide('画面: 検索（/r?q=taro%40example.com&page=2）'), '画面: 検索（/r?q=［伏せた値］&page=2）');
  assert.equal(s.hide('/u?m=hanako%2Bx%40example.com#a'), '/u?m=［伏せた値］#a');
  // 当たらない所は、書き換えない
  assert.equal(s.hide('/r?q=%E3%81%82%20b&x=100%'), '/r?q=%E3%81%82%20b&x=100%');
  await s.close();
});

test('巡回では、ログアウトや消す操作に見えるリンクを、書き方が違っても踏まず、踏まなかったことを知らせる', async () => {
  const skip = ['/logout', '/logout.php', '/auth?action=logout', '/users/sign_out', '/log-out', '/signOut', '/items/1/destroy', '/items/delete.php?id=1', '/delete-account', '/post.php?action=trash&id=3', '/%E3%83%AD%E3%82%B0%E3%82%A2%E3%82%A6%E3%83%88', '/cart/clear', '/s/9'];
  const open = ['/clearance', '/deleted-scenes-movie', '/blog/signs', '/orders'];
  const hit: string[] = [];
  const s = await openSite();
  s.pages['/'] = [...skip, ...open].map((p) => `<a href="${p}">${p === '/s/9' ? 'ログアウト' : '見る'}</a>`).join('');
  for (const p of [...skip, ...open]) s.pages[p] = (q, r) => { hit.push(q.url!); r.setHeader('content-type', 'text/html'); r.end('<h1>x</h1>'); };
  const opts = { decider: new LexicalDecider(), cookies: {}, workers: 2, reportDir: join(dir, 't') };
  const result = await triage(`${s.base}/`, { ...opts, maxPages: 50 });
  assert.deepEqual(hit.filter((p) => p !== '/favicon.ico').sort(), [...open].sort());
  assert.match(formatTriage(result), new RegExp(`踏まなかったリンク（ログアウトや消す操作に見える）${skip.length}件: `));
  assert.equal(JSON.parse(readFileSync(join(dir, 't', 'triage.json'), 'utf8')).skipped.length, skip.length);
  // 上限で止めたことも知らせる
  assert.match(formatTriage(await triage(`${s.base}/`, { ...opts, maxPages: 2 })), /上限の2画面で止めた。まだ開いていないリンクが、ほかに3つ以上ある/);
  await s.close();
});
