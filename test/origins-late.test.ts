// 手順が終わったあとや、画面を読んでいるあいだに、許可していないサイトへ移ったとき

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import type { DecisionRequest, DecisionResult } from '../src/decider.ts';
import { runScenarios } from '../src/runner.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { BrowserSession } from '../src/session.ts';
import { parseStep } from '../src/steps.ts';
import { projectTmp } from './project-tmp.ts';

let browser: Browser;
const servers: Server[] = [];
let signal = () => {};
let home = '';
let other = '';
const serve = async (body: (other: string) => string): Promise<string> => {
  const s = createServer((req, res) => {
    // 合図があるまで答えない（画面は、答えが来たら外へ移る）
    if (req.url === '/signal') return void (signal = () => res.end('go'));
    // 許可したサイトから、許可していないサイトへ、サーバーの側で転送する（決済や外部のログインへの移り方）
    if (req.url?.startsWith('/go')) return res.writeHead(302, { Location: `${other}/` }).end();
    if (req.url?.startsWith('/logo.svg')) return res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(body(other));
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  servers.push(s);
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`;
};
before(async () => {
  browser = await chromium.launch();
  other = await serve(() => '<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>外</title></head><body><main><h1>外のサイト</h1></main></body></html>');
  // 外のサイトの画像は読める（移動だけを止める）
  home = await serve((o) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>家</title></head><body><main><h1>家のサイト</h1></main><img src="${o}/logo.svg" alt="ロゴ"><a href="${o}/">外へ行く</a><a href="/next">次へ</a><a href="${o}/" target="_blank">外を別タブで</a><a href="/go">支払いへ進む</a><a href="/go" target="_blank">転送を別タブで</a><a href="/tab" target="_blank">家を別タブで</a><button onclick="setTimeout(() => { location.href = '/go'; }, 2500)">あとで移る</button></body></html>`);
});
after(async () => {
  await browser.close();
  for (const s of servers) s.close();
});

test('手順が終わったあとで許可していないサイトに移っていたら、次の手順も画面の読み取りも、その画面では動かさない', async () => {
  const page = await browser.newPage();
  await page.goto(home);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0, allowOrigins: [home] });
  // 押した時点では移らない（2.5秒後に、許可したサイトの転送で外へ移る）
  const click = await agent.run(parseStep('「あとで移る」をクリック'), 'a', 0);
  assert.equal(click.status, 'passed', click.error);
  await page.waitForURL((u) => u.origin === other, { timeout: 8000 });
  const next = await agent.run(parseStep('「外のサイト」と表示されている'), 'b', 1);
  assert.equal(next.status, 'failed');
  assert.match(next.error ?? '', /許可していないサイト（http:\/\/127\.0\.0\.1:\d+）に移っていたので、画面を閉じた/);
  assert.notEqual(new URL(page.url()).origin, other);
  await page.close();

  // 本文の読み取りも、画面の説明も、外のサイトの画面では返さない（別々のブラウザで、同時に確かめる）
  await Promise.all([(s: BrowserSession) => s.readText(), (s: BrowserSession) => s.look()].map(async (read) => {
    const session = new BrowserSession({ baseUrl: home, decider: new LexicalDecider(), agent: { minProbability: 0, allowOrigins: [home] } });
    try {
      await session.open('/');
      await session.act(['「あとで移る」をクリック']);
      await new Promise((r) => setTimeout(r, 3500));
      await assert.rejects(read(session), /許可していないサイト（http:\/\/127\.0\.0\.1:\d+）に移っていたので、画面を閉じた/);
    } finally {
      await session.close();
    }
  }));
});

test('手順が終わったあとで許可していないサイトに移っていたら、確認（モデルの判定）もその画面ではしない', async () => {
  const session = new BrowserSession({ baseUrl: home, decider: new LexicalDecider(), agent: { minProbability: 0, allowOrigins: [home] } });
  try {
    await session.open('/');
    await session.act(['「あとで移る」をクリック']);
    await new Promise((r) => setTimeout(r, 4000));
    const out = (await session.act(['確認: 家のサイトが表示されている'])).text;
    assert.match(out, /許可していないサイト（http:\/\/127\.0\.0\.1:\d+）に移っていたので、画面を閉じた/, out);
    assert.ok(!out.includes('外のサイト') && !/画面: 外（/.test(out), out);
  } finally {
    await session.close();
  }
});

test('画面を読んでいるあいだに許可していないサイトへ移っても、その画面の文を返さない（移ったあとで戻っていたら、読み直す）', async () => {
  const session = new BrowserSession({ baseUrl: home, decider: new LexicalDecider(), agent: { minProbability: 0, allowOrigins: [home] } });
  const reads: [string, () => Promise<string>][] = [
    ['look', () => session.look()],
    ['look full', () => session.look(true)],
    ['look text', () => session.readText()],
    ['look section', () => session.readText(0, 'メイン')],
    ['run_steps', async () => (await session.act(['「家のサイト」と表示されている'])).text],
    ['open_page', () => session.open('/')],
  ];
  try {
    for (const comesBack of [false, true]) {
      for (const [name, read] of reads) {
        await session.open('/', true);
        // 移っていないことを確かめた直後に、許可したサイトの転送で外へ移る。comesBack なら、読み終えた後に戻る
        const agent = (session as unknown as { agent: Agent }).agent;
        const check = agent.leaveOffsite.bind(agent);
        let calls = 0;
        // 手順の前の確かめは数えない（読み取りの間に移るのを確かめたいため）
        const run = agent.run.bind(agent);
        let running = false;
        agent.run = async (...a: Parameters<typeof run>) => {
          running = true;
          return run(...a).finally(() => (running = false));
        };
        agent.leaveOffsite = async () => {
          if (running) return check();
          calls++;
          if (calls === 2 && comesBack) await agent.page.goto(home);
          const left = await check();
          if (calls === 1) await agent.page.goto(`${home}/go`);
          return left;
        };
        const out = await read().catch((e: Error) => e.message);
        assert.ok(calls >= 2, `${name}: 読んだあとにも確かめる`);
        assert.ok(!out.includes('外のサイト') && !/画面: 外（/.test(out), `${name}: ${out}`);
        assert.match(out, comesBack ? /画面: 家（/ : /許可していないサイト（.+）に移っていたので、画面を閉じた/, `${name}: ${out}`);
      }
    }
  } finally {
    await session.close();
  }
});

test('失敗したときに許可していないサイトへ移っていたら、その画面の説明を結果に残さない', async () => {
  // 画面の判定をしているあいだに、外へ移る
  class LeavesWhileJudging extends LexicalDecider {
    override readonly judges = true;
    override async decide(req: DecisionRequest): Promise<DecisionResult> {
      const res = await super.decide(req);
      for (const [k, q] of Object.entries(req.questions)) if (q.type === 'noul') res.answers[k] = { type: 'noul', noul: 0.05 };
      signal();
      await new Promise((r) => setTimeout(r, 700));
      return res;
    }
  }
  const site = await serve(() => `<!doctype html><html lang="ja"><meta charset="utf-8"><title>家</title><main><h1>家のサイト</h1></main><script>fetch('/signal').then(() => { location.href = '/go'; })</script></html>`);
  const run = await runScenarios(parseScenarioDocs('name: 外へ移る\nurl: /\nsteps:\n  - 確認: 会員の画面が出ている\n', 'a.yaml'), {
    baseUrl: site, decider: new LeavesWhileJudging(), workers: 1, headed: false, agent: { minProbability: 0, allowOrigins: [site], expectTimeout: 100 }, cookies: {}, reportDir: projectTmp('mikiwame-late-'), screenshots: true, trace: false,
  });
  const [r] = run.scenarios;
  assert.equal(r.status, 'failed');
  assert.equal(r.failedScreen, undefined, JSON.stringify(r.failedScreen));
  assert.equal(r.screenshot, undefined);
  assert.match((r.steps[0].warnings ?? []).join(), /許可していないサイト（.+）に移っていたので、画面を閉じた/);
});
