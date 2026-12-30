// 下調べ その2（デモの問題だけ）：一覧の並べ方の state に「これから行う操作」の行を足したら、答えがどう動くかを見る。
// 本体は変えない（本体が作った問い合わせの state と選択肢の文字を、送る直前に差し替える）。解かせ方は計測と同じ solve()。使い捨て。
//   node reports/bench/prompt-layout-2026-12/probes/state-probe.mjs <問題id,…>
// 出るもの（このスクリプトと同じ場所）：state-probe-detail.txt（変えた問い合わせの全文）、state-probe.json、標準出力の結果の一覧
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const W = fileURLToPath(new URL('../../../../', import.meta.url));
const K = fileURLToPath(new URL('./', import.meta.url));
const { parseStep } = await import(W + 'src/steps.ts');
const { DEFAULT_GROUND, buildGroundingRequest } = await import(W + 'src/ground.ts');
const { describe } = await import(W + 'src/prune.ts');
const { createDecider } = await import(W + 'src/decider.ts');
const { createEmbedder } = await import(W + 'src/embed.ts');
const { lockOrExit } = await import(W + 'bench/measure.ts');
const { solve } = await import(W + 'bench/public/solve.ts');
const want = (process.argv[2] ?? '').split(',').filter(Boolean);
lockOrExit(`調整の案の下調べ その2（デモの ${want.length} 問・state に操作の行を足して聞く。約3分）`);
const LIST = '操作できる要素:';
// state の変え方：op は「いまの形」の state にある「これから行う操作: …」の行そのもの
const VARIANTS = {
  'そのまま': { state: (s) => s, label: (l) => l },
  '操作の行を末尾に': { state: (s, op) => `${s}\n${op}`, label: (l) => l },
  '操作の行を一覧の前に': { state: (s, op) => s.replace(LIST, `${op}\n${LIST}`), label: (l) => l },
  '末尾に＋くわしい説明': { state: (s, op) => `${s}\n${op}`, label: (_l, c) => describe(c) },
};
const embedName = process.env.PROBE_EMBED ?? 'embeddinggemma';
const embedder = embedName === 'none' ? undefined : createEmbedder(embedName);
const deciders = (process.env.PROBE_MODELS ?? 'strands-decider,d3:4b').split(',').map((m) => createDecider(m));
for (const d of deciders) await d.warmup?.();
const out = [];
const detail = [];
function withVariant(inner, v, candidates, op, sink) {
  return {
    name: inner.name,
    get vision() { return inner.vision; },
    get contextTokens() { return inner.contextTokens; },
    async decide(req) {
      const q = req.questions.target;
      let sent = req;
      if (req.state.includes(LIST)) {
        const criteria = {};
        for (const [id, label] of Object.entries(q.criteria)) {
          const cand = candidates.find((x) => x.id === id);
          criteria[id] = cand ? v.label(label, cand) : label;
        }
        sent = { ...req, state: v.state(req.state, op), questions: { ...req.questions, target: { ...q, criteria } } };
      }
      sink.req = sent;
      return inner.decide(sent);
    },
  };
}
console.log(new Date().toISOString(), '開始');
for (const fx of JSON.parse(readFileSync(W + 'bench/public/demo-fixtures.json', 'utf8'))) {
  for (const c of fx.cases) {
    if (!want.includes(c.id)) continue;
    const step = parseStep(c.step);
    const cands = fx.snapshot.candidates;
    const cur = buildGroundingRequest(fx.snapshot, step, { ...DEFAULT_GROUND, layout: 'current' }).request.state;
    const op = cur.split('\n').find((l) => l.startsWith('これから行う操作:'));
    if (!op) throw new Error('「これから行う操作」の行が見つからない: ' + cur);
    const name = (id) => (!id || id === 'none' ? '該当なし' : `${id}「${cands.find((x) => x.id === id)?.name ?? '?'}」`);
    const head = `\n######## ${c.id}（${fx.page}・要素 ${cands.length} 個）「${c.step}」 正解 ${c.expect.map(name).join('／')}｜足す行「${op}」`;
    console.log(head);
    detail.push(head);
    for (const layout of ['pruned', 'screen']) {
      const opts = { ...DEFAULT_GROUND, embedder, layout };
      for (const [vname, v] of Object.entries(VARIANTS)) {
        let shown = false;
        for (const d of deciders) {
          const sink = {};
          const r = await solve(withVariant(d, v, cands, op, sink), fx.snapshot, step, c.expect, opts);
          // solve() の「聞いた並べ方」は state の文字で見分けるので、state を変えたときは当てにならない。一覧があるかどうかで見る
          if (!sink.req.state.includes(LIST)) { if (d === deciders[0] && vname === 'そのまま') console.log(`  ${layout}: 「いまの形」で聞く画面なので、飛ばす`); continue; }
          if (!shown && vname !== 'そのまま') { shown = true; detail.push(`--- ${layout}／${vname}\n[state]\n${sink.req.state}\n[選択肢]`); for (const [k, x] of Object.entries(sink.req.questions.target.criteria)) detail.push(`  ${k}: ${x}`); }
          const cls = r.p < 0.5 || !r.chosenId ? '止めた' : r.ok ? '採用して正解' : '誤って採用';
          out.push({ id: c.id, layout, variant: vname, model: d.name, cls, ok: r.ok, chosenId: r.chosenId ?? 'none', p: r.p, margin: r.margin, rawMargin: r.rawMargin, inputTokens: r.inputTokens });
          console.log(`  ${layout.padEnd(7)} ${vname.padEnd(11, '　')} ${d.name.padEnd(15)} ${cls.padEnd(6, '　')} p=${r.p.toFixed(3)} 差=${r.rawMargin.toFixed(3)} 入力 ${r.inputTokens} → ${name(r.chosenId)}`);
        }
      }
    }
  }
}
writeFileSync(K + 'state-probe.json', JSON.stringify(out, null, 1));
writeFileSync(K + 'state-probe-detail.txt', detail.join('\n') + '\n');
console.log(new Date().toISOString(), '終わり');
