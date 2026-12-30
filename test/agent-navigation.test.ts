// 押したあとの画面の移動・タブ・応答しない画面・許可していないサイト
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { LocatorCache } from '../src/cache.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(() => site.close());

const cacheFile = (name: string) => new LocatorCache(`/nonexistent/${name}.json`);

// ---- 応答の遅い画面の移動

test('応答の遅い画面への移動は、クリックの時間切れにせず待つ。覚えた要素でも二度押さない', async () => {
  let hits = 0;
  site.pages['/slow'] = (_req, res) => { hits++; setTimeout(() => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(`<title>先</title><h1>遅い画面</h1><a href="/slow2">進む</a>`); }, 1800); };
  site.pages['/slow2'] = '<h1>行き過ぎた画面</h1>';
  const cache = cacheFile('slow');
  for (const round of ['model', 'cache']) {
    hits = 0;
    const { recs, page } = await site.run('<h1>元の画面</h1><a href="/slow">進む</a>', ['「進む」をクリック', '「遅い画面」と表示されている'], { actionTimeout: 1000, cache });
    assert.deepEqual(recs.map((r) => r.status), ['passed', 'passed'], `${round}: ${recs.map((r) => r.error).join(' / ')}`);
    assert.equal(hits, 1, round);
    assert.equal(new URL(page.url()).pathname, '/slow');
  }
});

// ---- ポップアップとダイアログ

test('ポップアップを閉じるボタンも、確率が足りなければ押さない', async () => {
  const html = `<button onclick="out.textContent = '押した'">進む</button><p id=out></p>
<div role=dialog aria-modal=true aria-label="会員登録" style="position:fixed;inset:0;background:#fff"><button onclick="out.textContent = '登録した'">今すぐ始める</button><button onclick="this.parentElement.remove()">またこんど</button></div>`;
  const { recs, page } = await site.run(html, ['「進む」をクリック'], { decider: picker((c) => Object.keys(c).find((k) => c[k].includes('「進む」')) ?? Object.keys(c)[0], (c) => (Object.values(c).some((d) => d.includes('「進む」')) ? 0.95 : 0.34)), actionTimeout: 800 });
  assert.equal(recs[0].status, 'failed');
  assert.match((recs[0].warnings ?? []).join(), /確信をもって選べない/);
  assert.equal(await page.textContent('#out'), '');
});

test('決めておいた答えは、知らせるだけの alert では使わず、次の確かめに使う', async () => {
  const { page, recs } = await site.run(`<button onclick="alert('保存します'); out.textContent = confirm('よろしいですか') ? 'OK' : 'キャンセル'">保存</button><p id=out></p>`, ['次の確認ダイアログでキャンセルを押す', '「保存」をクリック']);
  assert.equal(recs[1].status, 'passed', recs[1].error);
  assert.equal(await page.textContent('#out'), 'キャンセル');
});

// ---- 自分で閉じるタブ

test('自分で閉じる別タブ（ログインの窓など）のあとは、元のタブに戻って続ける', async () => {
  site.pages['/login'] = `<h1>ログインの窓</h1><button onclick="opener.document.querySelector('#who').textContent = '花子さん'; window.close()">許可する</button>`;
  const { recs, page } = await site.run(`<p id=who>未ログイン</p><button onclick="window.open('/login')">外部でログイン</button>`, ['「外部でログイン」をクリック', '「許可する」をクリック', '「花子さん」と表示されている']);
  assert.deepEqual(recs.map((r) => r.status), ['passed', 'passed', 'passed'], recs.map((r) => r.error).join(' / '));
  assert.equal(new URL(page.url()).pathname, '/');
});

// ---- 読めない URL

test('UTF-8 でない % を含む URL でも、URL の確かめが落ちない', async () => {
  const { recs } = await site.run('<h1>検索</h1>', ['URLに「/find」が含まれる'], { path: '/find?q=%8C%9F' });
  assert.equal(recs[0].status, 'passed', recs[0].error);
});

// ---- 効いたことにしない

test('ポップアップを閉じたことを、クリックが効いたことに数えない', async () => {
  const popup = `<div role=dialog aria-modal=true aria-label="お知らせ" style="position:fixed;inset:0;background:#fff"><button onclick="this.parentElement.remove()">閉じる</button></div>`;
  const cache = cacheFile('popup');
  const run = (html: string) => site.run(html, ['「送る」をクリック'], { cache, decider: picker('閉じる') });
  await run(`<button onclick="this.after('送った')">送る</button>`);
  const { recs } = await run(`<button>送る</button>${popup}`);
  assert.equal(recs[0].via, 'cache');
  assert.equal(recs[0].dismissed?.length, 1);
  assert.equal(recs[0].noEffect, true);
});

test('ダウンロードのリンクで、画面の移動を待ち続けない', async () => {
  site.pages['/file'] = (_req, res) => { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename=a.bin' }); res.end('x'); };
  const { recs } = await site.run('<a href="/file">ダウンロード</a>', ['「ダウンロード」をクリック']);
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(recs[0].noEffect, undefined);
  assert.ok(recs[0].totalMs < 6000, `${recs[0].totalMs}`);
});

// ---- 許可していないサイト

test('判定の直前に許可していないサイトへ移ったら、その画面をモデルに渡さない', async () => {
  site.pages['/evil'] = '<h1>よそのサイト</h1>';
  const decider = picker('');
  const states: string[] = [];
  const inner = decider.decide.bind(decider);
  decider.decide = async (req) => { states.push(req.state); return inner(req); };
  const other = site.base.replace('127.0.0.1', 'localhost');
  const { agent, page } = await site.run('<h1>元の画面</h1>', [], { decider, allowOrigins: [site.base] });
  // 許可したサイトの転送で移る形（要求の時点では止められない）
  site.pages['/jump'] = (_req, res) => { res.writeHead(302, { location: `${other}/evil` }); res.end(); };
  await page.evaluate(() => { location.href = '/jump'; });
  const { parseStep } = await import('../src/steps.ts');
  const step = parseStep('確認: 画面に問題がない') as Extract<ReturnType<typeof parseStep>, { kind: 'expect' }>;
  await agent.runExpectations([{ step, index: 0 }]);
  assert.ok(!states.join().includes('よそのサイト'), states.join());
});

// ---- 応答しない画面への移動

const HANG = '<h1>元の画面</h1><label>名前 <input></label><a href="/hang">遅い画面</a>';

test('押した先が応答しなければ、移動を取り消し、もとの画面と入力した値のまま次の手順に進む', async () => {
  site.pages['/hang'] = () => {};
  const { page, recs } = await site.run(HANG, ['「名前」に「山田」と入力', '「遅い画面」をクリック', '「元の画面」と表示されている'], { navTimeout: 400, pageTimeout: 1500, visualCheck: false });
  assert.deepEqual(recs.map((r) => r.status), ['passed', 'passed', 'passed'], recs.map((r) => r.error).join());
  assert.match(recs[1].warnings?.join() ?? '', /0\.4秒待っても終わらなかった/);
  assert.equal(await page.inputValue('input'), '山田');
});

test('「〜を開く」の先が応答しなければ、失敗にして、もとの画面に残る', async () => {
  site.pages['/hang'] = () => {};
  const { recs } = await site.run(HANG, ['/hang を開く', '「元の画面」と表示されている'], { navTimeout: 400, pageTimeout: 1500 });
  assert.deepEqual(recs.map((r) => r.status), ['failed', 'passed'], recs.map((r) => r.error).join());
  assert.match(recs[0].error ?? '', /400ms/);
});

test('戻る先や読み込み直す画面が応答しなければ、その理由で失敗にして、いまの画面に残る', async () => {
  let served = 0;
  const once = (html: string) => (_req: unknown, res: import('node:http').ServerResponse) => {
    if (served++) return;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html><title>一度だけ</title>${html}`);
  };
  site.pages['/once'] = once('<h1>最初の画面</h1><a href="/second">次へ</a>');
  site.pages['/second'] = '<h1>次の画面</h1>';
  const back = await site.run('', ['「次へ」をクリック', '前の画面に戻る', '「次の画面」と表示されている'], { path: '/once', navTimeout: 400, pageTimeout: 1500, visualCheck: false });
  assert.deepEqual(back.recs.map((r) => r.status), ['passed', 'failed', 'passed'], back.recs.map((r) => r.error).join());
  assert.match(back.recs[1].error ?? '', /400ms/);
  served = 0;
  const reload = await site.run('', ['画面を再読み込みする', '「最初の画面」と表示されている'], { path: '/once', navTimeout: 400, pageTimeout: 1500, visualCheck: false });
  assert.deepEqual(reload.recs.map((r) => r.status), ['failed', 'passed'], reload.recs.map((r) => r.error).join());
});
