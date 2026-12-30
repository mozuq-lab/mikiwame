// mikiwame init：使いはじめるのに要るファイル（設定・.gitignore・Claude Code の .mcp.json とスキル）を作る

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const BIN = join(ROOT, 'bin', 'mikiwame.js');
const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const project = () => {
  // macOS の一時フォルダは /var → /private/var のリンクなので、実際の場所にそろえる
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'mikiwame-init-')));
  dirs.push(d);
  return d;
};
const init = (cwd: string, args: string[] = []) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((done) =>
    execFile(process.execPath, [BIN, 'init', ...args], { cwd, timeout: 30_000 }, (err, stdout, stderr) => done({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr })),
  );

test('設定・.gitignore・.mcp.json・Claude Code のスキルを作り、次にすることを出す', async () => {
  const d = project();
  const r = await init(d, ['--base-url', 'http://localhost:5173', '--server', 'npm run dev']);
  assert.equal(r.code, 0, r.stderr);
  const cfg = parse(readFileSync(join(d, 'mikiwame.config.yaml'), 'utf8'));
  assert.equal(cfg.baseUrl, 'http://localhost:5173');
  assert.equal(cfg.server, 'npm run dev');
  const ignore = readFileSync(join(d, '.gitignore'), 'utf8');
  for (const line of ['.mikiwame-cache/', 'reports/', '*.state.json']) assert.ok(ignore.split('\n').includes(line), ignore);
  const mcp = JSON.parse(readFileSync(join(d, '.mcp.json'), 'utf8'));
  assert.deepEqual(mcp.mcpServers.mikiwame, { command: process.execPath, args: [BIN, 'mcp', '--config', join(d, 'mikiwame.config.yaml')] });
  assert.equal(readFileSync(join(d, '.claude/skills/mikiwame/SKILL.md'), 'utf8'), readFileSync(join(ROOT, 'skills/mikiwame/SKILL.md'), 'utf8'));
  assert.match(r.stdout, /作った: mikiwame\.config\.yaml/);
  assert.match(r.stdout, /mikiwame outline \//);
});

test('引用符・# ・: の入ったコマンドや URL でも、設定ファイルは壊れず、書いたとおりに読める', async () => {
  const d = project();
  const server = `"/opt/my app/run.sh" --port 5173 --title 'a: b' # dev`;
  const baseUrl = 'http://localhost:5173/#/top';
  const r = await init(d, ['--base-url', baseUrl, '--server', server]);
  assert.equal(r.code, 0, r.stderr);
  const cfg = parse(readFileSync(join(d, 'mikiwame.config.yaml'), 'utf8'));
  assert.equal(cfg.server, server);
  assert.equal(cfg.baseUrl, baseUrl);
});

test('もうあるファイルは書き換えない。.gitignore と .mcp.json には、足りない分だけ足す', async () => {
  const d = project();
  writeFileSync(join(d, 'mikiwame.config.yaml'), 'baseUrl: http://localhost:8080\n');
  writeFileSync(join(d, '.gitignore'), 'node_modules/\nreports/\n');
  writeFileSync(join(d, '.mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
  const r = await init(d, ['--base-url', 'http://localhost:5173']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readFileSync(join(d, 'mikiwame.config.yaml'), 'utf8'), 'baseUrl: http://localhost:8080\n');
  assert.match(r.stdout, /そのまま: mikiwame\.config\.yaml（もうある）/);
  const ignore = readFileSync(join(d, '.gitignore'), 'utf8').split('\n');
  assert.equal(ignore.filter((l) => l === 'reports/').length, 1);
  assert.ok(ignore.includes('node_modules/') && ignore.includes('.mikiwame-cache/'));
  const mcp = JSON.parse(readFileSync(join(d, '.mcp.json'), 'utf8'));
  assert.deepEqual(Object.keys(mcp.mcpServers).sort(), ['mikiwame', 'other']);
  // 2回目は何も変えない
  const again = await init(d);
  assert.equal(again.code, 0, again.stderr);
  assert.doesNotMatch(again.stdout, /作った|足した/);
  assert.ok(existsSync(join(d, '.claude/skills/mikiwame/SKILL.md')));
});

test('MCP の save_state が例に出す保存先は、init が .gitignore に入れる形に合う（ログインした状態をリポジトリに入れない）', async () => {
  const src = readFileSync(join(ROOT, 'src', 'mcp.ts'), 'utf8');
  const example = src.match(/保存先の JSON ファイルのパス（例: ([^）。]+)/)?.[1];
  assert.ok(example, 'save_state の保存先の例');
  const d = project();
  await init(d);
  const patterns = readFileSync(join(d, '.gitignore'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
  // .gitignore の形（* と、末尾の / のフォルダ）を、例のパスに当てる
  const ignored = patterns.some((p) => (p.endsWith('/') ? example!.startsWith(p) : new RegExp(`^${p.replace(/[.]/g, '\\.').replace(/\*/g, '[^/]*')}$`).test(example!.split('/').pop()!)));
  assert.ok(ignored, `${example} が ${patterns.join(' ')} に入らない`);
});
