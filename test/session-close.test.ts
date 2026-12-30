// 相手とのつながりが切れたら、頼まれていた操作も止める（流し直しの途中でも、残りの登録や注文を続けない）

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LexicalDecider } from '../src/decider.ts';
import { BrowserSession } from '../src/session.ts';
import { openSite } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { CLI } from './helpers/cli.ts';
import { projectTmp } from './project-tmp.ts';

let site: Site;
let posts = 0;
let onPost = () => {};
const dir = projectTmp('mikiwame-close-');
const many = join(dir, 'many');
// 同時に走るほかのテストの一時フォルダと混ざらないように、このテストだけの場所を使う
const temp = join(dir, 'tmp');
mkdirSync(temp);
process.env.TMPDIR = temp;

before(async () => {
  site = await openSite();
  site.pages['/'] = `<h1>入口</h1><button onclick="fetch('/api', { method: 'POST' }).then(() => (this.textContent += '!'))">登録する</button>`;
  site.pages['/api'] = (_req, res) => {
    posts++;
    onPost();
    res.end('ok');
  };
  site.pages['/stuck'] = '<h1>止まる画面</h1><script>localStorage.setItem("a", "1"); setTimeout(() => { for (;;); }, 1000)</script>';
  mkdirSync(many);
  for (let i = 1; i <= 4; i++) writeFileSync(join(many, `${i}.yaml`), `name: 登録${i}\nurl: /\nsteps:\n  - '「登録する」をクリック'\n  - { wait: 20000 }\n`);
});
after(() => site.close());

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const within = async <T>(p: Promise<T>, ms: number): Promise<T | '終わらない'> => Promise.race([p, sleep(ms).then(() => '終わらない' as const)]);
const session = () => new BrowserSession({ baseUrl: site.base, decider: new LexicalDecider(), agent: { minProbability: 0, pageTimeout: 500 } });
/** このプロセスの子のブラウザの数 */
const browsers = (pid = process.pid) => {
  try {
    return execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).trim().split('\n').length;
  } catch {
    return 0;
  }
};
const reruns = () => readdirSync(temp).filter((f) => f.startsWith('mikiwame-rerun-'));

test('流し直しの途中でセッションを閉じたら、すぐに止まり、次のシナリオを流さず、ブラウザも一時フォルダも残さない', { timeout: 60_000 }, async () => {
  const before = browsers();
  const s = session();
  const pressed = new Promise<void>((r) => (onPost = r));
  const running = s.runScenario(many).then((t) => t, (e: Error) => e.message);
  await pressed;
  assert.equal(reruns().length, 1);
  const at = posts;
  assert.notEqual(await within(s.close(), 5000), '終わらない');
  assert.match(String(await within(running, 1000)), /閉じた/);
  await sleep(1500);
  assert.equal(posts, at);
  assert.equal(browsers(), before);
  assert.deepEqual(reruns(), []);
});

test('閉じたセッションでは、待たせていた呼び出しも動かさない（ブラウザを開き直さない）', { timeout: 60_000 }, async () => {
  const before = browsers();
  const s = session();
  await s.open('/');
  const acting = s.act(['{"wait": 300}', '「登録する」をクリック']).catch((e: Error) => e.message);
  const next = s.open('/', true).then(() => '開いた', (e: Error) => e.message);
  await s.close();
  assert.match(await next, /閉じた/);
  await acting;
  await assert.rejects(s.runScenario(many), /閉じた/);
  assert.equal(browsers(), before);
});

test('応答しない画面で save_state を呼んでも、いつまでも待たずに、理由を返す', { timeout: 60_000 }, async () => {
  const s = session();
  try {
    await s.open('/stuck');
    await sleep(1200);
    const file = join(dir, 'stuck.state.json');
    assert.match(String(await within(s.saveState(file).then(() => '保存した', (e: Error) => e.message), 5000)), /応答しない/);
  } finally {
    await s.close();
  }
});

for (const how of ['標準入力が閉じた', 'SIGTERM', 'SIGHUP'] as const) {
  test(`標準入出力の MCP サーバーは、流し直しの途中でも、${how}ら、残りを流さずにすぐ終わる`, { timeout: 60_000 }, async () => {
    const child = spawn(process.execPath, [CLI, 'mcp', '--base-url', site.base, '--model', 'lexical', '--embed', 'none', '--no-cache'], { cwd: dir, stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, MIKIWAME_USAGE: 'off' } });
    const exited = new Promise<string>((resolve) => child.once('exit', (code, signal) => resolve(`${code}/${signal}`)));
    try {
      const pressed = new Promise<void>((r) => (onPost = r));
      for (const m of [
        { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } },
        { method: 'notifications/initialized' },
        { id: 2, method: 'tools/call', params: { name: 'run_scenario', arguments: { file: 'many' } } },
      ]) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
      await pressed;
      const at = posts;
      if (how === '標準入力が閉じた') child.stdin.end();
      else child.kill(how);
      assert.equal(await within(exited, 6000), '0/null');
      await sleep(300);
      assert.equal(posts, at);
    } finally {
      child.kill('SIGKILL');
    }
  });
}
