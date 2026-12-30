// 7.5 の計測（デモのシナリオ11本 × 3つの並べ方 × 3回）の、モデルの時間の内訳を出す。Ollama は使わない。
//   node reports/bench/prompt-layout-2026-12/timing/e2e-split.mjs            … e2e-steps.json から表を出す
//   node reports/bench/prompt-layout-2026-12/timing/e2e-split.mjs --collect  … 1回ごとの記録から e2e-steps.json を作り直してから、表を出す
// 1回ごとの記録（reports/e2e/<並べ方>-<回>/results.json）は Git に入れていないので、手順ごとの時間だけを e2e-steps.json に写してある。
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const W = fileURLToPath(new URL('../../../../', import.meta.url));
const HERE = fileURLToPath(new URL('./', import.meta.url));
const LAYOUTS = ['current', 'screen', 'pruned'];
const JA = { current: 'いまの形', screen: '画面の一覧', pruned: '絞った一覧' };
const round1 = (x) => Math.round(x * 10) / 10;

if (process.argv.includes('--collect')) {
  const passes = [];
  for (const round of [1, 2, 3]) for (const layout of LAYOUTS) {
    const r = JSON.parse(readFileSync(`${W}reports/e2e/${layout}-${round}/results.json`, 'utf8'));
    passes.push({
      layout, round, startedAt: r.startedAt, durationMs: round1(r.durationMs), stats: { ...r.stats, modelMs: round1(r.stats.modelMs) },
      scenarios: r.scenarios.map((sc) => ({
        name: sc.name, status: sc.status,
        // dismissed は、その手順で閉じた、じゃまな表示の数
        steps: sc.steps.map((s) => ({ index: s.index, kind: s.kind, status: s.status, via: s.via, model: s.model, modelCalls: s.modelCalls, modelMs: round1(s.modelMs), totalMs: round1(s.totalMs), dismissed: s.dismissed?.length ?? 0 })),
      })),
    });
  }
  const text = passes.map((p) => {
    const { scenarios, ...head } = p;
    const body = scenarios.map((sc) => `  {"name":${JSON.stringify(sc.name)},"status":${JSON.stringify(sc.status)},"steps":[\n${sc.steps.map((s) => `    ${JSON.stringify(s)}`).join(',\n')}\n  ]}`).join(',\n');
    return `${JSON.stringify(head).slice(0, -1)},"scenarios":[\n${body}\n]}`;
  }).join(',\n');
  writeFileSync(`${HERE}e2e-steps.json`, `[\n${text}\n]\n`);
}

const passes = JSON.parse(readFileSync(`${HERE}e2e-steps.json`, 'utf8'));
const summary = JSON.parse(readFileSync(`${HERE}../e2e.json`, 'utf8'));
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const sec = (ms) => `${(ms / 1000).toFixed(1)}秒`;
// 手順は、その手順の最後の問い合わせを、どちらの段が決めたかで分ける（2段目まで行くと、model が「strands-decider→d3:4b」になる）
const CATS = [
  ['要素を選ぶ・1段目だけで決まった', (s) => s.kind !== 'expect' && !s.model.includes('→')],
  ['要素を選ぶ・2段目まで行った', (s) => s.kind !== 'expect' && s.model.includes('→')],
  ['確認・1段目だけで決まった', (s) => s.kind === 'expect' && !s.model.includes('→')],
  ['確認・2段目まで行った', (s) => s.kind === 'expect' && s.model.includes('→')],
];

console.log('## 1回ごと（モデルを呼んだ手順だけ。手順の数・モデルの時間の合計）\n');
console.log(`| 並べ方 | 回 | ${CATS.map(([n]) => n).join(' | ')} | モデルを呼んだ手順 | うち、モデルを2回呼んだ手順 | 2段目に回した回数（e2e.json） | 2段目まで行った手順 |`);
console.log(`|---|---|${CATS.map(() => '---').join('|')}|---|---|---|---|`);
const per = {};
for (const p of passes) {
  const steps = p.scenarios.flatMap((sc) => sc.steps).filter((s) => s.via === 'model');
  const sum = steps.reduce((a, s) => a + s.modelMs, 0);
  if (Math.abs(sum - p.stats.modelMs) > 50) throw new Error(`${p.layout}-${p.round}: 手順の時間の合計が、記録の合計と合わない（${sum} と ${p.stats.modelMs}）`);
  const cells = CATS.map(([, f]) => { const sel = steps.filter(f); return { n: sel.length, ms: sel.reduce((a, s) => a + s.modelMs, 0) }; });
  (per[p.layout] ??= []).push(cells);
  const esc = summary.passes.find((x) => x.layout === p.layout && x.round === p.round).escalations;
  const twice = steps.filter((s) => s.modelCalls >= 2);
  if (twice.some((s) => !s.dismissed)) throw new Error('モデルを2回呼んだ手順に、じゃまな表示を閉じていないものがある');
  console.log(`| ${JA[p.layout]} | ${p.round} | ${cells.map((c) => `${c.n}手順・${sec(c.ms)}`).join(' | ')} | ${steps.length} | ${twice.length} | ${esc} | ${steps.filter((s) => s.model.includes('→')).length} |`);
}

console.log('\n## 並べ方ごと（3回の中央値。かっこの中は、1回ごとの「時間 ÷ 手順の数」の中央値）\n');
console.log(`| 手順 | ${LAYOUTS.map((l) => JA[l]).join(' | ')} |`);
console.log(`|---|${LAYOUTS.map(() => '---').join('|')}|`);
CATS.forEach(([name], i) => {
  const cell = (l) => {
    const xs = per[l].map((cells) => cells[i]);
    return `${median(xs.map((x) => x.n))}手順・${sec(median(xs.map((x) => x.ms)))}（1手順 ${sec(median(xs.map((x) => x.ms / x.n)))}）`;
  };
  console.log(`| ${name} | ${LAYOUTS.map(cell).join(' | ')} |`);
});
