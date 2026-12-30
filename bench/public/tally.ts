// 記録した画面の計測の、記録の形と、その数え方・表

import { DEFAULT_MIN_MARGIN } from '../../src/decider.ts';
import { median } from '../measure.ts';
import type { IdMode } from '../measure.ts';

/** 1問ぶんの記録 */
export type Row = {
  id: string;
  set: string;
  site: string;
  page: string;
  variant: string;
  /** その計測の中で、同じ画面の何問目か（1から） */
  nth: number;
  /**
   * 指定した並べ方（記録に書いた名前のまま）。いまのコードで選べるのは current・pruned。
   * 2026-12 の記録には、そのあと消した並べ方（screen）のものもあるので、文字列で持つ（表に出す名前は layoutName）
   */
  layout: string;
  ok: boolean;
  /** 正解が、モデルに見せた選択肢に残っていたか */
  inPool: boolean;
  /** 選んだ答えの確率（名前も行き先も同じリンクは、まとめたあと） */
  p: number;
  /** 1位と2位の確率の差（名前も行き先も同じリンクは、まとめたあと） */
  margin: number;
  /** モデルの答えそのものの、1位と2位の確率の差（二段構えが2段目に回すかどうかを決めるのは、こちら） */
  rawMargin: number;
  ms: number;
  embedMs?: number;
  inputTokens?: number;
  /** 二段構えで、2段目に回ったか */
  escalated: boolean;
  /** 手順の「」の表記と名前が同じ要素が1つだけだったので、モデルに聞かずに選んだ（このときは、正解が選択肢に残っていたものとして数える） */
  exact?: true;
  chosen: string;
  /** 選んだ要素の id（「該当なし」とエラーのときはない） */
  chosenId?: string;
  /** 答えが返った問い合わせの指紋（計測IDを付ける前のもの。モデルを呼ばなかったときは空） */
  req: string;
  considered: number;
  total: number;
  err?: string;
};

/** 選んだ答えの確率がこれ未満なら、採用せずに止める（本体の既定と同じ） */
export const MIN_P = 0.5;

export type Tally = {
  n: number;
  /** 正解（確率に依らない） */
  correct: number;
  /** 採用して正解 */
  acceptedCorrect: number;
  /** 誤って採用 */
  acceptedWrong: number;
  /** 止めた（確率が足りない・「該当なし」を選んだ・エラー） */
  stopped: number;
  /** 1位と2位の差が minMargin 未満（まとめたあとの差で） */
  lowMargin: number;
  /** 1位と2位の差が minMargin 未満（モデルの答えそのものの差で。二段構えなら2段目に回る数） */
  lowRawMargin: number;
  errors: number;
};

/** 「採用して正解」「誤って採用」「止めた」の3つは、全問をちょうど分ける */
export function tally(rows: Pick<Row, 'ok' | 'p' | 'margin' | 'rawMargin' | 'chosenId' | 'err'>[], minMargin = DEFAULT_MIN_MARGIN): Tally {
  const t: Tally = { n: rows.length, correct: 0, acceptedCorrect: 0, acceptedWrong: 0, stopped: 0, lowMargin: 0, lowRawMargin: 0, errors: 0 };
  for (const r of rows) {
    if (r.ok) t.correct++;
    if (r.p < MIN_P || r.chosenId === undefined) t.stopped++;
    else if (r.ok) t.acceptedCorrect++;
    else t.acceptedWrong++;
    if (r.margin < minMargin) t.lowMargin++;
    if (r.rawMargin < minMargin) t.lowRawMargin++;
    if (r.err !== undefined) t.errors++;
  }
  return t;
}

// ---- 二段構えの結果を、1つずつ測った答えから計算する ----

/**
 * 二段構えの結果を、1段目だけ・2段目だけで測った記録から計算する。
 * 本体の二段構え（CascadeDecider）と同じ決まり：1段目の答えそのものの差（rawMargin）が minMargin 以上なら1段目の答え、
 * そうでなければ2段目の答えを取る。同じ答えからなら、そのまま流したときと同じになる
 * （Ollama の答えの確率は、同じ問い合わせでも流すたびにわずかに変わるので、実際に流したものとは、境目の問題が数問ずれる）。
 * 2段目に回す問題で、2段目が1段目と違う問い合わせに答えていたら（片方だけ候補を減らして聞き直した、エラーだった、など）、
 * 同じになる保証がないので、mismatched で知らせる
 */
export function combineCascade(first: Row[], second: Row[], minMargin = DEFAULT_MIN_MARGIN): { rows: Row[]; mismatched: string[] } {
  const byId = new Map<string, Row>();
  for (const s of second) {
    if (byId.has(s.id)) throw new Error(`2段目の記録に、同じ問題が2つある: ${s.id}`);
    byId.set(s.id, s);
  }
  const seen = new Set<string>();
  const rows: Row[] = [];
  const mismatched: string[] = [];
  for (const f of first) {
    if (seen.has(f.id)) throw new Error(`1段目の記録に、同じ問題が2つある: ${f.id}`);
    seen.add(f.id);
    const s = byId.get(f.id);
    if (!s) throw new Error(`2段目の記録に、問題がない: ${f.id}`);
    if (s.layout !== f.layout) throw new Error(`1段目と2段目で、並べ方が違う: ${f.id}（${f.layout}／${s.layout}）`);
    // 1段目がエラーなら、二段構えでもエラー。モデルを呼ばなかった問題（候補が0個）は、二段構えでも呼ばない
    if (f.err !== undefined || !f.req || f.rawMargin >= minMargin) {
      rows.push({ ...f, escalated: false });
      continue;
    }
    if (s.req !== f.req) mismatched.push(f.id);
    // 時間と入力トークン数は、本体と同じく、1段目と2段目の合計
    rows.push({ ...s, ms: f.ms + s.ms, embedMs: f.embedMs, inputTokens: (f.inputTokens ?? 0) + (s.inputTokens ?? 0), escalated: true });
  }
  const extra = second.find((s) => !seen.has(s.id));
  if (extra) throw new Error(`1段目の記録に、問題がない: ${extra.id}`);
  return { rows, mismatched };
}

/**
 * 突き合わせで見つかった違い。kind は違いの種類：
 * missing（片方の記録にない）／request（問い合わせが違う）／chosen（選んだ要素が違う）／escalated（2段目に回ったかが違う）／
 * adopted（採用するかどうかが違う）／number（結果は同じで、確率か差の数字だけが違う）
 */
export type Difference = { id: string; kind: 'missing' | 'request' | 'chosen' | 'escalated' | 'adopted' | 'number'; why: string };

/**
 * 計算した二段構えの結果と、二段構えをそのまま流した記録を、問題ごとに比べる（時間と入力トークン数は比べない）。
 * Ollama の答えの確率は、同じ問い合わせでも流すたびにわずかに変わるので、数字だけの違い（number）と、結果の違いを分ける
 */
export function compareRows(calc: Row[], real: Row[], eps = 1e-9): { same: number; different: Difference[] } {
  const byId = new Map(real.map((r) => [r.id, r]));
  const chosen = (r: Row) => r.chosenId ?? '該当なし・エラー';
  const moved = (r: Row) => (r.escalated ? '回した' : '回さない');
  const adopted = (r: Row) => r.chosenId !== undefined && r.p >= MIN_P;
  const num = (x: number) => String(Number(x.toPrecision(12)));
  const different: Difference[] = [];
  let same = 0;
  for (const c of calc) {
    const r = byId.get(c.id);
    const d: Omit<Difference, 'id'> | undefined = !r ? { kind: 'missing', why: 'そのまま流した記録にない' }
      : c.req !== r.req ? { kind: 'request', why: '問い合わせが違う' }
      : c.chosenId !== r.chosenId ? { kind: 'chosen', why: `選んだ要素が違う（計算 ${chosen(c)}／実際 ${chosen(r)}）` }
      : c.escalated !== r.escalated ? { kind: 'escalated', why: `2段目に回ったかが違う（計算 ${moved(c)}／実際 ${moved(r)}）` }
      : adopted(c) !== adopted(r) ? { kind: 'adopted', why: `採用するかどうかが違う（計算 ${adopted(c) ? '採用' : '止めた'} ${num(c.p)}／実際 ${adopted(r) ? '採用' : '止めた'} ${num(r.p)}）` }
      : Math.abs(c.p - r.p) > eps ? { kind: 'number', why: `確率が違う（計算 ${num(c.p)}／実際 ${num(r.p)}）` }
      : Math.abs(c.margin - r.margin) > eps ? { kind: 'number', why: `差が違う（計算 ${num(c.margin)}／実際 ${num(r.margin)}）` }
      : undefined;
    if (d) different.push({ id: c.id, ...d });
    else same++;
  }
  const ids = new Set(calc.map((c) => c.id));
  for (const r of real) if (!ids.has(r.id)) different.push({ id: r.id, kind: 'missing', why: '計算にない' });
  return { same, different };
}

/**
 * 点検（計算と、二段構えをそのまま流した記録の突き合わせ）の行。
 * 結果が違った問題は、1つずつ、確率と差を添えて出す（境目にあった問題かどうかが分かるように）。
 * firstOnly は、1段目だけで測った記録（計算で、2段目に回すかどうかを決めた差を添える）
 */
export function checkLines(name: string, calc: Row[], real: Row[], firstOnly: Row[] = [], minMargin = DEFAULT_MIN_MARGIN, max = 50): string[] {
  const { same, different } = compareRows(calc, real);
  const calcById = new Map(calc.map((r) => [r.id, r]));
  const realById = new Map(real.map((r) => [r.id, r]));
  const firstById = new Map(firstOnly.map((r) => [r.id, r]));
  const numbers = different.filter((d) => d.kind === 'number');
  const changed = different.filter((d) => d.kind !== 'number');
  const num = (x: number) => String(Number(x.toPrecision(4)));
  const maxP = Math.max(0, ...numbers.map((d) => Math.abs(calcById.get(d.id)!.p - realById.get(d.id)!.p)));
  const counts = (rows: Row[]) => {
    const t = tally(rows, minMargin);
    return `${t.acceptedCorrect}・${t.acceptedWrong}・${t.stopped}・${rows.filter((r) => r.escalated).length}`;
  };
  const answer = (r: Row) => `${r.chosenId ?? '該当なし・エラー'}・確率 ${num(r.p)}・差 ${num(r.rawMargin)}`;
  const lines = [
    `- ${name}: ${calc.length} 問のうち、結果（選んだ要素・2段目に回ったか・採用するかどうか）が同じ ${same + numbers.length} 問。そのうち、確率と差まで同じ ${same} 問${numbers.length ? `（残り ${numbers.length} 問は数字だけが違う。確率の違いの最大 ${num(maxP)}）` : ''}`,
    `  - 採用して正解・誤って採用・止めた・2段目に回した: 計算 ${counts(calc)}／そのまま ${counts(real)}`,
  ];
  if (!changed.length) return lines;
  lines.push(`  - 結果が違った問題 ${changed.length} 問（差は、モデルの答えそのものの、1位と2位の差）:`);
  for (const d of changed.slice(0, max)) {
    const c = calcById.get(d.id);
    const r = realById.get(d.id);
    const f = firstById.get(d.id);
    lines.push(`    - ${d.id}: ${d.why}${c && r ? `｜計算 ${answer(c)}／実際 ${answer(r)}` : ''}${c && r && f ? `｜1段目だけの記録での差 ${num(f.rawMargin)}` : ''}`);
  }
  if (changed.length > max) lines.push(`    - …ほか ${changed.length - max} 問`);
  return lines;
}

// ---- 1回の計測（設定1つぶん）の記録 ----

/** 画面判定の1問ぶんの記録 */
export type JRow = { id: string; set: string; ok: boolean; p: number; ms: number };

export type Run = {
  config: string;
  model: string;
  embed: string;
  /** 並べ方（記録に書いた名前のまま。Row の layout と同じ） */
  layout: string;
  /** 何回目か（繰り返して測るとき。1から） */
  rep: number;
  idMode: IdMode;
  /** 計測に使ったコードの版 */
  commit: string;
  startedAt: string;
  /** Ollama に載っていたモデル（計測の始めと終わり。聞けなかったときはない） */
  loaded: { start?: string[]; end?: string[] };
  /** 意思決定モデルの入力の上限 */
  contextTokens?: number;
  ground: Row[];
  judge: JRow[];
};

/** 計測の記録を、1問を1行にした JSON にする（行の単位で比べたり探したりできるように） */
export function runsJson(runs: Run[]): string {
  const rows = (xs: unknown[]) => (xs.length ? `[\n${xs.map((x) => `   ${JSON.stringify(x)}`).join(',\n')}\n  ]` : '[]');
  const one = ({ ground, judge, ...head }: Run) => ` ${JSON.stringify(head).slice(0, -1)},\n  "ground": ${rows(ground)},\n  "judge": ${rows(judge)}\n }`;
  return runs.length ? `[\n${runs.map(one).join(',\n')}\n]\n` : '[]\n';
}

// ---- 表 ----

export const SETS = ['デモ', '公開・日本語', '公開・英語'];

const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '-');
const quant = (xs: number[], q: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))] : NaN);
const ms = (x: number) => (Number.isFinite(x) ? `${x.toFixed(0)}ms` : '-');

/**
 * 要素選択の表（設定ごとに、対象ごとの行と全体の行）。
 * - 「差◯未満」は、名前も行き先も同じリンクをまとめたあとの差。「まとめる前の差◯未満」は、モデルの答えそのものの差で、
 *   そのモデルを二段構えの1段目に置いたときに、2段目に回る数にあたる
 * - 「2段目に回した」は、二段構えの設定（cascade）でだけ出す
 * - times を付けると、時間の列も出す（計測IDを付けずに測ったときは、Ollama に残った答えが返ることがあるので出さない）
 */
export function groundTable(entries: { config: string; cascade: boolean; rows: Row[] }[], opts: { minMargin?: number; times?: boolean } = {}): string[] {
  const minMargin = opts.minMargin ?? DEFAULT_MIN_MARGIN;
  const head = ['設定', '対象', '問題数', '正解', '採用して正解', '誤って採用', '止めた', `差${minMargin}未満`, `まとめる前の差${minMargin}未満`, '2段目に回した', '絞り込みで落ちた', 'エラー', '入力トークン平均'];
  if (opts.times) head.push('中央値', 'p95', '埋め込み中央値');
  const lines = [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`];
  for (const e of entries) {
    for (const s of [...SETS, '全体']) {
      const g = e.rows.filter((x) => s === '全体' || x.set === s);
      if (!g.length) continue;
      const t = tally(g, minMargin);
      const share = (n: number) => `${n}（${pct(n, t.n)}）`;
      const tokens = g.map((x) => x.inputTokens).filter((x): x is number => Boolean(x));
      const cells = [
        e.config, s, t.n, share(t.correct), t.acceptedCorrect, t.acceptedWrong, t.stopped, share(t.lowMargin), share(t.lowRawMargin),
        e.cascade ? share(g.filter((x) => x.escalated).length) : '-',
        g.filter((x) => !x.inPool).length, t.errors,
        tokens.length ? Math.round(tokens.reduce((a, b) => a + b, 0) / tokens.length) : '-',
      ];
      if (opts.times) {
        const em = g.map((x) => x.embedMs).filter((x): x is number => x !== undefined);
        cells.push(ms(quant(g.map((x) => x.ms), 0.5)), ms(quant(g.map((x) => x.ms), 0.95)), em.length ? ms(quant(em, 0.5)) : '-');
      }
      lines.push(`| ${cells.join(' | ')} |`);
    }
  }
  return lines;
}

// ---- 同じ画面が続くときの時間 ----

/** 同じ画面で何回目の問い合わせかごとの、時間の中央値（ミリ秒。問題がなければ NaN）と、問題の数 */
export type VisitTimes = { first: number; second: number; later: number; counts: [number, number, number] };

export function visitTimes(rows: Pick<Row, 'nth' | 'ms'>[]): VisitTimes {
  const of = (f: (nth: number) => boolean) => rows.filter((r) => f(r.nth)).map((r) => r.ms);
  const [a, b, c] = [of((n) => n === 1), of((n) => n === 2), of((n) => n >= 3)];
  return { first: median(a), second: median(b), later: median(c), counts: [a.length, b.length, c.length] };
}

/**
 * 同じ画面で n 手順を行ったときのモデルの時間の合計（first + second + (n − 2) × later。1手順なら first）が、
 * base より短くなる最小の n。maxSteps までになければ undefined
 */
export function breakEven(base: VisitTimes, other: VisitTimes, maxSteps = 50): number | undefined {
  const total = (t: VisitTimes, n: number) => (n === 1 ? t.first : t.first + t.second + (n - 2) * t.later);
  for (let n = 1; n <= maxSteps; n++) if (total(other, n) < total(base, n)) return n;
  return undefined;
}

/**
 * 同じ画面が続くときの時間の表（並べ方ごとに1行。reps は、繰り返しの1回ごとの記録）。
 * 何回目ごとの時間は、エラーの問題を除いて数える。時間の合計は、除かずに全部の問題で数える
 */
export function sameScreenTable(groups: { name: string; layout: string; reps: Row[][] }[], maxSteps = 50): string[] {
  const head = ['設定', '1回目', '2回目', '3回目以降', '問題数（1回目／2回目／3回目以降）', 'モデルの時間の合計（各回）', 'いまの形より得になるのは'];
  const lines = [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`];
  const timesOf = (g: (typeof groups)[number]) => visitTimes(g.reps.flat().filter((r) => r.err === undefined));
  const base = groups.find((g) => g.layout === 'current');
  for (const g of groups) {
    const all = g.reps.flat();
    const t = timesOf(g);
    const errors = all.filter((r) => r.err !== undefined).length;
    const n = base && g !== base ? breakEven(timesOf(base), t, maxSteps) : undefined;
    const cells = [
      g.name, ms(t.first), ms(t.second), ms(t.later),
      `${t.counts.join('／')}${errors ? `（エラー${errors}問）` : ''}`,
      g.reps.map((rows) => `${(rows.reduce((a, r) => a + r.ms, 0) / 1000).toFixed(1)}秒`).join('／'),
      !base || g === base ? '-' : n ? `同じ画面で${n}手順目から` : `得にならない（${maxSteps}手順まで）`,
    ];
    lines.push(`| ${cells.join(' | ')} |`);
  }
  return lines;
}
