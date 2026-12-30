// ランナー全体の配線をデモサイトで確かめる。意思決定モデルの代わりに決定的な偽物を使うので Ollama は不要。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CascadeDecider, DeciderTimeoutError, LexicalDecider } from '../src/decider.ts';
import type { Decider, DecisionRequest, DecisionResult } from '../src/decider.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { runScenarios } from '../src/runner.ts';
import { writeReports } from '../src/report.ts';
import { buildSummary } from '../src/summary.ts';
import { withDemo } from './helpers/demo.ts';

/** 要素選択は字句一致、画面判定は決め打ちで答える偽の意思決定モデル */
class FakeDecider extends LexicalDecider {
  /** モデルの代わり。画面の記述の判定もする */
  override readonly judges = true;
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

const SCENARIO = `
name: ログインしてマイページを見る
url: /
steps:
  - ヘッダーのログインをクリック
  - メールアドレスに「taro@example.com」と入力
  - パスワードに「password123」と入力
  - ログイン状態を保持するにチェック
  - ログインボタンを押す
  - 「山田 太郎 さん」と表示されている
  - URLが「/mypage」を含む
  - 確認: マイページが表示されている
`;

test('Cookie同意ダイアログを閉じながら最後まで進み、2回目はキャッシュで動く', async () => {
  const scenarios = parseScenarioDocs(SCENARIO, 'inline.yaml');
  const decider = new FakeDecider();
  const opts = { baseUrl: demo.server.url, decider, workers: 1, headed: false, cookies: {}, cacheFile: join(demo.dir, 'cache.json'), reportDir: demo.dir, screenshots: false, trace: false, agent: { minProbability: 0 } };

  const first = await runScenarios(scenarios, opts);
  assert.equal(first.scenarios[0].status, 'passed', first.scenarios[0].error);
  assert.ok(first.stats.dismissed >= 1, 'Cookie同意ダイアログを閉じている');
  assert.equal(first.stats.cacheHits, 0);

  const second = await runScenarios(scenarios, opts);
  assert.equal(second.scenarios[0].status, 'passed', second.scenarios[0].error);
  assert.ok(second.stats.cacheHits >= 4, `キャッシュで要素を特定している（${second.stats.cacheHits}件）`);
});

test('画面が変わってキャッシュが外れたら、モデルで選び直す（自己修復）', async () => {
  const scenarios = parseScenarioDocs(`
name: ラベルの違う第2版でもログインできる
url: /login
cookies: { consent: all, demo_variant: b }
steps:
  - メールアドレスに「taro@example.com」と入力
  - パスワードに「password123」と入力
  - サインインボタンを押す
  - URLが「/mypage」を含む
`, 'inline.yaml');
  const cacheFile = join(demo.dir, 'heal.json');
  const decider = new FakeDecider();
  const base = { baseUrl: demo.server.url, decider, workers: 1, headed: false, cacheFile, reportDir: demo.dir, screenshots: false, trace: false, agent: { minProbability: 0 } };
  // 第1版でキャッシュを作る
  const a = await runScenarios(parseScenarioDocs(`
name: 第1版
url: /login
cookies: { consent: all }
steps:
  - メールアドレスに「taro@example.com」と入力
  - パスワードに「password123」と入力
  - ログインボタンを押す
`, 'inline.yaml'), { ...base, cookies: {} });
  assert.equal(a.scenarios[0].status, 'passed', a.scenarios[0].error);
  const b = await runScenarios(scenarios, { ...base, cookies: {} });
  assert.equal(b.scenarios[0].status, 'passed', b.scenarios[0].error);
  // メールアドレス欄はラベルが「Eメール」に変わったので選び直し、パスワード欄は同じロケータで掴める
  assert.ok(b.stats.healed >= 1, `自己修復している（${b.stats.healed}件）`);
  assert.ok(b.stats.cacheHits >= 1, `変わっていない要素はキャッシュで掴んでいる（${b.stats.cacheHits}件）`);
});

test('判定が通らない検証で失敗し、残りの手順は未実行になる', async () => {
  const scenarios = parseScenarioDocs(`
name: 失敗する検証
url: /
cookies: { consent: all }
steps:
  - 確認: 存在しない状態になっている
  - ヘッダーのログインをクリック
`, 'inline.yaml');
  const run = await runScenarios(scenarios, { baseUrl: demo.server.url, decider: new FakeDecider(), workers: 1, headed: false, cookies: {}, reportDir: demo.dir, screenshots: true, trace: false, agent: { expectTimeout: 300, minProbability: 0 } });
  const r = run.scenarios[0];
  assert.equal(r.status, 'failed');
  assert.equal(r.skipped.length, 1);
  assert.ok(r.screenshot, '失敗時のスクリーンショットを保存している');
  // 失敗の種類と、失敗した画面の要素の一覧を残す
  assert.equal(r.steps[0].failure, 'judged-false');
  assert.ok(r.failedScreen?.lines.some((l) => l.includes('ログイン')), JSON.stringify(r.failedScreen));
  // レポートと一緒に、要約（summary.json）も書く
  writeReports(run, demo.dir);
  const summary = JSON.parse(readFileSync(join(demo.dir, 'summary.json'), 'utf8'));
  assert.equal(summary.failures[0].step.failure, 'judged-false');
});

/** キャッシュのファイルに入っている項目の手順（キーの「 :: 」より後ろ） */
function cachedSteps(file: string): string[] {
  return Object.keys(JSON.parse(readFileSync(file, 'utf8'))).map((k) => k.split(' :: ')[1]);
}

test('失敗したシナリオでは、最後に通った検証より後に選んだ要素をキャッシュに残さない', async () => {
  const cacheFile = join(demo.dir, 'staged.json');
  const run = await runScenarios(parseScenarioDocs(`
name: 途中まで確かめてから失敗する
url: /
cookies: { consent: all }
steps:
  - ヘッダーのログインをクリック
  - URLが「/login」を含む
  - メールアドレスに「taro@example.com」と入力
  - 「存在しない文字列XYZ」と表示されている
`, 'inline.yaml'), { baseUrl: demo.server.url, decider: new FakeDecider(), workers: 1, headed: false, cookies: {}, cacheFile, reportDir: demo.dir, screenshots: false, trace: false, agent: { expectTimeout: 300, minProbability: 0 } });
  assert.equal(run.scenarios[0].status, 'failed');
  assert.equal(run.scenarios[0].steps[3].failure, 'text-missing');
  const steps = cachedSteps(cacheFile);
  // URLの検証で確かめられたクリックは残し、その後の入力は残さない
  assert.ok(steps.includes('ヘッダーのログインをクリック'), JSON.stringify(steps));
  assert.ok(!steps.includes('メールアドレスに「taro@example.com」と入力'), JSON.stringify(steps));
});

test('失敗したシナリオで使ったキャッシュの項目は消し、次の回はモデルに選び直させる', async () => {
  const cacheFile = join(demo.dir, 'poisoned.json');
  const base = { baseUrl: demo.server.url, decider: new FakeDecider(), workers: 1, headed: false, cookies: {}, cacheFile, reportDir: demo.dir, screenshots: false, trace: false, agent: { expectTimeout: 300, minProbability: 0 } };
  const ok = await runScenarios(parseScenarioDocs(`
name: 入力して確かめる
url: /login
cookies: { consent: all }
steps:
  - メールアドレスに「taro@example.com」と入力
  - URLが「/login」を含む
`, 'inline.yaml'), base);
  assert.equal(ok.scenarios[0].status, 'passed', ok.scenarios[0].error);
  assert.ok(cachedSteps(cacheFile).includes('メールアドレスに「taro@example.com」と入力'));

  const ng = await runScenarios(parseScenarioDocs(`
name: 同じ入力の後で失敗する
url: /login
cookies: { consent: all }
steps:
  - メールアドレスに「taro@example.com」と入力
  - 「存在しない文字列XYZ」と表示されている
`, 'inline.yaml'), base);
  assert.equal(ng.scenarios[0].status, 'failed');
  assert.equal(ng.scenarios[0].steps[0].via, 'cache');
  assert.ok(!cachedSteps(cacheFile).includes('メールアドレスに「taro@example.com」と入力'));
});

// ── 2段目のモデルが答えない実行 ──

/** どの要素も確率 0.4 でしか選べず、検証も 0.4 としか答えない1段目（必ず2段目に回り、1段目だけでは通らない） */
class UnsureDecider extends LexicalDecider {
  override readonly name = 'first';
  override async decide(req: DecisionRequest): Promise<DecisionResult> {
    const res = await super.decide(req);
    for (const [k, a] of Object.entries(res.answers)) {
      if (a.type === 'noul') res.answers[k] = { type: 'noul', noul: 0.4 };
      if (a.type !== 'choice') continue;
      for (const id of Object.keys(a.probabilities)) a.probabilities[id] = id === a.choice ? 0.4 : 0.01;
      a.confidence = 0.4;
    }
    return { ...res, ms: 1 };
  }
}
/** 少し待ってから時間切れになる2段目 */
const deadSecond = (): Decider => ({
  name: 'd3:4b',
  vision: false,
  decide: async () => {
    await new Promise((r) => setTimeout(r, 30));
    throw new DeciderTimeoutError('d3:4b が 30 秒以内に答えません');
  },
});
const stuck = (n: number) => parseScenarioDocs(
  Array.from({ length: n }, (_, i) => `name: 確率が足りない${i + 1}\nurl: /\ncookies: { consent: all }\nsteps:\n  - ヘッダーのログインをクリック\n`).join('---\n'),
  'inline.yaml',
);
const STAGE_NOTE = /^2段目のモデル（d3:4b）/;

test('2段目が答えず、確率不足で止まった実行では、要約の失敗の欄と notes に、原因がモデルにあると出る', async () => {
  const decider = new CascadeDecider(new UnsureDecider(), deadSecond(), { continueOnNoAnswer: true });
  const run = await runScenarios(stuck(3), { baseUrl: demo.server.url, decider, workers: 1, headed: false, cookies: {}, reportDir: demo.dir, screenshots: false, trace: false, agent: { actionTimeout: 200 } });
  assert.deepEqual(run.scenarios.map((r) => r.steps[0].failure), ['low-confidence', 'low-confidence', 'low-confidence']);
  // 1つ目と2つ目は聞いて答えがなく、3つ目は聞かずに決めた
  assert.deepEqual(run.modelTroubles, [{ stage: 2, model: 'd3:4b', unanswered: 2, notAsked: 1, off: true }]);
  const s = buildSummary(run);
  assert.deepEqual(s.failures.map((f) => f.step.warnings), [
    ['2段目のモデル（d3:4b）が答えなかったので、1段目の答えで進めた'],
    ['2段目のモデル（d3:4b）が2回続けて答えなかったので、1段目の答えで進めた。この実行では、以降は2段目を呼ばない'],
    ['2段目のモデル（d3:4b）を呼ばずに決めた（答えないので、この実行では呼ぶのをやめている）'],
  ]);
  for (const f of s.failures) assert.match(f.hint, /^2段目のモデル（d3:4b）が答えていない（warnings）。手順を書き直す前に、mikiwame doctor で確かめ/);
  assert.deepEqual(s.notes, ['2段目のモデル（d3:4b）が2回答えなかったので、途中から呼ぶのをやめた（そのあと、1段目の答えだけで進めた問いが1回）。mikiwame doctor で確かめる']);
});

test('並列4で2段目が答えなくても、失敗した手順のすべてに、モデルが答えていないことが1行ずつ付く', async () => {
  const decider = new CascadeDecider(new UnsureDecider(), deadSecond(), { continueOnNoAnswer: true });
  const run = await runScenarios(stuck(5), { baseUrl: demo.server.url, decider, workers: 4, headed: false, cookies: {}, reportDir: demo.dir, screenshots: false, trace: false, agent: { actionTimeout: 200 } });
  const s = buildSummary(run);
  assert.equal(s.failures.length, 5);
  for (const f of s.failures) {
    assert.equal(f.step.failure, 'low-confidence');
    assert.equal(f.step.warnings?.filter((w) => STAGE_NOTE.test(w)).length, 1, JSON.stringify(f.step.warnings));
    assert.match(f.hint, /^2段目のモデル（d3:4b）が答えていない（warnings）/);
  }
  // どの順で時間切れになっても、5問のどれもが「聞いて答えがなかった」か「聞かなかった」のどちらかに入る
  const [t] = run.modelTroubles ?? [];
  assert.equal(t.off, true);
  assert.equal(t.unanswered + t.notAsked, 5);
  assert.equal(s.notes?.length, 1);
});

test('2段目を止めたあとに、自然文の検証が通らなかった手順にも、2段目を呼んでいないことを付ける', async () => {
  // 先の2つのシナリオで2段目が2回答えず、3つ目の検証は、2段目に聞かずに決まる
  const scenarios = [...stuck(2), ...parseScenarioDocs('name: 止めたあとの検証\nurl: /\ncookies: { consent: all }\nsteps:\n  - "確認: マイページが表示されている"\n', 'inline.yaml')];
  const decider = new CascadeDecider(new UnsureDecider(), deadSecond(), { continueOnNoAnswer: true });
  const run = await runScenarios(scenarios, { baseUrl: demo.server.url, decider, workers: 1, headed: false, cookies: {}, reportDir: demo.dir, screenshots: false, trace: false, agent: { actionTimeout: 200, expectTimeout: 300 } });
  const [st] = run.scenarios[2].steps;
  assert.equal(st.failure, 'judged-false');
  assert.deepEqual(st.warnings, ['2段目のモデル（d3:4b）を呼ばずに決めた（答えないので、この実行では呼ぶのをやめている）']);
  assert.match(buildSummary(run).failures[2].hint, /^2段目のモデル（d3:4b）が答えていない（warnings）。手順を書き直す前に、mikiwame doctor で確かめ/);
});

test('2段目が答えていれば、結果にも要約にも、答えなかった段の欄を足さない', async () => {
  const second: Decider = { name: 'd3:4b', vision: false, decide: async (req) => ({ ...(await new FakeDecider().decide(req)), model: 'd3:4b' }) };
  const run = await runScenarios(stuck(1), { baseUrl: demo.server.url, decider: new CascadeDecider(new UnsureDecider(), second, { continueOnNoAnswer: true }), workers: 1, headed: false, cookies: {}, reportDir: demo.dir, screenshots: false, trace: false, agent: { actionTimeout: 200, minProbability: 0 } });
  assert.equal(run.scenarios[0].status, 'passed', run.scenarios[0].error);
  assert.equal('modelTroubles' in run, false);
  assert.equal(run.scenarios[0].steps[0].warnings, undefined);
  assert.equal('notes' in buildSummary(run), false);
});

test('2段目が答えないまま決めた要素は、シナリオが通っても、キャッシュに保存しない（2段目が答えれば、保存する）', async () => {
  const go = async (second: Decider, name: string) => {
    const cacheFile = join(demo.dir, name);
    const decider = new CascadeDecider(new UnsureDecider(), second, { continueOnNoAnswer: true });
    // 3つ目のシナリオは、2段目を呼ぶのをやめたあと（注意の文が付かない）に決まる
    const run = await runScenarios(stuck(3), { baseUrl: demo.server.url, decider, workers: 1, headed: false, cookies: {}, cacheFile, reportDir: demo.dir, screenshots: false, trace: false, agent: { useCache: true, minProbability: 0 } });
    assert.deepEqual(run.scenarios.map((r) => r.status), ['passed', 'passed', 'passed']);
    return { vias: run.scenarios.map((r) => r.steps[0].via), cached: existsSync(cacheFile) ? cachedSteps(cacheFile) : [] };
  };
  assert.deepEqual(await go(deadSecond(), 'unconfirmed.json'), { vias: ['model', 'model', 'model'], cached: [] });
  const second: Decider = { name: 'd3:4b', vision: false, decide: async (req) => ({ ...(await new FakeDecider().decide(req)), model: 'd3:4b' }) };
  assert.deepEqual(await go(second, 'confirmed.json'), { vias: ['model', 'cache', 'cache'], cached: ['ヘッダーのログインをクリック'] });
});
