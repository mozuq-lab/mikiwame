// うまくいかないサイトでも、実行が最後まで進み、結果が残るか（応答しない画面、閉じる画面、同じ名前のシナリオ）

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { LexicalDecider } from '../src/decider.ts';
import { playSteps } from '../src/play.ts';
import { computeStats, runScenarios } from '../src/runner.ts';
import type { RunOptions, ScenarioResult } from '../src/runner.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { buildSummary } from '../src/summary.ts';
import { projectTmp } from './project-tmp.ts';

let server: Server;
let base: string;
const dir = projectTmp('runner-failures-');

before(async () => {
  server = createServer((req, res) => {
    // /hang には、いつまでも応答しない
    if (req.url === '/hang') return;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.url === '/word') return void res.end('<title>himitsu-word-77 の画面</title><h1>himitsu-word-77</h1>');
    if (req.url === '/cookie') return void res.end(`<title>Cookie</title><h1>${req.headers.cookie ?? ''}</h1>`);
    // 少しあとで、スクリプトが止まらなくなる画面
    if (req.url === '/stuck') return void res.end('<title>入口</title><h1>入口</h1><script>localStorage.setItem("a", "1"); setTimeout(() => { for (;;); }, 1000)</script>');
    res.end('<title>入口</title><h1>入口</h1>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

const run = (yaml: string, opts: Partial<RunOptions> = {}) => runScenarios(parseScenarioDocs(yaml, 'inline.yaml'), {
  baseUrl: base, decider: new LexicalDecider(), workers: 1, headed: false, cookies: {}, reportDir: dir, screenshots: false, trace: false, ...opts, agent: { minProbability: 0, expectTimeout: 300, ...opts.agent },
});

/** 終わらない不具合のときに、テスト全体を止めずに失敗させる */
const finishes = <T>(p: Promise<T>, ms = 15_000): Promise<T> => {
  let timer: NodeJS.Timeout;
  return Promise.race([p, new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(`${ms}ミリ秒たっても終わらない`)), ms)))]).finally(() => clearTimeout(timer));
};

test('開く画面が応答しないシナリオは、失敗として終わり、次のシナリオに進む', { timeout: 60_000 }, async () => {
  const r = await finishes(run('name: 応答しない\nurl: /hang\nsteps:\n  - 「入口」と表示されている\n---\nname: 開ける\nsteps:\n  - 「入口」と表示されている\n', { agent: { navTimeout: 500 }, screenshots: true }));
  assert.deepEqual(r.scenarios.map((s) => s.status), ['failed', 'passed']);
  assert.match(r.scenarios[0].error ?? '', /Timeout 500ms/);
  // 開けなかった画面の一覧やスクリーンショット（白い画面）は付けない
  assert.equal(r.scenarios[0].failedScreen, undefined);
  assert.equal(r.scenarios[0].screenshot, undefined);
});

test('準備の手順を流すときも、応答しない画面はエラーになり、そのあとブラウザを使える', { timeout: 60_000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const [sc] = parseScenarioDocs('name: 準備\nurl: /hang\nsteps:\n  - 「入口」と表示されている\n', 'inline.yaml');
    await assert.rejects(finishes(playSteps(page, sc, base, new LexicalDecider(), { agent: { navTimeout: 500 } })), /Timeout 500ms/);
    assert.equal(await finishes(page.evaluate(() => 1 + 1), 3000), 2);
  } finally {
    await browser.close();
  }
});

test('見せるモードで、結果を画面に出している間に画面が閉じても、結果をまとめて次のシナリオに進む', { timeout: 60_000 }, async () => {
  // 開いたブラウザを覚えておき、最初のシナリオの最後の手順が終わったところで、画面を閉じる（見ている人がウィンドウを閉じた場面）
  const launch = chromium.launch;
  let browser: Browser | undefined;
  chromium.launch = async (...args) => (browser = await launch.apply(chromium, args));
  try {
    let closing: Promise<void> | undefined;
    const r = await finishes(run('name: 閉じる\nsteps:\n  - 「入口」と表示されている\n---\nname: 開ける\nsteps:\n  - 「入口」と表示されている\n', {
      agent: { show: { ms: 200 } },
      onEvent: (e) => {
        if (e.type === 'step') closing ??= browser!.contexts()[0].pages()[0].close();
      },
    }));
    await closing;
    assert.deepEqual(r.scenarios.map((s) => s.status), ['passed', 'passed']);
  } finally {
    chromium.launch = launch;
  }
});

test('1つのシナリオの準備（Cookie を付けるなど）が失敗しても、そのシナリオの失敗にして、ほかのシナリオの結果を残す', { timeout: 60_000 }, async () => {
  const ok = (name: string) => `name: ${name}\nsteps:\n  - 「入口」と表示されている\n`;
  const r = await run(`${ok('前')}---\nname: Cookie の誤り\ncookies: { "bad;name": "dummy-cookie-value" }\nsteps:\n  - 「入口」と表示されている\n---\n${ok('後')}`);
  assert.deepEqual(r.scenarios.map((s) => s.status), ['passed', 'failed', 'passed']);
  const bad = r.scenarios[1];
  assert.match(bad.error ?? '', /Cookie|cookie/);
  assert.doesNotMatch(JSON.stringify(bad.error), /dummy-cookie-value/);
  assert.deepEqual(bad.skipped, ['「入口」と表示されている']);
  assert.equal(buildSummary(r).failures[0].step.text, '（手順の前）');
});

test('途中でブラウザが落ちたら、残りのシナリオは流していないと書いて、それまでの結果を残す', { timeout: 60_000 }, async () => {
  const seen: string[] = [];
  const r = await finishes(run('name: 前\nsteps:\n  - 「入口」と表示されている\n---\nname: 途中\nsteps:\n  - 「入口」と表示されている\n  - { wait: 1500 }\n  - 「入口」と表示されている\n---\nname: 後\nsteps:\n  - 「入口」と表示されている\n', {
    trace: true, video: true, screenshots: true,
    onEvent: (e) => {
      seen.push(`${e.type} ${e.scenario.name}`);
      if (e.type !== 'step' || e.scenario.name !== '途中' || e.record.index !== 0) return;
      // このテストのプロセスの子は、いま動かしているブラウザだけ
      for (const pid of execFileSync('pgrep', ['-P', String(process.pid), '-f', 'headless'], { encoding: 'utf8' }).trim().split('\n')) process.kill(Number(pid), 'SIGKILL');
    },
  }));
  assert.deepEqual(r.scenarios.map((s) => s.status), ['passed', 'failed', 'failed']);
  assert.equal(r.scenarios[1].steps[0].status, 'passed');
  assert.match(r.scenarios[2].error ?? '', /ブラウザが閉じた.*流していない/);
  assert.deepEqual(r.scenarios[2].skipped, ['「入口」と表示されている']);
  assert.equal(r.stats.failed, 2);
  // 流していないシナリオも、終わりの知らせを出す（端末に結果が並ぶ）
  assert.equal(seen.at(-1), 'scenario-end 後');
});

test('ログインの状態を残せなければ、理由を付けてそのシナリオを失敗にする。応答しない画面でも、いつまでも待たない', { timeout: 60_000 }, async () => {
  const one = 'name: 入る\nsteps:\n  - 「入口」と表示されている\n';
  const nowhere = await run(one, { saveStorageState: '/dev/null/x/auth.state.json' });
  assert.equal(nowhere.scenarios[0].status, 'failed');
  assert.match(nowhere.scenarios[0].error ?? '', /ブラウザの状態を保存できなかった.*(ENOTDIR|EEXIST)/);
  assert.equal(nowhere.scenarios[0].steps[0].status, 'passed');
  assert.equal(buildSummary(nowhere).failures[0].step.text, '（手順の後）');
  const stuck = await finishes(run(one.replace('steps:', 'url: /stuck\nsteps:') + '  - { wait: 1200 }\n', { saveStorageState: join(dir, 'stuck.state.json'), agent: { pageTimeout: 500 } }));
  assert.match(stuck.scenarios[0].error ?? '', /ブラウザの状態を保存できなかった.*応答しない/);
});

test('同じ名前のシナリオでも、トレースと録画を別のファイルに残す', { timeout: 60_000 }, async () => {
  const r = await run('name: 同じ名前\nsteps:\n  - 「入口」と表示されている\n---\nname: 同じ名前\nsteps:\n  - 「入口」と表示されている\n---\nname: 同じ名前-2\nsteps:\n  - 「入口」と表示されている\n', { trace: true, video: true, workers: 3 });
  for (const key of ['trace', 'video'] as const) {
    const files = r.scenarios.map((s) => s[key]!);
    assert.equal(new Set(files).size, 3, files.join(' '));
    for (const f of files) assert.ok(existsSync(join(dir, f)), f);
  }
  assert.equal(r.scenarios[0].trace, join('traces', '同じ名前.zip'));
});

test('変数（vars）に書いた環境変数の値も、結果に残さない', async () => {
  process.env.MIKIWAME_TEST_WORD = 'himitsu-word-77';
  try {
    const r = await run('name: 変数に環境変数\nurl: /word\nvars: { word: "{{env.MIKIWAME_TEST_WORD}}" }\nsteps:\n  - 「ないもの」と表示されている\n');
    assert.equal(r.scenarios[0].failedScreen?.title, '{{env.MIKIWAME_TEST_WORD}} の画面');
    assert.doesNotMatch(JSON.stringify(r) + JSON.stringify(buildSummary(r)), /himitsu/);
  } finally {
    delete process.env.MIKIWAME_TEST_WORD;
  }
});

test('要素を選ぶ手順の数に、ファイルのアップロードと、要素の状態の確かめも入れる（キャッシュで決めた数が、全体の数を超えない）', () => {
  const step = (kind: string) => ({ kind, via: 'cache', status: 'passed', modelCalls: 0, modelMs: 0 }) as unknown as ScenarioResult['steps'][number];
  const stats = computeStats([{ name: 't', file: 't.yaml', url: '/', tags: [], status: 'passed', skipped: [], durationMs: 0, steps: [step('click'), step('upload'), step('expectState'), step('goto')] }]);
  assert.equal(stats.targetedSteps, 3);
});

test('大文字と小文字だけが違う名前のシナリオでも、トレースを上書きしない（macOS では同じファイルになる）', { timeout: 60_000 }, async () => {
  const r = await run('name: Login\nsteps:\n  - 「入口」と表示されている\n---\nname: login\nsteps:\n  - 「入口」と表示されている\n', { trace: true });
  const traces = r.scenarios.map((s) => s.trace!.toLowerCase());
  assert.equal(new Set(traces).size, 2, traces.join());
});

test('シナリオの cookies の {{env.NAME}} と変数は、値に置き換えて送り、結果には書いたまま残す。設定されていなければ、そのシナリオの失敗にする', { timeout: 60_000 }, async () => {
  process.env.MIKIWAME_T_SID = 'dummy-sid-42';
  try {
    const r = await run('name: 送る\nurl: /cookie\nvars: { who: taro }\ncookies: { sid: "{{env.MIKIWAME_T_SID}}", who: "{{who}}" }\nsteps:\n  - 「who=taro」と表示されている\n  - 「sid=dummy-sid-42」と表示されている\n---\nname: ない\ncookies: { sid: "{{env.MIKIWAME_T_NAI}}" }\nsteps:\n  - 「入口」と表示されている\n');
    assert.deepEqual(r.scenarios.map((s) => s.status), ['passed', 'failed'], r.scenarios[0].error);
    assert.equal(r.scenarios[0].cookies?.sid, '{{env.MIKIWAME_T_SID}}');
    assert.match(r.scenarios[1].error ?? '', /環境変数 MIKIWAME_T_NAI が設定されていません/);
  } finally {
    delete process.env.MIKIWAME_T_SID;
  }
});
