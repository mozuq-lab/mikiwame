// コマンドラインの配線（lint・outline・run --json）。モデルの代わりに lexical を使うので Ollama は不要

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createNetServer } from 'node:net';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from './helpers/cli.ts';
import { fakeOllama } from './helpers/fake-ollama.ts';
import { tinySite } from './helpers/tiny-site.ts';

let dir: string;
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'mikiwame-cli-'));
});
after(() => rmSync(dir, { recursive: true, force: true }));

const cli = (args: string[], env: Record<string, string> = {}) => runCli(dir, args, env);

function yaml(name: string, body: string): string {
  const f = join(dir, name);
  writeFileSync(f, body);
  return f;
}

const LOGIN = `name: ログインする
url: /
cookies: { consent: all }
steps:
  - ヘッダーのログインをクリック
  - メールアドレスに「taro@example.com」と入力
  - パスワードに「password123」と入力
  - ログインボタンを押す
  - 「存在しない文字列XYZ」と表示されている
`;

test('lint --json は手順の解釈と指摘を JSON で返し、エラーがあれば終了コード1', async () => {
  const f = yaml('lint.yaml', 'name: t\nsteps:\n  - パスワードに「{{password}}」と入力\n  - 性別を女性にする\n');
  const r = await cli(['lint', f, '--json']);
  assert.equal(r.code, 1, r.stderr);
  const out = JSON.parse(r.stdout);
  const issues = out[0].steps.flatMap((s: { issues: { code: string }[] }) => s.issues.map((i) => i.code));
  assert.deepEqual(issues.sort(), ['undefined-var', 'value-without-quotes']);
});

test('outline --json は開いた画面の要素の一覧を返す', async () => {
  const r = await cli(['outline', '/', '--demo', '--json']);
  assert.equal(r.code, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.equal(o.modal?.title, 'Cookieの利用について');
  assert.ok(o.items.some((i: { name: string; example?: string }) => i.example === '「すべて同意する」をクリック'));
  // ヘッダーとフッターにある同じ名前のリンクは、区画の名前で見分ける
  const contact = o.items.filter((i: { name: string }) => i.name === 'お問い合わせ').map((i: { example: string }) => i.example);
  assert.deepEqual(contact.sort(), ['フッターの「お問い合わせ」をクリック', 'ヘッダーの「お問い合わせ」をクリック']);
});

test('outline --after は、シナリオを途中まで進めた画面の一覧を返す', async () => {
  const f = yaml('login.yaml', LOGIN);
  const r = await cli(['outline', '--demo', '--model', 'lexical', '--min-probability', '0', '--no-cache', '--after', `${f}:4`, '--json']);
  assert.equal(r.code, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.match(o.url, /\/mypage/);
  assert.equal(o.steps.length, 4);
  assert.ok(o.items.some((i: { name: string }) => i.name === 'ログアウト'), JSON.stringify(o.items.map((i: { name: string }) => i.name)));
});

test('テストの CLI の呼び出しは、指定しない限り、埋め込みを使わない（npm test が本物の Ollama に届かない）', async () => {
  const o = await fakeOllama();
  try {
    const r = await cli(['run', yaml('isolated.yaml', LOGIN), '--demo', '--model', 'lexical', '--min-probability', '0', '--no-cache', '--report', join(dir, 'isolated'), '--json'], { MIKIWAME_OLLAMA_URL: o.url });
    assert.equal(JSON.parse(r.stdout).failures[0].step.number, 5, r.stderr);
    assert.deepEqual(o.calls, []);
  } finally {
    o.close();
  }
});

test('run --json は、標準出力に要約の JSON だけを出す', async () => {
  const f = yaml('run.yaml', LOGIN);
  const r = await cli(['run', f, '--demo', '--model', 'lexical', '--min-probability', '0', '--no-cache', '--report', join(dir, 'report'), '--json']);
  assert.equal(r.code, 1);
  const s = JSON.parse(r.stdout);
  assert.equal(s.ok, false);
  assert.equal(s.failures[0].step.number, 5);
  assert.equal(s.failures[0].step.failure, 'text-missing');
});

test('run --strict は、ページの異常で失敗にする。付けなければ通り、要約の弱い合格に入る', async () => {
  const site = await tinySite();
  try {
    const f = yaml('strict.yaml', 'name: 500が起きても進む\nurl: /\nsteps:\n  - 「500を起こす」をクリック\n');
    const base = ['run', f, '--base-url', site.url, '--model', 'lexical', '--min-probability', '0', '--no-cache', '--json', '--report'];
    const loose = await cli([...base, join(dir, 'loose')]);
    assert.equal(loose.code, 0, loose.stderr);
    assert.equal(JSON.parse(loose.stdout).stats.incidents, 1);
    assert.equal(JSON.parse(loose.stdout).weakPasses.length, 1);
    assert.match(loose.stderr, /^ {8}⚠ HTTP 500: GET \/api\/fail$/m);
    const strict = await cli([...base, join(dir, 'strict'), '--strict']);
    assert.equal(strict.code, 1);
    assert.equal(JSON.parse(strict.stdout).failures[0].step.failure, 'page-error');
    // 設定ファイルの strict: true でも同じ
    const cfg = yaml('strict.config.yaml', 'strict: true\n');
    const byConfig = await cli([...base, join(dir, 'by-config'), '--config', cfg]);
    assert.equal(byConfig.code, 1);
    assert.equal(JSON.parse(byConfig.stdout).failures[0].step.failure, 'page-error');
  } finally {
    await site.close();
  }
});

test('run は、通ったシナリオのブラウザの状態を残し、次の run で読み込んで、ログインの手順なしに始める', async () => {
  // デモサイトのログインは、サイトを立てた間だけ有効なので、同じサイトに向けて流す
  const { startDemoServer } = await import('../demo-app/server.ts');
  const server = await startDemoServer(0);
  try {
  const state = join(dir, 'state', 'login.json');
  const login = yaml('login-state.yaml', 'name: ログインする\nurl: /login\ncookies: { consent: all }\nsteps:\n  - メールアドレスに「taro@example.com」と入力\n  - パスワードに「password123」と入力\n  - 「ログイン」ボタンを押す\n');
  const a = await cli(['run', login, '--base-url', server.url, '--model', 'lexical', '--min-probability', '0', '--no-cache', '--json', '--save-storage-state', state, '--report', join(dir, 'state-a')]);
  assert.equal(JSON.parse(a.stdout).ok, true, a.stdout + a.stderr);
  assert.ok(existsSync(state));
  const mypage = yaml('mypage.yaml', 'name: マイページ\nurl: /mypage\ncookies: { consent: all }\nsteps:\n  - 「ログアウト」と表示されている\n');
  const b = await cli(['run', mypage, '--base-url', server.url, '--model', 'lexical', '--no-cache', '--json', '--storage-state', state, '--viewport', '390x844', '--report', join(dir, 'state-b')]);
  assert.equal(JSON.parse(b.stdout).ok, true, b.stdout + b.stderr);
  const c = await cli(['run', mypage, '--base-url', server.url, '--model', 'lexical', '--no-cache', '--json', '--report', join(dir, 'state-c')]);
  assert.equal(JSON.parse(c.stdout).ok, false, '状態を読み込まなければ、ログインしていない');
  const bad = await cli(['run', mypage, '--base-url', server.url, '--model', 'lexical', '--viewport', 'wide']);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /--viewport は「幅x高さ」/);
  } finally {
    await server.close();
  }
});

test('mcp で --cookie を使うときは、--base-url がなければ始めない（Cookie を、Claude が開いた先のサイトに付けない）', async () => {
  const bad = await cli(['mcp', '--model', 'lexical', '--cookie', 'sid=dummy']);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /--cookie を使うときは、--base-url（または設定の baseUrl）も指定する/);
});

test('--server で起動したサーバーに対して流し、終わったら止める', async () => {
  const port = await new Promise<number>((resolve) => {
    const s = createNetServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
  const url = `http://127.0.0.1:${port}`;
  const app = join(dir, 'app.cjs');
  writeFileSync(app, `setTimeout(() => require('http').createServer((q, s) => { s.setHeader('Content-Type', 'text/html; charset=utf-8'); s.end('<!doctype html><title>起動した</title><h1>起動したアプリ</h1>'); }).listen(${port}, '127.0.0.1'), 300);`);
  const f = yaml('server.yaml', 'name: 起動して見る\nurl: /\nsteps:\n  - 「起動したアプリ」と表示されている\n');
  const r = await cli(['run', f, '--model', 'lexical', '--base-url', url, '--server', `node ${app}`, '--no-cache']);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /サーバーを起動しました: node .*app\.cjs/);
  assert.equal(await fetch(url).then(() => true, () => false), false, '終わったら止めている');
});
