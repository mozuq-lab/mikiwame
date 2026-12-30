// 使う人が直せる誤りを、内部のエラーのままにしない。エラーの文に、パスワードを出さない
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { plainError } from '../src/action-error.ts';
import { httpUrl, parseConfig, splitLogin } from '../src/config.ts';
import { runCli } from './helpers/cli.ts';
import { projectTmp } from './project-tmp.ts';

test('ブラウザのよくあるエラーを、何をすればよいか分かる文にする', () => {
  assert.equal(plainError(new Error('page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3999/a\nCall log:\n  - x')), 'http://localhost:3999/a を開けない: つながらない（サーバーが動いているかと、URL・ポートを確かめる）');
  assert.match(plainError(new Error('page.goto: net::ERR_NAME_NOT_RESOLVED at http://nai.example/')), /^http:\/\/nai\.example\/ を開けない: その名前のサイトが見つからない/);
  assert.match(plainError(new Error('page.goto: net::ERR_CERT_AUTHORITY_INVALID at https://x/')), /証明書/);
  assert.match(plainError(new Error('page.goto: net::ERR_HTTP2_PROTOCOL_ERROR at https://x/')), /https:\/\/x\/ を開けない: ERR_HTTP2_PROTOCOL_ERROR/);
  assert.match(plainError(new Error('locator.click: Target page, context or browser has been closed')), /画面が閉じた/);
  assert.match(plainError(new Error("browserType.launch: Executable doesn't exist at /x/chrome\n╔═══╗")), /npx playwright install chromium/);
  assert.equal(plainError(new Error('ふつうの文\n2行目')), 'ふつうの文');
});

test('% の入ったパスワードをそのまま書いた URL でも読む。URL の誤りの文に、パスワードを出さない', () => {
  assert.deepEqual(splitLogin('http://user:100%pw@localhost:3000/a').login, { username: 'user', password: '100%pw', origin: 'http://localhost:3000' });
  assert.deepEqual(splitLogin('http://us%40er:p%25w@localhost/').login, { username: 'us@er', password: 'p%w', origin: 'http://localhost' });
  assert.throws(() => httpUrl('--base-url', 'htps://user:himitsu@example.com/'), (e: Error) => !e.message.includes('himitsu') && /htps:\/\/…@example\.com/.test(e.message));
  assert.throws(() => httpUrl('--base-url', 'user:himitsu@example.com'), (e: Error) => !e.message.includes('himitsu'));
});

test('BOM の付いた JSON の設定ファイルも読む', () => {
  assert.deepEqual(parseConfig('\uFEFF{"workers":2}', 'mikiwame.config.json'), { workers: 2 });
});

test('対象のサイトが動いていなければ、run はそう知らせる。cookies の {{env.NAME}} は値に置き換え、なければ止める', async () => {
  const dir = projectTmp('down-');
  writeFileSync(join(dir, 'a.yaml'), 'steps:\n  - 「入口」と表示されている\n');
  const args = ['run', 'a.yaml', '--no-cache', '--model', 'lexical', '--base-url', 'http://127.0.0.1:9'];
  const down = await runCli(dir, args, { MIKIWAME_USAGE: 'off' });
  assert.equal(down.code, 1);
  assert.match(down.stdout, /を開けない/);
  assert.doesNotMatch(down.stdout, /page\.goto/);
  writeFileSync(join(dir, 'mikiwame.config.yaml'), 'cookies: { sid: "{{env.MIKIWAME_NO_COOKIE}}" }\n');
  const unset = await runCli(dir, args, { MIKIWAME_USAGE: 'off' });
  assert.equal(unset.code, 2);
  assert.match(unset.stderr, /環境変数 MIKIWAME_NO_COOKIE が設定されていません/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'reports/latest/summary.json'), 'utf8')).ok, false);
});
