// シナリオの url に書いた {{…}} と、% の形で書いた URL の確かめ

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { LexicalDecider } from '../src/decider.ts';
import { exportRun, scenarioCode } from '../src/export.ts';
import { playSteps } from '../src/play.ts';
import { readable } from '../src/redact.ts';
import { runScenarios } from '../src/runner.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { playwright } from './helpers/playwright-run.ts';
import { projectTmp } from './project-tmp.ts';

const dir = projectTmp('scenario-url-');
let server: Server;
let base: string;
let asked: string[] = [];
before(async () => {
  server = createServer((req, res) => {
    asked.push(req.url!);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<link rel="icon" href="data:,"><title>品物</title><main><h1>品物</h1><p>${readable(req.url!).replace(/[<&]/g, '')}</p><input aria-label="番号"></main>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

const run = (yaml: string) => {
  asked = [];
  return runScenarios(parseScenarioDocs(yaml, 'a.yaml'), { baseUrl: base, decider: new LexicalDecider(), workers: 1, headed: false, cookies: {}, reportDir: dir, screenshots: false, trace: false, agent: { expectTimeout: 300 } });
};

test('url の {{…}} を、手順と同じ値に置き換えて開く。記録と書き出したテストには、環境変数と乱数を書き方のまま残す', async () => {
  process.env.MIKIWAME_URL_WORD = 'himitsu-kotoba';
  try {
    const got = await run('name: 変数\nurl: /items/{{id}}?u={{random.id}}&w={{env.MIKIWAME_URL_WORD}}\nvars: { id: "5" }\nsteps:\n  - 「番号」に「{{random.id}}」と入力\n  - 「/items/5」と表示されている\n');
    const [sc] = got.scenarios;
    assert.equal(sc.status, 'passed', sc.error);
    const u = asked[0].match(/^\/items\/5\?u=(\w+)&w=himitsu-kotoba$/)?.[1];
    assert.ok(u, asked[0]);
    assert.equal(sc.url, '/items/5?u={{random.id}}&w={{env.MIKIWAME_URL_WORD}}');
    assert.doesNotMatch(JSON.stringify(sc), /himitsu-kotoba/);
    assert.match(scenarioCode(sc), /await page\.goto\(`\/items\/5\?u=\$\{random\.id\}&w=\$\{env\('MIKIWAME_URL_WORD'\)\}`, \{ waitUntil: 'domcontentloaded' \}\);/);
  } finally {
    delete process.env.MIKIWAME_URL_WORD;
  }
});

test('url の変数が決まらなければ、書いたままの文字の画面を開かず、そのシナリオを失敗にする（ほかのシナリオは流す）', async () => {
  const got = await run('name: ない変数\nurl: /items/{{nani}}\nsteps:\n  - 「品物」と表示されている\n---\nname: ふつう\nurl: /ok\nsteps:\n  - 「品物」と表示されている\n');
  assert.deepEqual(got.scenarios.map((s) => s.status), ['failed', 'passed']);
  assert.match(got.scenarios[0].error!, /変数 \{\{nani\}\} が定義されていません/);
  assert.deepEqual(got.scenarios[0].skipped, ['「品物」と表示されている']);
  assert.deepEqual(asked, ['/ok']);
});

test('準備のシナリオ（--setup・--after）の url も、置き換えて開く', async () => {
  const browser = await chromium.launch();
  try {
    asked = [];
    const [sc] = parseScenarioDocs('name: 準備\nurl: /items/{{id}}\nvars: { id: "7" }\nsteps:\n  - 「品物」と表示されている\n', 'a.yaml');
    const { failed } = await playSteps(await browser.newPage(), sc, base, new LexicalDecider());
    assert.equal(failed, undefined);
    assert.deepEqual(asked, ['/items/7']);
  } finally {
    await browser.close();
  }
});

test('% の形で書いた URL も、読める文字で書いた URL と同じに確かめる（書き出したテストでも）', async () => {
  const got = await run('name: URL\nurl: /search?q=%E6%9D%B1\nsteps:\n  - URLが「/search?q=%E6%9D%B1」を含む\n  - URLが「/search?q=東」を含む\n  - URLが「q=%E8%A5%BF」を含まない\n---\nname: 括弧\nurl: /search?q=%28a%29\nsteps:\n  - URLが「q=(a)」を含む\n---\nname: 文字コード違い\nurl: /sjis?q=%82%A0&n=%E6%9D%B1\nsteps:\n  - URLが「n=%E6%9D%B1」を含む\n');
  assert.deepEqual(got.scenarios.map((s) => s.error), [undefined, undefined, undefined]);
  assert.equal(got.scenarios[0].status, 'passed', got.scenarios[0].error);
  const ng = await run('name: URL\nurl: /search?q=%E6%9D%B1\nsteps:\n  - URLが「/search?q=%E6%9D%B1」を含まない\n');
  assert.equal(ng.scenarios[0].status, 'failed');
  const out = join(dir, 'out');
  exportRun(got, out);
  const { results, output } = await playwright(out, base);
  assert.deepEqual(results, { URL: 'passed', 括弧: 'passed', 文字コード違い: 'passed' }, output);
  const no = await run('name: URL\nurl: /sjis?q=%82%A0&n=%E6%9D%B1\nsteps:\n  - URLが「n=%E6%9D%B1」を含まない\n');
  assert.equal(no.scenarios[0].status, 'failed');
});

test('書き出したテストも、__Host- で始まる Cookie を付けられる', async () => {
  const got = await run('name: 印付き\nurl: /host\ncookies: { __Host-sid: a, lang: ja }\nsteps:\n  - 「品物」と表示されている\n');
  assert.equal(got.scenarios[0].status, 'passed', got.scenarios[0].error);
  const code = scenarioCode(got.scenarios[0]);
  assert.match(code, /\{ name: '__Host-sid', value: 'a', \.\.\.site, secure: true \}, \{ name: 'lang', value: 'ja', \.\.\.site \}/);
});

test('書き出したテストの「/… を開く」は、mikiwame と同じく、シナリオの url のサイトで開く（baseURL と違うサイトの url を書いたとき）', async () => {
  const other = base.replace('127.0.0.1', 'localhost');
  const r = await runScenarios(parseScenarioDocs(`name: 別のサイト\nurl: ${other}/a\nsteps:\n  - /next を開く\n  - 「/next」と表示されている\n`, 'a.yaml'), { baseUrl: 'http://127.0.0.1:9', decider: new LexicalDecider(), workers: 1, headed: false, agent: { minProbability: 0 }, cookies: {}, reportDir: dir, screenshots: false, trace: false });
  assert.equal(r.scenarios[0].status, 'passed', r.scenarios[0].error);
  assert.match(scenarioCode(r.scenarios[0]), new RegExp(`page\\.goto\\('${other}/next', `));
  const own = await runScenarios(parseScenarioDocs('name: 同じサイト\nurl: /a\nsteps:\n  - /next を開く\n', 'b.yaml'), { baseUrl: base, decider: new LexicalDecider(), workers: 1, headed: false, agent: { minProbability: 0 }, cookies: {}, reportDir: dir, screenshots: false, trace: false });
  assert.match(scenarioCode(own.scenarios[0]), /page\.goto\('\/next', /);
});

test('書き出したテストの「… を開く」は、サイトや道筋を環境変数に入れても、相対の形で書いても、mikiwame と同じ画面を開く', async () => {
  const other = base.replace('127.0.0.1', 'localhost');
  const vars = { MIKIWAME_URL_SITE: other, MIKIWAME_URL_PATH: '/himitsu-michi' };
  Object.assign(process.env, vars);
  // 開いた画面のサイトが違えば、URL の確かめで落ちる
  const at = (site: string, path: string) => `URLが「${site.replace('http://', '')}${path}」を含む`;
  const cases: Record<string, [url: string, steps: string[]]> = {
    サイトの環境変数: ['{{env.MIKIWAME_URL_SITE}}/start', ['/next を開く', at(other, '/next')]],
    サイトの変数: ['{{site}}/start', ['/next を開く', at(other, '/next')]],
    書き出しのない形: [other.replace('http:', ''), ['/next を開く', at(other, '/next')]],
    道筋の環境変数: [`${other}/start`, ['goto: "{{env.MIKIWAME_URL_PATH}}"', at(other, '/himitsu-michi')]],
    相対: [`${other}/app/list`, ['goto: detail', at(other, '/app/detail')]],
    問い合わせだけ: ['/app/list', ['goto: "?page=2"', at(base, '/app/list?page=2')]],
    相対のあとの道筋: ['/app/list', ['goto: detail', '/next を開く', at(base, '/next')]],
  };
  const yaml = Object.entries(cases).map(([name, [url, steps]]) => `name: ${name}\nurl: "${url}"\nvars: { site: "${other}" }\nsteps:\n${steps.map((t) => `  - ${t}\n`).join('')}`).join('---\n');
  try {
    const got = await run(yaml);
    assert.deepEqual(got.scenarios.filter((x) => x.status !== 'passed').map((x) => [x.name, x.error]), []);
    const out = join(dir, 'goto');
    exportRun(got, out);
    const { results, output } = await playwright(out, base, { env: vars });
    assert.deepEqual(results, Object.fromEntries(Object.keys(cases).map((n) => [n, 'passed'])), output);
  } finally {
    for (const k of Object.keys(vars)) delete process.env[k];
  }
});

test('書き出したテストの URL の確かめは、英数字や記号まで % の形になった URL と、% の形の環境変数でも、mikiwame と同じ答えになる', async () => {
  const vars = { MIKIWAME_URL_WORD: '%E6%9D%B1%E4%BA%AC' };
  Object.assign(process.env, vars);
  const url = '/u?a=x%2Dy&b=c%5Fd&p=1%2E5&w=%41bc&q=%E6%9D%B1%E4%BA%AC';
  const parts = ['a=x-y', 'b=c_d', 'p=1.5', 'w=Abc', 'q={{env.MIKIWAME_URL_WORD}}', 'a=x%2Dy'];
  const yaml = parts.flatMap((p, i) => ['含む', '含まない'].map((how) => `name: ${i}${how}\nurl: ${url}\nsteps:\n  - URLが「${p}」を${how}\n`)).join('---\n');
  try {
    const got = await run(yaml);
    assert.deepEqual(got.scenarios.map((x) => x.status), parts.flatMap(() => ['passed', 'failed']));
    // 失敗した確かめも、動かして比べる
    const copy = JSON.parse(JSON.stringify(got)) as typeof got;
    for (const x of copy.scenarios) x.status = 'passed';
    const out = join(dir, 'verdict');
    exportRun(copy, out);
    const { results, output } = await playwright(out, base, { env: vars });
    assert.deepEqual(results, Object.fromEntries(got.scenarios.map((x) => [x.name, x.status])), output);
  } finally {
    for (const k of Object.keys(vars)) delete process.env[k];
  }
});

test('__Host- で始まる Cookie のある書き出したテストは、https でないサイトを相手にしたら、送られないまま進まずに、知らせて止まる', async () => {
  const got = await run('name: 印付き\nurl: /host\ncookies: { __Host-sid: himitsu-atai }\nsteps:\n  - 「品物」と表示されている\n');
  const out = join(dir, 'secure');
  exportRun(got, out);
  const on = (site: string, name: string) => playwright(out, site, { work: join(dir, name) });
  const [local, far] = await Promise.all([on(base, 'w-local'), on('http://staging.invalid', 'w-far')]);
  assert.deepEqual(local.results, { 印付き: 'passed' }, local.output);
  assert.deepEqual(far.results, { 印付き: 'failed' });
  assert.match(far.output, /Cookie「__Host-sid」は、https でないサイト（http:\/\/staging\.invalid）には付けられない/);
});
