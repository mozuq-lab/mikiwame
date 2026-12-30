// 問い合わせの並べ方の実験（C）に見込みがあるかを確かめる、捨てる前提の試し。
// 本体のコードは変えない。記録した画面の604問を、並べ方3つで1つのモデルに解かせる。
//
//   node layout-probe.mjs [モデル=strands-decider] [並べ方=current,pruned,screen] [出力の名前]
//
// 先に決めておく「見込みあり」の条件（strands-decider だけの構成、ID なし、埋め込み embeddinggemma、候補12）:
//   必須: 「採用して正解」が、いまの形より3問以上減らない。「誤って採用」が2問以上増えない（設計 7.6 の b）
//   かつ、次のどれか:
//     - 1位と2位の差が0.7未満の割合（2段目に回る割合）が、8ポイント以上下がる
//     - 「採用して正解」が6問以上増える
//     - 「誤って採用」が2問以上減る
//   8ポイントの根拠: 2026-12-19 のデモの実行では、2段目の時間はモデルの時間全体の約38%。
//   全体を10%縮めるには、2段目に回す数を約4分の1減らす必要がある（39% → 約29〜31%）。

import { readFileSync, writeFileSync } from 'node:fs';

const R = new URL('../../../', import.meta.url).pathname;
const { parseStep } = await import(R + 'src/steps.ts');
const { createDecider, margin, ranked, DeciderError } = await import(R + 'src/decider.ts');
const { createEmbedder } = await import(R + 'src/embed.ts');
const { DEFAULT_GROUND, buildGroundingRequest, ground, semanticExtra, pageHeader, sameDestination } = await import(R + 'src/ground.ts');
const { roleJa } = await import(R + 'src/prune.ts');

const MODEL = process.argv[2] ?? 'strands-decider';
const LAYOUTS = (process.argv[3] ?? 'current,pruned,screen').split(',');
const OUT = process.argv[4] ?? `layout-probe-${MODEL.replace(/[^a-z0-9]+/gi, '-')}`;
const DIR = new URL('.', import.meta.url).pathname;
const MIN_P = 0.5;
const MIN_MARGIN = 0.7;
const VERB = { click: 'クリック', fill: '入力', select: '選択', check: 'チェック', hover: 'マウスを乗せる' };

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
/** トークン数のおおよその見積もり（日本語は1文字1トークン、英数字は0.3） */
const estTokens = (s) => [...s].reduce((n, ch) => n + (ch.codePointAt(0) > 0x2e80 ? 1 : 0.3), 0);

/** 要素の説明のうち、操作しても変わらない部分（入力済みの値と状態を除いたもの） */
function stableDesc(c, maxLen = 110) {
  let head = `${roleJa(c.role)}「${clip(c.name || '(名前なし)', 36)}」`;
  if (c.href) head += ` → ${clip(c.href, 30)}`;
  if (c.hints?.length) head += ` ［${c.hints.join(' ')}］`;
  const parts = [head];
  if (c.options?.length) parts.push(`選択肢: ${clip(c.options.filter(Boolean).slice(0, 6).join('/'), 40)}`);
  if (c.context && c.context !== c.name) parts.push(`周辺: ${clip(c.context, 44)}`);
  if (c.section) parts.push(`区画: ${clip(c.section, 24)}`);
  if (c.region !== 'メイン') parts.push(c.region);
  return clip(parts.join(' ／ '), maxLen);
}

/** 選択肢の短い呼び名（役割と名前。変わる部分はこちらに付ける。同じ呼び名が並ぶときは見分けられる文字を足す） */
function shortLabels(shown) {
  const base = (c) => {
    let s = `${roleJa(c.role)}「${clip(c.name || '(名前なし)', 36)}」`;
    if (!c.name && c.hints?.length) s += ` ［${c.hints.join(' ')}］`;
    return s;
  };
  const vol = (c) => {
    const v = [];
    if (c.value && c.tag !== 'select') v.push(`入力済み: ${clip(c.value, 16)}`);
    if (c.states.length) v.push(c.states.join('・'));
    return v.length ? ` ／ ${v.join(' ／ ')}` : '';
  };
  const count = new Map();
  for (const c of shown) count.set(base(c), (count.get(base(c)) ?? 0) + 1);
  const out = {};
  const used = new Map();
  for (const c of shown) {
    let label = base(c);
    if (count.get(label) > 1) {
      const extra = c.context && c.context !== c.name ? `周辺: ${clip(c.context, 30)}` : c.section ? `区画: ${clip(c.section, 24)}` : c.region;
      label += ` ／ ${extra}`;
    }
    label += vol(c);
    const n = (used.get(label) ?? 0) + 1;
    used.set(label, n);
    if (n > 1) label += `（${n}つ目）`;
    out[c.id] = label;
  }
  return out;
}

function buildRequest(layout, snapshot, step, opts, extra, ctx) {
  const base = buildGroundingRequest(snapshot, step, opts, undefined, extra);
  const listed = layout === 'screen' ? snapshot.candidates : base.shown;
  const state = `${pageHeader(snapshot)}\n操作できる要素:\n${listed.map((c) => `${c.id} ${stableDesc(c)}`).join('\n')}`;
  if (layout === 'screen' && (snapshot.candidates.length > 40 || estTokens(state) > ctx / 2)) return { fellBack: true };
  const criteria = shortLabels(base.shown);
  if (opts.includeNone) criteria.none = '該当する要素がない';
  const verb = VERB[step.kind] ?? '操作';
  return {
    request: { state, questions: { target: { type: 'choice', instructions: `操作「${step.text}」を行うために${verb}する画面上の要素はどれか。`, criteria } } },
    shown: base.shown,
    criteria,
    fellBack: false,
  };
}

/** 本体の ground() と同じ後処理で、並べ方だけを変えて聞く */
async function groundWith(layout, decider, snapshot, step, opts) {
  if (layout === 'current') return { ...(await ground(decider, snapshot, step, opts)), fellBack: false };
  const { extra } = await semanticExtra(step, snapshot.candidates, opts);
  const built = buildRequest(layout, snapshot, step, opts, extra, decider.contextTokens ?? 4096);
  if (built.fellBack) return { ...(await ground(decider, snapshot, step, opts)), fellBack: true };
  let res;
  try {
    res = await decider.decide(built.request);
  } catch (e) {
    // 入力の上限を超えたら、いまの形（候補を減らす聞き直しつき）に切り替える
    if (e instanceof DeciderError && /HTTP 4(00|13)/.test(e.message)) return { ...(await ground(decider, snapshot, step, opts)), fellBack: true, overflow: true };
    throw e;
  }
  const a = res.answers.target;
  const candidate = a.choice === 'none' ? undefined : built.shown.find((c) => c.id === a.choice);
  let r = ranked(a);
  let probability = a.probabilities[a.choice] ?? 0;
  let gap = margin(a);
  const same = candidate ? built.shown.filter((c) => c.id !== candidate.id && sameDestination(c, candidate)).map((c) => c.id) : [];
  if (same.length) {
    probability += same.reduce((n, id) => n + (a.probabilities[id] ?? 0), 0);
    r = r.filter(([id]) => !same.includes(id));
    r[0] = [r[0][0], probability];
    gap = probability - (r[1]?.[1] ?? 0);
  }
  return { candidate, probability, margin: gap, ms: res.ms, inputTokens: res.inputTokens, model: res.model, fellBack: false };
}

const items = [];
for (const file of ['bench/public/fixtures.json', 'bench/public/demo-fixtures.json']) {
  for (const fx of JSON.parse(readFileSync(R + file, 'utf8'))) {
    const set = fx.site === 'demo' ? 'デモ' : fx.lang === 'ja' ? '公開・日本語' : '公開・英語';
    for (const c of fx.cases) items.push({ id: c.id, set, site: fx.site, page: fx.page, variant: c.variant, fx, step: c.step, expect: c.expect });
  }
}

if (process.env.LIMIT) items.splice(Number(process.env.LIMIT));
const decider = createDecider(MODEL);
await decider.warmup?.();
const opts = { ...DEFAULT_GROUND, embedder: createEmbedder('embeddinggemma') };
console.log(`モデル ${MODEL}（入力の上限 ${decider.contextTokens}）、${items.length} 問、並べ方 ${LAYOUTS.join(', ')}`);

const rows = [];
for (const layout of LAYOUTS) {
  const t0 = performance.now();
  process.stdout.write(`\n${layout}:`);
  let n = 0;
  for (const it of items) {
    const step = parseStep(it.step);
    try {
      const g = await groundWith(layout, decider, it.fx.snapshot, step, opts);
      const ok = Boolean(g.candidate && it.expect.includes(g.candidate.id));
      rows.push({ layout, id: it.id, set: it.set, site: it.site, page: it.page, variant: it.variant, ok, p: g.probability, margin: g.margin, chosenId: g.candidate?.id ?? 'none', ms: g.ms, inputTokens: g.inputTokens, fellBack: g.fellBack, overflow: Boolean(g.overflow), total: it.fx.snapshot.candidates.length });
    } catch (e) {
      rows.push({ layout, id: it.id, set: it.set, site: it.site, page: it.page, variant: it.variant, ok: false, p: 0, margin: 0, chosenId: 'error', ms: 0, fellBack: false, overflow: false, err: String(e.message).slice(0, 200), total: it.fx.snapshot.candidates.length });
    }
    if (++n % 50 === 0) process.stdout.write(` ${n}`);
  }
  console.log(`  （${((performance.now() - t0) / 1000).toFixed(0)}秒）`);
  writeFileSync(`${DIR}${OUT}.json`, JSON.stringify(rows));
}

const count = (xs, f) => xs.filter(f).length;
const lines = ['| 並べ方 | 対象 | 問題数 | 正解 | 採用して正解 | 誤って採用 | 止めた | 差0.7未満 | 入力トークン平均 | いまの形に切り替え | エラー | モデル時間の合計 |', '|---|---|---|---|---|---|---|---|---|---|---|---|'];
for (const layout of LAYOUTS) {
  for (const set of ['全体', 'デモ', '公開・日本語', '公開・英語']) {
    const g = rows.filter((r) => r.layout === layout && (set === '全体' || r.set === set));
    if (!g.length) continue;
    const tok = g.filter((r) => r.inputTokens).map((r) => r.inputTokens);
    lines.push(`| ${layout} | ${set} | ${g.length} | ${count(g, (r) => r.ok)} | ${count(g, (r) => r.ok && r.p >= MIN_P)} | ${count(g, (r) => !r.ok && r.p >= MIN_P && r.chosenId !== 'none' && r.chosenId !== 'error')} | ${count(g, (r) => r.p < MIN_P || r.chosenId === 'none')} | ${count(g, (r) => r.margin < MIN_MARGIN)}（${((count(g, (r) => r.margin < MIN_MARGIN) / g.length) * 100).toFixed(1)}%） | ${tok.length ? Math.round(tok.reduce((a, b) => a + b, 0) / tok.length) : '-'} | ${count(g, (r) => r.fellBack)} | ${count(g, (r) => r.chosenId === 'error')} | ${(g.reduce((n, r) => n + r.ms, 0) / 1000).toFixed(0)}秒 |`);
  }
}
const report = lines.join('\n');
console.log('\n' + report);
writeFileSync(`${DIR}${OUT}.md`, report + '\n');
