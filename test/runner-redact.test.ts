// 環境変数で渡した秘密の値を、結果・レポート・書き出したテストのどこにも残さない

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LexicalDecider } from '../src/decider.ts';
import type { DecisionRequest, DecisionResult } from '../src/decider.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { runScenarios } from '../src/runner.ts';
import { exportRun, scenarioCode } from '../src/export.ts';
import { buildSummary } from '../src/summary.ts';
import { withDemo } from './helpers/demo.ts';
import { tinySite } from './helpers/tiny-site.ts';
import { projectTmp } from './project-tmp.ts';

/** 要素選択は字句一致、画面判定は決め打ちで答える偽の意思決定モデル */
class FakeDecider extends LexicalDecider {
  override readonly name = 'fake';
  override async decide(req: DecisionRequest): Promise<DecisionResult> {
    const res = await super.decide(req);
    for (const [k, q] of Object.entries(req.questions)) {
      if (q.type === 'noul') res.answers[k] = { type: 'noul', noul: q.instructions.includes('存在しない状態') ? 0.05 : 0.95 };
    }
    return { ...res, ms: 1 };
  }
}

const demo = withDemo('mikiwame-runner-');

test('環境変数で渡した値は、結果にも書き出したテストにも残さない', async () => {
  process.env.MIKIWAME_TEST_PASSWORD = 'password123';
  const run = await runScenarios(parseScenarioDocs(`
name: パスワードを環境変数で渡す
url: /login
cookies: { consent: all }
steps:
  - メールアドレスに「taro@example.com」と入力
  - パスワードに「{{env.MIKIWAME_TEST_PASSWORD}}」と入力
  - ログインボタンを押す
  - URLが「/mypage」を含む
`, 'inline.yaml'), { baseUrl: demo.server.url, decider: new FakeDecider(), workers: 1, headed: false, cookies: {}, reportDir: demo.dir, screenshots: false, trace: false, agent: { minProbability: 0 } });
  const r = run.scenarios[0];
  assert.equal(r.status, 'passed', r.error);
  assert.ok(!JSON.stringify(run).includes('password123'));
  const code = scenarioCode(r);
  assert.match(code, /env\('MIKIWAME_TEST_PASSWORD'\)/);
  assert.ok(!code.includes('password123'));
});

test('環境変数の値が画面の URL に入っても、手順の記録と失敗した画面の URL には残さない（% の形に書き換わっていても）', async () => {
  process.env.MIKIWAME_TEST_WORD = 'himitsu word@77';
  const opts = { baseUrl: demo.server.url, decider: new FakeDecider(), workers: 1, headed: false, cookies: {}, reportDir: demo.dir, screenshots: false, trace: false, agent: { minProbability: 0 } };
  try {
    // 手順で開く（URL の中では、空白が %20 になる）。失敗した画面の URL にも入る
    const opened = await runScenarios(parseScenarioDocs(`
name: 環境変数の値を URL に入れて開く
url: /
cookies: { consent: all }
steps:
  - /products?q={{env.MIKIWAME_TEST_WORD}} を開く
  - 「ないもの」と表示されている
`, 'inline.yaml'), opts);
    const [sc] = opened.scenarios;
    assert.equal(sc.status, 'failed');
    assert.equal(sc.steps[0].url, `${demo.server.url}/products?q={{env.MIKIWAME_TEST_WORD}}`);
    assert.equal(sc.failedScreen?.url, `${demo.server.url}/products?q={{env.MIKIWAME_TEST_WORD}}`);
    for (const text of [JSON.stringify(opened), JSON.stringify(buildSummary(opened))]) assert.doesNotMatch(text, /himitsu|word@77/);

    // 入力して送信する（フォームの送信では、空白が +、@ が %40 になる）
    const sent = await runScenarios(parseScenarioDocs(`
name: 環境変数の値で検索する
url: /
cookies: { consent: all }
steps:
  - サイト内検索に「{{env.MIKIWAME_TEST_WORD}}」と入力
  - 検索ボタンを押す
`, 'inline.yaml'), opts);
    assert.equal(sent.scenarios[0].status, 'passed', sent.scenarios[0].error);
    assert.equal(sent.scenarios[0].steps[1].url, `${demo.server.url}/products?q={{env.MIKIWAME_TEST_WORD}}`);
  } finally {
    delete process.env.MIKIWAME_TEST_WORD;
  }
});

test('環境変数の値が画面のタイトルに入っても、失敗した画面のタイトルには残さない', async () => {
  process.env.MIKIWAME_TEST_WORD = 'himitsu-word-77';
  const site = await tinySite();
  try {
    const run = await runScenarios(parseScenarioDocs('name: タイトルに値が入る\nurl: /\nsteps:\n  - /titled?t={{env.MIKIWAME_TEST_WORD}} を開く\n  - 「ないもの」と表示されている\n', 'inline.yaml'),
      { baseUrl: site.url, decider: new FakeDecider(), workers: 1, headed: false, cookies: {}, reportDir: demo.dir, screenshots: false, trace: false, agent: { minProbability: 0 } });
    const [sc] = run.scenarios;
    assert.equal(sc.status, 'failed');
    assert.equal(sc.failedScreen?.title, '{{env.MIKIWAME_TEST_WORD}} の画面');
    assert.doesNotMatch(JSON.stringify(run) + JSON.stringify(buildSummary(run)), /himitsu/);
  } finally {
    await site.close();
    delete process.env.MIKIWAME_TEST_WORD;
  }
});

test('ふつうの入力欄に入れた環境変数の値は、要素の説明にも、失敗した画面の説明にも、先頭だけの形でも残さない', async () => {
  const secret = 'sk-test-0123456789abcdefghijklmnopqrstuvwxyz';
  process.env.MIKIWAME_TEST_WORD = secret;
  try {
    const run = await runScenarios(parseScenarioDocs(`
name: 長い値をふつうの入力欄に入れる
url: /login
cookies: { consent: all }
steps:
  - メールアドレスに「{{env.MIKIWAME_TEST_WORD}}」と入力
  - メールアドレスに「{{env.MIKIWAME_TEST_WORD}}」と入力
  - ログイン状態を保持するにチェック
  - 「ないもの」と表示されている
`, 'inline.yaml'), { baseUrl: demo.server.url, decider: new FakeDecider(), workers: 1, headed: false, cookies: {}, reportDir: demo.dir, screenshots: false, trace: false, agent: { minProbability: 0 } });
    const [sc] = run.scenarios;
    assert.equal(sc.status, 'failed');
    // 2回目の入力では、選んだ要素の説明に「入力済み: …」が付く（この場面を通っていることの確かめ）
    assert.match(sc.steps[1].chosen ?? '', /入力済み: \{\{env\.MIKIWAME_TEST_WORD\}\}/);
    assert.match(sc.failedScreen?.lines.join('\n') ?? '', /入力済み: \{\{env\.MIKIWAME_TEST_WORD\}\}/);
    for (const text of [JSON.stringify(run), JSON.stringify(buildSummary(run)), scenarioCode(sc)]) assert.doesNotMatch(text, /sk-t/);
  } finally {
    delete process.env.MIKIWAME_TEST_WORD;
  }
});

test('ロケータに環境変数の値が入るとき、結果と書き出したテストからは消し、キャッシュのロケータは使えるまま残す', async () => {
  process.env.MIKIWAME_TEST_WORD = 'himitsu-word-77';
  const row = (name: string) => `<li class="row">${name} <button onclick="this.closest('li').remove()">削除</button></li>`;
  const site = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<title>一覧</title><main><ul>${row('himitsu-word-77')}${row('futsu-word-01')}</ul></main>`);
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  const cacheFile = join(demo.dir, 'env-locator.json');
  const go = () => runScenarios(parseScenarioDocs('name: 行を消す\nurl: /\nsteps:\n  - 「{{env.MIKIWAME_TEST_WORD}}」の削除をクリック\n', 'inline.yaml'),
    { baseUrl: `http://127.0.0.1:${(site.address() as AddressInfo).port}`, decider: new FakeDecider(), workers: 1, headed: false, cookies: {}, cacheFile, reportDir: demo.dir, screenshots: false, trace: false, agent: { useCache: true, minProbability: 0 } });
  try {
    for (const via of ['model', 'cache']) {
      const run = await go();
      const [sc] = run.scenarios;
      assert.equal(sc.status, 'passed', sc.error);
      assert.equal(sc.steps[0].via, via);
      assert.match(scenarioCode(sc), /rowOf\(page\.locator\('li\.row'\), env\('MIKIWAME_TEST_WORD'\)\)/);
      assert.doesNotMatch(JSON.stringify(run) + scenarioCode(sc), /himitsu/);
    }
  } finally {
    site.close();
    delete process.env.MIKIWAME_TEST_WORD;
  }
});

test('url に {{random.id}} を入れたシナリオでも、覚えた要素を次の回に使い、キャッシュの項目を回ごとに増やさない', async () => {
  const site = createServer((_req, res) => void res.setHeader('Content-Type', 'text/html; charset=utf-8').end(`<title>一覧</title><main><ul>${['りんご', 'みかん'].map((n) => `<li class="row">${n} <button onclick="this.closest('li').remove()">削除</button></li>`).join('')}</ul></main>`));
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  const cacheFile = join(demo.dir, 'random-url.json');
  try {
    for (const via of ['model', 'cache', 'cache']) {
      const run = await runScenarios(parseScenarioDocs('name: 行\nurl: "/x?k={{random.id}}"\nsteps:\n  - 「りんご」の削除をクリック\n', 'inline.yaml'),
        { baseUrl: `http://127.0.0.1:${(site.address() as AddressInfo).port}`, decider: new FakeDecider(), workers: 1, headed: false, agent: { useCache: true, minProbability: 0 }, cookies: {}, cacheFile, reportDir: demo.dir, screenshots: false, trace: false });
      assert.equal(run.scenarios[0].steps[0].via, via, run.scenarios[0].error);
    }
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(cacheFile, 'utf8'))), ['/x?k={{random.id}} :: 「りんご」の削除をクリック']);
  } finally {
    site.close();
  }
});

test('同じ回のほかのシナリオで使った環境変数の値も、結果と書き出したテストに残さない。画面にもともとある、ふつうの1語（admin）と短い数字は、そのまま残す', async () => {
  const mail = 'taro.himitsu@example.com';
  Object.assign(process.env, { MIKIWAME_TEST_MAIL: mail, MIKIWAME_TEST_ROLE: 'admin', MIKIWAME_TEST_SHOP: '1234' });
  const hit = `onclick="o.textContent='開いた'"`;
  const rm = `onclick="this.closest('[role=dialog]').remove()"`;
  const pages: Record<string, string> = {
    '/login': `<label>メール <input></label><label>役割 <input></label><label>店番 <input></label>`,
    '/name': `<button data-testid="u" ${hit}>${mail}</button>`,
    '/row': `<table><tr><td>${mail}</td><td><button ${hit}>詳細</button></td></tr></table>`,
    '/select': `<label>担当<select onchange="o.textContent='開いた'"><option>なし</option><option>${mail}</option></select></label>`,
    '/hello': `<button ${hit}>開く</button><div role="dialog" aria-modal="true" aria-label="ようこそ、${mail} さん" style="position:fixed;inset:0;background:#fff"><p>前回は ${mail.toUpperCase()} で入りました</p><button ${rm}>${mail} のまま閉じる</button></div>`,
    '/word': `<button data-testid="menu" ${hit}>admin 用の設定 1,1234件</button>`,
  };
  const site = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<title>画面</title><h1>画面</h1>${pages[req.url!] ?? ''}<p id="o"></p>`);
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  const doc = (name: string, url: string, ...steps: string[]) => `name: ${name}\nurl: ${url}\nsteps:\n${steps.map((s) => `  - ${s}\n`).join('')}`;
  try {
    const run = await runScenarios(parseScenarioDocs([
      doc('入る', '/login', '「メール」に「{{env.MIKIWAME_TEST_MAIL}}」と入力', '「役割」に「{{env.MIKIWAME_TEST_ROLE}}」と入力', '「店番」に「{{env.MIKIWAME_TEST_SHOP}}」と入力'),
      doc('名前', '/name', '利用者のボタンをクリック', '「開いた」と表示されている'),
      doc('行', '/row', '「詳細」をクリック', '「開いた」と表示されている'),
      doc('選択肢', '/select', '「担当」で「taro」を選ぶ', '「開いた」と表示されている'),
      doc('お知らせ', '/hello', '「開く」をクリック', '「開いた」と表示されている'),
      doc('ふつうの語', '/word', 'メニューのボタンをクリック', '「開いた」と表示されている'),
    ].join('---\n'), 'inline.yaml'), { baseUrl: `http://127.0.0.1:${(site.address() as AddressInfo).port}`, decider: new FakeDecider(), workers: 1, headed: false, cookies: {}, reportDir: demo.dir, screenshots: false, trace: false, agent: { minProbability: 0, actionTimeout: 1500 } });
    for (const sc of run.scenarios) {
      assert.equal(sc.status, 'passed', `${sc.name}: ${sc.error}`);
      assert.doesNotMatch(JSON.stringify(sc), /himitsu/i, sc.name);
    }
    const [spec] = exportRun(run, projectTmp('mikiwame-others-'));
    assert.doesNotMatch(readFileSync(spec, 'utf8'), /himitsu/i);
    // この変数を使わないシナリオが、値の違う環境や、変数のない環境で落ちないように
    const word = scenarioCode(run.scenarios.at(-1)!);
    assert.match(word, /'admin 用の設定 1,1234件'/);
    assert.doesNotMatch(word, /MIKIWAME_TEST_/);
  } finally {
    site.close();
    delete process.env.MIKIWAME_TEST_MAIL;
    delete process.env.MIKIWAME_TEST_ROLE;
    delete process.env.MIKIWAME_TEST_SHOP;
  }
});
