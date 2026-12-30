// コマンドラインのオプション・設定ファイル・環境変数を合わせた指定（プロセスを起こさずに試す。終わり方は cli-errors.test.ts）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { UsageError } from '../src/config.ts';
import { DEFAULT_GROUND } from '../src/ground.ts';
import { HELP, OPTION_NAMES, loadConfig, parseCommandLine, readOptions } from '../src/options.ts';
import { projectTmp } from './project-tmp.ts';

const dir = projectTmp('options-');
const config = (body: string, name = 'mikiwame.config.yaml') => {
  writeFileSync(join(dir, name), body);
  return loadConfig(join(dir, name));
};
const read = (args: string[], body = '', env: Record<string, string> = {}) => readOptions(parseCommandLine(args).values, config(body || '{}'), env);
/** 使い方の誤りとして止まり、理由の文が message に合う */
const refuses = (fn: () => unknown, message: RegExp) => assert.throws(fn, (e: Error) => e instanceof UsageError && message.test(e.message));

test('数の指定が、数でないか範囲の外なら、使い方の誤りにする', () => {
  for (const [args, message] of [
    [['--min-probability', '50%'], /--min-probability は、0から1までの数で指定してください: 50%/],
    [['--min-probability', '50'], /--min-probability は、0から1までの数で指定してください: 50/],
    [['--min-margin', 'x'], /--min-margin は、0から1までの数/],
    [['--workers', 'abc'], /--workers は、1以上の整数で指定してください: abc/],
    [['--workers', '0'], /--workers は、1以上の整数/],
    [['--workers', ''], /--workers は、1以上の整数/],
    [['--top-k', '30'], /--top-k は、1から25までの整数/],
    [['--show-ms', '1.5s'], /--show-ms は、0以上の数/],
    [['--max-pages', 'all'], /--max-pages は、1以上の整数/],
    [['--days', '7d'], /--days は、0より大きい数で指定してください: 7d/],
    [['--port', '99999'], /--port は、0から65535までの整数/],
    [['--port', 'http'], /--port は、0から65535までの整数/],
    [['--viewport', '390'], /--viewport は「幅x高さ」（例: 390x844）で指定してください/],
  ] as [string[], RegExp][]) refuses(() => read(args), message);
});

test('知らないオプション、値のないオプション、形の違う値は、使い方の誤りにする', () => {
  for (const [args, message] of [
    [['--worker', '4'], /--worker.*\n使えるオプションは mikiwame --help/s],
    [['--model'], /--model/],
    [['--cookie', 'consent'], /--cookie は 名前=値 の形で指定してください/],
    [['--allow-origin', 'example.com'], /--allow-origin は、http\(s\) の URL で指定してください: example\.com/],
    [['--mask', '('], /--mask の正規表現が読めません: \(/],
    [['--env-allow', 'NOT A NAME'], /--env-allow は、環境変数の名前（英数字と _）で指定してください: NOT A NAME/],
  ] as [string[], RegExp][]) refuses(() => read(args), message);
});

test('設定ファイルの誤りは、ファイルとキーの名前を挙げて、使い方の誤りにする', () => {
  for (const [body, message] of [
    ['workers: four\n', /workers は、1以上の整数で指定してください: four/],
    ['minProbability: 80\n', /minProbability は、0から1までの数で指定してください: 80/],
    ['minProbabilty: 0.8\n', /設定ファイルに知らないキーがあります: minProbabilty/],
    ['min-probability: 0.8\n', /min-probability.*minProbability と書く/],
    ['trace: true\n', /trace は、設定ファイルには書けません（コマンドラインで --trace を付ける）/],
    ['noCache: true\n', /noCache は、設定ファイルには書けません（コマンドラインで --no-cache を付ける）/],
    ['block: ads\n', /block は、リスト（\[…\]）で書いてください: "ads"/],
    ['scenarios: scenarios\n', /scenarios は、リスト/],
    ['strict: "false"\n', /strict は、true か false で書いてください: "false"/],
    ['cookies: [a]\n', /cookies は、名前と値の組/],
    ['server: { cmd: npm }\n', /server は、コマンドの文か/],
    ['- a\n', /設定ファイルは「キー: 値」の形で書いてください/],
    ['workers: [\n', /設定ファイルを読めません/],
  ] as [string, RegExp][]) refuses(() => read([], body), new RegExp(`(?=[^]*mikiwame\\.config\\.yaml)[^]*${message.source}`));
  refuses(() => config('{ "workers": 2, }', 'bad.config.json'), /設定ファイルを読めません/);
  refuses(() => loadConfig('nai.yaml'), /設定ファイルが見つかりません: nai\.yaml/);
});

test('コマンドライン、環境変数、設定ファイル、既定の順に選ぶ。リストと Cookie は合わせる', () => {
  const body = 'baseUrl: http://config\nworkers: 2\ntopK: 10\nreport: out\nserver: { command: npm run dev, timeout: 5 }\ncookies: { pin: 0042, a: x }\nblock: [ads]\nviewport: { width: 800, height: 600 }\nenvAllow: [FOO]\n';
  const o = read(['--workers', '3', '--cookie', 'a=y=z', '--block', 'track', '--env-allow', 'FOO', '--env-allow', 'BAR'], body);
  assert.deepEqual([o.baseUrl, o.workers, o.topK, o.report, o.server, o.serverTimeoutMs], ['http://config', 3, 10, 'out', 'npm run dev', 5000]);
  assert.deepEqual([o.cookies, o.block, o.viewport, o.envAllow], [{ pin: '0042', a: 'y=z' }, ['ads', 'track'], { width: 800, height: 600 }, ['FOO', 'BAR']]);
  assert.match(o.baseUrlFrom, /^設定ファイル（.*mikiwame\.config\.yaml）の baseUrl$/);
  const env = read([], body, { MIKIWAME_BASE_URL: 'http://env' });
  assert.deepEqual([env.baseUrl, env.baseUrlFrom], ['http://env', '環境変数 MIKIWAME_BASE_URL']);
  const cli = read(['--base-url', 'http://cli'], body, { MIKIWAME_BASE_URL: 'http://env' });
  // モデルと埋め込みの指定も、同じ順
  const models = 'model: m-config\nembed: e-config\n';
  const given = { MIKIWAME_MODEL: 'm-env', MIKIWAME_EMBED: 'e-env' };
  const pick = (o: { model: string; embed: string }) => [o.model, o.embed];
  assert.deepEqual(pick(read(['--model', 'm-cli', '--embed', 'e-cli'], models, given)), ['m-cli', 'e-cli']);
  assert.deepEqual(pick(read([], models, given)), ['m-env', 'e-env']);
  assert.deepEqual(pick(read([], models)), ['m-config', 'e-config']);
  assert.deepEqual([cli.baseUrl, cli.baseUrlFrom], ['http://cli', '--base-url']);
  const none = read([]);
  assert.deepEqual([none.baseUrl, none.workers, none.topK, none.report, none.minProbability, none.scenarios], [undefined, 4, DEFAULT_GROUND.topK, 'reports/latest', 0.5, ['scenarios']]);
  assert.equal(read(['--show'], body).workers, 1, '見せるモードは1つずつ');
});

test('ヘルプに、使えるオプションが全部載っている', () => {
  // --help だけは、ヘルプを出すオプションなので載せていない
  assert.deepEqual(OPTION_NAMES.filter((n) => n !== 'help' && !new RegExp(`--${n}(?![a-z-])`).test(HELP)), []);
});

test('ヘルプに、設定ファイルに書けるキーと、伏せる・移ってよい・使える環境変数のオプションが載っている', () => {
  const keys = HELP.split('\n').find((l) => l.includes('設定ファイルに書けるキー'))!;
  for (const key of ['baseUrl', 'minProbability', 'envAllow', 'server']) assert.ok(keys.includes(key), keys);
  for (const o of ['--allow-origin <URL>', '--mask <正規表現>', '--env-allow <名前>']) assert.ok(HELP.includes(o), o);
  assert.match(HELP.split('\n').find((l) => l.startsWith('mcp のオプション'))!, /--show-ms/);
});

test('読めない正規表現の --block と、名前のない --model は、始める前に止める。Cookie の誤りは、値を出さない', () => {
  refuses(() => read(['--block', '[']), /--block の正規表現が読めません: \[/);
  refuses(() => read([], "block: ['(ads']\n"), /正規表現が読めません: \(ads/);
  assert.deepEqual(read(['--block', 'ads?']).block, ['ads?']);
  for (const m of ['', ' ', '>', 'd3:2b>']) refuses(() => read(['--model', m]), /--model は、モデルの名前で指定してください/);
  refuses(() => read(['--cookie', 'dummy-secret-value']), /--cookie は 名前=値 の形で指定してください/);
  assert.throws(() => read(['--cookie', 'dummy-secret-value']), (e: Error) => !e.message.includes('dummy'));
});

test('設定ファイルにフォルダや読めないファイルを渡したら、使い方の誤りにする', () => {
  refuses(() => loadConfig(dir), /設定ファイルを読めません.*(EISDIR|フォルダ)/);
});
