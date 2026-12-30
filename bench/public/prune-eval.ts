// 絞り込みの比較：モデルに見せる上位 K 個に正解が残る割合（候補の再現率）
//
//   node bench/public/prune-eval.ts [--embed qwen3-embedding:0.6b,embeddinggemma,bge-m3] [--k 18]
//
// 意思決定モデルは呼ばない（埋め込みモデルだけ）。記録済みの画面を使う。

import { parseArgs } from 'node:util';
import { readFixturesOrExit } from './fixtures.ts';
import { parseStep } from '../../src/steps.ts';
import type { Step } from '../../src/steps.ts';
import { eligible, pruneCandidates, scoreCandidates } from '../../src/prune.ts';
import { createEmbedder, semanticScores } from '../../src/embed.ts';
import type { Candidate } from '../../src/snapshot.ts';
import { lockOrExit } from '../lock.ts';

const { values: args } = parseArgs({
  options: {
    embed: { type: 'string', default: 'qwen3-embedding:0.6b,embeddinggemma,bge-m3' },
    k: { type: 'string', default: '18' },
    fixtures: { type: 'string', default: 'bench/public/fixtures.json,bench/public/demo-fixtures.json' },
    verbose: { type: 'boolean', default: false },
  },
});
const K = Number(args.k);

type Case = { id: string; set: string; variant: string; step: Step; cands: Candidate[]; expect: string[] };
const cases: Case[] = [];
for (const f of readFixturesOrExit(args.fixtures!)) {
  for (const c of f.cases) {
    const set = f.site === 'demo' ? 'デモ' : f.lang === 'ja' ? '公開・日本語' : '公開・英語';
    cases.push({ id: c.id, set, variant: c.variant, step: parseStep(c.step), cands: f.snapshot.candidates, expect: c.expect });
  }
}
lockOrExit(`絞り込みの比較（bench/public/prune-eval.ts ${args.embed}）`);
const sets = ['デモ', '公開・日本語', '公開・英語'];

type Variant = { name: string; extra: (c: Case, cos?: Map<string, number>) => Map<string, number> | undefined; needs?: boolean };

function zmap(cos: Map<string, number>, ids: string[], w: number): Map<string, number> {
  const xs = ids.map((id) => cos.get(id) ?? 0);
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length) || 1;
  return new Map(ids.map((id) => [id, (w * ((cos.get(id) ?? 0) - mean)) / sd]));
}

const variants: Variant[] = [
  { name: '字句のみ（現状）', extra: () => undefined },
  { name: '意味のみ', extra: (_c, cos) => new Map([...cos!].map(([k, v]) => [k, 20 * v])), needs: true },
  { name: '字句＋意味 z×0.15', extra: (c, cos) => zmap(cos!, c.cands.map((x) => x.id), 0.15), needs: true },
  { name: '字句＋意味 z×0.3', extra: (c, cos) => zmap(cos!, c.cands.map((x) => x.id), 0.3), needs: true },
  { name: '字句＋意味 z×0.5', extra: (c, cos) => zmap(cos!, c.cands.map((x) => x.id), 0.5), needs: true },
  { name: '字句＋意味 z×0.8', extra: (c, cos) => zmap(cos!, c.cands.map((x) => x.id), 0.8), needs: true },
  { name: '字句＋意味 z×1.2', extra: (c, cos) => zmap(cos!, c.cands.map((x) => x.id), 1.2), needs: true },
];

function evaluate(v: Variant, cosOf?: (c: Case) => Map<string, number>) {
  const rows = cases.map((c) => {
    const extra = v.extra(c, cosOf?.(c));
    const pool = eligible(c.step, c.cands);
    const shown = pruneCandidates(c.step, c.cands, K, extra);
    const hit = c.expect.length > 0 && shown.some((x) => c.expect.includes(x.id));
    const ranked = scoreCandidates(c.step, pool, extra);
    const rank = ranked.findIndex((s) => c.expect.includes(s.c.id));
    return { c, hit, pruned: pool.length > K, rank };
  });
  return rows;
}

function summarize(name: string, rows: ReturnType<typeof evaluate>) {
  const cells: string[] = [];
  for (const s of [...sets, '全体']) {
    const r = rows.filter((x) => (s === '全体' || x.c.set === s) && x.pruned && x.c.expect.length);
    const hit = r.filter((x) => x.hit).length;
    cells.push(`${r.length ? ((hit / r.length) * 100).toFixed(1) : '-'}% (${r.length - hit})`);
  }
  const mrr = rows.filter((x) => x.pruned && x.c.expect.length && x.rank >= 0).reduce((a, x) => a + 1 / (x.rank + 1), 0) / rows.filter((x) => x.pruned && x.c.expect.length).length;
  console.log(`| ${name} | ${cells.join(' | ')} | ${mrr.toFixed(3)} |`);
  if (args.verbose) {
    for (const x of rows.filter((r) => r.pruned && r.c.expect.length && !r.hit)) console.log(`    落ちた: ${x.c.id} 「${x.c.step.text}」 順位 ${x.rank + 1}`);
  }
}

const total = cases.filter((c) => c.expect.length).length;
const pruned = cases.filter((c) => c.expect.length && eligible(c.step, c.cands).length > K).length;
console.log(`問題 ${cases.length}（正解の要素が取り出せているもの ${total}）。候補が ${K} 個を超えて絞り込みが働くもの ${pruned}\n`);
console.log(`| 絞り込み | ${sets.join(' | ')} | 全体 | MRR |`);
console.log(`|---|${sets.map(() => '---').join('|')}|---|---|`);
summarize('字句のみ（現状）', evaluate(variants[0]));

for (const model of args.embed!.split(',').filter(Boolean)) {
  const emb = createEmbedder(model);
  const cos = new Map<string, Map<string, number>>();
  const t0 = performance.now();
  // 絞り込みが働く問題だけ埋め込む
  for (const c of cases) {
    if (eligible(c.step, c.cands).length <= K) continue;
    cos.set(c.id + c.set, await semanticScores(emb, c.step.text, c.cands));
  }
  const ms = performance.now() - t0;
  console.log(`| **${model}**（${(ms / 1000).toFixed(1)}秒・${cos.size}問） | | | | | |`);
  for (const v of variants.slice(1)) summarize(`　${v.name}`, evaluate(v, (c) => cos.get(c.id + c.set) ?? new Map()));
}
