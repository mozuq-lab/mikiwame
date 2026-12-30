// 動作確認の前に、対象のアプリのサーバーを起動し、応答するまで待ち、終わったら止める（--server）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/server.ts';

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
const responds = (url: string) => fetch(url).then(() => true, () => false);
// 少し遅れて応答しはじめるサーバー（node で書いた、起動に時間のかかる開発サーバーの代わり）
const app = (port: number, delay = 300) => `node -e "setTimeout(() => require('http').createServer((q, s) => s.end('ok')).listen(${port}, '127.0.0.1', () => console.log('ready')), ${delay})"`;

test('サーバーを起動し、応答するまで待ち、止めると落ちる', async () => {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const s = await startServer({ command: app(port), url, timeoutMs: 15000 });
  assert.equal(s.reused, false);
  assert.equal(await responds(url), true);
  await s.stop();
  assert.equal(await responds(url), false);
});

test('もう応答しているなら、起動せずにそれを使う', async () => {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const running = await startServer({ command: app(port, 0), url, timeoutMs: 15000 });
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-server-'));
  try {
    const marker = join(dir, 'started');
    const s = await startServer({ command: `touch ${marker}`, url, timeoutMs: 5000 });
    assert.equal(s.reused, true);
    assert.equal(existsSync(marker), false);
    await s.stop();
    assert.equal(await responds(url), true, '使っただけのサーバーは止めない');
  } finally {
    await running.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('応答する前に終わったら、終了コードと出力の終わりを出して失敗にする', async () => {
  const port = await freePort();
  await assert.rejects(
    startServer({ command: `node -e "console.error('ポートが使えません'); process.exit(3)"`, url: `http://127.0.0.1:${port}`, timeoutMs: 15000 }),
    /サーバーが、応答する前に終わった（終了コード 3）[\s\S]*ポートが使えません/,
  );
});

test('待っても応答しなければ、止めて失敗にする', async () => {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  await assert.rejects(startServer({ command: app(port, 3000), url, timeoutMs: 800 }), /サーバーが 0\.8 秒待っても応答しない/);
  await new Promise((r) => setTimeout(r, 3500));
  assert.equal(await responds(url), false, '待ちきれなかったサーバーは止めている');
});

test('mikiwame が Ctrl+C（SIGINT）や SIGTERM で止められても、起動したサーバーを止める', async () => {
  const { spawn } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const serverTs = fileURLToPath(new URL('../src/server.ts', import.meta.url));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    // startServer を使う小さなプログラム（mikiwame run の代わり）。起動したら「started」と出して待ち続ける
    const code = `const { startServer } = await import(${JSON.stringify(serverTs)}); await startServer({ command: ${JSON.stringify(app(port, 0))}, url: ${JSON.stringify(url)}, timeoutMs: 15000 }); console.log('started'); setInterval(() => {}, 1000);`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((resolve) => child.stdout.on('data', (b) => String(b).includes('started') && resolve()));
    assert.equal(await responds(url), true);
    const exited = new Promise<number | null>((resolve) => child.once('exit', (c) => resolve(c)));
    child.kill(signal);
    assert.equal(await exited, signal === 'SIGINT' ? 130 : 143, signal);
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(await responds(url), false, `${signal} のあとも、起動したサーバーが残っている`);
  }
});

// SIGTERM を受けても終わらないサーバー（開いている通信が終わるのを待つ開発サーバーの代わり）。テストが失敗しても残らないよう、20秒で自分で終わる
const stubborn = (port: number) => `node -e "process.on('SIGTERM', () => {}); setTimeout(() => process.exit(), 20000); require('http').createServer((q, s) => s.end('ok')).listen(${port}, '127.0.0.1')"`;

test('SIGTERM で先にシェルだけが終わっても、終わらないサーバーを残さない', async () => {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  // 「npm run build && node server.js」のように、シェルがサーバーの親として残る書き方
  const s = await startServer({ command: `true && ${stubborn(port)}; true`, url, timeoutMs: 15000 });
  await s.stop();
  assert.equal(await responds(url), false);
});

test('コマンドが、サーバーを裏で動かしたまま終わったら、失敗にして、そのサーバーも止める', async () => {
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-server-'));
  try {
    const pidFile = join(dir, 'pid');
    // シェルは、裏のサーバーの番号を書いてすぐ終わる
    await assert.rejects(startServer({ command: `${app(port, 5000)} & echo $! > ${pidFile}`, url: `http://127.0.0.1:${port}`, timeoutMs: 15000 }), /サーバーが、応答する前に終わった/);
    const pid = Number(readFileSync(pidFile, 'utf8'));
    let left = true;
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      left = false;
    }
    assert.equal(left, false, '裏のサーバーが残っている');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 止める合図を受けてから、後始末（ファイルの片付けなど）をして終わるサーバー
const tidy = (port: number, done: string) => `node -e "process.on('SIGTERM', () => setTimeout(() => { require('fs').writeFileSync('${done}', 'x'); process.exit(); }, 400)); require('http').createServer((q, s) => s.end('ok')).listen(${port}, '127.0.0.1')"`;

test('途中で止められたときも、サーバーの後始末を待ってから落とす。終わらないサーバーは、少し待って強制終了する', async () => {
  const { spawn } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const serverTs = fileURLToPath(new URL('../src/server.ts', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-server-'));
  const interrupted = async (command: string, url: string, signal: NodeJS.Signals) => {
    const code = `const { startServer } = await import(${JSON.stringify(serverTs)}); await startServer({ command: ${JSON.stringify(command)}, url: ${JSON.stringify(url)}, timeoutMs: 15000 }); console.log('started'); setInterval(() => {}, 1000);`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((resolve) => child.stdout.on('data', (b) => String(b).includes('started') && resolve()));
    const exited = new Promise<number | null>((resolve) => child.once('exit', (c) => resolve(c)));
    child.kill(signal);
    return exited;
  };
  const down = async (url: string) => {
    for (const end = Date.now() + 8000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (!(await responds(url))) return true;
    return false;
  };
  try {
    await Promise.all([
      ...(['SIGINT', 'SIGHUP'] as const).map(async (signal) => {
        const port = await freePort();
        const done = join(dir, signal);
        assert.equal(await interrupted(tidy(port, done), `http://127.0.0.1:${port}`, signal), signal === 'SIGINT' ? 130 : 129);
        assert.ok(await down(`http://127.0.0.1:${port}`));
        await new Promise((r) => setTimeout(r, 300));
        assert.ok(existsSync(done), `${signal}: 後始末の前に落とした`);
      }),
      (async () => {
        const port = await freePort();
        await interrupted(stubborn(port), `http://127.0.0.1:${port}`, 'SIGTERM');
        assert.ok(await down(`http://127.0.0.1:${port}`), '終わらないサーバーが残っている');
      })(),
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
