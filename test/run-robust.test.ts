// run が途中で止められたとき、書けないファイルや壊れたファイルがあるときに、結果を失わず、成功とも言わないか
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LocatorCache } from '../src/cache.ts';
import { CLI, runCli } from './helpers/cli.ts';
import { projectTmp } from './project-tmp.ts';

let url: string;
/** 画面を返したときに、1回だけ呼ぶ */
let onRequest: (() => void) | undefined;
const server = createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<link rel="icon" href="data:,"><title>t</title><h1>入口</h1><button onclick="this.after('済みました')">押す</button>`);
  onRequest?.();
  onRequest = undefined;
});
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const summary = (dir: string) => JSON.parse(readFileSync(join(dir, 'reports/latest/summary.json'), 'utf8')) as { ok: boolean; notes?: string[] };

for (const [signal, code] of [['SIGTERM', 143], ['SIGHUP', 129]] as const) {
  test(`run の途中で ${signal} を受けたら、待つ手順の終わりを待たずに、失敗として終わる`, async () => {
    const dir = projectTmp('stop-');
    writeFileSync(join(dir, 'a.yaml'), 'name: 待って終わる\nsteps:\n  - 「入口」と表示されている\n  - 20秒待つ\n');
    const p = spawn(process.execPath, [CLI, 'run', 'a.yaml', '--no-cache', '--verbose', '--model', 'lexical', '--base-url', url], { cwd: dir, env: { ...process.env, MIKIWAME_EMBED: 'none', MIKIWAME_USAGE: 'off' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (b) => (out += b));
    p.stderr.on('data', (b) => (out += b));
    onRequest = () => setTimeout(() => p.kill(signal), 1200);
    const t = Date.now();
    const got = await new Promise((r) => p.once('close', (c) => r(c)));
    assert.equal(got, code, out);
    assert.ok(Date.now() - t < 12_000, `すぐに終わる（${Date.now() - t}ms）`);
    assert.equal(summary(dir).ok, false);
    assert.match(out, /途中でやめた/);
  });
}

test('キャッシュに書けなくても、実行した結果は残し、書けなかったことを知らせる', async () => {
  const dir = projectTmp('ro-');
  mkdirSync(join(dir, 'ro'));
  chmodSync(join(dir, 'ro'), 0o555);
  writeFileSync(join(dir, 'a.yaml'), 'name: 通る\nsteps:\n  - 「押す」をクリック\n  - 「済みました」と表示されている\n');
  const r = await runCli(dir, ['run', 'a.yaml', '--cache-file', 'ro/x/cache.json', '--model', 'lexical', '--base-url', url], { MIKIWAME_USAGE: 'off' });
  chmodSync(join(dir, 'ro'), 0o755);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.ok(existsSync(join(dir, 'reports/latest/results.json')));
  assert.equal(summary(dir).ok, true);
  assert.match(r.stdout, /選んだ要素を ro\/x\/cache\.json に保存できなかった（.*）: EACCES/);
  assert.match((summary(dir).notes ?? []).join('\n'), /保存できなかった/);
});

test('中身の壊れたキャッシュは、読める項目だけを使う', () => {
  const dir = projectTmp('cache-');
  const file = join(dir, 'cache.json');
  const good = { strategies: [{ by: 'css', selector: '#a' }], description: 'a', savedAt: '', hits: 0 };
  for (const [text, keys] of [['null', []], ['[]', []], ['"x"', []], ['{"a":null,"b":{},"c":{"strategies":"x"},"d":{"strategies":[null]},"e":' + JSON.stringify(good) + '}', ['e']]] as const) {
    writeFileSync(file, text);
    const cache = new LocatorCache(file);
    assert.deepEqual(['a', 'b', 'c', 'd', 'e'].filter((k) => cache.get(k)), keys, text);
    cache.set('new', { strategies: good.strategies, description: 'n' } as never);
    cache.save();
    assert.ok(new LocatorCache(file).get('new'), text);
  }
});
