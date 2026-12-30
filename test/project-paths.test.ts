// mikiwame が読み書きするファイルは、プロジェクトのフォルダ（実行した場所）の中だけ。
// MCP では画面の文に乗せられた Claude がパスを決めうるので、~/.ssh の鍵を送る・~/.zshrc に書く、を断る
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { projectPath } from '../src/paths.ts';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';
import { BrowserSession } from '../src/session.ts';

// プロジェクトの中（git が無視する test-results/）と、外（OS の一時フォルダ）
const inside = join(process.cwd(), 'test-results', `paths-${process.pid}`);
const outside = mkdtempSync(join(tmpdir(), 'mikiwame-outside-'));
const rel = (p: string) => relative(process.cwd(), p);
let browser: Browser;
let server: Server;
let base = '';

before(async () => {
  mkdirSync(inside, { recursive: true });
  writeFileSync(join(inside, 'photo.txt'), 'PHOTO');
  writeFileSync(join(inside, '.env'), 'SECRET=1');
  writeFileSync(join(outside, 'id_rsa'), 'DUMMY-KEY');
  writeFileSync(join(outside, 'rc.sh'), '# 外のファイル\n');
  symlinkSync(join(outside, 'id_rsa'), join(inside, 'link-to-key'));
  writeFileSync(join(inside, 'mine.yaml'), 'name: 手で書いた\nurl: /\nsteps:\n  - 「家」と表示されている\n');
  browser = await chromium.launch();
  server = createServer((_, res) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>家</title><h1>家</h1>
<label>添付ファイル <input type="file" onchange="out.textContent = '添付: ' + this.files[0].name"></label><p id="out"></p><button onclick="out.textContent='押した'">押す</button>`));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => {
  await browser.close();
  server.close();
  rmSync(inside, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

test('プロジェクトの中のパスだけを通す（リンクの先が外のもの・. で始まる名前は断る）', () => {
  const purpose = '送るファイル';
  assert.equal(projectPath(rel(join(inside, 'photo.txt')), { purpose }), join(inside, 'photo.txt'));
  assert.equal(projectPath(join(inside, 'まだない', 'new.yaml'), { purpose }), join(inside, 'まだない', 'new.yaml'));
  assert.throws(() => projectPath(join(outside, 'id_rsa'), { purpose }), /送るファイルは、プロジェクトのフォルダ（.+）の中のものだけ/);
  assert.throws(() => projectPath('../../../etc/hosts', { purpose }), /プロジェクトのフォルダ/);
  assert.throws(() => projectPath(join(inside, 'link-to-key'), { purpose }), /プロジェクトのフォルダ/);
  assert.throws(() => projectPath(join(inside, '.env'), { purpose }), /\. で始まる名前/);
  assert.throws(() => projectPath('.git/config', { purpose }), /\. で始まる名前/);
});

test('絶対のパスの書き方（ないフォルダと ..、終わりの /）を変えても、リンクの先の外のファイルは通さず、リンクには書かない', () => {
  symlinkSync(outside, join(inside, 'link-dir'));
  symlinkSync(join(outside, 'まだない'), join(inside, 'link-to-nothing'));
  for (const check of [{ purpose: '送るファイル' }, { purpose: 'シナリオの保存先', write: true }]) {
    for (const path of [
      `${inside}/link-to-key/`,
      `${inside}/ないフォルダ/../link-to-key`,
      `${inside}/ないフォルダ/../link-dir/id_rsa`,
      `${inside}/ないフォルダ/../../../../id_rsa`,
      // リンクの先がまだないとき（書くと、外にできる）
      `${inside}/link-to-nothing`,
      `${inside}/link-to-nothing/a.yaml`,
    ]) {
      assert.throws(() => projectPath(path, check), /プロジェクトのフォルダ|シンボリックリンク/, `${check.purpose}: ${path}`);
    }
  }
  // 中のファイルなら、どう書いても、本当の場所のパスになる
  assert.equal(projectPath(`${inside}/ないフォルダ/../photo.txt`, { purpose: '送るファイル' }), join(inside, 'photo.txt'));
});

test('アップロードは、プロジェクトの外のファイルと . で始まる名前のファイルを送らない', async () => {
  const page = await browser.newPage();
  await page.goto(base);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  for (const path of [join(outside, 'id_rsa'), join(inside, 'link-to-key'), rel(join(inside, '.env'))]) {
    const r = await agent.run(parseStep(`添付ファイルで「${path}」をアップロードする`), 'a', 0);
    assert.equal(r.status, 'failed', path);
    assert.match(r.error ?? '', /プロジェクトのフォルダ|\. で始まる名前/, path);
  }
  assert.equal(await page.textContent('#out'), '');
  const ok = await agent.run(parseStep(`添付ファイルで「${rel(join(inside, 'photo.txt'))}」をアップロードする`), 'b', 1);
  assert.equal(ok.status, 'passed', ok.error);
  assert.equal(await page.textContent('#out'), '添付: photo.txt');
  await page.close();
});

test('MCP の save_scenario と save_state は、プロジェクトの外・決まった拡張子でないファイル・mikiwame の作っていないファイル・リンクには書かない', async () => {
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), agent: { minProbability: 0 } });
  try {
    await s.open('/');
    await s.act(['「押す」をクリック']);
    assert.throws(() => s.save('外', join(outside, 'rc.sh')), /プロジェクトのフォルダ/);
    assert.equal(readFileSync(join(outside, 'rc.sh'), 'utf8'), '# 外のファイル\n');
    assert.throws(() => s.save('拡張子', join(inside, 'x.sh')), /\.yaml か \.yml/);
    assert.throws(() => s.save('手書き', join(inside, 'mine.yaml')), /mikiwame が記録したシナリオではないので、上書きしない/);
    symlinkSync(join(inside, 'mine.yaml'), join(inside, 'link.yaml'));
    assert.throws(() => s.save('リンク', join(inside, 'link.yaml')), /シンボリックリンク/);
    // 自分で書いたシナリオは、上書きして保存し直せる
    const first = s.save('押す', rel(join(inside, 'saved.yaml')));
    assert.ok(existsSync(join(inside, 'saved.yaml')), first.file);
    s.save('押す（2回目）', rel(join(inside, 'saved.yaml')));
    assert.match(readFileSync(join(inside, 'saved.yaml'), 'utf8'), /押す（2回目）/);

    await assert.rejects(s.saveState(join(outside, 'login.state.json')), /プロジェクトのフォルダ/);
    await assert.rejects(s.saveState(join(inside, 'login.json')), /\.state\.json/);
    await assert.rejects(s.saveState(join(inside, 'mine.yaml.state.json').replace('.state.json', '.yaml')), /\.state\.json/);
    const saved = await s.saveState(rel(join(inside, 'login.state.json')));
    assert.match(saved, /保存しました/);
  } finally {
    await s.close();
  }
});

test('MCP の run_scenario と open_page の state は、プロジェクトの外のファイルを読まない', async () => {
  writeFileSync(join(outside, 'other.yaml'), 'name: 外\nurl: /\nsteps:\n  - 「家」と表示されている\n');
  writeFileSync(join(outside, 'other.state.json'), JSON.stringify({ cookies: [], origins: [] }));
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), agent: { minProbability: 0 } });
  try {
    await assert.rejects(s.runScenario(join(outside, 'other.yaml')), /プロジェクトのフォルダ/);
    await assert.rejects(s.open('/', false, join(outside, 'other.state.json')), /プロジェクトのフォルダ/);
    // 外のファイルがあるかどうかも、エラーの文から分からない
    await assert.rejects(s.open('/', false, join(outside, 'ない.state.json')), /プロジェクトのフォルダ/);
  } finally {
    await s.close();
  }
});

test('MCP の run_scenario にフォルダを渡しても、. で始まる名前のフォルダやファイルのシナリオは読まない', async () => {
  const folder = join(inside, 'flows');
  mkdirSync(join(folder, '.private'), { recursive: true });
  writeFileSync(join(folder, 'a.yaml'), 'name: 家を見る\nurl: /\nsteps:\n  - 「家」と表示されている\n');
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), agent: { minProbability: 0 } });
  try {
    assert.match(await s.runScenario(rel(folder)), /^✓ 家を見る/);
    writeFileSync(join(folder, '.private', 'b.yaml'), 'name: 隠したもの\nurl: /\nsteps:\n  - 「家」と表示されている\n');
    await assert.rejects(s.runScenario(rel(folder)), /\.private/);
  } finally {
    await s.close();
  }
});
