// Claude に操作させる計測の組み立て：claude の引数、MCP の設定、子プロセスの環境変数、1回の費用、ロック

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireMeasureLock } from '../bench/lock.ts';
import type { MeasureLock } from '../bench/lock.ts';
import { BROWSER_PREFIX, BUDGET_USD, DECIDER, EMBED, SESSION_LIMIT_MS, childEnv, claudeArgs, estimateCost, mcpConfig, sessionCost } from '../bench/detect/setup.ts';
import type { Spent } from '../bench/detect/setup.ts';

test('決めた値：1回の上限は10分、合計の上限は10ドル相当', () => {
  assert.equal(SESSION_LIMIT_MS, 600_000);
  assert.equal(BUDGET_USD, 10);
  assert.deepEqual(BROWSER_PREFIX, { 'mikiwame': 'mcp__mikiwame__', playwright: 'mcp__playwright__' });
});

test('MCP の設定は、やり方ごとに1つのサーバーだけ', () => {
  const o = { cli: '/repo/src/cli.ts', decider: 'strands-decider>d3:4b', embed: 'embeddinggemma', cacheFile: '/w/.mikiwame-cache/locators.json', origin: 'http://127.0.0.1:4196' };
  assert.deepEqual(mcpConfig('mikiwame', o), {
    mcpServers: { 'mikiwame': { command: 'node', args: ['/repo/src/cli.ts', 'mcp', '--base-url', 'http://127.0.0.1:4196', '--model', 'strands-decider>d3:4b', '--embed', 'embeddinggemma', '--cache-file', '/w/.mikiwame-cache/locators.json'] } },
  });
  // 伏せる文字を渡すと、mikiwame にだけ足す（Playwright MCP に、伏せる設定はない）
  assert.deepEqual(mcpConfig('mikiwame', { ...o, mask: ['090-1', '\\S+@\\S+'] }).mcpServers.mikiwame.args.slice(-4), ['--mask', '090-1', '--mask', '\\S+@\\S+']);
  assert.deepEqual(mcpConfig('playwright', { ...o, mask: ['090-1'] }), mcpConfig('playwright', o));
  // 利用者の環境のプラグインと同じ定義に、--isolated だけを足す（回ごとにブラウザの状態を持ち越さない）
  // 画面を出さない（--headless）。mikiwame の側も、ブラウザの画面を出さずに動く
  assert.deepEqual(mcpConfig('playwright', o), { mcpServers: { playwright: { command: 'npx', args: ['@playwright/mcp@latest', '--isolated', '--headless'] } } });
});

test('claude の引数は、やり方で変わるのが、許可する MCP サーバーの名前だけ', () => {
  const o = { prompt: 'P', model: 'M', mcpConfigFile: '/c.json', deny: ['/a/app', '/b/tool'] };
  const jev = claudeArgs('mikiwame', o);
  assert.deepEqual(jev, [
    '-p', 'P', '--model', 'M', '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--mcp-config', '/c.json',
    '--setting-sources', 'project', '--tools', 'Read,Skill',
    '--allowedTools', 'mcp__mikiwame', 'Skill',
    '--disallowedTools', 'Read(//a/app/**)', 'Read(//b/tool/**)',
    '--permission-prompts', 'none', '--no-session-persistence',
  ]);
  assert.deepEqual(claudeArgs('playwright', o), jev.map((a) => (a === 'mcp__mikiwame' ? 'mcp__playwright' : a)));
  // Read は、確認なしで通る道具に入れない（入れると、どこでも読める）
  const allowed = jev.slice(jev.indexOf('--allowedTools') + 1, jev.indexOf('--disallowedTools'));
  assert.ok(!allowed.some((a) => a.startsWith('Read')));
});

test('計測する Claude Code には、いまのセッションの設定を引き継がせない', () => {
  assert.deepEqual(childEnv({ PATH: '/bin', HOME: '/h', CLAUDECODE: '1', CLAUDE_EFFORT: 'max', CLAUDE_CODE_SESSION_ID: 's', CLAUDE_PID: '1' }), { PATH: '/bin', HOME: '/h' });
});

const spent = (condition: Spent['condition'], costUsd: number, estimated = false): Spent => ({ condition, costUsd, estimated });

test('費用が報告されなかった回は、同じやり方の報告された額の最大で見積もる。なければ1ドル', () => {
  assert.equal(estimateCost('playwright', [spent('playwright', 0.3), spent('playwright', 0.7), spent('mikiwame', 2)]), 0.7);
  assert.equal(estimateCost('playwright', [spent('mikiwame', 2)]), 1);
  // 見積もりの額は、次の見積もりの根拠にしない
  assert.equal(estimateCost('playwright', [spent('playwright', 0.3), spent('playwright', 5, true)]), 0.3);
});

test('途中で止めた回の費用は、使った分が分からないので、見積もりで合計に入れる。始まらなかった回は0', () => {
  const before = [spent('mikiwame', 0.2), spent('mikiwame', 0.5), spent('playwright', 0.9)];
  assert.deepEqual(sessionCost('mikiwame', { aborted: 'interrupted' }, before), spent('mikiwame', 0.5, true));
  assert.deepEqual(sessionCost('mikiwame', { aborted: 'start' }, before), spent('mikiwame', 0));
  assert.deepEqual(sessionCost('mikiwame', { aborted: 'mcp' }, before), spent('mikiwame', 0));
  // 報告があれば、その額。報告がなければ（打ち切りなど）、見積もり
  assert.deepEqual(sessionCost('mikiwame', { costUsd: 0.12 }, before), spent('mikiwame', 0.12));
  assert.deepEqual(sessionCost('playwright', {}, before), spent('playwright', 0.9, true));
});

// ── ロック（本物の ~/.mikiwame/measure.lock は使わず、一時フォルダのファイルで確かめる） ──

let dir: string;
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'mikiwame-detect-lock-'));
});
after(() => rmSync(dir, { recursive: true, force: true }));
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as MeasureLock;

test('ロックを取ると、持ち主と何の計測かを書いたファイルができ、放すと消える', () => {
  const file = join(dir, 'a', 'measure.lock');
  const lock = acquireMeasureLock('見つける力の計測', file);
  assert.ok('release' in lock);
  const body = read(file);
  assert.equal(body.pid, process.pid);
  assert.equal(body.what, '見つける力の計測');
  assert.ok(!Number.isNaN(Date.parse(body.startedAt)));
  lock.release();
  assert.ok(!existsSync(file));
});

test('生きている持ち主のロックがあれば、取らずに、持ち主を返す（ファイルは変えない）', () => {
  const file = join(dir, 'b.lock');
  const first = acquireMeasureLock('1つ目', file);
  assert.ok('release' in first);
  const before = readFileSync(file, 'utf8');
  const second = acquireMeasureLock('2つ目', file);
  assert.ok('held' in second);
  assert.equal(second.held.pid, process.pid);
  assert.equal(second.held.what, '1つ目');
  assert.equal(readFileSync(file, 'utf8'), before);
  first.release();
});

test('持ち主が死んでいるロックは、置き換える', () => {
  const dead = join(dir, 'dead.lock');
  writeFileSync(dead, JSON.stringify({ pid: 999999, what: '死んだ計測', startedAt: '2026-12-19T00:00:00.000Z' }));
  const a = acquireMeasureLock('新しい計測', dead);
  assert.ok('release' in a);
  assert.equal(read(dead).what, '新しい計測');
  a.release();
  assert.ok(!existsSync(dead));
});

test('放すときに、ほかの持ち主のロックは消さない', () => {
  const file = join(dir, 'c.lock');
  const mine = acquireMeasureLock('自分の計測', file);
  assert.ok('release' in mine);
  // 途中で、ほかの持ち主のものに置き換わった
  writeFileSync(file, JSON.stringify({ pid: 1, what: 'ほかの計測', startedAt: '2026-12-19T00:00:00.000Z' }));
  mine.release();
  assert.equal(read(file).what, 'ほかの計測');
});

test('手元のモデルの構成は、mikiwame の既定と同じ値を、ここで決めて渡す（環境変数に左右されないように）', () => {
  assert.equal(DECIDER, 'strands-decider>d3:4b');
  assert.equal(EMBED, 'embeddinggemma');
  const cli = readFileSync(new URL('../src/options.ts', import.meta.url), 'utf8');
  assert.ok(cli.includes(`'${DECIDER}'`), 'src/cli.ts の既定の構成と違う');
  assert.ok(cli.includes(`DEFAULT_EMBED = '${EMBED}'`), 'src/options.ts の既定の埋め込みと違う');
});

test('考える量（--effort）は、指定したときだけ渡す（どちらのやり方も同じ）', () => {
  const o = { prompt: 'p', model: 'm', mcpConfigFile: '/x/mcp.json', deny: ['/repo'] };
  for (const c of ['mikiwame', 'playwright'] as const) {
    assert.equal(claudeArgs(c, o).includes('--effort'), false);
    const low = claudeArgs(c, { ...o, effort: 'low' });
    assert.equal(low[low.indexOf('--effort') + 1], 'low');
    // ほかの引数は変えない
    assert.deepEqual(low.filter((_, i) => i !== low.indexOf('--effort') && i !== low.indexOf('--effort') + 1), claudeArgs(c, o));
  }
});
