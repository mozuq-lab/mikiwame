// シナリオ全体を条件を変えて流し、成功数と時間を比べる
//
//   node bench/e2e.ts [--model strands-decider>d3:4b] [--baseline gen:qwen3.5:4b] [--repeat 1]
//   node bench/e2e.ts --layouts current,pruned [--rounds 3] [--id run] [--require-loaded] [--summary 出力の名前]
//
//   初回      キャッシュなし。すべての要素をモデルで選ぶ
//   2回目     初回のキャッシュを使う
//   第2版     ラベルとDOMを変えた画面に、第1版で作ったキャッシュのまま流す（自己修復）
//   比較      生成LLMで初回と同じ条件
//
// --layouts を付けると、問い合わせの並べ方（実験用）を回しながら（いまの形 → 絞った一覧 → いまの形 → …）、
// 「初回」の条件だけを繰り返し流して、モデルの時間の合計を比べる。reports/e2e/summary.md は書き換えない。
// 問い合わせに付ける計測ID（--id）: none（付けない）／each（問い合わせごと。--fresh と同じ）／run（1回流すごとに1つ。
// 前の回の計算は効かず、その回の中では、先頭が同じ問い合わせの計算を使い回せる）。
// 指定しなければ、--layouts のときは run、--fresh のときは each、どちらでもなければ none。
// --layouts の時間を判定に使えるのは、run で測ったときだけ（まとめの「使えるか」に出る）。
// Ollama に問い合わせる計測は1度に1つ。始めるときにロック（~/.mikiwame/measure.lock）を取る。

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { startDemoServer } from '../demo-app/server.ts';
import { CascadeDecider, createDecider } from '../src/decider.ts';
import { createEmbedder } from '../src/embed.ts';
import { DEFAULT_GROUND } from '../src/ground.ts';
import type { Layout } from '../src/ground.ts';
import { loadScenarios } from '../src/scenario.ts';
import { runScenarios } from '../src/runner.ts';
import type { RunResult } from '../src/runner.ts';
import { formatScenario, writeReports } from '../src/report.ts';
import { LAYOUT_JA, codeVersion, defaultE2eIdMode, layoutPassTables, loadedModels, lockOrExit, missingModels, modelsOf, otherModels, parseIdMode, parseLayouts, rotation, withMeasureId } from './measure.ts';
import type { LayoutPass } from './measure.ts';

const { values: a } = parseArgs({
  options: {
    model: { type: 'string', default: process.env.MIKIWAME_MODEL ?? 'strands-decider>d3:4b' },
    baseline: { type: 'string' },
    // 比較用のモデルだけを流す
    'baseline-only': { type: 'boolean', default: false },
    workers: { type: 'string', default: '4' },
    embed: { type: 'string', default: 'embeddinggemma' },
    'min-margin': { type: 'string' },
    out: { type: 'string', default: 'reports/e2e' },
    verbose: { type: 'boolean', default: false },
    // 問い合わせの先頭に毎回違うIDを付けて、Ollama に残った答えが返らない条件で測る（変更の前後を比べるとき）
    fresh: { type: 'boolean', default: false },
    // 問い合わせに付ける計測ID（none・each・run）。指定しなければ、--layouts のときは run、--fresh のときは each、どちらでもなければ none
    id: { type: 'string' },
    // 問い合わせの並べ方（実験用）。指定すると、並べ方を回しながら「初回」の条件だけを流す
    layouts: { type: 'string' },
    // --layouts のとき、並べ方ごとに何回流すか
    rounds: { type: 'string', default: '3' },
    // 計測に使うモデルが、同時に Ollama に載っていなければ、測らずに終わる（終了コード3）
    'require-loaded': { type: 'boolean', default: false },
    // --layouts のときの、まとめの出力先（拡張子なし）。指定しなければ reports/bench/e2e-layout-<日時>
    summary: { type: 'string' },
  },
});

const idMode = parseIdMode(a.id ?? defaultE2eIdMode({ layouts: Boolean(a.layouts), fresh: Boolean(a.fresh) }));
const layouts = a.layouts ? parseLayouts(a.layouts) : undefined;
/** 指定の誤りを伝えて、測らずに終わる */
function usage(message: string): never {
  console.error(message);
  process.exit(2);
}
if (!/^[1-9]\d*$/.test(a.rounds!)) usage(`--rounds は1以上の整数で指定する（指定: ${a.rounds}）`);
if (layouts && (a.baseline || a['baseline-only'])) usage('--baseline は、--layouts といっしょには使えない（並べ方の比較では、比較用のモデルを流さない）');
lockOrExit(`シナリオ全体の計測（bench/e2e.ts ${a.model}${layouts ? `／${layouts.map((l) => LAYOUT_JA[l]).join('・')}／${a.rounds}回ずつ` : ''}／ID ${idMode}）`);

const scenarios = loadScenarios(['scenarios']);
const server = await startDemoServer(0);
const cacheFile = `${a.out}/cache.json`;
mkdirSync(a.out!, { recursive: true });
rmSync(cacheFile, { force: true });

type Row = { label: string; model: string; run: RunResult };
const rows: Row[] = [];

/** シナリオ全体を1回流す。escalations は、二段構えで2段目に回した回数 */
async function pass(label: string, model: string, opts: { cache: boolean; cookies?: Record<string, string>; layout?: Layout }): Promise<{ run: RunResult; escalations: number }> {
  server.reset();
  const inner = createDecider(model, a['min-margin'] ? { minMargin: Number(a['min-margin']) } : {});
  // 計測IDは、1回流すごとに新しくする
  const decider = withMeasureId(inner, idMode);
  const run = await runScenarios(scenarios, {
    baseUrl: server.url, decider, workers: Number(a.workers), headed: false, cookies: opts.cookies ?? {},
    cacheFile: opts.cache ? cacheFile : undefined, reportDir: `${a.out}/${label}`, screenshots: true, trace: false,
    agent: { useCache: opts.cache, ground: { ...DEFAULT_GROUND, embedder: a.embed === 'none' ? undefined : createEmbedder(a.embed!), layout: opts.layout } },
  });
  rows.push({ label, model: decider.name, run });
  writeReports(run, `${a.out}/${label}`);
  const s = run.stats;
  console.log(`${label}: ${s.passed}/${s.scenarios} 成功・${(run.durationMs / 1000).toFixed(1)}秒・モデル呼び出し ${s.modelCalls} 回（平均 ${(s.modelMs / Math.max(1, s.modelCalls)).toFixed(0)}ms）・キャッシュ ${s.cacheHits}・自己修復 ${s.healed}`);
  for (const r of run.scenarios) if (r.status === 'failed' || a.verbose) console.log(formatScenario(r, true));
  return { run, escalations: inner instanceof CascadeDecider ? inner.escalations : 0 };
}

if (layouts) {
  await layoutPasses(layouts);
  await server.close();
  process.exit(0);
}

/** 並べ方を回しながら、「初回」の条件（ロケータのキャッシュなし）だけを流して、モデルの時間の合計を比べる */
async function layoutPasses(layouts: Layout[]) {
  const needed = modelsOf(a.model!, a.embed!);
  const startedAt = new Date().toISOString();
  // 読み込みの時間を1回目に入れないように、先にモデルと埋め込みを読み込んでおく
  await createDecider(a.model!).warmup?.();
  if (a.embed !== 'none') await createEmbedder(a.embed!).query('warmup').catch(() => undefined);
  const loadedStart = await loadedModels();
  if (a['require-loaded']) {
    const missing = loadedStart ? missingModels(needed, loadedStart) : needed;
    if (missing.length) {
      console.error(`計測に使うモデルが同時に載っていないので、測りません: ${missing.join('、')}（載っているもの: ${loadedStart ? loadedStart.join('、') || 'なし' : 'Ollama に聞けない'}）`);
      await server.close();
      process.exit(3);
    }
  }
  const passes: (LayoutPass & { failed: string[] })[] = [];
  for (const { item: layout, round } of rotation(layouts, Number(a.rounds))) {
    // 毎回、ロケータのキャッシュを消して「初回」にする
    rmSync(cacheFile, { force: true });
    const { run, escalations } = await pass(`${layout}-${round}`, a.model!, { cache: true, layout });
    const s = run.stats;
    passes.push({
      layout, round, passed: s.passed, scenarios: s.scenarios, modelMs: s.modelMs, durationMs: run.durationMs, modelCalls: s.modelCalls, escalations,
      loadedEnd: await loadedModels(), failed: run.scenarios.filter((r) => r.status === 'failed').map((r) => r.name),
    });
  }
  const others = otherModels([...(loadedStart ?? []), ...passes.flatMap((p) => p.loadedEnd ?? [])]);
  const lines = [
    '# シナリオ全体の計測（並べ方ごとの初回）',
    '',
    `- 計測の日時: ${startedAt}（コード ${codeVersion()}）`,
    `- 条件: デモのシナリオ ${scenarios.length} 本、モデル ${a.model}、埋め込み ${a.embed}、並列 ${a.workers}、ロケータのキャッシュなしの初回。並べ方を回しながら ${a.rounds} 回ずつ`,
    `- 計測ID: ${idMode}（none: 付けない／each: 問い合わせごと／run: 1回流すごとに1つ）`,
    `- 始めに載っていたモデル: ${loadedStart ? loadedStart.join('、') || 'なし' : '不明'}。mikiwame のもの以外に載っていたモデル: ${[...new Set(others)].join('、') || 'なし'}`,
    '',
    ...layoutPassTables(passes, needed, idMode),
  ];
  const failed = passes.filter((p) => p.failed.length);
  if (failed.length) lines.push('', '通らなかったシナリオ:', ...failed.map((p) => `- ${LAYOUT_JA[p.layout]} ${p.round}回目: ${p.failed.join('、')}`));
  const file = a.summary ?? `reports/bench/e2e-layout-${startedAt.replace(/[:.]/g, '-').slice(0, 19)}`;
  mkdirSync(file.split('/').slice(0, -1).join('/') || '.', { recursive: true });
  writeFileSync(`${file}.md`, lines.join('\n') + '\n');
  writeFileSync(`${file}.json`, JSON.stringify({ startedAt, commit: codeVersion(), model: a.model, embed: a.embed, workers: Number(a.workers), idMode, loadedStart, passes }, null, 1) + '\n');
  console.log('\n' + lines.join('\n') + `\n\n${file}.md に保存`);
}

if (!a['baseline-only']) {
  await pass('初回', a.model!, { cache: true });
  await pass('2回目', a.model!, { cache: true });
  await pass('第2版', a.model!, { cache: true, cookies: { demo_variant: 'b' } });
}
if (a.baseline) {
  await pass('比較・第1版', a.baseline, { cache: false });
  await pass('比較・第2版', a.baseline, { cache: false, cookies: { demo_variant: 'b' } });
}
await server.close();

const lines = [
  `| 条件 | モデル | 成功 | 全体の時間 | 手順 | モデル呼び出し | 1回平均 | キャッシュで特定 | 自己修復 | 閉じたポップアップ |`,
  '|---|---|---|---|---|---|---|---|---|---|',
  ...rows.map(({ label, model, run }) => {
    const s = run.stats;
    return `| ${label} | ${model} | ${s.passed}/${s.scenarios} | ${(run.durationMs / 1000).toFixed(1)}秒 | ${s.steps} | ${s.modelCalls} | ${(s.modelMs / Math.max(1, s.modelCalls)).toFixed(0)}ms | ${s.cacheHits}/${s.targetedSteps} | ${s.healed} | ${s.dismissed} |`;
  }),
];
const md = lines.join('\n');
console.log('\n' + md);
writeFileSync(`${a.out}/summary.md`, md + '\n');
