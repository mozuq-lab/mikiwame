// MCP の手順で使える環境変数は、設定（envAllow / --env-allow）で許した名前だけ。
// 画面の文に乗せられた Claude が {{env.AWS_SECRET_ACCESS_KEY}} を画面や外のサイトに送るのを防ぐ
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { BrowserSession } from '../src/session.ts';
import { LexicalDecider } from '../src/decider.ts';
import { projectTmp } from './project-tmp.ts';

let server: Server;
let base = '';
const seen: string[] = [];
before(async () => {
  process.env.MIKIWAME_T_ALLOWED = 'allowed-value-123';
  process.env.MIKIWAME_T_SECRET = 'secret-value-456';
  server = createServer((req, res) => {
    seen.push(req.url ?? '');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>入力</title><h1>入力</h1><label>メモ <input id="memo"></label>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => {
  delete process.env.MIKIWAME_T_ALLOWED;
  delete process.env.MIKIWAME_T_SECRET;
  server.close();
});

test('許していない環境変数を使う手順は、どれも実行せずに断る。許した名前は使える', async () => {
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), agent: { minProbability: 0 }, envAllow: ['MIKIWAME_T_ALLOWED'] });
  try {
    await s.open('/');
    await assert.rejects(s.act(['メモに「a」と入力', 'メモに「{{env.MIKIWAME_T_SECRET}}」と入力']), /MCP の手順で使えない環境変数: MIKIWAME_T_SECRET。使うなら、設定ファイルの envAllow（または mcp の --env-allow）に名前を足す/);
    // 1つ目の手順（許した値も使わない）も実行していない
    const page = (s as unknown as { page: import('playwright').Page }).page;
    assert.equal(await page.inputValue('#memo'), '');
    const ok = await s.act(['メモに「{{env.MIKIWAME_T_ALLOWED}}」と入力']);
    assert.equal(ok.steps[0].status, 'passed', ok.text);
    assert.ok(!ok.text.includes('allowed-value-123'), ok.text);
  } finally {
    await s.close();
  }
});

test('envAllow がなければ、MCP の手順ではどの環境変数も使えない', async () => {
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), agent: { minProbability: 0 } });
  try {
    await s.open('/');
    await assert.rejects(s.act(['メモに「{{env.MIKIWAME_T_ALLOWED}}」と入力']), /MCP の手順で使えない環境変数: MIKIWAME_T_ALLOWED/);
  } finally {
    await s.close();
  }
});

test('許した環境変数でも、開く URL には入れない（値がほかのサイトに渡らないように）', async () => {
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), agent: { minProbability: 0 }, envAllow: ['MIKIWAME_T_ALLOWED'] });
  try {
    await s.open('/');
    seen.length = 0;
    await assert.rejects(s.act(['/echo?k={{env.MIKIWAME_T_ALLOWED}} を開く']), /開く URL には環境変数を使わない/);
    await assert.rejects(s.act([`open ${base}/echo?k={{env.MIKIWAME_T_ALLOWED}}`]), /開く URL には環境変数を使わない/);
    assert.deepEqual(seen.filter((u) => u.includes('allowed-value')), []);
  } finally {
    await s.close();
  }
});

test('MCP の run_scenario も、許していない環境変数を使うシナリオは流さない', async () => {
  const dir = projectTmp('mikiwame-env-');
  const file = relative(process.cwd(), join(dir, 'secret.yaml'));
  writeFileSync(file, 'name: 秘密を入れる\nurl: /\nsteps:\n  - メモに「{{env.MIKIWAME_T_SECRET}}」と入力\n');
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), agent: { minProbability: 0 }, envAllow: ['MIKIWAME_T_ALLOWED'] });
  try {
    seen.length = 0;
    await assert.rejects(s.runScenario(file), /MCP の手順で使えない環境変数: MIKIWAME_T_SECRET/);
    // 許した名前でも、最初の画面の URL には入れない
    writeFileSync(file, 'name: URL に入れる\nurl: /echo?k={{env.MIKIWAME_T_ALLOWED}}\nsteps:\n  - 「入力」と表示されている\n');
    await assert.rejects(s.runScenario(file), /開く URL には環境変数を使わない/);
    assert.deepEqual(seen, []);
  } finally {
    await s.close();
  }
});

test('MCP の run_scenario は、オブジェクト形式で書いた「開く」の URL の環境変数も断る（値がほかのサイトに渡らないように）', async () => {
  const dir = projectTmp('mikiwame-env-goto-');
  const file = relative(process.cwd(), join(dir, 'goto.yaml'));
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), agent: { minProbability: 0 }, envAllow: ['MIKIWAME_T_ALLOWED'] });
  try {
    seen.length = 0;
    // 別のホスト名（localhost）を、ほかのサイトの代わりにする
    const other = base.replace('127.0.0.1', 'localhost');
    for (const step of [`{ goto: "${other}/echo?k={{env.MIKIWAME_T_ALLOWED}}" }`, '{ goto: "/echo?k={{ env.MIKIWAME_T_ALLOWED }}" }']) {
      writeFileSync(file, `name: URL に入れる\nurl: /\nsteps:\n  - ${step}\n`);
      await assert.rejects(s.runScenario(file), /開く URL には環境変数を使わない/, step);
    }
    // 変数の値に書いた環境変数も、変数をたどって見る（変数の値の中の {{…}} も置き換わるため）
    for (const url of ['/', '/echo?k={{key}}']) {
      const goto = url === '/' ? '  - { goto: "/echo?k={{key}}" }\n' : '';
      writeFileSync(file, `name: 変数で URL に入れる\nurl: ${url}\nvars: { key: "{{ inner }}", inner: "{{env.MIKIWAME_T_ALLOWED}}" }\nsteps:\n${goto}  - 「入力」と表示されている\n`);
      await assert.rejects(s.runScenario(file), /開く URL には環境変数を使わない/, `url: ${url}`);
    }
    // 許していない名前は、手順で使わない変数の値にあっても断る
    writeFileSync(file, 'name: 変数に入れる\nurl: /\nvars: { key: "{{env.MIKIWAME_T_SECRET}}" }\nsteps:\n  - メモに「{{key}}」と入力\n');
    await assert.rejects(s.runScenario(file), /MCP の手順で使えない環境変数: MIKIWAME_T_SECRET/);
    assert.deepEqual(seen, [], '最初の画面も開かずに断る');
  } finally {
    await s.close();
  }
});

test('括弧の中にタブや改行を入れた書き方（オブジェクト形式の手順）でも、許していない環境変数の値は画面にも返事にも出ない', async () => {
  const dir = projectTmp('mikiwame-env-ws-');
  const file = relative(process.cwd(), join(dir, 'ws.yaml'));
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), agent: { minProbability: 0 } });
  try {
    for (const ws of ['\\t', '\\n', '\\r', '\\v']) {
      writeFileSync(file, `name: 空白の書き方\nurl: /\nsteps:\n  - { fill: メモ, value: "{{${ws}env.MIKIWAME_T_SECRET}}" }\n  - { expect_text: "{{${ws}env.MIKIWAME_T_SECRET${ws}}}" }\n`);
      const out = await s.runScenario(file).catch((e: Error) => e.message);
      assert.ok(!out.includes('secret-value-456'), `${JSON.stringify(ws)}: ${out}`);
    }
  } finally {
    await s.close();
  }
});

test('substitute は、括弧の中の空白（半角スペース）だけを許し、タブや改行の入った {{…}} は値を使わずに止める', async () => {
  const { substitute } = await import('../src/steps.ts');
  assert.equal(substitute('{{ env.MIKIWAME_T_SECRET }}', {}), 'secret-value-456');
  for (const ws of ['\t', '\n', '\r', '\v']) assert.throws(() => substitute(`{{${ws}env.MIKIWAME_T_SECRET}}`, {}), (e: Error) => /定義されていません/.test(e.message) && !e.message.includes('secret-value-456'), JSON.stringify(ws));
});

test('シナリオの cookies の環境変数は、許した名前だけ、対象のサイトが決まっているときだけ使える', async () => {
  const file = join(projectTmp('mikiwame-env-cookie-'), 'c.yaml');
  const run = async (name: string, baseUrl?: string) => {
    writeFileSync(file, `name: c\nurl: ${base}/c\ncookies: { sid: "{{env.${name}}}" }\nsteps:\n  - 「入力」と表示されている\n`);
    const s = new BrowserSession({ baseUrl, decider: new LexicalDecider(), agent: { minProbability: 0 }, envAllow: ['MIKIWAME_T_ALLOWED'] });
    try {
      return await s.runScenario(relative(process.cwd(), file));
    } finally {
      await s.close();
    }
  };
  assert.match(await run('MIKIWAME_T_ALLOWED', base), /^✓/);
  await assert.rejects(run('MIKIWAME_T_SECRET', base), /使えない環境変数: MIKIWAME_T_SECRET/);
  // 対象のサイトがないと、Cookie を付けるサイトを、シナリオの url（画面の文に乗せられた Claude が書けるもの）が決めてしまう
  await assert.rejects(run('MIKIWAME_T_ALLOWED'), /cookies.*--base-url/);
});

test('open_page の URL に環境変数は使えない。ほかの {{…}} は、書いたままの文字として開き、保存したシナリオでも同じ画面を開く', async () => {
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), envAllow: ['MIKIWAME_T_ALLOWED'] });
  try {
    for (const name of ['MIKIWAME_T_ALLOWED', 'MIKIWAME_T_SECRET']) await assert.rejects(s.open(`/x?k={{env.${name}}}`), /開く URL には環境変数を使わない/);
    seen.length = 0;
    await s.open('/x?q={{name}}');
    await s.open('/y?q={{random.id}}');
    await s.act(['「入力」と表示されている']);
    const file = join(relative(process.cwd(), projectTmp('env-url-')), 'v.yaml');
    s.save('v', file);
    const opened = seen.filter((u) => /^\/[xy]/.test(u));
    seen.length = 0;
    assert.match(await s.runScenario(file), /✓/);
    assert.deepEqual(seen.filter((u) => /^\/[xy]/.test(u)), opened);
  } finally {
    await s.close();
  }
});

test('--base-url がなくても、url のホストを変数で書いたシナリオに、シナリオの Cookie を付ける', async () => {
  const s = new BrowserSession({ decider: new LexicalDecider() });
  const cookies: string[] = [];
  const watch = (req: import('node:http').IncomingMessage) => void cookies.push(req.headers.cookie ?? '');
  server.on('request', watch);
  try {
    const file = join(relative(process.cwd(), projectTmp('host-var-')), 'v.yaml');
    writeFileSync(file, `name: v\nurl: "http://{{host}}/"\nvars: { host: "${new URL(base).host}" }\ncookies: { lang: ja }\nsteps:\n  - 「入力」と表示されている\n`);
    assert.match(await s.runScenario(file), /✓/);
    assert.equal(cookies[0], 'lang=ja');
  } finally {
    server.off('request', watch);
    await s.close();
  }
});
