// クリックが効いたか（前後で画面が変わったか）を確かめる仕組みを、小さなHTMLで確かめる。
// 意思決定モデルの代わりに字句一致を使うので Ollama は不要。

import { test, before, after } from 'node:test';
import { projectTmp } from './project-tmp.ts';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { Agent } from '../src/agent.ts';
import { NO_EFFECT } from '../src/record.ts';
import { LocatorCache } from '../src/cache.ts';
import { LexicalDecider } from '../src/decider.ts';
import { fingerprint } from '../src/snapshot.ts';
import { parseStep } from '../src/steps.ts';
import { BrowserSession } from '../src/session.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { runScenarios } from '../src/runner.ts';
import { buildSummary } from '../src/summary.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 画面とAPIを返す小さなサーバー。/api/ は少し遅らせて JSON を、/file.txt はダウンロードさせる本文を返す
const PAGES: Record<string, string> = {};
let server: Server;
let base: string;
let browser: Browser;
before(async () => {
  server = createServer(async (req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    // 送信（POST）は、同じ画面に 303 で戻す（保存して同じ画面を読み込み直すサイト）
    if (req.method === 'POST') return void res.writeHead(303, { location: path }).end();
    if (path.startsWith('/api/')) {
      await sleep(path === '/api/slow' ? 4500 : 200);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true }));
      return;
    }
    if (path === '/file.txt') return void res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="file.txt"' }).end('中身');
    const html = PAGES[path];
    if (!html) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="ja"><head><title>テスト</title></head><body>${html}</body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
  await new Promise((r) => server.close(r));
});

async function served(path: string, html: string): Promise<Page> {
  PAGES[path] = html;
  const page = await browser.newPage();
  await page.goto(base + path);
  return page;
}

const agentOn = (page: Page, extra: Partial<ConstructorParameters<typeof Agent>[1]> = {}) => new Agent(page, { decider: new LexicalDecider(), minProbability: 0, ...extra });
const run = (agent: Agent, text: string, i = 0) => agent.run(parseStep(text), text, i);

// --- 画面の指紋 ---

test('何も変わらなければ、指紋は同じ', async () => {
  const page = await served('/f1', `<main><p>こんにちは</p><button>押す</button><input value="a"></main>`);
  const a = await fingerprint(page);
  assert.ok(a);
  assert.equal(await fingerprint(page), a);
  await page.close();
});

test('文字だけが変わると、指紋が変わる', async () => {
  const page = await served('/f2', `<main><p id="p">こんにちは</p></main>`);
  const a = await fingerprint(page);
  await page.evaluate(() => (document.getElementById('p')!.textContent = 'さようなら'));
  assert.notEqual(await fingerprint(page), a);
  await page.close();
});

test('見えなくしたチェックボックスの状態だけが変わると、指紋が変わる', async () => {
  const page = await served('/f3', `<label><input id="c" type="checkbox" style="position:absolute;opacity:0;width:0;height:0"><span>Webアプリ開発</span></label>`);
  const a = await fingerprint(page);
  await page.evaluate(() => ((document.getElementById('c') as HTMLInputElement).checked = true));
  assert.notEqual(await fingerprint(page), a);
  await page.close();
});

test('aria-expanded だけが変わると、指紋が変わる', async () => {
  const page = await served('/f4', `<button id="b" aria-expanded="false">メニュー</button>`);
  const a = await fingerprint(page);
  await page.evaluate(() => document.getElementById('b')!.setAttribute('aria-expanded', 'true'));
  assert.notEqual(await fingerprint(page), a);
  await page.close();
});

test('名前が aria-label だけのボタンが増えると、指紋が変わる', async () => {
  const page = await served('/f5', `<main><p>お知らせ</p></main>`);
  const a = await fingerprint(page);
  await page.evaluate(() => document.querySelector('main')!.insertAdjacentHTML('beforeend', '<button aria-label="閉じる"></button>'));
  assert.notEqual(await fingerprint(page), a);
  await page.close();
});

test('見せるモードの字幕が出ても、指紋は変わらない', async () => {
  const page = await served('/f6', `<main><p>こんにちは</p><button>押す</button></main>`);
  const a = await fingerprint(page);
  await page.evaluate(() => {
    const host = document.createElement('jev-show-overlay');
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = '<div class="panel"><div class="step">1. 「押す」をクリック</div><button>字幕のボタン</button></div>';
    document.body.append(host);
  });
  assert.equal(await fingerprint(page), a);
  await page.close();
});

// --- クリックが効いたか ---

test('押しても画面が何も変わらないクリックには、注意を付け、キャッシュに残さない', async () => {
  const dir = projectTmp('mikiwame-effect-');
  try {
    const page = await served('/e1', `<main><h1>設定</h1><button>何もしない</button></main>`);
    const cache = new LocatorCache(join(dir, 'cache.json'));
    const rec = await run(agentOn(page, { cache, useCache: true }), '「何もしない」をクリック');
    assert.equal(rec.status, 'passed', rec.error);
    assert.equal(rec.noEffect, true);
    assert.deepEqual(rec.warnings, [NO_EFFECT]);
    assert.equal(cache.get(LocatorCache.key(page.url(), '「何もしない」をクリック')), undefined);
    await page.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('文字だけが変わるクリックは、待たずに効いたとみなす', async () => {
  const page = await served('/e2', `<main><button onclick="out.textContent='保存しました'">保存</button><output id="out"></output></main>`);
  const rec = await run(agentOn(page), '「保存」をクリック');
  assert.equal(rec.status, 'passed', rec.error);
  assert.equal(rec.noEffect, undefined);
  assert.equal(rec.warnings, undefined);
  assert.ok(rec.totalMs < 1400, `${rec.totalMs}ms`);
  await page.close();
});

test('押してから1秒後に画面が変わるクリックは、待ってから効いたとみなす', async () => {
  const page = await served('/e3', `<main><button onclick="setTimeout(() => out.textContent = '保存しました', 1000)">保存</button><output id="out"></output></main>`);
  const rec = await run(agentOn(page), '「保存」をクリック');
  assert.equal(rec.status, 'passed', rec.error);
  assert.equal(rec.noEffect, undefined);
  assert.equal(rec.warnings, undefined);
  await page.close();
});

test('見えなくしたチェックボックスのラベルを押すクリックは、効いたとみなす', async () => {
  const page = await served('/e4', `<style>.cb input{position:absolute;opacity:0;width:0;height:0}</style>
    <main><h2>開発エンジニア</h2><ul>
      <li><label class="cb"><input type="checkbox" value="web"><span>Webアプリ開発</span></label></li>
      <li><label class="cb"><input type="checkbox" value="host"><span>汎用機開発</span></label></li></ul></main>`);
  const rec = await run(agentOn(page), '「Webアプリ開発」をクリック');
  assert.equal(rec.status, 'passed', rec.error);
  assert.equal(await page.isChecked('input[value=web]'), true);
  assert.equal(rec.noEffect, undefined);
  await page.close();
});

test('新しいタブ・ダウンロード・ブラウザの alert が出るクリックは、効いたとみなす', async () => {
  PAGES['/c2'] = '<p>別のタブ</p>';
  const tab = await served('/e5a', `<main><a href="/c2" target="_blank">別タブ</a></main>`);
  const r1 = await run(agentOn(tab), '「別タブ」をクリック');
  assert.equal(r1.status, 'passed', r1.error);
  assert.equal(r1.openedTab, true);
  assert.equal(r1.noEffect, undefined);
  await tab.context().pages().at(-1)?.close();
  await tab.close();

  const dl = await served('/e5b', `<main><a href="/file.txt" download>ダウンロード</a></main>`);
  const r2 = await run(agentOn(dl), '「ダウンロード」をクリック');
  assert.equal(r2.status, 'passed', r2.error);
  assert.equal(r2.noEffect, undefined);
  await dl.close();

  const al = await served('/e5c', `<main><button onclick="alert('保存しました')">通知</button></main>`);
  const agent = agentOn(al);
  const r3 = await run(agent, '「通知」をクリック');
  assert.equal(r3.status, 'passed', r3.error);
  assert.equal(r3.noEffect, undefined);
  const r4 = await run(agent, '「通知」をクリック', 1);
  assert.equal(r4.status, 'passed', r4.error);
  assert.equal(r4.noEffect, undefined);
  await al.close();
});

test('通信が起きるだけのクリックは、効いていないとみなす', async () => {
  const page = await served('/e6', `<main><h1>記録</h1><button onclick="fetch('/api/x')">送る</button></main>`);
  const rec = await run(agentOn(page), '「送る」をクリック');
  assert.equal(rec.status, 'passed', rec.error);
  assert.equal(rec.noEffect, true);
  await page.close();
});

test('チェックを入れる手順は、状態が変わらなくても注意を付けない', async () => {
  const page = await served('/e7', `<main><label><input type="checkbox" checked>メール配信</label></main>`);
  const rec = await run(agentOn(page), '「メール配信」にチェックを入れる');
  assert.equal(rec.status, 'passed', rec.error);
  assert.equal(rec.noEffect, undefined);
  assert.equal(rec.warnings, undefined);
  await page.close();
});

// --- Claude からの操作（MCP）と、シナリオを流すとき ---

const NOOP_AND_SAVE = `<main><h1>設定</h1><button>何もしない</button><button onclick="out.textContent='保存しました'">保存</button><output id="out"></output></main>`;

test('MCP では、画面が変わらなかったクリックを記録せず、注意に「記録していない」と添える', async () => {
  PAGES['/m1'] = NOOP_AND_SAVE;
  const dir = projectTmp('mikiwame-effect-');
  const file = join(dir, 'm1.yaml');
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), agent: { minProbability: 0 } });
  try {
    await s.open('/m1');
    const r = await s.act(['「何もしない」をクリック', '「保存」をクリック']);
    assert.match(r.text, /^✓ 1\. 「何もしない」をクリック.*\n {3}注意: 押したが画面が変わらなかった（効いていない可能性）。この手順は記録していない$/m);
    assert.ok(r.steps.every((x) => x.status === 'passed'), r.text);
    assert.equal(s.save('試し', file).steps, 1);
    assert.doesNotMatch(readFileSync(file, 'utf8'), /何もしない/);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('シナリオを流すときは、画面が変わらなかったクリックで失敗せず、要約の weakPasses に出す', async () => {
  PAGES['/m2'] = NOOP_AND_SAVE;
  const dir = projectTmp('mikiwame-effect-');
  try {
    const run = await runScenarios(parseScenarioDocs('name: 押してみる\nurl: /m2\nsteps:\n  - 「何もしない」をクリック\n', 'inline.yaml'), {
      baseUrl: base, decider: new LexicalDecider(), workers: 1, headed: false, agent: { minProbability: 0 },
      cookies: {}, cacheFile: join(dir, 'cache.json'), reportDir: dir, screenshots: false, trace: false,
    });
    assert.equal(run.scenarios[0].status, 'passed', run.scenarios[0].error);
    const weak = buildSummary(run).weakPasses;
    assert.equal(weak.length, 1);
    assert.ok(weak[0].why.includes(NO_EFFECT), JSON.stringify(weak[0].why));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- 見直しで見つかった、効いたのに見落とすクリック ---

test('class だけが変わると、指紋が変わる', async () => {
  const page = await served('/f7', `<style>.p{max-height:0;overflow:hidden}.p.open{max-height:200px}</style><div id="p" class="p"><a href="/apply">申し込む</a></div>`);
  const a = await fingerprint(page);
  await page.evaluate(() => document.getElementById('p')!.classList.add('open'));
  assert.notEqual(await fingerprint(page), a);
  await page.close();
});

test('class を切り替えて中身を見せるだけのクリックは、効いたとみなす', async () => {
  const page = await served('/e8', `<style>.p{max-height:0;overflow:hidden}.p.open{max-height:200px}</style>
    <main><button onclick="p.classList.toggle('open')">詳細</button><div id="p" class="p"><a href="/apply">申し込む</a></div></main>`);
  const rec = await run(agentOn(page), '「詳細」をクリック');
  assert.equal(rec.status, 'passed', rec.error);
  assert.equal(rec.noEffect, undefined);
  await page.close();
});

test('入力欄をクリックしてカーソルを置くだけのクリックは、効いたとみなす', async () => {
  const page = await served('/e9', `<main><label>検索 <input type="search"></label><button>何もしない</button></main>`);
  const rec = await run(agentOn(page), '「検索」をクリック');
  assert.equal(rec.status, 'passed', rec.error);
  assert.equal(rec.noEffect, undefined);
  await page.close();
});

test('送信して同じ画面を読み込み直すだけのクリックは、効いたとみなす', async () => {
  const page = await served('/e10', `<main><h1>設定</h1><form method="post"><button>保存</button></form></main>`);
  const rec = await run(agentOn(page), '「保存」をクリック');
  assert.equal(rec.status, 'passed', rec.error);
  assert.equal(rec.noEffect, undefined);
  await page.close();
});

test('押してから4.5秒後に応答が返って画面が変わるクリックも、通信を待ってから効いたとみなす', async () => {
  const page = await served('/e11', `<main><button onclick="fetch('/api/slow').then(() => out.textContent = '保存しました')">保存</button><output id="out"></output></main>`);
  const rec = await run(agentOn(page), '「保存」をクリック');
  assert.equal(rec.status, 'passed', rec.error);
  assert.equal(rec.noEffect, undefined);
  assert.equal(await page.textContent('#out'), '保存しました');
  await page.close();
});

test('離れる前に確かめる画面（beforeunload）からも、リンクで別の画面に移れる', async () => {
  PAGES['/bu-list'] = '<h1>一覧</h1>';
  const page = await served('/bu', `<script>addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = ''; })</script>
    <main><button onclick="out.textContent = '編集中'">編集</button><output id="out"></output><a href="/bu-list">一覧へ</a></main>`);
  const agent = agentOn(page);
  assert.equal((await run(agent, '「編集」をクリック')).status, 'passed');
  const rec = await run(agent, '「一覧へ」をクリック', 1);
  assert.equal(rec.status, 'passed', rec.error);
  assert.match(agent.page.url(), /\/bu-list$/);
  assert.equal(rec.noEffect, undefined);
  await page.close();
});

test('別の画面に移るクリックは、押した要素が消えても待たずに効いたとみなす', async () => {
  PAGES['/e12-next'] = '<h1>次の画面</h1>';
  const page = await served('/e12', `<main><a href="/e12-next">次へ</a></main>`);
  const rec = await run(agentOn(page), '「次へ」をクリック');
  assert.equal(rec.status, 'passed', rec.error);
  assert.equal(rec.noEffect, undefined);
  // 変わるのを待っていたら、1500ミリ秒（agent.ts の EFFECT_WAIT_MS）より短くはならない。混んだ機械でも通るように、その手前を上限にする
  assert.ok(rec.totalMs < 1400, `${Math.round(rec.totalMs)}ms`);
  await page.close();
});
