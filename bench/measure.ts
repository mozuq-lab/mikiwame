// 計測スクリプトに共通の道具
//
// - ロック：Ollama に問い合わせて精度や時間を測る作業は、1度に1つ（中身は bench/lock.ts。ここからも、同じ名前で使える）
// - 計測ID：問い合わせの state の先頭に付けて、Ollama に残った計算や答えが効くかどうかを切り替える
// - 載っているモデル：Ollama の /api/ps を読んで、記録に書く

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Decider } from '../src/decider.ts';
import { LAYOUTS } from '../src/ground.ts';
import type { Layout } from '../src/ground.ts';

export { MEASURE_LOCK, acquireMeasureLock, lockOrExit } from './lock.ts';
export type { MeasureLock } from './lock.ts';

// ---- 計測ID ----

/** 問い合わせに付ける計測ID。each: 問い合わせごとに違う／run: 1回の計測で1つ／none: 付けない（本番と同じ問い合わせ） */
export const ID_MODES = ['each', 'run', 'none'] as const;
export type IdMode = (typeof ID_MODES)[number];

export function parseIdMode(s: string): IdMode {
  if (!(ID_MODES as readonly string[]).includes(s)) throw new Error(`ID の付け方は ${ID_MODES.join('・')} のどれか（指定: ${s}）`);
  return s as IdMode;
}

/**
 * 問い合わせの state の先頭に計測IDを付ける意思決定モデルを返す。
 * - each: Ollama に残った計算も答えも、一切効かない（1回ごとの時間を測るとき）
 * - run:  前の計測のぶんは効かず、この計測の中では、先頭が同じ問い合わせの計算を使い回せる
 * - none: 何も付けない。本番と同じ問い合わせになる（精度を測るとき）。答えの確率は、Ollama が前の計算をどこまで使い回したかで、わずかに変わる
 */
export function withMeasureId(inner: Decider, mode: IdMode, salt = Math.random().toString(36).slice(2, 8)): Decider {
  if (mode === 'none') return inner;
  let n = 0;
  return {
    name: inner.name,
    get vision() {
      return inner.vision;
    },
    get contextTokens() {
      return inner.contextTokens;
    },
    warmup: () => inner.warmup?.() ?? Promise.resolve(),
    decide: (req) => inner.decide({ ...req, state: `計測ID ${mode === 'each' ? `${salt}-${n++}` : salt}\n${req.state}` }),
  };
}

/**
 * シナリオ全体の計測（bench/e2e.ts）で、--id を指定しなかったときの、ID の付け方。
 * - 並べ方を回して初回の時間を比べるとき（--layouts）は run（1回流すごとに1つ）。ID を付けないと、2巡目からは、
 *   前の巡と同じ問い合わせをもう一度送ることになり、Ollama に残った計算や答えが効いて、「初回」の時間ではなくなる
 * - --fresh を付けたら each
 * - どちらでもなければ、いままでどおり none
 */
export function defaultE2eIdMode(opts: { layouts: boolean; fresh: boolean }): IdMode {
  if (opts.fresh) return 'each';
  return opts.layouts ? 'run' : 'none';
}

// ---- 並べ方 ----

export const LAYOUT_JA: Record<Layout, string> = { current: 'いまの形', pruned: '絞った一覧' };

/**
 * 試して採用せず、コードから消した並べ方の、表に出す名前。
 * 2026-12 の記録（reports/bench/prompt-layout-2026-12/）には残っていて、その記録を読む計算（bench/public/cascade.ts）が
 * 表に出すので、名前だけを持っておく。選ぶことはできない（parseLayouts はエラーにする）
 */
const RETIRED_LAYOUT_JA: Record<string, string | undefined> = { screen: '画面の一覧' };

/** 記録に書いてある並べ方の名前を、表に出す名前にする（知らない名前は、そのまま出す） */
export function layoutName(layout: string): string {
  return (LAYOUT_JA as Record<string, string | undefined>)[layout] ?? RETIRED_LAYOUT_JA[layout] ?? layout;
}

/** "current,pruned" の形の指定を読む */
export function parseLayouts(s: string): Layout[] {
  const names = s.split(',').map((x) => x.trim()).filter(Boolean);
  if (!names.length) throw new Error(`並べ方を1つ以上指定する（${LAYOUTS.join('・')}）`);
  for (const name of names) {
    if (!(LAYOUTS as readonly string[]).includes(name)) throw new Error(`並べ方は ${LAYOUTS.join('・')} のどれか（指定: ${name}）`);
  }
  return names as Layout[];
}

/** 並べ方などを、順番を回しながら rounds 回ずつ並べる（a → b → c → a → …。時間のゆらぎが、どれか1つに偏らないように） */
export function rotation<T>(items: T[], rounds: number): { item: T; round: number }[] {
  return Array.from({ length: rounds }, (_, r) => items.map((item) => ({ item, round: r + 1 }))).flat();
}

// ---- 載っているモデル ----

const ollamaUrl = (baseUrl?: string) => (baseUrl ?? process.env.MIKIWAME_OLLAMA_URL ?? 'http://127.0.0.1:11434').replace(/\/$/, '');
const bare = (model: string) => model.replace(/:latest$/, '');

/** この道具が使うモデル。計測の前に、使わないものは外してよい。これ以外が載っていたら、外さずに記録に書く */
const JEV_MODELS = ['strands-decider', 'd3:4b', 'embeddinggemma'];

/** いま Ollama に載っているモデルの名前。聞けなければ undefined */
export async function loadedModels(baseUrl?: string): Promise<string[] | undefined> {
  try {
    const res = await fetch(ollamaUrl(baseUrl) + '/api/ps', { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return undefined;
    return ((await res.json()) as { models?: { name: string }[] }).models?.map((m) => m.name) ?? [];
  } catch {
    return undefined;
  }
}

/** Ollama の版。聞けなければ undefined */
export async function ollamaVersion(baseUrl?: string): Promise<string | undefined> {
  try {
    const res = await fetch(ollamaUrl(baseUrl) + '/api/version', { signal: AbortSignal.timeout(5000) });
    return res.ok ? ((await res.json()) as { version?: string }).version : undefined;
  } catch {
    return undefined;
  }
}

/** モデルの指定（"strands-decider>d3:4b" など）と埋め込みの指定から、Ollama に載せるモデルの名前を取り出す */
export function modelsOf(spec: string, embed: string): string[] {
  const deciders = spec.split('>').map((s) => s.trim()).filter((s) => s && s !== 'lexical').map((s) => s.replace(/^gen:/, ''));
  return [...deciders, ...(embed && embed !== 'none' ? [embed] : [])];
}

/** needed のうち、載っていないもの */
export function missingModels(needed: string[], loaded: string[]): string[] {
  const have = new Set(loaded.map(bare));
  return needed.filter((m) => !have.has(bare(m)));
}

/** 載っているもののうち、mikiwame のモデルでないもの */
export function otherModels(loaded: string[]): string[] {
  return loaded.filter((m) => !JEV_MODELS.includes(bare(m)));
}

// ---- 数え方 ----

export function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** ばらつき：最大と最小の差を、中央値で割ったもの */
export function spread(xs: number[]): number {
  return (Math.max(...xs) - Math.min(...xs)) / median(xs);
}

// ---- シナリオ全体の計測（並べ方ごとの初回）のまとめ ----

/** シナリオ全体を1回流した結果（bench/e2e.ts --layouts） */
export type LayoutPass = {
  layout: Layout;
  round: number;
  passed: number;
  scenarios: number;
  /** モデルの時間の合計（ミリ秒） */
  modelMs: number;
  /** 全体の時間（ミリ秒） */
  durationMs: number;
  modelCalls: number;
  /** 二段構えで、2段目に回した回数 */
  escalations: number;
  /** 終わったときに Ollama に載っていたモデル（聞けなかったときはない） */
  loadedEnd?: string[];
};

/** 計測ID が run でないとき、並べ方ごとの初回の時間を判定に使えない理由 */
const NOT_RUN_ID: Record<Exclude<IdMode, 'run'>, string> = {
  none: '2巡目からは、前の巡と同じ問い合わせをもう一度送るので、Ollama に残った計算や答えが効きうる',
  each: '問い合わせごとに ID が違うので、その回の中での、前の問い合わせの計算の使い回しも効かない',
};

/**
 * 並べ方ごとの初回の計測の表：1回ごとの表、並べ方ごとのまとめ、この機械の時間を判定に使えるかどうか。
 * 使えるのは、計測に使うモデルが毎回同時に載っていて、「いまの形」が毎回全部通り、「いまの形」のばらつきが10%以下のとき。
 * ただし、計測ID が run（1回流すごとに1つ）でなければ、3つの条件に依らず、使えない
 */
export function layoutPassTables(passes: LayoutPass[], needed: string[], idMode: IdMode): string[] {
  const sec = (x: number) => `${(x / 1000).toFixed(1)}秒`;
  // 割合（モデルを使わない設定では時間が0で、割れない）
  const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '-');
  const lines = [
    '| 並べ方 | 回 | 成功 | モデルの時間の合計 | 全体の時間 | モデル呼び出し | 2段目に回した | 終わったとき載っていたモデル |',
    '|---|---|---|---|---|---|---|---|',
    ...passes.map((p) => `| ${LAYOUT_JA[p.layout]} | ${p.round} | ${p.passed}/${p.scenarios} | ${sec(p.modelMs)} | ${sec(p.durationMs)} | ${p.modelCalls} | ${p.escalations} | ${p.loadedEnd ? p.loadedEnd.join('、') || 'なし' : '不明'} |`),
    '',
    '| 並べ方 | 成功（各回） | モデルの時間の合計（中央値） | いまの形との比 | 最小〜最大 | ばらつき |',
    '|---|---|---|---|---|---|',
  ];
  const of = (layout: Layout) => passes.filter((p) => p.layout === layout);
  const current = of('current');
  const base = current.length ? median(current.map((p) => p.modelMs)) : undefined;
  for (const layout of new Set(passes.map((p) => p.layout))) {
    const mine = of(layout);
    const times = mine.map((p) => p.modelMs);
    const mid = median(times);
    lines.push(`| ${LAYOUT_JA[layout]} | ${mine.map((p) => `${p.passed}/${p.scenarios}`).join('・')} | ${sec(mid)} | ${layout === 'current' || base === undefined ? '-' : pct(mid / base)} | ${(Math.min(...times) / 1000).toFixed(1)}〜${sec(Math.max(...times))} | ${pct(spread(times))} |`);
  }
  const unloaded = passes.flatMap((p) => {
    const where = `${LAYOUT_JA[p.layout]} ${p.round}回目`;
    if (!p.loadedEnd) return [`${where}: Ollama に聞けなかった`];
    const missing = missingModels(needed, p.loadedEnd);
    return missing.length ? [`${where}: ${missing.join('、')} が載っていなかった`] : [];
  });
  const failed = current.filter((p) => p.passed < p.scenarios).map((p) => `${p.round}回目 ${p.passed}/${p.scenarios}`);
  const wobble = current.length >= 2 ? spread(current.map((p) => p.modelMs)) : undefined;
  const okLoaded = unloaded.length === 0;
  const okPassed = current.length > 0 && failed.length === 0;
  const okWobble = wobble !== undefined && wobble <= 0.1;
  const wobbleNote = wobble === undefined ? '分からない（「いまの形」を2回以上測っていない）' : !Number.isFinite(wobble) ? '分からない（モデルの時間が0）' : `${okWobble ? 'はい' : 'いいえ'}（${pct(wobble)}）`;
  lines.push(
    '',
    'この機械の時間を判定に使えるか（3つとも「はい」なら使える）:',
    `- 計測に使うモデル（${needed.join('、') || 'なし'}）が、毎回の終わりに同時に載っていた: ${okLoaded ? 'はい' : `いいえ（${unloaded.join('／')}）`}`,
    `- 「いまの形」が、毎回全部のシナリオを通った: ${okPassed ? 'はい' : current.length ? `いいえ（${failed.join('、')}）` : '分からない（「いまの形」を測っていない）'}`,
    `- 「いまの形」のモデルの時間の合計のばらつき（最大と最小の差÷中央値）が10%以下: ${wobbleNote}`,
  );
  if (idMode !== 'run') {
    lines.push(`- 計測ID が run でない（${idMode}）ので、この計測の時間は判定に使えない: ${NOT_RUN_ID[idMode]}`, '→ 使えない（--id run で測り直す）');
    return lines;
  }
  lines.push(okLoaded && okPassed && okWobble ? '→ 使える' : '→ 使えない（36GBの Mac で測り直す）');
  return lines;
}

/** 計測に使ったコードの版（コミットの短い番号。src と bench に、コミットしていない変更があれば印を付ける） */
export function codeVersion(root = fileURLToPath(new URL('..', import.meta.url))): string {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    return git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain', '--untracked-files=no', '--', 'src', 'bench') ? '+変更あり' : '');
  } catch {
    return '不明';
  }
}
