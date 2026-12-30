// 動き続ける画面と、応答の遅い通信のある画面で、書き出したテストが、待ったぶんだけ時間の上限に当たって落ちないか
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { LexicalDecider } from '../src/decider.ts';
import { exportRun } from '../src/export.ts';
import { runScenarios } from '../src/runner.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { playwright } from './helpers/playwright-run.ts';
import { projectTmp } from './project-tmp.ts';

const PAGES: Record<string, string> = {
  // 0.1秒ごとに数字が変わる
  '/clock': '<h1>時計</h1><p id="c"></p><button onclick="o.textContent=Number(o.textContent)+1">足す</button><p id="o">0</p><script>setInterval(()=>c.textContent=Date.now(),100)</script>',
  // 済みにすると、通信のあとで消える（消えたあと、戻らないかをしばらく見る）
  '/todo': `<h1>やること</h1>${['あ', 'い', 'う'].map((n) => `<p><label><input type="checkbox" onchange="setTimeout(()=>this.closest('p').remove(),50)">仕事${n}</label></p>`).join('')}<p id="o">済ませる</p>`,
  // 画面ごとに、返事の来ない通信（知らせを待ち続けるもの）がある
  ...Object.fromEntries([1, 2, 3, 4].map((n) => [`/wait${n}`, `<h1>${n}枚目</h1><a href="/wait${n + 1}">次へ</a><script>fetch('/hang?${n}')</script>`])),
};
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url!, 'http://x');
  if (pathname === '/hang') return;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><html lang="ja"><link rel="icon" href="data:,"><title>t</title><body>${PAGES[pathname] ?? '<h1>ない画面</h1>'}`);
});
after(() => { server.closeAllConnections(); server.close(); });

test('書き出したテストは、画面が落ち着くのを待ったぶん、時間の上限を延ばす', { timeout: 100_000 }, async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const dir = projectTmp('export-limit-');
  const yaml = `name: 時計\nurl: /clock\nsteps:\n${'  - 「足す」をクリック\n'.repeat(3)}  - 「3」と表示されている\n---\nname: 返事の来ない通信\nurl: /wait1\nsteps:\n${'  - 「次へ」をクリック\n'.repeat(3)}  - 「4枚目」と表示されている\n---\nname: 消えるチェック\nurl: /todo\nsteps:\n${['あ', 'い', 'う'].map((n) => `  - 「仕事${n}」にチェックを入れる\n`).join('')}  - 「済ませる」と表示されている\n`;
  const run = await runScenarios(parseScenarioDocs(yaml, 'scenarios/limit.yaml'), { baseUrl: base, decider: new LexicalDecider(), workers: 3, headed: false, cookies: {}, reportDir: dir, screenshots: false, agent: {} } as unknown as Parameters<typeof runScenarios>[1]);
  assert.deepEqual(run.scenarios.map((s) => s.status), ['passed', 'passed', 'passed'], run.scenarios.map((s) => s.error).join());
  exportRun(JSON.parse(JSON.stringify(run)) as typeof run, join(dir, 'specs'));
  // 操作そのものは1秒もかからない。上限を短くして、待ったぶんが数えられていないかを見る
  const { results, errors, output } = await playwright(join(dir, 'specs'), base, { work: join(dir, 'w'), timeout: 6000 });
  assert.deepEqual(results, { 時計: 'passed', '返事の来ない通信': 'passed', 消えるチェック: 'passed' }, JSON.stringify(errors) + output.slice(0, 1000));
});

test('自分で閉じるログインの窓のあと、終わりの知らせが来ない通信を待ち続けない', { timeout: 100_000 }, async () => {
  const pages: Record<string, string> = {
    '/top': `<h1>入口</h1><button onclick="window.open('/login','_blank','width=400,height=400')">ログイン</button><p id="who">未ログイン</p><button onclick="o.textContent='見た'">見る</button><p id="o"></p><script>addEventListener('message',(e)=>{who.textContent=e.data})</script>`,
    '/login': '<h1>認証</h1><form action="/done"><button>許可する</button></form>',
    // 読み込みの途中で閉じる（ログインの戻り先の、ふつうの作り）
    '/done': "<h1>完了</h1><script>opener.postMessage('ログイン済み','*');window.close()</script>",
  };
  const site = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><html lang="ja"><link rel="icon" href="data:,"><title>t</title><body>${pages[new URL(req.url!, 'http://x').pathname] ?? ''}`);
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    const dir = projectTmp('export-window-');
    const steps = ['「ログイン」をクリック', '「許可する」をクリック', '「ログイン済み」と表示されている', '「見る」をクリック', '「見た」と表示されている'];
    const run = await runScenarios(parseScenarioDocs(`name: 窓\nurl: /top\nsteps:\n${steps.map((s) => `  - ${s}\n`).join('')}`, 'scenarios/window.yaml'), { baseUrl: base, decider: new LexicalDecider(), workers: 1, headed: false, cookies: {}, reportDir: dir, screenshots: false, agent: {} } as unknown as Parameters<typeof runScenarios>[1]);
    assert.equal(run.scenarios[0].status, 'passed', run.scenarios[0].error);
    exportRun(JSON.parse(JSON.stringify(run)) as typeof run, join(dir, 'specs'));
    const start = Date.now();
    const { results, errors } = await playwright(join(dir, 'specs'), base, { work: join(dir, 'w') });
    assert.deepEqual(results, { 窓: 'passed' }, JSON.stringify(errors));
    // 直す前は、手順のたびに15秒待って、30秒かかっていた
    assert.ok(Date.now() - start < 15_000, `${Date.now() - start}ミリ秒`);
  } finally {
    site.closeAllConnections();
    site.close();
  }
});

test('名前のない要素を操作する書き出したテストは、まだ画面にないうちに名前を確かめたことにせず、遅れて出た別のボタンを押さない', { timeout: 100_000 }, async () => {
  const pressed: string[] = [];
  let changed = false;
  const icon = "<svg width='16' height='16'><path d='M0 16L16 0' stroke='#000'/></svg>";
  const page = (inner: string, what: string, ms: number) => `<h1>一覧</h1><div id="r"></div><p id="o"></p><script>setTimeout(()=>{r.innerHTML="<button data-testid='act'>${inner}</button>";r.firstChild.onclick=()=>{fetch('/log?${what}');o.textContent='済み'}},${ms})</script>`;
  const site = createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname === '/log') pressed.push(u.search.slice(1));
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><html lang="ja"><link rel="icon" href="data:,"><title>t</title><body>${changed ? page('削除', 'delete', 3000) : page(icon, 'ok', 300)}`);
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    const dir = projectTmp('export-late-');
    const run = await runScenarios(parseScenarioDocs('name: 印\nurl: /\nsteps:\n  - actのボタンをクリック\n  - 「済み」と表示されている\n', 'scenarios/late.yaml'), { baseUrl: base, decider: new LexicalDecider(), workers: 1, headed: false, cookies: {}, reportDir: dir, screenshots: false, agent: {} } as unknown as Parameters<typeof runScenarios>[1]);
    assert.equal(run.scenarios[0].status, 'passed', run.scenarios[0].error);
    exportRun(JSON.parse(JSON.stringify(run)) as typeof run, join(dir, 'specs'));
    // 確かめの上限は、Playwright Test のはじめの長さ（5秒）
    const play = (work: string) => playwright(join(dir, 'specs'), base, { work: join(dir, work), expectTimeout: 5000 });
    assert.equal((await play('w1')).results['印'], 'passed');
    changed = true;
    assert.equal((await play('w2')).results['印'], 'failed');
    assert.deepEqual(pressed, ['ok', 'ok']);
  } finally {
    site.closeAllConnections();
    site.close();
  }
});
