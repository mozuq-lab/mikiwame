// 意思決定モデルの比較ベンチマーク
//
//   node bench/run.ts [--models strands-decider,tev1,...] [--topk 12] [--only ground|judge] [--limit N]
//
// 1. デモサイトを起動し、問題ごとの画面スナップショットを集める（全モデルに同じ入力を与えるため）
// 2. モデルごとに、要素選択（choice）と画面判定（noul）を順番に解かせ、正答率と遅延を測る

import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { startDemoServer } from '../demo-app/server.ts';
import { GROUND_CASES, JUDGE_CASES } from './cases.ts';
import type { Setup } from './cases.ts';
import { applySetup } from './setup.ts';
import { takeSnapshot } from '../src/snapshot.ts';
import type { PageSnapshot } from '../src/snapshot.ts';
import { createDecider } from '../src/decider.ts';
import type { Decider } from '../src/decider.ts';
import { DEFAULT_GROUND, buildGroundingRequest, ground, judge } from '../src/ground.ts';
import { scoreCandidates } from '../src/prune.ts';
import { parseStep, resolveStep } from '../src/steps.ts';
import { lockOrExit } from './lock.ts';

const { values: args } = parseArgs({
  options: {
    models: { type: 'string', default: 'strands-decider,tev1:0.8b,tev1,nimble,d1-omni:600m,d3:2b,d3:4b,pplx-decider-flash,clef-flash' },
    topk: { type: 'string', default: String(DEFAULT_GROUND.topK) },
    only: { type: 'string' },
    limit: { type: 'string' },
    out: { type: 'string', default: 'reports' },
    vision: { type: 'boolean', default: false },
    // 問い合わせの先頭に毎回違うIDを付け、Ollama 側のキャッシュに当たらない状態で速度を測る
    fresh: { type: 'boolean', default: false },
  },
});

const topK = Number(args.topk);
const models = args.models!.split(',').map((s) => s.trim()).filter(Boolean);
lockOrExit(`モデルの比較（bench/run.ts ${models.join(',')}）`);
const groundCases = args.only === 'judge' ? [] : GROUND_CASES.slice(0, args.limit ? Number(args.limit) : undefined);
const judgeCases = args.only === 'ground' ? [] : JUDGE_CASES.slice(0, args.limit ? Number(args.limit) : undefined);

// ---- 1. スナップショット収集 ----
const server = await startDemoServer(0);
const browser = await chromium.launch();
const snapshots = new Map<string, PageSnapshot>();
const screenshots = new Map<string, string>();
const keyOf = (s: Setup) => JSON.stringify(s);
const t0 = performance.now();
for (const c of [...groundCases, ...judgeCases]) {
  const key = keyOf(c.setup);
  if (snapshots.has(key)) continue;
  const context = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1280, height: 900 } });
  const page = await applySetup(context, server.url, c.setup);
  snapshots.set(key, await takeSnapshot(page));
  if (args.vision) screenshots.set(key, (await page.screenshot({ type: 'jpeg', quality: 60 })).toString('base64'));
  await context.close();
}
await browser.close();
await server.close();
console.log(`スナップショット ${snapshots.size} 画面を ${((performance.now() - t0) / 1000).toFixed(1)} 秒で収集`);

// ---- 2. 評価 ----
type GroundRow = { id: string; ok: boolean; inPool: boolean; p: number; margin: number; ms: number; chosen?: string; tokens?: number; err?: string; escalated?: boolean };
type JudgeRow = { id: string; ok: boolean; p: number; ms: number; err?: string; escalated?: boolean };
type Summary = {
  model: string; ground: GroundRow[]; judge: JudgeRow[];
};

const pct = (n: number, d: number) => (d ? ((n / d) * 100).toFixed(1) + '%' : '-');
const quant = (xs: number[], q: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

// 字句一致だけで1位を選んだ場合（モデルなし）の基準値
function lexicalBaseline(): Summary {
  const rows: GroundRow[] = groundCases.map((c) => {
    const snap = snapshots.get(keyOf(c.setup))!;
    const step = resolveStep(parseStep(c.step), {});
    const top = scoreCandidates(step, snap.candidates)[0]?.c;
    return { id: c.id, ok: Boolean(top?.qa && c.expect.includes(top.qa)), inPool: true, p: 1, margin: 1, ms: 0, chosen: top?.qa };
  });
  return { model: '(字句一致のみ)', ground: rows, judge: [] };
}

const results: Summary[] = [lexicalBaseline()];

/** 状態テキストの先頭に毎回違うIDを付ける（キャッシュ回避） */
function freshen(inner: Decider): Decider {
  let n = 0;
  const salt = Math.random().toString(36).slice(2, 8);
  return {
    name: inner.name,
    get vision() { return inner.vision; },
    get contextTokens() { return inner.contextTokens; },
    warmup: () => inner.warmup?.() ?? Promise.resolve(),
    decide: (req) => inner.decide({ ...req, state: `計測ID ${salt}-${n++}\n${req.state}` }),
  };
}

for (const spec of models) {
  const decider = args.fresh ? freshen(createDecider(spec)) : createDecider(spec);
  process.stdout.write(`\n${spec}: 読み込み中…`);
  try {
    await decider.warmup?.();
  } catch (e) {
    console.log(` 失敗: ${(e as Error).message}`);
    continue;
  }
  const summary: Summary = { model: args.vision && decider.vision ? `${spec}（画像あり）` : spec, ground: [], judge: [] };
  let n = 0;
  for (const c of groundCases) {
    const snap = snapshots.get(keyOf(c.setup))!;
    const step = resolveStep(parseStep(c.step), {});
    const { shown } = buildGroundingRequest(snap, step, { ...DEFAULT_GROUND, topK });
    const inPool = shown.some((x) => x.qa && c.expect.includes(x.qa));
    try {
      const g = await ground(decider, snap, step, { ...DEFAULT_GROUND, topK });
      const qa = g.candidate?.qa;
      summary.ground.push({ id: c.id, ok: Boolean(qa && c.expect.includes(qa)), inPool, p: g.probability, margin: g.margin, ms: g.ms, chosen: qa ?? (g.candidate ? g.candidate.name : 'none'), tokens: g.inputTokens, escalated: g.model.includes('→') });
    } catch (e) {
      summary.ground.push({ id: c.id, ok: false, inPool, p: 0, margin: 0, ms: 0, err: (e as Error).message.slice(0, 200) });
    }
    if (++n % 20 === 0) process.stdout.write(` ${n}`);
  }
  for (const c of judgeCases) {
    const snap = snapshots.get(keyOf(c.setup))!;
    try {
      const [v] = await judge(decider, snap, [c.assertion], { screenshot: screenshots.get(keyOf(c.setup)) });
      summary.judge.push({ id: c.id, ok: (v.p >= 0.5) === c.expect, p: v.p, ms: v.ms, escalated: v.model.includes('→') });
    } catch (e) {
      summary.judge.push({ id: c.id, ok: false, p: 0, ms: 0, err: (e as Error).message.slice(0, 200) });
    }
  }
  results.push(summary);
  const g = summary.ground;
  const j = summary.judge;
  console.log(` 要素選択 ${pct(g.filter((r) => r.ok).length, g.length)}（中央値 ${g.length ? quant(g.map((r) => r.ms), 0.5).toFixed(0) + "ms" : "-"}）／画面判定 ${pct(j.filter((r) => r.ok).length, j.length)}`);
}

// ---- 3. 集計 ----
const lines: string[] = [];
lines.push(`# 意思決定モデル比較（${new Date().toISOString().slice(0, 16)}、候補上位${topK}件）`, '');
lines.push(`要素選択 ${groundCases.length} 問（第1版・第2版）、画面判定 ${judgeCases.length} 問。遅延は1回の判断にかかった時間。`, '');
lines.push('| モデル | 要素選択 | 第1版 | 第2版 | 候補に正解が入った率 | 差0.5以上のときの正答率（該当率） | 中央値 | 平均 | p95 | 2段目に回した率 | 画面判定 | 判定の中央値 | エラー |');
lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of results) {
  const g = r.ground;
  const a = g.filter((x) => x.id.includes('-a-'));
  const b = g.filter((x) => x.id.includes('-b-'));
  const sure = g.filter((x) => x.margin >= 0.5);
  const errs = g.filter((x) => x.err).length + r.judge.filter((x) => x.err).length;
  const ms = (v: number) => (Number.isFinite(v) ? `${v.toFixed(0)}ms` : '-');
  const mean = g.length ? g.reduce((n, x) => n + x.ms, 0) / g.length : 0;
  const esc = r.model.includes('>') ? pct(g.filter((x) => x.escalated).length, g.length) : '-';
  lines.push(`| ${r.model} | ${pct(g.filter((x) => x.ok).length, g.length)} | ${pct(a.filter((x) => x.ok).length, a.length)} | ${pct(b.filter((x) => x.ok).length, b.length)} | ${pct(g.filter((x) => x.inPool).length, g.length)} | ${pct(sure.filter((x) => x.ok).length, sure.length)}（${pct(sure.length, g.length)}） | ${ms(quant(g.map((x) => x.ms), 0.5))} | ${ms(g.length ? mean : NaN)} | ${ms(quant(g.map((x) => x.ms), 0.95))} | ${esc} | ${pct(r.judge.filter((x) => x.ok).length, r.judge.length)} | ${r.judge.length ? quant(r.judge.map((x) => x.ms), 0.5).toFixed(0) + 'ms' : '-'} | ${errs} |`);
}
lines.push('');
for (const r of results.slice(1)) {
  const miss = r.ground.filter((x) => !x.ok);
  const jmiss = r.judge.filter((x) => !x.ok);
  lines.push(`<details><summary>${r.model} の誤答（要素選択 ${miss.length} 件・画面判定 ${jmiss.length} 件）</summary>`, '');
  for (const m of miss) {
    const c = GROUND_CASES.find((x) => x.id === m.id)!;
    lines.push(`- ${m.id}「${c.step}」 正解 ${c.expect.join('/')} → ${m.err ? 'エラー ' + m.err : `${m.chosen}（p=${m.p.toFixed(2)}${m.inPool ? '' : '、候補に正解なし'}）`}`);
  }
  for (const m of jmiss) {
    const c = JUDGE_CASES.find((x) => x.id === m.id)!;
    lines.push(`- ${m.id}「${c.assertion}」 正解 ${c.expect} → ${m.err ? 'エラー ' + m.err : `p=${m.p.toFixed(2)}`}`);
  }
  lines.push('', '</details>', '');
}
const md = lines.join('\n');
console.log('\n' + md);
mkdirSync(args.out!, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
writeFileSync(`${args.out}/bench-${stamp}.md`, md);
writeFileSync(`${args.out}/bench-${stamp}.json`, JSON.stringify({ topK, results }, null, 2));
console.log(`\n結果: ${args.out}/bench-${stamp}.md`);
