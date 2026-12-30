// 開いたままのブラウザに手順を足していくセッション（Claude が計画し、mikiwame が操作する形の土台）。
// 意思決定モデルの代わりに字句一致を使うので Ollama は不要。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CascadeDecider, DeciderTimeoutError, LexicalDecider, createDecider } from '../src/decider.ts';
import type { DecisionRequest, DecisionResult } from '../src/decider.ts';
import { BrowserSession } from '../src/session.ts';
import { PreflightError } from '../src/preflight.ts';
import { fakeOllama } from './helpers/fake-ollama.ts';
import { withDemo } from './helpers/demo.ts';
import { tinySite } from './helpers/tiny-site.ts';

const demo = withDemo('mikiwame-session-');

const session = (cacheFile?: string) =>
  new BrowserSession({ baseUrl: demo.server.url, decider: new LexicalDecider(), agent: { minProbability: 0 }, cookies: { consent: 'all' }, cacheFile });

test('画面の説明は、要素ごとの書き方の例を1行ずつ並べ、ヘッダーとフッターは名前だけにする', async () => {
  const s = session();
  try {
    const screen = await s.open('/signup');
    for (const want of ['お名前に「…」と入力', 'パスワード（8文字以上）に「…」と入力', '利用規約に同意するにチェックを入れる', '「登録する」をクリック']) {
      assert.ok(screen.includes(want), `${want} がない:\n${screen}`);
    }
    assert.match(screen, /^ヘッダー: .*「ログイン」/m);
    assert.match(screen, /^フッター: /m);
  } finally {
    await s.close();
  }
});

test('画面の説明は、同じ画面を Playwright のスナップショットより短く表す', async () => {
  const s = session();
  try {
    for (const path of ['/', '/signup', '/products']) {
      const screen = await s.open(path);
      const aria = await s.page!.locator('body').ariaSnapshot();
      assert.ok(screen.length < aria.length, `${path}: 画面の説明 ${screen.length}字、スナップショット ${aria.length}字`);
    }
  } finally {
    await s.close();
  }
});

test('まとめて渡した手順を順に実行し、失敗したらそこで止めて、残りの手順と次の画面を返す', async () => {
  const s = session();
  try {
    await s.open('/signup');
    const r = await s.act(['お名前に「佐藤 花子」と入力', 'メールアドレスに「{{random.email}}」と入力', 'パスワード（8文字以上）に「password1」と入力', 'パスワード（確認用）に「password2」と入力', '利用規約に同意するにチェックを入れる', '登録するをクリック', '「会員登録が完了しました」と表示されている', 'マイページを開く']);
    assert.deepEqual(r.steps.map((x) => x.status), ['passed', 'passed', 'passed', 'passed', 'passed', 'passed', 'failed']);
    assert.deepEqual(r.notRun, ['マイページを開く']);
    // 入力エラーは通知として返す。ヘッダーとフッターは前の画面と同じなので1行で済ませる
    assert.match(r.screen, /^通知: .*確認用パスワードが一致しません/m);
    assert.match(r.screen, /^ヘッダー・フッター: 前の画面と同じ/m);
    assert.match(r.text, /✗ 7\. 「会員登録が完了しました」と表示されている/);
  } finally {
    await s.close();
  }
});

test('読めない「待つ」の文が混じった run_steps は、1手順も実行せずにエラーを返す', async () => {
  const s = session();
  try {
    await s.open('/login');
    await assert.rejects(s.act(['メールアドレスに「taro@example.com」と入力', 'ログインできるまで待つ']), /^Error: 待つ手順として読めません: /);
    assert.equal(s.steps, 0, '先の手順も実行しない（記録が増えない）');
    assert.doesNotMatch(await s.look(true), /入力済み: taro@example\.com/);
  } finally {
    await s.close();
  }
});

test('2段目のモデルが答えず、1段目の答えで進めた手順には、「注意:」を付けて返す', async () => {
  class Noted extends LexicalDecider {
    override async decide(req: DecisionRequest): Promise<DecisionResult> {
      return { ...(await super.decide(req)), notes: ['2段目のモデル（d3:4b）が答えなかったので、1段目の答えで進めた'] };
    }
  }
  const s = new BrowserSession({ baseUrl: demo.server.url, decider: new Noted(), agent: { minProbability: 0 }, cookies: { consent: 'all' } });
  try {
    await s.open('/login');
    // 画面の説明の例どおりの手順はモデルを呼ばないので、言い換えてモデルに選ばせる
    const r = await s.act(['メールの欄に「taro@example.com」と入力']);
    assert.match(r.text, /^   注意: 2段目のモデル（d3:4b）が答えなかったので、1段目の答えで進めた$/m);
  } finally {
    await s.close();
  }
});

test('2段目を呼ぶのをやめたあとに、確率が足りずに止まった手順には、「注意:」でそのことを付けて返す', async () => {
  // 1段目は、どの要素も確率 0.4 でしか選べない。2段目は答えない
  class Unsure extends LexicalDecider {
    override async decide(req: DecisionRequest): Promise<DecisionResult> {
      const res = await super.decide(req);
      for (const a of Object.values(res.answers)) {
        if (a.type !== 'choice') continue;
        for (const id of Object.keys(a.probabilities)) a.probabilities[id] = id === a.choice ? 0.4 : 0.01;
      }
      return res;
    }
  }
  const dead = { name: 'd3:4b', vision: false, decide: async (): Promise<DecisionResult> => { throw new DeciderTimeoutError('d3:4b が 30 秒以内に答えません'); } };
  const s = new BrowserSession({ baseUrl: demo.server.url, decider: new CascadeDecider(new Unsure(), dead, { continueOnNoAnswer: true }), agent: { actionTimeout: 200 }, cookies: { consent: 'all' } });
  try {
    await s.open('/login');
    const step = ['メールの欄に「taro@example.com」と入力'];
    assert.match((await s.act(step)).text, /^   注意: 2段目のモデル（d3:4b）が答えなかったので、1段目の答えで進めた$/m);
    assert.match((await s.act(step)).text, /^   注意: 2段目のモデル（d3:4b）が2回続けて答えなかったので、/m);
    const third = (await s.act(step)).text;
    assert.match(third, /^✗ 1\. /m);
    assert.match(third, /^   注意: 2段目のモデル（d3:4b）を呼ばずに決めた（答えないので、この実行では呼ぶのをやめている）$/m);
  } finally {
    await s.close();
  }
});

test('開き直すときの点検で止まっても、前の画面は使えるまま', async () => {
  const o = await fakeOllama();
  const s = new BrowserSession({ baseUrl: demo.server.url, decider: createDecider('m1>m2', { baseUrl: o.url }), agent: { minProbability: 0 }, cookies: { consent: 'all' } });
  try {
    await s.open('/login');
    o.set({ capacity: 1 });
    await assert.rejects(s.open('/signup', true), PreflightError);
    assert.match(await s.look(), /メールアドレスに「…」と入力/);
  } finally {
    await s.close();
    o.close();
  }
});

test('手順の結果に、その手順で起きた異常を「注意:」で出す。何も起きなければ出さない', async () => {
  const site = await tinySite();
  const s = new BrowserSession({ baseUrl: site.url, decider: new LexicalDecider(), agent: { minProbability: 0 } });
  try {
    await s.open('/');
    const bad = await s.act(['「500を起こす」をクリック']);
    assert.match(bad.text, /^✓ 1\. 「500を起こす」をクリック.*\n {3}注意: HTTP 500: GET \/api\/fail$/m);
    assert.deepEqual(bad.steps[0].warnings, ['HTTP 500: GET /api/fail']);
    const clean = await s.act(['「何もしない」をクリック']);
    assert.doesNotMatch(clean.text, /注意/);
    assert.ok(!('warnings' in clean.steps[0]));
  } finally {
    await s.close();
    await site.close();
  }
});

test('画面を開く間に起きた異常は、開いた結果の先頭に出す', async () => {
  const site = await tinySite();
  const s = new BrowserSession({ baseUrl: site.url, decider: new LexicalDecider(), agent: { minProbability: 0 } });
  try {
    assert.match(await s.open('/noisy'), /^注意: 画面を開く間に HTTP 500: GET \/api\/fail\n\n画面: /);
    assert.doesNotMatch(await s.open('/', true), /注意/);
  } finally {
    await s.close();
    await site.close();
  }
});

test('手順のあと、画面の説明を取り終えるまでに起きた異常は、最後に実行した手順に出す', async () => {
  const site = await tinySite();
  const s = new BrowserSession({ baseUrl: site.url, decider: new LexicalDecider(), agent: { minProbability: 0 } });
  try {
    await s.open('/');
    // 手順が終わった直後（画面の説明を取る前）に、ページで500を起こす
    const agent = (s as unknown as { agent: { run: (...a: unknown[]) => Promise<unknown>; page: import('playwright').Page } }).agent;
    const run = agent.run.bind(agent);
    agent.run = async (...a: unknown[]) => {
      const r = await run(...a);
      const got = agent.page.waitForResponse('**/api/fail');
      await agent.page.evaluate(() => void fetch('/api/fail'));
      await got;
      return r;
    };
    const r = await s.act(['「何もしない」をクリック']);
    assert.match(r.text, /^✓ 1\. 「何もしない」をクリック.*\n {3}注意: HTTP 500: GET \/api\/fail$/m);
    // 取り出したものは、次の呼び出しには出さない
    agent.run = run;
    assert.doesNotMatch((await s.act(['「何もしない」をクリック'])).text, /注意/);
  } finally {
    await s.close();
    await site.close();
  }
});

test('画面の説明の例を写した手順は、モデルを呼ばずに実行し、結果の行に「表記が一致」と出す', async () => {
  const sent: DecisionRequest[] = [];
  const counting = new LexicalDecider();
  const decide = counting.decide.bind(counting);
  counting.decide = async (req: DecisionRequest): Promise<DecisionResult> => {
    sent.push(req);
    return decide(req);
  };
  const s = new BrowserSession({ baseUrl: demo.server.url, decider: counting, agent: { minProbability: 0 }, cookies: { consent: 'all' } });
  try {
    const screen = await s.open('/signup');
    const examples = ['お名前に「…」と入力', '利用規約に同意するにチェックを入れる'].filter((e) => screen.includes(e));
    assert.equal(examples.length, 2, screen);
    const r = await s.act(['お名前に「山田花子」と入力', '利用規約に同意するにチェックを入れる']);
    assert.deepEqual(r.steps.map((x) => x.status), ['passed', 'passed']);
    assert.deepEqual(r.steps.map((x) => x.via), ['label', 'label']);
    assert.equal(r.modelCalls, 0);
    assert.equal(sent.length, 0);
    assert.match(r.text, /✓ 1\. お名前に「山田花子」と入力 → 入力欄「お名前」[^\n]*（表記が一致）/);
    // 言い換えた手順は、いままでどおりモデルに聞く
    const p = await s.act(['名前の欄を空にする']);
    assert.equal(p.steps[0].via, 'model');
    assert.ok(sent.length > 0);
  } finally {
    await s.close();
  }
});

test('本文を読むときに区画や欄を指定すると、その中だけを返し、ない区画には画面の区画の名前を添えて返す', async () => {
  const s = session();
  try {
    await s.open('/signup');
    const part = await s.readText(0, '新規会員登録');
    assert.match(part, /^画面: 新規会員登録 \| こもれび雑貨店（\/signup）\n［新規会員登録］の中（全\d+字）\n/);
    assert.match(part, /利用規約に同意する/);
    assert.ok(!part.includes('会社概要'), part);
    await assert.rejects(() => s.readText(0, 'ない区画'), /「ない区画」という区画・欄が画面にない。画面の区画: .*新規会員登録/);
  } finally {
    await s.close();
  }
});
