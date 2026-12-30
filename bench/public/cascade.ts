// 二段構えの結果を、1段目だけ・2段目だけで測った記録から計算する（Ollama は使わない）
//
//   node bench/public/cascade.ts --first <1段目の記録.json> --second <2段目の記録.json>
//                                [--check <二段構えをそのまま流した記録.json>] [--min-margin 0.7] [--out reports/bench] [--name cascade]
//
// 渡すのは、bench/public/run.ts を --id none で流した記録（計測IDを付けなければ、本番と同じ問い合わせなので、組み合わせられる）。
// 並べ方ごとに、問題ごとの答えを本体の二段構えと同じ決まりで選び、採用して正解・誤って採用・止めた・2段目に回す割合を出す。
// --check を付けると、二段構えをそのまま流した記録と、問題ごとに突き合わせる（この出し方の点検）。
// Ollama の答えの確率は、同じ問い合わせでも流すたびにわずかに変わるので、境目の問題は数問ずれる。

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { DEFAULT_MIN_MARGIN } from '../../src/decider.ts';
import { codeVersion, layoutName } from '../measure.ts';
import { checkLines, combineCascade, groundTable, runsJson, tally } from './tally.ts';
import type { Row, Run } from './tally.ts';

const { values: args } = parseArgs({
  options: {
    first: { type: 'string' },
    second: { type: 'string' },
    check: { type: 'string' },
    'min-margin': { type: 'string', default: String(DEFAULT_MIN_MARGIN) },
    out: { type: 'string', default: 'reports/bench' },
    name: { type: 'string', default: 'cascade' },
  },
});
if (!args.first || !args.second) {
  console.error('使い方: node bench/public/cascade.ts --first <1段目の記録.json> --second <2段目の記録.json> [--check <二段構えの記録.json>]');
  process.exit(1);
}
const minMargin = Number(args['min-margin']);

/**
 * 記録のファイルを読んで、並べ方ごとに分ける（同じ並べ方の記録が2つ以上あれば、どれを使うか決められないのでエラー）。
 * 並べ方は、記録に書いてある名前のまま扱う（2026-12 の記録には、そのあと消した並べ方 screen のものもある）
 */
function read(file: string): Map<string, Run> {
  const byLayout = new Map<string, Run>();
  for (const run of (JSON.parse(readFileSync(file, 'utf8')) as Run[]).filter((r) => r.ground.length)) {
    if (byLayout.has(run.layout)) throw new Error(`${file}: 並べ方「${layoutName(run.layout)}」の記録が2つ以上ある（モデル・絞り込み・回数を1つにして測った記録を渡す）`);
    byLayout.set(run.layout, run);
  }
  return byLayout;
}
const about = (file: string, runs: Map<string, Run>) => {
  const r = [...runs.values()][0];
  return `${file}（${r.model}／${r.embed === 'none' ? '字句のみ' : r.embed}、計測 ${r.startedAt}、コード ${r.commit}、計測ID ${r.idMode}）`;
};

const first = read(args.first);
const second = read(args.second);
const layouts = [...first.keys()].filter((l) => second.has(l));
if (!layouts.length) throw new Error('1段目と2段目の記録に、同じ並べ方のものがない');

const lines: string[] = [];
const out = (s = '') => {
  lines.push(s);
  console.log(s);
};
out(`\n- 1段目: ${about(args.first, first)}`);
out(`- 2段目: ${about(args.second, second)}`);
out(`- 決まり: 1段目の答えそのものの、1位と2位の差が ${minMargin} 未満なら、2段目の答えを取る（本体の二段構えと同じ）`);
for (const [file, runs] of [[args.first, first], [args.second, second]] as const) {
  if ([...runs.values()].some((r) => r.idMode !== 'none')) out(`- ⚠ ${file} は、計測IDを付けて測った記録。本番と違う問い合わせへの答えなので、計算は目安`);
}

const calc = new Map<string, { run: Run; mismatched: string[] }>();
for (const layout of layouts) {
  const a = first.get(layout)!;
  const b = second.get(layout)!;
  const { rows, mismatched } = combineCascade(a.ground, b.ground, minMargin);
  const model = `${a.model}>${b.model}`;
  // 入力の上限は、本体の二段構えと同じく、2つのうち小さいほう
  const ctx = [a.contextTokens, b.contextTokens].filter((x): x is number => typeof x === 'number');
  const run: Run = {
    config: `計算: ${model}／${a.embed === 'none' ? '字句のみ' : a.embed}／${layoutName(layout)}`, model, embed: a.embed, layout, rep: 1, idMode: a.idMode,
    commit: codeVersion(), startedAt: new Date().toISOString(), loaded: {}, contextTokens: ctx.length ? Math.min(...ctx) : undefined, ground: rows, judge: [],
  };
  calc.set(layout, { run, mismatched });
}

out(`\n## 二段構え（計算。${[...calc.values()][0].run.ground.length} 問、確率 0.5 未満は「止める」）\n`);
for (const l of groundTable([...calc.values()].map(({ run }) => ({ config: run.config, cascade: true, rows: run.ground })), { minMargin })) out(l);
out();
for (const [layout, { run, mismatched }] of calc) {
  const moved = run.ground.filter((r) => r.escalated).length;
  out(`- ${layoutName(layout)}: 2段目に回す ${moved} 問のうち、1段目と2段目で問い合わせが違った問題 ${mismatched.length}${mismatched.length ? `（${mismatched.join('、')}）。この問題は、そのまま流したときと同じになる保証がない` : ''}`);
}

// ---- 「いまの形」との差 ----
const signed = (d: number) => (d > 0 ? `+${d}` : d < 0 ? `−${-d}` : '±0');
const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '-');
const kinds: [string, (l: string) => Row[], boolean][] = [
  ['二段構え（計算）', (l) => calc.get(l)!.run.ground, true],
  [`${[...first.values()][0].model} だけ`, (l) => first.get(l)!.ground, false],
  [`${[...second.values()][0].model} だけ`, (l) => second.get(l)!.ground, false],
];
out(`\n## 「いまの形」との差（全体）\n`);
out(`| 構成 | 並べ方 | 採用して正解 | 誤って採用 | 止めた | 正解 | まとめる前の差${minMargin}未満（二段構えでは、2段目に回した数） |`);
out('|---|---|---|---|---|---|---|');
for (const [name, rowsOf, cascade] of kinds) {
  const base = layouts.includes('current') ? tally(rowsOf('current'), minMargin) : undefined;
  for (const layout of layouts) {
    const rows = rowsOf(layout);
    const t = tally(rows, minMargin);
    const cell = (n: number, b?: number) => (b === undefined || layout === 'current' ? String(n) : `${n}（${signed(n - b)}）`);
    const moved = cascade ? rows.filter((r) => r.escalated).length : t.lowRawMargin;
    out(`| ${name} | ${layoutName(layout)} | ${cell(t.acceptedCorrect, base?.acceptedCorrect)} | ${cell(t.acceptedWrong, base?.acceptedWrong)} | ${cell(t.stopped, base?.stopped)} | ${cell(t.correct, base?.correct)} | ${moved}（${pct(moved, t.n)}） |`);
  }
}

// ---- 点検 ----
if (args.check) {
  const real = read(args.check);
  out(`\n## 点検（二段構えをそのまま流した記録との突き合わせ）\n`);
  out(`- そのまま流した記録: ${about(args.check, real)}`);
  out('- Ollama の答えの確率は、同じ問い合わせでも流すたびにわずかに変わる。境目（確率 0.5、差のしきい値、ほぼ同じ確率の2つ）にある問題は、結果が入れ替わることがある');
  for (const [layout, r] of real) {
    const c = calc.get(layout);
    if (!c) {
      out(`- ${layoutName(layout)}: 計算のほうに、この並べ方がない`);
      continue;
    }
    for (const l of checkLines(layoutName(layout), c.run.ground, r.ground, first.get(layout)?.ground, minMargin)) out(l);
  }
}

mkdirSync(args.out!, { recursive: true });
const file = `${args.out}/${args.name}`;
writeFileSync(`${file}.md`, `# 二段構えの結果の計算\n${lines.join('\n')}\n`);
writeFileSync(`${file}.json`, runsJson([...calc.values()].map((c) => c.run)));
console.log(`\n${file}.md に保存`);
