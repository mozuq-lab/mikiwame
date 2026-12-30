// コマンドラインと設定ファイルの、誤った指定の断り方と、結果を出せずに止まったときの知らせ方

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CLI, runCli } from './helpers/cli.ts';
import { projectTmp } from './project-tmp.ts';

const dir = projectTmp('cli-errors-');
const ENV = { ...process.env, MIKIWAME_EMBED: 'none', MIKIWAME_USAGE: 'off', MIKIWAME_OLLAMA_URL: 'http://127.0.0.1:9', MIKIWAME_BASE_URL: undefined, MIKIWAME_MODEL: 'lexical' };
const cli = (...args: string[]) => runCli(dir, args, ENV);
const file = (name: string, body: string) => {
  writeFileSync(join(dir, name), body);
  return join(dir, name);
};
/** 長いエラーの記録（ソースの行と呼び出しの一覧）ではなく、理由の文だけを出しているか */
const plain = (stderr: string) => assert.doesNotMatch(stderr, /^\s+at |node:internal|Node\.js v/m);

let server: Server;
let base: string;
let asked: (url: string) => void = () => {};
before(async () => {
  server = createServer((req, res) => {
    asked(req.url!);
    if (req.url === '/hang') return;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<title>入口</title><h1>入口</h1><p>cookie: ${req.headers.cookie ?? ''}</p><button>押す</button>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

const OK = 'name: 入口を見る\nsteps:\n  - 「入口」と表示されている\n';

test('数の指定が、数でないか範囲の外なら、始める前に止まる（しきい値が効かないまま操作しない）', async () => {
  const f = file('ok.yaml', OK);
  for (const [args, message] of [
    [['run', f, '--min-probability', '50%'], /--min-probability は、0から1までの数で指定してください: 50%/],
    [['triage', base, '--max-pages', 'all'], /--max-pages は、1以上の整数/],
  ] as [string[], RegExp][]) {
    const r = await cli(...args);
    assert.equal(r.code, 2, `${args.join(' ')}\n${r.stdout}${r.stderr}`);
    assert.match(r.stderr, message);
    plain(r.stderr);
  }
});

test('設定ファイルの誤りは、キーの名前を挙げて止まる', async () => {
  const f = file('ok.yaml', OK);
  for (const [body, message] of [
    ['workers: four\n', /workers は、1以上の整数で指定してください: four/],
    ['workers: [\n', /設定ファイルを読めません/],
  ] as [string, RegExp][]) {
    const r = await cli('run', f, '--base-url', base, '--config', file('bad.config.yaml', body));
    assert.equal(r.code, 2, `${body}\n${r.stdout}${r.stderr}`);
    assert.match(r.stderr, message);
    assert.match(r.stderr, /bad\.config\.yaml|--/);
    plain(r.stderr);
  }
  const missing = await cli('run', f, '--config', 'nai.yaml');
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /設定ファイルが見つかりません: nai\.yaml/);
  plain(missing.stderr);
  const json = await cli('run', f, '--base-url', base, '--config', file('bad.config.json', '{ "workers": 2, }'));
  assert.equal(json.code, 2);
  assert.match(json.stderr, /設定ファイルを読めません/);
  plain(json.stderr);
});

test('設定ファイルの正しい値は使われ、Cookie の値は書いたとおりに送られる', async () => {
  const f = file('cookie.yaml', 'name: Cookie\nsteps:\n  - 「cookie: pin=0042」と表示されている\n');
  const cfg = file('good.config.yaml', `baseUrl: ${base}\nworkers: 2\ntopK: 10\nminProbability: 0.6\nminMargin: 0.5\nmaxPages: 3\nmodelTimeout: 5\nloadTimeout: 5\ncookies: { pin: 0042 }\nblock: [ads]\nstrict: true\nvisionJudge: false\nviewport: { width: 800, height: 600 }\nscenarios: [${JSON.stringify(f)}]\nallowOrigins: []\nmask: []\nenvAllow: [FOO]\n`);
  const r = await cli('run', '--config', cfg, '--no-cache', '--json');
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /並列 2/);
  assert.equal(JSON.parse(r.stdout).ok, true);
});

test('知らないオプション、値のないオプション、Cookie の形、URL の形の誤りは、理由だけを出して終わる', async () => {
  mkdirSync(join(dir, 'empty'));
  const f = file('ok.yaml', OK);
  for (const [args, message] of [
    [['run', f, '--worker', '4'], /--worker/],
    [['run', f, '--base-url', 'localhost:3000'], /--base-url は、http:\/\/ か https:\/\/ で始まる URL で指定してください: localhost:3000/],
    [['triage', 'localhost:3000'], /で始まる URL で指定してください: localhost:3000/],
    [['init', '--base-url', 'localhost:3000'], /で始まる URL で指定してください: localhost:3000/],
    [['inspect', 'localhost:3000', '「押す」をクリック'], /で始まる URL で指定してください: localhost:3000/],
    [['triage', base, '--seed', 'http://['], /--seed は、.*http:\/\/\[/],
    [['triage', base, '--setup', 'nai.yaml'], /シナリオのファイルもフォルダもありません: nai\.yaml/],
    [['outline', '--base-url', base, '--after', 'nai.yaml:2'], /シナリオのファイルもフォルダもありません: nai\.yaml/],
    [['lint', dir + '/empty'], /点検するシナリオがありません/],
  ] as [string[], RegExp][]) {
    const r = await cli(...args);
    assert.equal(r.code, 2, `${args.join(' ')}\n${r.stdout}${r.stderr}`);
    assert.match(r.stderr, message);
    plain(r.stderr);
  }
  assert.ok(!existsSync(join(dir, 'mikiwame.config.yaml')), '誤った URL の設定を作らない');
});

test('待ち受けるポートが使われていたら、ポートの番号を挙げて止まる', async () => {
  const port = String((server.address() as AddressInfo).port);
  for (const args of [['demo', '--port', port], ['mcp', '--http', '--port', port]]) {
    const r = await cli(...args);
    assert.equal(r.code, 2, r.stdout + r.stderr);
    assert.match(r.stderr, new RegExp(`ポート ${port} は、ほかのプログラムが使っています`));
    plain(r.stderr);
  }
});

test('run が結果を出せずに止まったら、前の回の要約を残さず、止まった理由を summary.json と --json の標準出力に出す', async () => {
  const f = file('ok.yaml', OK);
  const report = join(dir, 'stale');
  const cases: [string, string[], number, RegExp][] = [
    ['シナリオの YAML が読めない', [file('broken.yaml', 'name: t\nsteps:\n  - [\n'), '--base-url', base], 2, /broken\.yaml/],
    ['シナリオがない', ['no-such-folder', '--base-url', base], 2, /シナリオのファイルもフォルダもありません: no-such-folder/],
    ['絞り込みに合うシナリオがない', [f, '--base-url', base, '--grep', 'xyz'], 2, /実行するシナリオがありません/],
    ['サーバーが起動しない', [f, '--base-url', 'http://127.0.0.1:9', '--server', 'exit 3'], 2, /サーバーが、応答する前に終わった/],
    ['対象の URL がない', [f], 2, /テスト対象のURL/],
    ['オプションの値が誤っている', [f, '--base-url', base, '--workers', 'x'], 2, /--workers は/],
    ['ログインの状態のファイルがない', [f, '--base-url', base, '--storage-state', 'nai.state.json'], 2, /ブラウザの状態のファイルがありません/],
  ];
  for (const [name, args, code, message] of cases) {
    mkdirSync(report, { recursive: true });
    writeFileSync(join(report, 'summary.json'), JSON.stringify({ ok: true, failures: [] }));
    const r = await cli('run', ...args, '--report', report, '--json');
    assert.equal(r.code, code, `${name}\n${r.stdout}${r.stderr}`);
    const s = JSON.parse(readFileSync(join(report, 'summary.json'), 'utf8'));
    assert.equal(s.ok, false, name);
    assert.match(s.error, message, name);
    assert.deepEqual(JSON.parse(r.stdout), s, name);
  }
  // 設定ファイルの report に書いた出力先でも同じ
  const inConfig = join(dir, 'stale-config');
  const r = await cli('run', f, '--config', file('report.config.yaml', `report: ${JSON.stringify(inConfig)}\nbaseUrl: ${base}\n`), '--grep', 'xyz');
  assert.equal(r.code, 2, r.stderr);
  assert.equal(JSON.parse(readFileSync(join(inConfig, 'summary.json'), 'utf8')).ok, false);
});

const closed = (p: ChildProcess) => new Promise<number | null>((r) => p.once('close', (code) => r(code)));

test('run を途中で止めても、前の回の「成功」の要約を残さない', async () => {
  const report = join(dir, 'interrupted');
  mkdirSync(report, { recursive: true });
  writeFileSync(join(report, 'summary.json'), JSON.stringify({ ok: true, failures: [] }));
  const opened = new Promise<void>((r) => (asked = (u) => u === '/hang' && r()));
  const p = spawn(process.execPath, [CLI, 'run', file('hang.yaml', 'name: 応答しない\nurl: /hang\nsteps:\n  - 「入口」と表示されている\n'), '--base-url', base, '--report', report], { cwd: dir, env: ENV as NodeJS.ProcessEnv, stdio: 'ignore' });
  const done = closed(p);
  await opened;
  const summary = () => JSON.parse(readFileSync(join(report, 'summary.json'), 'utf8'));
  // 流している間から、前の回の要約ではなくなっている（強制終了されても残らない）
  const during = summary();
  p.kill('SIGINT');
  await done;
  assert.equal(during.ok, false);
  assert.match(during.error, /途中/);
  // 止めたあとは、止まった理由か、開けなかったシナリオの失敗になる（ブラウザが閉じるのと、どちらが先かによる）
  assert.equal(summary().ok, false);
});

test('triage と outline に URL を渡しても、設定の server を起動して待つ。関係のないサイトの URL なら起動しない', async () => {
  const port = await new Promise<number>((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as AddressInfo).port;
      s.close(() => resolve(p));
    });
  });
  const url = `http://127.0.0.1:${port}`;
  const app = file('app.cjs', `setTimeout(() => require('http').createServer((q, s) => { s.setHeader('Content-Type', 'text/html; charset=utf-8'); s.end('<!doctype html><title>起動した</title><link rel="icon" href="data:,"><h1>起動したアプリ</h1><button>押す</button>'); }).listen(${port}, '127.0.0.1'), 200);`);
  const cfg = file('server.config.yaml', `baseUrl: ${url}\nserver: node ${JSON.stringify(app)}\nreport: ${JSON.stringify(join(dir, 'server-report'))}\n`);
  const t = await cli('triage', `${url}/`, '--config', cfg);
  assert.match(t.stdout, /1 画面を巡回.*要確認 0 画面/, t.stderr);
  assert.equal(t.code, 0);
  const o = await cli('outline', `${url}/`, '--config', cfg);
  assert.match(o.stdout, /「押す」/, o.stderr);
  const other = await cli('triage', `${base}/`, '--config', cfg);
  assert.doesNotMatch(other.stderr, /サーバーを起動しました/);
  assert.match(other.stdout, /1 画面を巡回/);
});

test('outline --after は、途中の手順が失敗したら終了コード1（一覧は、失敗した画面のものを出す）', async () => {
  const f = file('after.yaml', 'name: 途中\nsteps:\n  - 「入口」と表示されている\n  - 「ないもの」と表示されている\n');
  const bad = await cli('outline', '--base-url', base, '--no-cache', '--after', f, '--json');
  assert.equal(bad.code, 1, bad.stderr);
  assert.deepEqual(JSON.parse(bad.stdout).steps.map((s: { status: string }) => s.status), ['passed', 'failed']);
  const good = await cli('outline', '--base-url', base, '--no-cache', '--after', `${f}:1`, '--json');
  assert.equal(good.code, 0, good.stderr);
});

test('mcp --http は、端末を閉じたとき（SIGHUP）も、後始末をして終わる', async () => {
  const p = spawn(process.execPath, [CLI, 'mcp', '--http', '--port', '0', '--no-cache'], { cwd: dir, env: ENV as NodeJS.ProcessEnv, stdio: ['ignore', 'ignore', 'pipe'] });
  const end = new Promise<[number | null, string | null]>((r) => p.once('close', (code, signal) => r([code, signal])));
  await new Promise<void>((resolve) => {
    let buf = '';
    p.stderr!.on('data', (d: Buffer) => /MCP サーバー: http/.test((buf += d)) && resolve());
    void end.then(() => resolve());
  });
  p.kill('SIGHUP');
  assert.deepEqual(await end, [0, null]);
});

test('mcp --http を --server といっしょに使い、Ctrl+C で止めても、使った量を残す', async () => {
  const usage = join(dir, 'usage.jsonl');
  rmSync(usage, { force: true });
  const port = await new Promise<number>((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as AddressInfo).port;
      s.close(() => resolve(p));
    });
  });
  const app = file('mcp-app.cjs', `require('http').createServer((q, s) => { s.setHeader('Content-Type', 'text/html; charset=utf-8'); s.end('<title>アプリ</title><h1>アプリ</h1>'); }).listen(${port}, '127.0.0.1');`);
  const p = spawn(process.execPath, [CLI, 'mcp', '--http', '--port', '0', '--no-cache', '--base-url', `http://127.0.0.1:${port}`, '--server', `node ${JSON.stringify(app)}`], { cwd: dir, env: { ...ENV, MIKIWAME_USAGE: 'on', MIKIWAME_USAGE_FILE: usage } as NodeJS.ProcessEnv, stdio: ['ignore', 'ignore', 'pipe'] });
  const done = closed(p);
  try {
    const url = await new Promise<string>((resolve, reject) => {
      let buf = '';
      p.stderr!.on('data', (d: Buffer) => {
        buf += d;
        const m = buf.match(/http:\/\/127\.0\.0\.1:\d+\/mcp/);
        if (m) resolve(m[0]);
      });
      p.once('close', () => reject(new Error(buf)));
    });
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url)));
    await client.callTool({ name: 'open_page', arguments: { url: '/' } });
    await client.close();
  } finally {
    p.kill('SIGINT');
    await done;
  }
  const lines = readFileSync(usage, 'utf8').trim().split('\n');
  assert.equal(lines.length, 1, '2回は残さない');
  assert.deepEqual(JSON.parse(lines[0]).toolCalls, { open_page: 1 });
});

test('usage --days で期間を変えられ、ヘルプに、設定ファイルに書けるキーが載っている', async () => {
  const r = await cli('usage', '--days', '7');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /直近7日/);
  const { stdout } = await cli('--help');
  const line = stdout.split('\n').find((l) => l.includes('設定ファイルに書けるキー'))!;
  for (const key of ['baseUrl', 'minProbability', 'envAllow', 'server']) assert.ok(line.includes(key), line);
});

test('run のオプションの書き誤りでも、前の回の要約を残さず、--json の標準出力に理由を出す', async () => {
  const report = join(dir, 'stale-option');
  mkdirSync(report, { recursive: true });
  writeFileSync(join(report, 'summary.json'), JSON.stringify({ ok: true, failures: [] }));
  const r = await cli('run', '--json', '--report', report, '--unknown');
  assert.equal(r.code, 2);
  for (const out of [r.stdout, readFileSync(join(report, 'summary.json'), 'utf8')]) {
    assert.equal(JSON.parse(out).ok, false);
    assert.match(JSON.parse(out).error, /--unknown/);
  }
  plain(r.stderr);
});

test('対象の URL に書いたユーザー名とパスワード（Basic 認証）は、認証に使い、結果や端末には出さない。--server の応答も待てる', async () => {
  const seen = new Set<string>();
  const locked = createServer((req, res) => {
    seen.add(req.headers.authorization ?? 'なし');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.headers.authorization !== `Basic ${Buffer.from('user:dummy@pw77').toString('base64')}`) return void res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="t"' }).end('だめ');
    res.end('<!doctype html><title>中</title><link rel="icon" href="data:,"><h1>中の画面</h1><a href="/2">次</a>');
  });
  await new Promise<void>((r) => locked.listen(0, '127.0.0.1', r));
  const at = `127.0.0.1:${(locked.address() as AddressInfo).port}`;
  const url = `http://user:dummy%40pw77@${at}`;
  const f = file('locked.yaml', 'name: 中を見る\nsteps:\n  - 「中の画面」と表示されている\n  - 「次」をクリック\n  - 「ない」と表示されている\n');
  const report = join(dir, 'locked-report');
  try {
    const all = await Promise.all([
      cli('run', f, '--base-url', url, '--report', report, '--no-cache', '--server', 'exit 3', '--trace'),
      cli('outline', url),
      cli('outline', '/', '--base-url', url, '--after', `${f}:2`, '--no-cache'),
      cli('triage', url, '--report', join(dir, 'locked-triage')),
      cli('inspect', url, '「次」をクリック'),
    ]);
    assert.match(all[0].stdout, /✓ 1\. 「中の画面」/, all[0].stdout + all[0].stderr);
    for (const r of all.slice(1)) assert.match(r.stdout, /中の画面|2 画面を巡回|次/, r.stdout + r.stderr);
    const written = [readFileSync(join(report, 'summary.json')), readFileSync(join(report, 'results.json')), readFileSync(join(report, 'index.html')), readFileSync(join(dir, 'locked-triage', 'triage.json'))].join('');
    assert.doesNotMatch(all.map((r) => r.stdout + r.stderr).join('') + written, /dummy|pw77/);
    assert.match(written, new RegExp(`http://${at}`));
  } finally {
    locked.closeAllConnections();
    locked.close();
  }
});

test('run を始めたら、前の回の結果とレポートを片付ける（途中で止めたときに、前の回の成功が残らないように）', async () => {
  const report = join(dir, 'half');
  mkdirSync(report, { recursive: true });
  for (const f of ['results.json', 'index.html']) writeFileSync(join(report, f), '前の回');
  // サーバーが起動しないので、結果は出ない
  const r = await cli('run', file('ok.yaml', OK), '--base-url', 'http://127.0.0.1:9', '--server', 'exit 3', '--report', report);
  assert.equal(r.code, 2);
  assert.deepEqual(['summary.json', 'results.json', 'index.html'].map((f) => existsSync(join(report, f))), [true, false, false]);
});

test('設定ファイルの Cookie は、設定の対象と違うサイトには付けない（--cookie で渡したものは付ける）', async () => {
  const seen: string[] = [];
  const site = createServer((req, res) => {
    if (req.url === '/') seen.push(req.headers.cookie ?? '');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<title>入口</title><main><h1>入口</h1><p>本文</p><button>押す</button></main>');
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  const { port } = site.address() as AddressInfo;
  const other = `http://localhost:${port}/`;
  const own = `http://127.0.0.1:${port}/`;
  const cfg = file('cookie.config.yaml', `baseUrl: ${own}\ncookies: { session: himitsu-token }\n`);
  const none = file('cookie-only.config.yaml', 'cookies: { session: himitsu-token }\n');
  try {
    const cookiesAt = async (config: string, ...args: string[]) => {
      seen.length = 0;
      const r = await cli(...args, '--config', config);
      assert.ok(seen.length, `${args.join(' ')}\n${r.stdout}${r.stderr}`);
      return { cookie: [...new Set(seen)].join('|'), stderr: r.stderr };
    };
    const triage = await cookiesAt(cfg, 'triage', other, '--max-pages', '1');
    const inspect = await cookiesAt(cfg, 'inspect', other, '「押す」をクリック');
    const outline = await cookiesAt(cfg, 'outline', other);
    const same = await cookiesAt(cfg, 'outline', own);
    const given = await cookiesAt(cfg, 'outline', other, '--cookie', 'lang=ja');
    const unknown = await cookiesAt(none, 'outline', own);
    for (const r of [triage, inspect, outline, unknown]) {
      assert.equal(r.cookie, '');
      assert.match(r.stderr, /設定ファイルの cookies（session）は、付けない/);
      assert.doesNotMatch(r.stderr, /himitsu-token/);
    }
    assert.equal(same.cookie, 'session=himitsu-token');
    assert.doesNotMatch(same.stderr, /付けない/);
    assert.equal(given.cookie, 'lang=ja');
    // URL の書き方や、シナリオの url（変数で書いたものも）が違っても、同じ
    const upper = await cookiesAt(cfg, 'outline', other.replace('http://localhost', 'HTTP://LOCALHOST'));
    const slashes = await cookiesAt(cfg, 'outline', other.replace('http:', ''));
    for (const r of [upper, slashes]) {
      assert.equal(r.cookie, '');
      assert.match(r.stderr, /設定ファイルの cookies（session）は、付けない/);
    }
    const start = (url: string) => file('start.yaml', `name: 進める\nurl: "${url}"\nvars: { host: "127.0.0.1:${port}" }\ncookies: { lang: ja }\nsteps:\n  - 「入口」と表示されている\n`);
    assert.equal((await cookiesAt(cfg, 'outline', '--after', start(other), '--model', 'lexical')).cookie, '');
    assert.equal((await cookiesAt(cfg, 'outline', '--after', start('http://{{host}}/'), '--model', 'lexical')).cookie, 'session=himitsu-token; lang=ja');
  } finally {
    site.closeAllConnections();
    await new Promise<void>((r) => site.close(() => r()));
  }
});

test('準備のシナリオの最初の画面を開けなくても、url に入れた環境変数の値を、エラーの文に出さない', async () => {
  const yaml = file('env-start.yaml', 'name: 開けない\nurl: "http://127.0.0.1:9/x?k={{env.MIKIWAME_T_KEY}}"\nsteps:\n  - 「入口」と表示されている\n');
  const scheme = file('env-scheme.yaml', 'name: 開かない\nurl: "ftp://h/{{env.MIKIWAME_T_KEY}}"\nsteps:\n  - 「入口」と表示されている\n');
  process.env.MIKIWAME_T_KEY = 'himitsu-kotoba-42';
  try {
    for (const args of [['outline', '--after', yaml], ['outline', '--after', scheme], ['triage', '--setup', yaml]]) {
      const r = await cli(...args, '--base-url', 'http://127.0.0.1:9', '--model', 'lexical');
      assert.notEqual(r.code, 0);
      assert.doesNotMatch(r.stdout + r.stderr, /himitsu-kotoba-42/, args.join(' '));
      assert.match(r.stdout + r.stderr, /\{\{env\.MIKIWAME_T_KEY\}\}/);
    }
  } finally {
    delete process.env.MIKIWAME_T_KEY;
  }
});
