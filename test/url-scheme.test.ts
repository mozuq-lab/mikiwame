// 開けるのは http と https のページだけ（file:// で手元のファイルを読む、data: で偽の画面を作る、を断る）
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';
import { BrowserSession } from '../src/session.ts';
import { runScenarios } from '../src/runner.ts';
import { parseScenarioDocs } from '../src/scenario.ts';

let browser: Browser;
let server: Server;
let base: string;
const dir = mkdtempSync(join(tmpdir(), 'mikiwame-scheme-'));
const secret = join(dir, 'secret.txt');
writeFileSync(secret, 'DUMMY-SECRET-CONTENT');

before(async () => {
  browser = await chromium.launch();
  server = createServer((_, res) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>家</title><h1>家</h1>'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => {
  await browser.close();
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

test('MCP の open_page は、http と https 以外のページを開かない', async () => {
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), agent: { minProbability: 0 } });
  try {
    await assert.rejects(s.open(`file://${secret}`), /http と https のページだけを開く/);
    await assert.rejects(s.open('data:text/html,<h1>偽</h1>'), /http と https のページだけを開く/);
    // 開いたあとでも、file:// へ移る手順は失敗にして、中身を返さない
    await s.open('/');
    const r = await s.act([`open file://${secret}`]);
    assert.equal(r.steps[0].status, 'failed');
    assert.match(r.text, /http と https のページだけを開く/);
    assert.ok(!r.text.includes('DUMMY-SECRET-CONTENT'), r.text);
  } finally {
    await s.close();
  }
});

test('「〜を開く」の手順と、シナリオの最初の画面も、http と https 以外は開かない', async () => {
  const page = await browser.newPage();
  await page.goto(base);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  const r = await agent.run(parseStep(`open file://${secret}`), "a", 0);
  assert.equal(r.status, 'failed');
  assert.match(r.error ?? '', /http と https のページだけを開く/);
  assert.equal(page.url().replace(/\/$/, ''), base);
  await page.close();

  const run = await runScenarios(parseScenarioDocs(`name: 手元のファイル\nurl: file://${secret}\nsteps:\n  - 「DUMMY」と表示されている\n`, 'inline.yaml'), {
    baseUrl: base, decider: new LexicalDecider(), workers: 1, headed: false, cookies: {}, reportDir: join(dir, 'report'), screenshots: false, trace: false, agent: { minProbability: 0 },
  });
  assert.equal(run.scenarios[0].status, 'failed');
  assert.match(run.scenarios[0].error ?? '', /http と https のページだけを開く/);
});
