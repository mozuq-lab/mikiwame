// 質問に1問ずつ答えていく登録画面で起きた問題を、小さなHTMLで再現して確かめる。
// 意思決定モデルの代わりに字句一致を使うので Ollama は不要。

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LocatorCache } from '../src/cache.ts';
import { LexicalDecider } from '../src/decider.ts';
import type { DecisionRequest, DecisionResult } from '../src/decider.ts';
import { buildOutline, formatBrief } from '../src/outline.ts';
import { BrowserSession } from '../src/session.ts';
import { settle, takeSnapshot } from '../src/snapshot.ts';
import { parseStep } from '../src/steps.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 画面とAPIを返す小さなサーバー。/api/ で始まるものは、応答を遅らせて返す（通信を待つかどうかを確かめるため）
const PAGES: Record<string, string> = {};
let server: Server;
let base: string;
let browser: Browser;
before(async () => {
  server = createServer(async (req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (path.startsWith('/api/')) {
      await sleep(700);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true }));
      return;
    }
    const html = PAGES[path];
    if (!html) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="ja"><head><title>登録</title></head><body>${html}</body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
  await new Promise((r) => server.close(r));
});

async function pageWith(html: string): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html lang="ja"><head><title>テスト</title></head><body>${html}</body></html>`);
  return page;
}

const run = (agent: Agent, text: string, i = 0) => agent.run(parseStep(text), text, i);

/** 名前が同じ候補を見分けられないモデルの代わり。説明の先頭（ロールと名前）が同じ候補に、確率を均等に割り振る */
class Even extends LexicalDecider {
  override async decide(req: DecisionRequest): Promise<DecisionResult> {
    const res = await super.decide(req);
    for (const [k, a] of Object.entries(res.answers)) {
      if (a.type !== 'choice') continue;
      const criteria = (req.questions[k] as { criteria?: Record<string, string> }).criteria ?? {};
      const head = (id: string) => (criteria[id] ?? '').split(' ／ ')[0].replace(/ → .*$/, '');
      const same = Object.keys(a.probabilities).filter((id) => head(id) === head(a.choice));
      const avg = same.reduce((n, id) => n + a.probabilities[id], 0) / same.length;
      for (const id of same) a.probabilities[id] = avg;
    }
    return res;
  }
}

// チェックボックス本体を見えなくして、ラベルの文字を押させる作り
const HIDDEN_CHECKBOXES = `<style>.cb input{position:absolute;opacity:0;width:0;height:0}</style>
  <main><h2>開発エンジニア</h2><ul>
    <li><label class="cb"><input type="checkbox" value="web"><span>Webアプリ開発</span></label></li>
    <li><label class="cb"><input type="checkbox" value="host"><span>汎用機開発</span></label></li></ul>
  <button id="add" disabled>追加する</button></main>
  <script>document.querySelectorAll('input').forEach((i) => i.addEventListener('change', () => {
    document.querySelector('#add').disabled = !document.querySelector('input:checked');
  }));</script>`;

test('見えないチェックボックスでも、見えるラベルがあれば候補に入り、チェックを入れられる', async () => {
  const page = await pageWith(HIDDEN_CHECKBOXES);
  const snap = await takeSnapshot(page);
  const web = snap.candidates.find((c) => c.name === 'Webアプリ開発');
  assert.equal(web?.role, 'checkbox');
  assert.ok(web?.states.includes('チェックなし'));

  const agent = new Agent(page, { decider: new LexicalDecider() });
  const check = await run(agent, '「Webアプリ開発」にチェックを入れる');
  assert.equal(check.status, 'passed', check.error);
  assert.equal(await page.isChecked('input[value=web]'), true);
  assert.equal(await page.isEnabled('#add'), true);
  const click = await run(agent, '「汎用機開発」をクリック', 1);
  assert.equal(click.status, 'passed', click.error);
  assert.equal(await page.isChecked('input[value=host]'), true);
  await page.close();
});

test('見えないチェックボックスも、2回目はキャッシュのロケータで操作する', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-wizard-'));
  const cache = new LocatorCache(join(dir, 'cache.json'));
  try {
    for (const n of [1, 2]) {
      const page = await pageWith(HIDDEN_CHECKBOXES);
      const agent = new Agent(page, { decider: new LexicalDecider(), cache, useCache: true });
      const r = await run(agent, '「Webアプリ開発」にチェックを入れる');
      assert.equal(r.status, 'passed', r.error);
      assert.equal(await page.isChecked('input[value=web]'), true, `${n}回目`);
      if (n === 2) assert.equal(r.via, 'cache');
      await page.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 学校名の一覧のように、同じ種類のボタンが数千並ぶ画面
const LONG_LIST = (n: number) => `<main><h2>学校名を教えてください</h2>
  <section><h3>学校名を入力して探す</h3><input placeholder="学校名を入力"></section>
  <section><h3>50音リストからさがす</h3><ul>${Array.from({ length: n }, (_, i) => `<li><button>テスト大学${i + 1}</button></li>`).join('')}</ul></section>
  <div class="nav"><button>戻る</button><button>次の質問へすすむ</button></div></main>`;

test('要素が数千ある画面でも、一覧の後ろの要素と、その先のボタンが候補に入る', async () => {
  const page = await pageWith(LONG_LIST(2500));
  const snap = await takeSnapshot(page);
  const names = new Set(snap.candidates.map((c) => c.name));
  assert.ok(names.has('テスト大学2400'));
  assert.ok(names.has('次の質問へすすむ'));
  await page.close();
});

test('画面の説明では、同じ種類の要素が長く続く一覧を、先頭のいくつかと件数にまとめる', async () => {
  const page = await pageWith(LONG_LIST(600));
  const { text } = formatBrief(buildOutline(await takeSnapshot(page)));
  assert.ok(text.length < 2000, `${text.length}字`);
  assert.match(text, /「テスト大学1」をクリック/);
  assert.match(text, /ほか\d+件/);
  assert.match(text, /学校名を入力に「…」と入力/);
  assert.match(text, /「次の質問へすすむ」をクリック/);
  await page.close();
});

test('画面の説明では、入力欄はいくつ続いてもまとめない', async () => {
  const fields = Array.from({ length: 40 }, (_, i) => `<label>項目${i + 1} <input></label>`).join('');
  const page = await pageWith(`<main><form>${fields}</form></main>`);
  const { text } = formatBrief(buildOutline(await takeSnapshot(page)));
  assert.match(text, /項目40に「…」と入力/);
  assert.doesNotMatch(text, /ほか\d+件/);
  await page.close();
});

// リンクの行き先を読めるように、テスト用のサーバーから開く（setContent の画面では行き先が分からない）
async function served(path: string, html: string): Promise<Page> {
  PAGES[path] = html;
  const page = await browser.newPage();
  await page.goto(base + path);
  return page;
}

const SAME_DESTINATION = `<main><section><p>毎日の献立に迷ったら。</p><a href="/entry">まずは献立の好みを診断</a></section>
  <section><p>登録はいりません。</p><a href="/entry">まずは献立の好みを診断</a></section>
  <section><p>質問は3つだけです。</p><a href="/entry">まずは献立の好みを診断</a></section>
  <a href="/company">お店の方はこちら</a></main>`;

test('名前も行き先も同じリンクが並んでいても、迷わずに1つを押す', async () => {
  const page = await served('/same', SAME_DESTINATION);
  const start = page.url();
  const agent = new Agent(page, { decider: new Even() });
  // 表記どおりなら、モデルを呼ばずに決まる（どれを押しても同じなので、先頭を押す）
  const exact = await run(agent, '「まずは献立の好みを診断」をクリック');
  assert.equal(exact.status, 'passed', exact.error);
  assert.equal(exact.via, 'label');
  await page.goto(start);
  // 言い換えると、モデルに選ばせる。確率が同じリンクに割れても、合わせて1つの答えとみなす
  const r = await run(agent, '献立の好みを診断する');
  assert.equal(r.status, 'passed', r.error);
  assert.equal(r.via, 'model');
  assert.ok((r.probability ?? 0) >= 0.5, String(r.probability));
  await page.close();
});

test('名前も行き先も同じリンクには、書き方の例で見分ける語を付けない', async () => {
  const page = await served('/same', SAME_DESTINATION);
  const ex = buildOutline(await takeSnapshot(page)).items.map((i) => i.example);
  assert.deepEqual(ex.filter((e) => e?.includes('献立')), Array(3).fill('「まずは献立の好みを診断」をクリック'));
  await page.close();
});

test('名前が同じでも行き先が違うリンクは、確率が割れたら押さずに止まる', async () => {
  const page = await served('/differ', ['北海道', '沖縄', '京都'].map((p, i) => `<section><p>${p}</p><a href="/area/${i}">詳しく見る</a></section>`).join(''));
  const agent = new Agent(page, { decider: new Even() });
  const r = await run(agent, '「詳しく見る」をクリック');
  assert.equal(r.status, 'failed');
  assert.equal(r.failure, 'low-confidence');
  await page.close();
});

test('押したあとに通信で次の画面を描くときは、描き終わるまで待つ', async () => {
  PAGES['/fetch'] = `<main id="q"><h2>生まれた年を教えてください</h2><button id="next">次の質問へすすむ</button></main>
    <script>document.querySelector('#next').onclick = async () => {
      document.querySelector('#q').innerHTML = '<p>読み込み中</p>';
      await fetch('/api/next');
      document.querySelector('#q').innerHTML = '<h2>第一言語を教えてください</h2><button>日本語</button><button>英語</button>';
    };</script>`;
  const page = await browser.newPage();
  await page.goto(`${base}/fetch`);
  const agent = new Agent(page, { decider: new LexicalDecider() });
  const r = await run(agent, '「次の質問へすすむ」をクリック');
  assert.equal(r.status, 'passed', r.error);
  const names = (await takeSnapshot(page)).candidates.map((c) => c.name);
  assert.ok(names.includes('日本語'), JSON.stringify(names));
  await page.close();
});

test('押したあとに前の質問が消えるアニメーションがあれば、消え終わるまで待つ', async () => {
  const page = await pageWith(`<style>.q{transition:opacity .5s}.q.leave{opacity:0}</style><main id="m">
    <div class="q"><h2>性別を教えてください</h2><button>男性</button><button>女性</button></div></main>
    <script>document.querySelectorAll('button').forEach((b) => b.onclick = () => {
      const old = document.querySelector('.q');
      const next = document.createElement('div');
      next.className = 'q';
      next.innerHTML = '<h2>第一言語を教えてください</h2><button>日本語</button>';
      document.querySelector('#m').append(next);
      old.addEventListener('transitionend', () => old.remove());
      requestAnimationFrame(() => old.classList.add('leave'));
    });</script>`);
  const agent = new Agent(page, { decider: new LexicalDecider() });
  const r = await run(agent, '「男性」をクリック');
  assert.equal(r.status, 'passed', r.error);
  const names = (await takeSnapshot(page)).candidates.map((c) => c.name);
  assert.deepEqual(names, ['日本語']);
  await page.close();
});

test('入力のあとに候補が遅れて出ても、モデルが考えている間に出たものを見落とさない', async () => {
  // モデルの判断に時間がかかる間に、候補の一覧が出る
  class Slow extends LexicalDecider {
    override async decide(req: DecisionRequest): Promise<DecisionResult> {
      await sleep(700);
      return super.decide(req);
    }
  }
  const page = await pageWith(`<main><h2>学校名を教えてください</h2><input placeholder="学校名を入力"><button>削除</button><ul id="s"></ul></main>
    <script>document.querySelector('input').addEventListener('input', (e) => setTimeout(() => {
      document.querySelector('#s').innerHTML = '<li><button>' + e.target.value + '大学</button></li>';
    }, 300));</script>`);
  const agent = new Agent(page, { decider: new Slow() });
  assert.equal((await run(agent, '学校名を入力に「テスト」と入力')).status, 'passed');
  const r = await run(agent, '「テスト大学」をクリック', 1);
  assert.equal(r.status, 'passed', r.error);
  await page.close();
});

test('開いた画面が通信のあとで別の画面に切り替わるときは、切り替わってから説明を返す', async () => {
  PAGES['/entry'] = `<main id="m"><p>読み込み中</p></main>
    <script>fetch('/api/profile').then(() => {
      history.replaceState(null, '', '/entry/gender');
      document.querySelector('#m').innerHTML = '<h2>性別を教えてください</h2><button>男性</button><button>女性</button>';
    });</script>`;
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider() });
  try {
    const screen = await s.open('/entry');
    assert.match(screen, /「男性」をクリック/);
    assert.match(screen, /\/entry\/gender/);
  } finally {
    await s.close();
  }
});

test('読み上げ用に見えなくした通知は、画面の通知として扱わない', async () => {
  const page = await pageWith(`<p role="alert" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">登録 | テスト</p>
    <main><p role="alert">メールアドレスの形式が正しくありません</p></main>`);
  const snap = await takeSnapshot(page);
  assert.deepEqual(snap.alerts, ['メールアドレスの形式が正しくありません']);
  await page.close();
});

test('色や影だけが変わるアニメーションは、画面の内容も位置も変えないので待たない', async () => {
  const page = await pageWith(`<style>
      .btn{transition:color .8s,background-color .8s,box-shadow .8s,border-color .8s}
      .btn.on{color:#fff;background-color:#226;box-shadow:0 0 0 6px #88f;border-color:#00f}
      @keyframes flash{from{background-color:#ff0}to{background-color:#fff}}
      .flash{animation:flash .8s}</style>
    <main><button class="btn" onclick="this.classList.add('on')">予約する</button>
      <button onclick="this.classList.add('flash')">保存する</button></main>`);
  for (const name of ['予約する', '保存する']) {
    await page.getByRole('button', { name }).click();
    const t0 = performance.now();
    await settle(page);
    const ms = performance.now() - t0;
    assert.ok(ms < 500, `${name}: ${Math.round(ms)}ms`);
  }
  await page.close();
});

test('位置や透明度が変わるアニメーションは、ボタン1つだけでも終わるまで待つ', async () => {
  const page = await pageWith(`<style>.go{transition:transform .5s,opacity .5s}.go.leave{transform:translateX(-200px);opacity:0}</style>
    <main><button class="go" onclick="this.addEventListener('transitionend', () => this.remove(), { once: true }); this.classList.add('leave')">次へ</button></main>`);
  await page.getByRole('button', { name: '次へ' }).click();
  await settle(page);
  assert.equal(await page.getByRole('button', { name: '次へ' }).count(), 0);
  await page.close();
});
