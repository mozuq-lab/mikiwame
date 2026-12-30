// アップロードで送らないもの：フォルダ（中の .env ごと送られる）、ログインの状態と設定のファイル。
// MCP では、git が無視するファイル（秘密の値を置くことが多い）も送らない
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';
import { BrowserSession } from '../src/session.ts';
import { projectPath, uploadRefusal } from '../src/paths.ts';
import { projectTmp } from './project-tmp.ts';

const PAGE = `<!doctype html><title>送る</title><main>
<label>フォルダ <input type="file" webkitdirectory onchange="out.textContent = '送った: ' + [...this.files].map((f) => f.webkitRelativePath).join(',')"></label>
<label>添付ファイル <input type="file" onchange="out.textContent = '送った: ' + this.files[0].name"></label>
<p id="out"></p></main>`;

let browser: Browser;
let server: Server;
let base = '';
let dir = '';
const rel = (p: string) => relative(process.cwd(), p);

before(async () => {
  dir = projectTmp('mikiwame-upload-refusal-');
  mkdirSync(join(dir, 'web'));
  writeFileSync(join(dir, 'web', '.env.local'), 'DUMMY_SECRET=1');
  writeFileSync(join(dir, 'web', 'logo.txt'), 'LOGO');
  const state = JSON.stringify({ cookies: [{ name: 'sid', value: 'dummy' }], origins: [] });
  writeFileSync(join(dir, 'login.state.json'), state);
  writeFileSync(join(dir, 'auth.json'), state);
  writeFileSync(join(dir, 'mikiwame.config.yaml'), 'baseUrl: http://localhost:3000\n');
  writeFileSync(join(dir, 'photo.txt'), 'PHOTO');
  server = createServer((_, res) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
  server.close();
});

test('フォルダ、ログインの状態のファイル（名前か中身で見分ける）、設定のファイルは送らない', async () => {
  const page = await browser.newPage();
  await page.goto(base);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  const folder = await agent.run(parseStep(`フォルダに「${rel(join(dir, 'web'))}」を添付する`), 'a', 0);
  assert.equal(folder.status, 'failed');
  assert.match(folder.error ?? '', /送れるのはファイルだけ/);
  for (const [i, name] of ['login.state.json', 'auth.json', 'mikiwame.config.yaml'].entries()) {
    const r = await agent.run(parseStep(`添付ファイルに「${rel(join(dir, name))}」を添付する`), `b${i}`, i + 1);
    assert.equal(r.status, 'failed', name);
    assert.match(r.error ?? '', /ログインの状態や設定のファイルは送らない/, name);
  }
  assert.equal(await page.textContent('#out'), '');
  const ok = await agent.run(parseStep(`添付ファイルに「${rel(join(dir, 'photo.txt'))}」を添付する`), 'c', 9);
  assert.equal(ok.status, 'passed', ok.error);
  await page.close();
});

test('MCP では、git が無視するファイルは送らず、無視されないファイルは送る', async () => {
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), agent: { minProbability: 0 } });
  try {
    await s.open('/');
    // test-results/ は git が無視する
    const refused = (await s.act([`添付ファイルに「${rel(join(dir, 'photo.txt'))}」を添付する`])).text;
    assert.match(refused, /git が無視するファイル/, refused);
    const sent = (await s.act(['添付ファイルに「package.json」を添付する'])).text;
    assert.match(sent, /送った: package\.json/, sent);
  } finally {
    await s.close();
  }
});

test('設定のファイルは、.json でも、大文字や見た目の同じ字で書いても送らない', () => {
  writeFileSync(join(dir, 'mikiwame.config.json'), '{"cookies":{"sid":"dummy"}}');
  assert.match(uploadRefusal(join(dir, 'mikiwame.config.json')) ?? '', /設定のファイルは送らない/);
  // K（ケルビンの記号）は、macOS のファイルの名前では k と同じ字として扱われる。あるファイルは、本当の名前で確かめる
  const kelvin = join(dir, 'mi\u212Aiwame.config.yaml');
  if (existsSync(kelvin)) assert.match(uploadRefusal(projectPath(kelvin, { purpose: '送るファイル' })) ?? '', /設定のファイルは送らない/);
});

test('git が無視するフォルダの中に別のリポジトリがあっても、その中のファイルは送らない', () => {
  const root = join(dir, 'repo');
  mkdirSync(join(root, 'vault'), { recursive: true });
  for (const d of [root, join(root, 'vault')]) execFileSync('git', ['init', '-q', d]);
  writeFileSync(join(root, '.gitignore'), 'vault/\nprivate.txt\n');
  for (const f of ['vault/key.txt', 'private.txt', 'ok.txt']) writeFileSync(join(root, f), 'DUMMY');
  assert.match(uploadRefusal(join(root, 'vault', 'key.txt'), { gitIgnored: true, root }) ?? '', /git が無視するファイル/);
  assert.match(uploadRefusal(join(root, 'private.txt'), { gitIgnored: true, root }) ?? '', /git が無視するファイル/);
  assert.equal(uploadRefusal(join(root, 'ok.txt'), { gitIgnored: true, root }), undefined);
});

test('サブモジュールの中のファイルは、サブモジュールの .gitignore で決める', () => {
  const root = join(dir, 'super');
  const lib = join(dir, 'lib');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'protocol.file.allow=always', ...args], { cwd, stdio: 'pipe' });
  for (const d of [root, lib]) execFileSync('git', ['init', '-q', d]);
  writeFileSync(join(lib, '.gitignore'), 'private.txt\n');
  writeFileSync(join(lib, 'ok.txt'), 'OK');
  git(lib, 'add', '.');
  git(lib, 'commit', '-qm', 'a');
  git(root, 'submodule', 'add', '-q', lib, 'lib');
  writeFileSync(join(root, 'lib', 'private.txt'), 'DUMMY');
  assert.equal(uploadRefusal(join(root, 'lib', 'ok.txt'), { gitIgnored: true, root }), undefined);
  assert.match(uploadRefusal(join(root, 'lib', 'private.txt'), { gitIgnored: true, root }) ?? '', /git が無視するファイル/);
});

test('git が答えられないとき（持ち主の違うリポジトリなど）は送らず、リポジトリの外なら送る', () => {
  const root = join(dir, 'other-owner');
  mkdirSync(root);
  execFileSync('git', ['init', '-q', root]);
  writeFileSync(join(root, 'private.txt'), 'DUMMY');
  // 使っている人やマシンの設定に safe.directory=* があると（GitHub の実行環境など）、持ち主が違っても git が答えてしまう
  const env = { GIT_TEST_ASSUME_DIFFERENT_OWNER: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const was = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    assert.match(uploadRefusal(join(root, 'private.txt'), { gitIgnored: true, root }) ?? '', /git に確かめられない.*dubious ownership/);
  } finally {
    for (const [k, v] of Object.entries(was)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
  const outside = mkdtempSync(join(tmpdir(), 'mikiwame-no-git-'));
  try {
    writeFileSync(join(outside, 'a.txt'), 'A');
    assert.equal(uploadRefusal(join(outside, 'a.txt'), { gitIgnored: true, root: outside }), undefined);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

test('ほかの名前の設定ファイルと、.json で終わらないログインの状態も送らない', async () => {
  writeFileSync(join(dir, 'auth.txt'), JSON.stringify({ cookies: [{ name: 'sid', value: 'dummy' }], origins: [] }));
  assert.match(uploadRefusal(join(dir, 'auth.txt')) ?? '', /ログインの状態や設定のファイルは送らない/);
  const mine = join(dir, 'staging.yaml');
  writeFileSync(mine, 'baseUrl: http://localhost:3000\ncookies: { sid: dummy }\n');
  const page = await browser.newPage();
  await page.goto(base);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0, secretFiles: [rel(mine), 'nai.state.json'] });
  const r = await agent.run(parseStep(`添付ファイルに「${rel(mine)}」を添付する`), 'a', 0);
  assert.equal(r.status, 'failed');
  assert.match(r.error ?? '', /ログインの状態や設定のファイルは送らない/);
  await page.close();
});
