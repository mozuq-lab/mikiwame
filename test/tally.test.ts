// 記録した画面の計測で、1問の解かせ方と数え方を確かめる（Ollama 不要）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withMeasureId } from '../bench/measure.ts';
import { requestFingerprint, solve } from '../bench/public/solve.ts';
import { breakEven, checkLines, combineCascade, compareRows, groundTable, runsJson, sameScreenTable, tally, visitTimes } from '../bench/public/tally.ts';
import type { Row, Run } from '../bench/public/tally.ts';
import { CascadeDecider } from '../src/decider.ts';
import type { ChoiceQuestion, Decider, DecisionRequest } from '../src/decider.ts';
import { DEFAULT_GROUND } from '../src/ground.ts';
import type { GroundOptions, Layout } from '../src/ground.ts';
import { parseStep } from '../src/steps.ts';
import { C, choiceIds, fake, many, snap } from './fakes.ts';

const PRUNED: GroundOptions = { ...DEFAULT_GROUND, layout: 'pruned' };
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

// ---- 数え方 ----

test('採用して正解・誤って採用・止めた は、全問をちょうど3つに分ける', () => {
  const t = tally([
    { ok: true, p: 0.9, margin: 0.85, rawMargin: 0.85, chosenId: 'e1' }, // 採用して正解
    { ok: true, p: 0.4, margin: 0.1, rawMargin: 0.1, chosenId: 'e1' }, // 正解だが、確率が足りずに止めた
    { ok: false, p: 0.6, margin: 0.3, rawMargin: 0.3, chosenId: 'e2' }, // 誤って採用
    { ok: false, p: 0.3, margin: 0.05, rawMargin: 0.05, chosenId: 'e2' }, // 誤りだが、止めた
    { ok: false, p: 0.8, margin: 0.75, rawMargin: 0.75 }, // 「該当なし」を選んだ。止めた
    { ok: false, p: 0, margin: 0, rawMargin: 0, err: 'HTTP 500' }, // エラー。止めた
    { ok: true, p: 0.5, margin: 0.7, rawMargin: 0.7, chosenId: 'e1' }, // 確率がちょうど 0.5 なら採用。差がちょうど 0.7 は「未満」に入らない
  ]);
  assert.deepEqual(t, { n: 7, correct: 3, acceptedCorrect: 2, acceptedWrong: 1, stopped: 4, lowMargin: 4, lowRawMargin: 4, errors: 1 });
  assert.equal(t.acceptedCorrect + t.acceptedWrong + t.stopped, t.n);
});

test('差が小さい問題は、同じ行き先のリンクをまとめたあとの差と、まとめる前の差とで、別々に数える', () => {
  const rows = [
    { ok: true, p: 0.95, margin: 0.9, rawMargin: 0.05, chosenId: 'e1' },
    { ok: true, p: 0.9, margin: 0.8, rawMargin: 0.8, chosenId: 'e1' },
  ];
  assert.deepEqual([tally(rows).lowMargin, tally(rows).lowRawMargin], [0, 1]);
  // 2段目に回す差のしきい値を変えて数えられる
  assert.deepEqual([tally(rows, 0.85).lowMargin, tally(rows, 0.85).lowRawMargin], [1, 2]);
});

// ---- 表と、記録の書き出し ----

/** 1問ぶんの記録（採用して正解の1問。変えたいところだけ渡す） */
const row = (p: Partial<Row> = {}): Row => ({
  id: 'x', set: 'デモ', site: 'demo', page: 'demo1', variant: 'a', nth: 1, layout: 'pruned', ok: true, inPool: true, p: 0.9, margin: 0.85, rawMargin: 0.85,
  ms: 100, escalated: false, chosen: 'button「保存」', chosenId: 'e1', req: '0123456789abcdef', considered: 12, total: 20, ...p,
});

test('要素選択の表は、対象ごとと全体の行に、数え方どおりの数を並べる', () => {
  const rows = [
    row({ id: 'd1', inputTokens: 300 }),
    // 誤って採用
    row({ id: 'd2', ok: false, p: 0.6, margin: 0.3, rawMargin: 0.3, chosenId: 'e2', inputTokens: 500 }),
    // 同じ行き先のリンクに確率が割れた：まとめたあとの差は大きく、まとめる前の差は小さい
    row({ id: 'j1', set: '公開・日本語', p: 0.95, margin: 0.9, rawMargin: 0.05, inputTokens: 400 }),
    row({ id: 'j2', set: '公開・日本語', ok: false, inPool: false, p: 0, margin: 0, rawMargin: 0, chosen: '-', chosenId: undefined, err: 'HTTP 500' }),
  ];
  assert.deepEqual(groundTable([{ config: 'strands-decider／絞った一覧', cascade: false, rows }]), [
    '| 設定 | 対象 | 問題数 | 正解 | 採用して正解 | 誤って採用 | 止めた | 差0.7未満 | まとめる前の差0.7未満 | 2段目に回した | 絞り込みで落ちた | エラー | 入力トークン平均 |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    '| strands-decider／絞った一覧 | デモ | 2 | 1（50.0%） | 1 | 1 | 0 | 1（50.0%） | 1（50.0%） | - | 0 | 0 | 400 |',
    '| strands-decider／絞った一覧 | 公開・日本語 | 2 | 1（50.0%） | 1 | 0 | 1 | 1（50.0%） | 2（100.0%） | - | 1 | 1 | 400 |',
    '| strands-decider／絞った一覧 | 全体 | 4 | 2（50.0%） | 2 | 1 | 1 | 2（50.0%） | 3（75.0%） | - | 1 | 1 | 400 |',
  ]);
});

test('要素選択の表は、二段構えなら2段目に回した数を、時間を見る計測なら時間の列を足す', () => {
  const rows = [row({ ms: 100, embedMs: 30 }), row({ ms: 300, escalated: true }), row({ ms: 200, embedMs: 50 })];
  const lines = groundTable([{ config: '二段構え', cascade: true, rows }], { times: true });
  assert.equal(lines.length, 4);
  assert.equal(lines[0], '| 設定 | 対象 | 問題数 | 正解 | 採用して正解 | 誤って採用 | 止めた | 差0.7未満 | まとめる前の差0.7未満 | 2段目に回した | 絞り込みで落ちた | エラー | 入力トークン平均 | 中央値 | p95 | 埋め込み中央値 |');
  assert.equal(lines[1], '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  assert.equal(lines[2], '| 二段構え | デモ | 3 | 3（100.0%） | 3 | 0 | 0 | 0（0.0%） | 0（0.0%） | 1（33.3%） | 0 | 0 | - | 200ms | 300ms | 50ms |');
  assert.equal(lines[3], lines[2].replace('| デモ |', '| 全体 |'));
});

test('要素選択の表は、2段目に回す差のしきい値を変えたら、その値で数え、列の名前にも出す', () => {
  const lines = groundTable([{ config: 'A', cascade: false, rows: [row({ margin: 0.8, rawMargin: 0.75 }), row({ margin: 0.9, rawMargin: 0.9 })] }], { minMargin: 0.85 });
  assert.ok(lines[0].includes('| 差0.85未満 | まとめる前の差0.85未満 |'), lines[0]);
  assert.ok(lines[2].includes('| 1（50.0%） | 1（50.0%） | - |'), lines[2]);
});

test('計測の記録は、1問を1行にした JSON で書き、読み戻すと同じになる', () => {
  const head = { model: 'strands-decider', embed: 'embeddinggemma', rep: 1, idMode: 'none', commit: 'abc1234', startedAt: '2026-12-19T12:00:00.000Z' } as const;
  const runs: Run[] = [
    {
      ...head, config: 'strands-decider／いまの形', layout: 'current', loaded: { start: ['strands-decider:latest'], end: ['strands-decider:latest', 'embeddinggemma:latest'] }, contextTokens: 4096,
      ground: [row({ id: 'd1', inputTokens: 300 }), row({ id: 'd2', chosenId: undefined, err: 'エラーの文に "引用符" と\n改行' })],
      judge: [{ id: 'q1', set: 'デモ', ok: true, p: 0.9, ms: 10 }],
    },
    { ...head, config: 'strands-decider／絞った一覧', layout: 'pruned', loaded: {}, ground: [row({ id: 'd1' })], judge: [] },
  ];
  const text = runsJson(runs);
  assert.deepEqual(JSON.parse(text), JSON.parse(JSON.stringify(runs)));
  // 問題ごとの記録は、1行に1問ぶん（行の単位で比べたり探したりできる）
  const lines = text.split('\n');
  assert.deepEqual(lines.filter((l) => l.includes('"id":')).map((l) => (JSON.parse(l.trim().replace(/,$/, '')) as { id: string }).id), ['d1', 'd2', 'q1', 'd1']);
  assert.ok(text.endsWith('\n'));
});

test('計測の記録が1つもなくても、読める JSON を書く', () => {
  assert.deepEqual(JSON.parse(runsJson([])), []);
});

// ---- 1問を解かせる ----
// モデルの答えを試すので、手順は「」を付けずに書く（「」の表記と名前が同じ要素が1つだけなら、モデルを呼ばずに選ぶため）

const signup = () => snap([
  C({ id: 'e1', order: 1, role: 'link', tag: 'a', name: '登録はこちら', href: '/signup', region: 'ヘッダー' }),
  C({ id: 'e2', order: 2, role: 'link', tag: 'a', name: '登録はこちら', href: '/signup', section: 'はじめての方へ' }),
  C({ id: 'e3', order: 3, name: 'ログイン' }),
]);

test('1問の記録には、モデルの答えそのものの差と、同じ行き先のリンクをまとめたあとの差の両方が入る', async () => {
  const r = await solve(fake([], { answer: () => ({ e1: 0.5, e2: 0.45, e3: 0.05 }) }), signup(), parseStep('登録はこちらをクリック'), ['e1', 'e2'], DEFAULT_GROUND);
  near(r.p, 0.95);
  near(r.margin, 0.9);
  near(r.rawMargin, 0.05);
  assert.deepEqual({ ...r, p: 0, margin: 0, rawMargin: 0, req: '' }, {
    ok: true, inPool: true, p: 0, margin: 0, rawMargin: 0, ms: 1, embedMs: undefined, inputTokens: 100, escalated: false,
    chosen: 'link「登録はこちら」', chosenId: 'e1', req: '', considered: 3, total: 3,
  });
});

test('表記が一致してモデルを呼ばずに選んだ問題は、絞り込みで落ちたとは数えず、exact の印が付く', async () => {
  const sent: DecisionRequest[] = [];
  const r = await solve(fake(sent), signup(), parseStep('「ログイン」をクリック'), ['e3'], DEFAULT_GROUND);
  assert.equal(sent.length, 0, 'モデルは呼ばれない');
  assert.deepEqual([r.ok, r.inPool, r.exact, r.p, r.margin, r.rawMargin, r.req], [true, true, true, 1, 1, 1, ''], '迷いのない答えとして数える');
  const wrong = await solve(fake([]), signup(), parseStep('「ログイン」をクリック'), ['e1'], DEFAULT_GROUND);
  assert.deepEqual([wrong.ok, wrong.inPool, wrong.exact], [false, true, true], '選び違えたら「誤って採用」に入る');
  assert.equal((await solve(fake([]), signup(), parseStep('ログインをクリック'), ['e3'], DEFAULT_GROUND)).exact, undefined);
});

test('モデルが「該当なし」を選んだときは、選んだ要素のない記録になる', async () => {
  const r = await solve(fake([], { answer: () => ({ none: 0.9, e3: 0.1 }) }), signup(), parseStep('退会するをクリック'), ['e3'], DEFAULT_GROUND);
  assert.deepEqual([r.ok, r.chosen, r.chosenId, r.p, r.inPool], [false, 'none', undefined, 0.9, true]);
});

test('問い合わせの指紋は、計測IDを付けても変わらず、問い合わせが違えば変わる', async () => {
  const step = parseStep('商品3を編集をクリック');
  const plain = await solve(fake([]), snap(many(20)), step, ['e4'], DEFAULT_GROUND);
  assert.match(plain.req, /^[0-9a-f]{16}$/);
  const sent: DecisionRequest[] = [];
  const withId = await solve(withMeasureId(fake(sent), 'each'), snap(many(20)), step, ['e4'], DEFAULT_GROUND);
  assert.match(sent[0].state, /^計測ID /, 'モデルには ID の付いた問い合わせが届いている');
  assert.equal(withId.req, plain.req);
  // 並べ方が違う・手順が違う
  assert.notEqual((await solve(fake([]), snap(many(20)), step, ['e4'], PRUNED)).req, plain.req);
  assert.notEqual((await solve(fake([]), snap(many(20)), parseStep('商品5を編集をクリック'), ['e4'], DEFAULT_GROUND)).req, plain.req);
});

test('正解が選択肢に残っていたかは、実際に送った選択肢で決める', async () => {
  // 入力の上限のために、候補が4個まで減った問い合わせ
  const sent: DecisionRequest[] = [];
  const decider = () => fake(sent, { reject: (req) => (choiceIds(req).length > 4 ? 'fake: HTTP 400 too long' : undefined) });
  const step = parseStep('商品3を編集をクリック');
  const first = await solve(decider(), snap(many(20)), step, ['e4'], DEFAULT_GROUND);
  const shown = choiceIds(sent.at(-1)!);
  assert.equal(shown.length, 4);
  assert.ok(shown.includes('e4'), '手順の文と名前が一致する要素は残っている');
  assert.equal(first.inPool, true);
  // 指紋も、最後に送って答えが返った問い合わせのもの
  assert.equal(sent.length, 3);
  assert.equal(first.req, requestFingerprint(sent[2]));
  // 最初の12個には入っていたが、4個に減らしたときに落ちた要素が正解の問題
  const dropped = choiceIds(sent[0]).find((id) => !shown.includes(id))!;
  const second = await solve(decider(), snap(many(20)), step, [dropped], DEFAULT_GROUND);
  assert.deepEqual([second.inPool, second.ok], [false, false]);
});

test('候補が1つもない画面では、モデルを呼ばず、指紋は空になる', async () => {
  const sent: DecisionRequest[] = [];
  const r = await solve(fake(sent), snap([]), parseStep('保存をクリック'), ['e1'], PRUNED);
  assert.equal(sent.length, 0);
  assert.deepEqual([r.ok, r.chosen, r.req, r.rawMargin, r.inPool], [false, 'none', '', 0, false]);
});

// ---- 二段構えの結果を、1つずつ測った答えから計算する ----

/** 手順ごとに、選択肢の確率を決めてある偽のモデル */
function scripted(name: string, script: Record<string, Record<string, number>>): Decider {
  return fake([], { name, answer: (req) => script[/操作「(.*)」を行うために/.exec((req.questions.target as ChoiceQuestion).instructions)![1]] });
}

test('二段構えの計算は、手で作った小さな例で、本体の二段構えをそのまま流したときと同じ答えになる', async () => {
  const page = () => snap([
    C({ id: 'e1', order: 1, role: 'link', tag: 'a', name: '登録はこちら', href: '/signup', region: 'ヘッダー' }),
    C({ id: 'e2', order: 2, role: 'link', tag: 'a', name: '登録はこちら', href: '/signup', section: 'はじめての方へ' }),
    C({ id: 'e3', order: 3, name: 'ログイン' }),
    C({ id: 'e4', order: 4, name: '検索' }),
    C({ id: 'e5', order: 5, role: 'textbox', tag: 'input', name: 'キーワード' }),
  ]);
  // 手順、正解、1段目の答え、2段目の答え（2段目は、1段目と違う答えにしてある。どちらを取ったかが結果に出る）
  const problems: [string, string[], Record<string, number>, Record<string, number>][] = [
    // 1. 1段目が確信している（差 0.9）→ 1段目の答え
    ['ログインをクリック', ['e3'], { e3: 0.95, e4: 0.05 }, { e4: 0.9, e3: 0.1 }],
    // 2. 1段目が迷っている（差 0.2）→ 2段目の答え
    ['検索をクリック', ['e4'], { e3: 0.6, e4: 0.4 }, { e4: 0.9, e3: 0.1 }],
    // 3. 1段目の確率が、同じ行き先の2つのリンクに割れている（まとめる前の差 0.05、まとめたあとの差 0.9）→ 本体は2段目に回す
    ['登録はこちらをクリック', ['e1', 'e2'], { e1: 0.5, e2: 0.45, e3: 0.05 }, { e2: 0.7, e1: 0.2, e3: 0.1 }],
    // 4. 1段目が「該当なし」を確信している → 1段目の答え
    ['退会するをクリック', ['e9'], { none: 0.95, e3: 0.05 }, { e3: 0.8, none: 0.2 }],
    // 5. 1段目も2段目も迷っている → 2段目の答え（確率が 0.5 に届かないので、止める）
    ['キーワードをクリック', ['e5'], { e5: 0.4, e4: 0.35, e3: 0.25 }, { e5: 0.45, e4: 0.4, e3: 0.15 }],
  ];
  const first = () => scripted('first', Object.fromEntries(problems.map(([step, , a]) => [step, a])));
  const second = () => scripted('second', Object.fromEntries(problems.map(([step, , , b]) => [step, b])));
  for (const opts of [DEFAULT_GROUND, PRUNED]) {
    const layout = opts.layout ?? 'current';
    const measure = async (decider: Decider): Promise<Row[]> => {
      const rows: Row[] = [];
      for (const [i, [step, expect]] of problems.entries()) {
        rows.push({ id: `p${i + 1}`, set: 'デモ', site: 'demo', page: 'demo1', variant: 'a', nth: i + 1, layout, ...(await solve(decider, page(), parseStep(step), expect, opts)) });
      }
      return rows;
    };
    const real = await measure(new CascadeDecider(first(), second()));
    const calc = combineCascade(await measure(first()), await measure(second()));
    // 手で確かめた答え
    assert.deepEqual(real.map((r) => [r.chosenId, r.escalated, r.ok]), [['e3', false, true], ['e4', true, true], ['e2', true, true], [undefined, false, false], ['e5', true, true]], layout);
    assert.deepEqual(real.map((r) => Math.round(r.p * 100) / 100), [0.95, 0.9, 0.9, 0.95, 0.45], layout);
    // 計算は、そのまま流した記録と、全部の項目で同じになる（時間と入力トークン数は、2段目に回した問題では2つの合計）
    assert.deepEqual(calc.rows, real, layout);
    assert.deepEqual(calc.mismatched, [], layout);
    assert.deepEqual(real.map((r) => [r.ms, r.inputTokens]), [[1, 100], [2, 200], [2, 200], [1, 100], [2, 200]], layout);
    assert.deepEqual(compareRows(calc.rows, real), { same: 5, different: [] }, layout);
  }
});

test('2段目に回すかどうかは、1段目のまとめる前の差で決め、ちょうどしきい値なら回さない', () => {
  const first = [row({ id: 'a', rawMargin: 0.7, chosenId: 'e1' }), row({ id: 'b', rawMargin: 0.6999, margin: 0.9, chosenId: 'e1' }), row({ id: 'c', rawMargin: 0.75, chosenId: 'e1' })];
  const second = [row({ id: 'a', chosenId: 'e2' }), row({ id: 'b', chosenId: 'e2' }), row({ id: 'c', chosenId: 'e2' })];
  assert.deepEqual(combineCascade(first, second).rows.map((r) => [r.id, r.chosenId, r.escalated]), [['a', 'e1', false], ['b', 'e2', true], ['c', 'e1', false]]);
  // 差のしきい値を上げると、回す問題が増える
  assert.deepEqual(combineCascade(first, second, 0.85).rows.map((r) => [r.id, r.chosenId, r.escalated]), [['a', 'e2', true], ['b', 'e2', true], ['c', 'e2', true]]);
});

test('1段目がエラーだった問題と、モデルを呼ばなかった問題は、2段目に回さない', () => {
  const first = [
    row({ id: 'a', ok: false, p: 0, margin: 0, rawMargin: 0, chosen: '-', chosenId: undefined, req: '', err: 'strands-decider: HTTP 500' }),
    row({ id: 'b', ok: false, p: 0, margin: 0, rawMargin: 0, chosen: 'none', chosenId: undefined, req: '', considered: 0, total: 0 }),
  ];
  const second = [row({ id: 'a', chosenId: 'e2' }), row({ id: 'b', chosenId: 'e2' })];
  const { rows, mismatched } = combineCascade(first, second);
  assert.deepEqual(rows, first);
  assert.deepEqual(mismatched, []);
});

test('1段目と2段目が違う問い合わせに答えていた問題は、2段目に回す問題に限って知らせる', () => {
  const first = [
    row({ id: 'a', rawMargin: 0.2, req: 'aaaaaaaaaaaaaaaa' }),
    row({ id: 'b', rawMargin: 0.2, req: 'bbbbbbbbbbbbbbbb' }),
    row({ id: 'c', rawMargin: 0.9, req: 'cccccccccccccccc' }),
    row({ id: 'd', rawMargin: 0.2, req: 'dddddddddddddddd' }),
  ];
  const second = [
    row({ id: 'a', req: 'aaaaaaaaaaaaaaaa' }),
    // 2段目だけ、候補を減らして聞き直していた
    row({ id: 'b', req: 'b999999999999999' }),
    // 2段目に回さない問題は、2段目の問い合わせが違っていても関係がない
    row({ id: 'c', req: 'c999999999999999' }),
    // 2段目がエラーだった
    row({ id: 'd', ok: false, p: 0, margin: 0, rawMargin: 0, chosen: '-', chosenId: undefined, req: '', err: 'd3:4b: HTTP 500' }),
  ];
  const { rows, mismatched } = combineCascade(first, second);
  assert.deepEqual(mismatched, ['b', 'd']);
  assert.deepEqual(rows.map((r) => [r.id, r.escalated, r.err]), [['a', true, undefined], ['b', true, undefined], ['c', false, undefined], ['d', true, 'd3:4b: HTTP 500']]);
});

test('2つの記録の問題や並べ方がそろっていなければ、計算せずにエラーにする', () => {
  const a = row({ id: 'a' });
  const b = row({ id: 'b' });
  assert.throws(() => combineCascade([a, b], [a]), /b/);
  assert.throws(() => combineCascade([a], [a, b]), /b/);
  assert.throws(() => combineCascade([a, a], [a, b]), /a/);
  assert.throws(() => combineCascade([a], [row({ id: 'a', layout: 'current' })]), /並べ方/);
  // 順番は違っていてもよい（1段目の記録の順に並べる）
  assert.deepEqual(combineCascade([a, b], [b, a]).rows.map((r) => r.id), ['a', 'b']);
});

test('計算と、そのまま流した記録の突き合わせは、選んだ要素・2段目に回ったか・確率と差・問い合わせを比べる', () => {
  const calc = [row({ id: 'a' }), row({ id: 'b' }), row({ id: 'c' }), row({ id: 'd' }), row({ id: 'e' }), row({ id: 'f' }), row({ id: 'g' }), row({ id: 'h' })];
  const real = [
    // 時間と入力トークン数は比べない。確率は、丸めの誤差ほどの違いなら同じとみなす
    row({ id: 'a', ms: 999, inputTokens: 5, p: 0.9 + 1e-12 }),
    row({ id: 'b', chosenId: 'e7', chosen: 'button「削除」' }),
    row({ id: 'c', escalated: true }),
    row({ id: 'd', p: 0.9 + 1e-6 }),
    row({ id: 'e', margin: 0.85 - 1e-6 }),
    row({ id: 'f', req: 'ffffffffffffffff' }),
    row({ id: 'g', chosenId: undefined, chosen: 'none' }),
    // h は、そのまま流した記録にない
    row({ id: 'z' }),
  ];
  const { same, different } = compareRows(calc, real);
  assert.equal(same, 1);
  assert.deepEqual(different.map((d) => d.id), ['b', 'c', 'd', 'e', 'f', 'g', 'h', 'z']);
  assert.deepEqual(different.map((d) => d.why), [
    '選んだ要素が違う（計算 e1／実際 e7）',
    '2段目に回ったかが違う（計算 回さない／実際 回した）',
    '確率が違う（計算 0.9／実際 0.900001）',
    '差が違う（計算 0.85／実際 0.849999）',
    '問い合わせが違う',
    '選んだ要素が違う（計算 e1／実際 該当なし・エラー）',
    'そのまま流した記録にない',
    '計算にない',
  ]);
  // 違いの種類。確率や差の数字だけが違うもの（number）は、結果（選んだ要素・2段目に回ったか・採用するかどうか）は同じ
  assert.deepEqual(different.map((d) => d.kind), ['chosen', 'escalated', 'number', 'number', 'request', 'chosen', 'missing', 'missing']);
});

test('突き合わせは、選んだ要素が同じでも、採用するかどうか（確率が0.5以上か）が変わった問題を、数字だけの違いと分ける', () => {
  const calc = [row({ id: 'a', p: 0.5013, margin: 0.2303 }), row({ id: 'b', p: 0.4953, margin: 0.2185 }), row({ id: 'c', p: 0.5013, margin: 0.2303 }), row({ id: 'd', p: 0.5 })];
  const real = [row({ id: 'a', p: 0.4953, margin: 0.2185 }), row({ id: 'b', p: 0.5013, margin: 0.2303 }), row({ id: 'c', p: 0.5021, margin: 0.2311 }), row({ id: 'd', p: 0.5 })];
  const { same, different } = compareRows(calc, real);
  assert.equal(same, 1);
  assert.deepEqual(different, [
    { id: 'a', kind: 'adopted', why: '採用するかどうかが違う（計算 採用 0.5013／実際 止めた 0.4953）' },
    { id: 'b', kind: 'adopted', why: '採用するかどうかが違う（計算 止めた 0.4953／実際 採用 0.5013）' },
    { id: 'c', kind: 'number', why: '確率が違う（計算 0.5013／実際 0.5021）' },
  ]);
});

test('点検の行は、結果が同じ問題の数と、結果が違った問題を1つずつ（確率と差つきで）出す', () => {
  // 1段目だけで測った記録（2段目に回すかどうかは、この差で決めた）
  const firstOnly = [row({ id: 'a' }), row({ id: 'b', p: 0.7951, margin: 0.7019, rawMargin: 0.7019 }), row({ id: 'c', rawMargin: 0.2 }), row({ id: 'd' }), row({ id: 'e', rawMargin: 0.3 }), row({ id: 'f' })];
  const calc = [
    row({ id: 'a' }),
    row({ id: 'b', p: 0.7951, margin: 0.7019, rawMargin: 0.7019 }),
    row({ id: 'c', escalated: true, p: 0.3484, margin: 0.038, rawMargin: 0.038 }),
    row({ id: 'd', p: 0.91 }),
    row({ id: 'e', escalated: true }),
    row({ id: 'f', p: 0.5013, margin: 0.2303, rawMargin: 0.2303, ok: false }),
  ];
  const real = [
    row({ id: 'a' }),
    // 1段目の差が、このときは 0.7 に届かなかった
    row({ id: 'b', escalated: true, p: 0.99, margin: 0.98, rawMargin: 0.98 }),
    // 2段目の答えが、ほぼ同じ確率の2つのあいだで入れ替わった
    row({ id: 'c', escalated: true, ok: false, chosenId: 'e7', chosen: 'button「削除」', p: 0.3266, margin: 0.0006, rawMargin: 0.0006 }),
    // 数字だけが違う
    row({ id: 'd', p: 0.912 }),
    row({ id: 'e', escalated: true }),
    // 確率が 0.5 をまたいだ
    row({ id: 'f', p: 0.4953, margin: 0.2185, rawMargin: 0.2185, ok: false }),
  ];
  assert.deepEqual(checkLines('いまの形', calc, real, firstOnly), [
    '- いまの形: 6 問のうち、結果（選んだ要素・2段目に回ったか・採用するかどうか）が同じ 3 問。そのうち、確率と差まで同じ 2 問（残り 1 問は数字だけが違う。確率の違いの最大 0.002）',
    '  - 採用して正解・誤って採用・止めた・2段目に回した: 計算 4・1・1・2／そのまま 4・0・2・3',
    '  - 結果が違った問題 3 問（差は、モデルの答えそのものの、1位と2位の差）:',
    '    - b: 2段目に回ったかが違う（計算 回さない／実際 回した）｜計算 e1・確率 0.7951・差 0.7019／実際 e1・確率 0.99・差 0.98｜1段目だけの記録での差 0.7019',
    '    - c: 選んだ要素が違う（計算 e1／実際 e7）｜計算 e1・確率 0.3484・差 0.038／実際 e7・確率 0.3266・差 0.0006｜1段目だけの記録での差 0.2',
    '    - f: 採用するかどうかが違う（計算 採用 0.5013／実際 止めた 0.4953）｜計算 e1・確率 0.5013・差 0.2303／実際 e1・確率 0.4953・差 0.2185｜1段目だけの記録での差 0.85',
  ]);
  // 全部同じなら、違った問題の行は出さない。片方にしかない問題は、数字を添えずに出す。多すぎるときは、途中で切る
  assert.deepEqual(checkLines('絞った一覧', [row({ id: 'a' })], [row({ id: 'a' })]), [
    '- 絞った一覧: 1 問のうち、結果（選んだ要素・2段目に回ったか・採用するかどうか）が同じ 1 問。そのうち、確率と差まで同じ 1 問',
    '  - 採用して正解・誤って採用・止めた・2段目に回した: 計算 1・0・0・0／そのまま 1・0・0・0',
  ]);
  const many = ['a', 'b', 'c'].map((id) => row({ id }));
  assert.deepEqual(checkLines('絞った一覧', many, [], [], 0.7, 2).slice(2), [
    '  - 結果が違った問題 3 問（差は、モデルの答えそのものの、1位と2位の差）:',
    '    - a: そのまま流した記録にない',
    '    - b: そのまま流した記録にない',
    '    - …ほか 1 問',
  ]);
});

// ---- 同じ画面が続くときの時間 ----

test('同じ画面で何回目の問い合わせかごとに、時間の中央値を出す', () => {
  const rows = [
    // 画面A（5問）
    { nth: 1, ms: 500 }, { nth: 2, ms: 300 }, { nth: 3, ms: 100 }, { nth: 4, ms: 120 }, { nth: 5, ms: 200 },
    // 画面B（2問）
    { nth: 1, ms: 700 }, { nth: 2, ms: 400 },
    // 画面C（1問）
    { nth: 1, ms: 600 },
  ];
  assert.deepEqual(visitTimes(rows), { first: 600, second: 350, later: 120, counts: [3, 2, 3] });
  // 2回目より先の問題がなければ、その時間は分からない
  assert.deepEqual(visitTimes([{ nth: 1, ms: 600 }]), { first: 600, second: NaN, later: NaN, counts: [1, 0, 0] });
});

test('同じ画面で何手順目から得になるかを、1回目・2回目・3回目以降の時間から計算する', () => {
  const t = (first: number, second: number, later: number) => ({ first, second, later, counts: [1, 1, 1] as [number, number, number] });
  const current = t(400, 400, 400);
  // 1手順 600>400、2手順 1200>800、3手順 1400>1200、4手順 1600=1600、5手順 1800<2000
  assert.equal(breakEven(current, t(600, 600, 200)), 5);
  // 1回目から速い
  assert.equal(breakEven(current, t(300, 300, 300)), 1);
  // 1回目は遅いが、2手順の合計では速い（700<800）
  assert.equal(breakEven(current, t(500, 200, 200)), 2);
  // 3回目以降が速くなければ、追いつかない
  assert.equal(breakEven(current, t(600, 600, 400)), undefined);
  assert.equal(breakEven(current, t(600, 600, 500)), undefined);
  // 追いつくのが遠すぎる：2400 + 399(n−2) < 400n になるのは n = 1603 から
  assert.equal(breakEven(current, t(2000, 400, 399)), undefined);
  assert.equal(breakEven(current, t(2000, 400, 399), 2000), 1603);
  // 測れていない
  assert.equal(breakEven(current, t(NaN, NaN, NaN)), undefined);
});

test('同じ画面が続くときの時間の表は、繰り返しを合わせて数え、いまの形と比べて何手順目から得になるかを出す', () => {
  const visit = (layout: Layout, times: number[]) => times.map((ms, i) => row({ layout, nth: i + 1, ms }));
  const lines = sameScreenTable([
    { name: 'いまの形', layout: 'current', reps: [visit('current', [400, 400, 400, 400]), visit('current', [420, 380, 400, 400])] },
    {
      name: '絞った一覧', layout: 'pruned', reps: [
        visit('pruned', [600, 600, 200, 200]),
        // エラーの問題は、何回目ごとの時間に入れない
        [...visit('pruned', [640, 560, 200, 200]), row({ layout: 'pruned', nth: 2, ms: 0, err: 'HTTP 500' })],
      ],
    },
  ]);
  assert.deepEqual(lines, [
    '| 設定 | 1回目 | 2回目 | 3回目以降 | 問題数（1回目／2回目／3回目以降） | モデルの時間の合計（各回） | いまの形より得になるのは |',
    '|---|---|---|---|---|---|---|',
    '| いまの形 | 410ms | 390ms | 400ms | 2／2／4 | 1.6秒／1.6秒 | - |',
    '| 絞った一覧 | 620ms | 580ms | 200ms | 2／2／4（エラー1問） | 1.6秒／1.6秒 | 同じ画面で5手順目から |',
  ]);
  // 何回目でも「いまの形」より遅ければ、得にならない
  const slower = sameScreenTable([
    { name: 'いまの形', layout: 'current', reps: [visit('current', [400, 400, 400, 400])] },
    { name: '絞った一覧', layout: 'pruned', reps: [visit('pruned', [450, 450, 450, 450])] },
  ]);
  assert.equal(slower[3], '| 絞った一覧 | 450ms | 450ms | 450ms | 1／1／2 | 1.8秒 | 得にならない（50手順まで） |');
});
