// セッションで通った手順を、シナリオとログインの状態に残し、あとで流し直す

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LexicalDecider } from '../src/decider.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { runScenarios } from '../src/runner.ts';
import { BrowserSession } from '../src/session.ts';
import { withDemo } from './helpers/demo.ts';
import { tinySite } from './helpers/tiny-site.ts';

const demo = withDemo('mikiwame-session-');

const session = (cacheFile?: string) =>
  new BrowserSession({ baseUrl: demo.server.url, decider: new LexicalDecider(), agent: { minProbability: 0 }, cookies: { consent: 'all' }, cacheFile });

test('通った手順だけをシナリオに保存し、保存したシナリオは要素の特定にモデルを使わずに通る', async () => {
  const cacheFile = join(demo.dir, 'locators.json');
  const s = session(cacheFile);
  const file = join(demo.dir, 'signup.yaml');
  try {
    await s.open('/signup');
    await s.act(['お名前に「佐藤 花子」と入力', 'メールアドレスに「{{random.email}}」と入力', 'パスワード（8文字以上）に「password1」と入力', 'パスワード（確認用）に「password2」と入力', '利用規約に同意するにチェックを入れる', '登録するをクリック', '「会員登録が完了しました」と表示されている']);
    // 入力エラーを見て、直してから登録し直す
    const fixed = await s.act(['パスワード（8文字以上）に「password1」と入力', 'パスワード（確認用）に「password1」と入力', '利用規約に同意するにチェックを入れる', '登録するをクリック', '「会員登録が完了しました」と表示されている']);
    assert.ok(fixed.steps.every((x) => x.status === 'passed'), fixed.text);
    const saved = s.save('会員登録する', file);
    assert.equal(saved.steps, 11, '失敗した検証は保存しない');
  } finally {
    await s.close();
  }
  const yaml = readFileSync(file, 'utf8');
  assert.match(yaml, /\{\{random\.email\}\}/, '乱数は値ではなく書き方のまま保存する');
  assert.doesNotMatch(yaml, /「会員登録が完了しました」と表示されている[\s\S]*「会員登録が完了しました」と表示されている/);
  // Cookie の値はシナリオに書かず、名前だけを残す（流し直すときは --cookie で渡す）
  assert.match(yaml, /^# 流し直すときに --cookie で渡す Cookie: consent$/m);
  assert.doesNotMatch(yaml, /^cookies:/m);

  // 保存したシナリオを、別のメールアドレスで流し直す（Cookie は --cookie と同じく、実行の指定で渡す）
  const scenarios = parseScenarioDocs(yaml, file);
  const run = await runScenarios(scenarios, {
    baseUrl: demo.server.url, decider: new LexicalDecider(), workers: 1, headed: false, agent: { minProbability: 0 },
    cookies: { consent: 'all' }, cacheFile, reportDir: join(demo.dir, 'report'), screenshots: false, trace: false,
  });
  assert.equal(run.scenarios[0].status, 'passed', run.scenarios[0].error);
  // モデルで決めた手順は、表記どおりの書き方にして保存するので、キャッシュか表記の一致で決まる
  assert.equal(run.stats.cacheHits + run.stats.labelHits, run.stats.targetedSteps, '要素を操作する手順はすべてキャッシュか表記の一致で特定する');
  assert.equal(run.stats.modelCalls, 0);
});

test('待つ手順は、待っているあいだに画面が切り替わっても待ち続け、結果の行に待った時間を出し、保存したシナリオでも同じように待つ', async () => {
  const site = await tinySite();
  const s = new BrowserSession({ baseUrl: site.url, decider: new LexicalDecider(), agent: { minProbability: 0, expectTimeout: 100 } });
  const file = join(demo.dir, 'wait.yaml');
  try {
    await s.open('/later');
    const r = await s.act(['「完了 の画面」と表示されるまで20秒待つ', '「完了 の画面」と表示されている']);
    assert.deepEqual(r.steps.map((x) => x.status), ['passed', 'passed'], r.text);
    assert.match(r.text, /^✓ 1\. 「完了 の画面」と表示されるまで20秒待つ（\d+(\.\d)?秒待った）$/m);
    assert.ok((r.steps[0].waitedMs ?? 0) >= 200, `${r.steps[0].waitedMs}`);
    assert.match(r.text, /^✓ 2\. 「完了 の画面」と表示されている$/m, '待つ手順でなければ、時間は出さない');
    s.save('切り替わるのを待つ', file);
    const run = await runScenarios(parseScenarioDocs(readFileSync(file, 'utf8'), file), {
      baseUrl: site.url, decider: new LexicalDecider(), workers: 1, headed: false, agent: { minProbability: 0, expectTimeout: 100 },
      cookies: {}, reportDir: join(demo.dir, 'report-wait'), screenshots: false, trace: false,
    });
    assert.equal(run.scenarios[0].status, 'passed', run.scenarios[0].error);
  } finally {
    await s.close();
    await site.close();
  }
});

test('ログインした状態をファイルに残し、次のセッションでは読み込んで、ログインの手順なしに始める', async () => {
  const state = join(demo.dir, 'login.state.json');
  const s = session();
  try {
    await s.open('/login');
    const r = await s.act(['メールアドレスに「taro@example.com」と入力', 'パスワードに「password123」と入力', '「ログイン」ボタンを押す']);
    assert.ok(r.steps.every((x) => x.status === 'passed'), r.text);
    assert.match(await s.saveState(state), /ログインの状態を保存しました/);
  } finally {
    await s.close();
  }
  assert.ok(JSON.parse(readFileSync(state, 'utf8')).cookies.length > 0);
  const t = new BrowserSession({ baseUrl: demo.server.url, decider: new LexicalDecider(), agent: { minProbability: 0 }, cookies: { consent: 'all' } });
  try {
    const screen = await t.open('/mypage', true, state);
    assert.match(screen, /ログアウト/, screen);
    const plain = await t.open('/mypage', true);
    assert.doesNotMatch(plain, /ログアウト/, '指定しなければ、ログインしていない状態で始める');
  } finally {
    await t.close();
  }
});

test('保存したシナリオを、MCP の道具から流し直し、短い結果だけを返す', async () => {
  const cacheFile = join(demo.dir, 'rerun-locators.json');
  const file = join(demo.dir, 'rerun.yaml');
  const s = session(cacheFile);
  try {
    await s.open('/login');
    await s.act(['メールアドレスに「taro@example.com」と入力', 'パスワードに「password123」と入力', 'ログインするボタンを押す', '「マイページ」と表示されている']);
    s.save('ログインする', file);
    const ok = await s.runScenario(file);
    assert.match(ok, /^✓ ログインする（.*rerun\.yaml）: 4手順すべて通過（[\d.]+秒、モデル呼び出し0回、キャッシュで特定\d）$/m);
    // 画面が変わって通らないシナリオは、失敗した手順と、その画面の書き方の例を返す
    writeFileSync(file, readFileSync(file, 'utf8').replace('「マイページ」と表示されている', '「存在しない表示」と表示されている'));
    const ng = await s.runScenario(file);
    assert.match(ng, /^✗ ログインする（.*rerun\.yaml）: 4\. 「存在しない表示」と表示されている で失敗（text-missing）/m);
    assert.match(ng, /^   失敗した画面: /m);
  } finally {
    await s.close();
  }
});

test('シナリオの保存で、流し直しがキャッシュに書いた項目を消さない。設定ファイルの名前では保存しない', async () => {
  const cacheFile = join(demo.dir, 'shared-locators.json');
  const s = session(cacheFile);
  const other = join(demo.dir, 'other.yaml');
  writeFileSync(other, 'name: ほか\nurl: /signup\nsteps:\n  - お名前に「佐藤」と入力\n');
  const keys = () => Object.keys(JSON.parse(readFileSync(cacheFile, 'utf8'))).join('\n');
  try {
    await s.open('/login');
    await s.act(['メールアドレスに「taro@example.com」と入力']);
    assert.match(await s.runScenario(other), /^✓/);
    assert.match(keys(), /お名前/);
    assert.throws(() => s.save('t', join(demo.dir, 'mikiwame.config.yaml')), /設定ファイルの名前/);
    s.save('t', join(demo.dir, 'mine.yaml'));
    assert.match(keys(), /メールアドレス/);
    assert.match(keys(), /お名前/);
  } finally {
    await s.close();
  }
});
