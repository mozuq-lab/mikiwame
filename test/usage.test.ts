// 使った量の記録（数だけ。URL や手順の文は残さない）と、その集計（mikiwame usage）

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { summarizeUsage } from '../src/usage.ts';
import type { UsageEntry } from '../src/usage.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CLI = join(ROOT, 'src', 'cli.ts');
const dir = mkdtempSync(join(tmpdir(), 'mikiwame-usage-'));
after(() => rmSync(dir, { recursive: true, force: true }));
// 数だけが残ることを見るため、名前と手順の文に見分けやすい語（ひみつの棚）を入れる
const scenario = () => {
  const f = join(dir, 'look.yaml');
  writeFileSync(f, 'name: ひみつの棚を見る\nurl: /\ncookies: { consent: all }\nsteps:\n  - 「こもれび雑貨店」と表示されている\n');
  return f;
};
const run = (args: string[], env: Record<string, string>) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((done) =>
    execFile(process.execPath, [CLI, ...args], { cwd: ROOT, timeout: 120_000, env: { ...process.env, MIKIWAME_EMBED: 'none', ...env } }, (err, stdout, stderr) => done({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr })),
  );

test('run は、数だけを1行残す（URL・シナリオの名前・手順の文は残さない）。MIKIWAME_USAGE=off なら残さない', async () => {
  const file = join(dir, 'run.jsonl');
  const r = await run(['run', scenario(), '--demo', '--model', 'lexical', '--no-cache', '--report', join(dir, 'rep')], { MIKIWAME_USAGE_FILE: file });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const lines = readFileSync(file, 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  const e = JSON.parse(lines[0]);
  assert.equal(e.kind, 'run');
  assert.ok(e.steps > 0 && e.scenarios >= 1 && e.passed === e.scenarios, lines[0]);
  assert.doesNotMatch(lines[0], /http|127\.0\.0\.1|ひみつ|こもれび/);
  const off = join(dir, 'off.jsonl');
  await run(['run', scenario(), '--demo', '--model', 'lexical', '--no-cache', '--report', join(dir, 'rep2')], { MIKIWAME_USAGE_FILE: off, MIKIWAME_USAGE: 'off' });
  assert.equal(existsSync(off), false);
});

test('mcp は、終わるときに、道具の呼び出しの数と Claude に返した文字数を残す', async () => {
  const file = join(dir, 'mcp.jsonl');
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [CLI, 'mcp', '--demo', '--model', 'lexical', '--embed', 'none', '--no-cache'],
    cwd: dir,
    stderr: 'ignore',
    env: { ...(process.env as Record<string, string>), MIKIWAME_USAGE_FILE: file },
  }));
  let chars = 0;
  for (const call of [{ name: 'open_page', arguments: { url: '/login' } }, { name: 'run_steps', arguments: { steps: ['「メールアドレス」に「a@example.com」と入力'] } }]) {
    const r = (await client.callTool(call)) as { content: { text: string }[] };
    chars += r.content[0].text.length;
  }
  await client.close();
  for (let i = 0; i < 50 && !existsSync(file); i++) await new Promise((r) => setTimeout(r, 100));
  const e = JSON.parse(readFileSync(file, 'utf8').trim());
  assert.equal(e.kind, 'mcp');
  assert.deepEqual(e.toolCalls, { open_page: 1, run_steps: 1 });
  assert.equal(e.charsOut, chars);
  assert.equal(e.steps, 1);
});

test('mikiwame usage は、直近の回数・手順・モデル呼び出し・Claude に返した文字数をまとめる', () => {
  const now = Date.parse('2026-12-22T00:00:00Z');
  const day = 86_400_000;
  const entries: UsageEntry[] = [
    { at: new Date(now - day).toISOString(), kind: 'run', scenarios: 2, passed: 2, failed: 0, steps: 20, modelCalls: 3, cacheHits: 10, labelHits: 5, targetedSteps: 18, durationMs: 9000 },
    { at: new Date(now - 2 * day).toISOString(), kind: 'mcp', toolCalls: { open_page: 2, run_steps: 4 }, charsOut: 6000, steps: 12, modelCalls: 2, durationMs: 60000 },
    { at: new Date(now - 40 * day).toISOString(), kind: 'run', scenarios: 9, passed: 9, failed: 0, steps: 99, modelCalls: 9, cacheHits: 0, labelHits: 0, targetedSteps: 90, durationMs: 1 },
  ];
  const out = summarizeUsage(entries, 30, now);
  assert.match(out, /直近30日/);
  assert.match(out, /run: 1回・シナリオ 2件（成功 2）・手順 20件・モデル呼び出し 3回/);
  assert.match(out, /要素の特定 18件: キャッシュ 10・表記一致 5・モデル 3/);
  assert.match(out, /mcp: 1回・道具の呼び出し 6回（run_steps 4・open_page 2）・Claude に返した文字 6,000字（呼び出し1回あたり 1,000字）・手順 12件・モデル呼び出し 2回/);
  assert.match(summarizeUsage([], 30, now), /まだ記録がない/);
});
