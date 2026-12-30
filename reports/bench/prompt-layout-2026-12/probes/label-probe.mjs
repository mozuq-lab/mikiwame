// 調整の案の下調べ（デモの問題だけ）：選択肢の呼び名の書き方を変えたら、デモで結果が変わった問題の答えがどう動くかを見る。
// 本体は変えない（本体が作った問い合わせの、選択肢の文字だけを、送る直前に差し替える）。解かせ方は計測と同じ solve()。使い捨て。
//   node reports/bench/prompt-layout-2026-12/probes/label-probe.mjs <問題id,…>
// 出るもの（このスクリプトと同じ場所）：label-probe-detail.txt（実際に送った問い合わせの全文）、label-probe.json、標準出力の結果の一覧
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const W = fileURLToPath(new URL('../../../../', import.meta.url));
const K = fileURLToPath(new URL('./', import.meta.url));
const { parseStep } = await import(W + 'src/steps.ts');
const { DEFAULT_GROUND } = await import(W + 'src/ground.ts');
const { describe, roleJa } = await import(W + 'src/prune.ts');
const { createDecider } = await import(W + 'src/decider.ts');
const { createEmbedder } = await import(W + 'src/embed.ts');
const { lockOrExit } = await import(W + 'bench/measure.ts');
const { solve } = await import(W + 'bench/public/solve.ts');
const want = (process.argv[2] ?? '').split(',').filter(Boolean);
lockOrExit(`調整の案の下調べ（デモの ${want.length} 問・呼び名の書き方を変えて聞く。約5分）`);
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const href = (c) => (c.href ? ` → ${clip(c.href, 30)}` : '');
const hints = (c) => (c.name && c.hints?.length ? ` ［${c.hints.join(' ')}］` : '');
// 呼び名の先頭（役割「名前」）の直後に、足す文字を入れる
const insert = (label, c, add) => {
  const head = `${roleJa(c.role)}「${clip(c.name || '(名前なし)', 36)}」`;
  if (!label.startsWith(head)) throw new Error(`呼び名の先頭が想定と違う: ${label}`);
  return head + add + label.slice(head.length);
};
const VARIANTS = {
  'そのまま': (label) => label,
  '+行き先': (label, c) => insert(label, c, href(c)),
  '+手がかり': (label, c) => insert(label, c, hints(c)),
  '+行き先と手がかり': (label, c) => insert(label, c, href(c) + hints(c)),
  'くわしい説明': (_label, c) => describe(c),
};
const LIST = '操作できる要素:';
const rec = new Map();
for (const run of JSON.parse(readFileSync(W + 'reports/bench/prompt-layout-2026-12/strands-decider.json', 'utf8'))) for (const r of run.ground) rec.set(`${run.layout}/${r.id}`, r);
// 試し流し用：PROBE_MODELS=lexical PROBE_EMBED=none で、Ollama なしで配線だけ確かめられる
const embedName = process.env.PROBE_EMBED ?? 'embeddinggemma';
const embedder = embedName === 'none' ? undefined : createEmbedder(embedName);
const deciders = (process.env.PROBE_MODELS ?? 'strands-decider,d3:4b').split(',').map((m) => createDecider(m));
for (const d of deciders) await d.warmup?.();
const out = [];
const detail = [];
// 送る直前に、選択肢の文字だけを差し替える包み。一覧のない問い合わせ（「いまの形」で聞くとき）は、そのまま送る
function withVariant(inner, make, candidates, sink) {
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
          criteria[id] = cand ? make(label, cand) : label;
        }
        sent = { ...req, questions: { ...req.questions, target: { ...q, criteria } } };
      }
      sink.req = sent;
      sink.base = req;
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
    const name = (id) => (!id || id === 'none' ? '該当なし' : `${id}「${cands.find((x) => x.id === id)?.name ?? '?'}」`);
    const head = `\n######## ${c.id}（${fx.page}・要素 ${cands.length} 個）「${c.step}」 正解 ${c.expect.map(name).join('／')}`;
    console.log(head);
    detail.push(head);
    for (const layout of ['current', 'pruned', 'screen']) {
      const opts = { ...DEFAULT_GROUND, embedder, layout };
      for (const [vname, make] of Object.entries(VARIANTS)) {
        if (layout === 'current' && vname !== 'そのまま') continue;
        let shownDetail = false;
        for (const d of deciders) {
          const sink = {};
          const r = await solve(withVariant(d, make, cands, sink), fx.snapshot, step, c.expect, opts);
          if (layout !== 'current' && r.asked !== layout) { if (d === deciders[0] && vname === 'そのまま') console.log(`  ${layout}: 「いまの形」で聞く画面なので、飛ばす`); continue; }
          if (!shownDetail) {
            shownDetail = true;
            const q = sink.req.questions.target;
            if (vname === 'そのまま') {
              const same = r.req === rec.get(`${layout}/${c.id}`)?.req;
              if (!same) console.log(`  ！ ${layout}: 記録の指紋と違う（${r.req}／${rec.get(`${layout}/${c.id}`)?.req}）`);
              detail.push(`--- ${layout}（記録の指紋と${same ? '同じ' : '違う'}）\n[state]\n${sink.req.state}\n[質問] ${q.instructions}\n[選択肢]`);
              for (const [k, v] of Object.entries(q.criteria)) detail.push(`  ${k}: ${v}`);
            } else {
              const base = sink.base.questions.target.criteria;
              const changed = Object.keys(q.criteria).filter((id) => q.criteria[id] !== base[id]);
              detail.push(`  ・${layout}／${vname}（変わった選択肢 ${changed.length}）`);
              for (const id of changed) detail.push(`      ${id}: ${q.criteria[id]}`);
            }
          }
          const cls = r.p < 0.5 || !r.chosenId ? '止めた' : r.ok ? '採用して正解' : '誤って採用';
          out.push({ id: c.id, layout, variant: vname, model: d.name, cls, ok: r.ok, chosenId: r.chosenId ?? 'none', p: r.p, margin: r.margin, rawMargin: r.rawMargin, inputTokens: r.inputTokens, req: r.req });
          console.log(`  ${layout.padEnd(7)} ${vname.padEnd(9, '　')} ${d.name.padEnd(15)} ${cls.padEnd(6, '　')} p=${r.p.toFixed(3)} 差=${r.rawMargin.toFixed(3)} 入力 ${r.inputTokens} → ${name(r.chosenId)}`);
        }
      }
    }
  }
}
writeFileSync(K + 'label-probe.json', JSON.stringify(out, null, 1));
writeFileSync(K + 'label-probe-detail.txt', detail.join('\n') + '\n');
console.log(new Date().toISOString(), '終わり');
