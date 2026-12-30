// 記録した画面（公開の練習用サイト＋デモサイト）で、要素選択と画面判定の正答率を測る
//
//   node bench/public/run.ts [--models strands-decider>d3:4b,d3:4b] [--embed embeddinggemma,none] [--only ground|judge] [--site toolshop]
//                            [--layouts current,pruned] [--id each|run|none] [--repeat 3] [--name 名前] [--require-loaded]
//                            [--same-screen]
//
// 絞り込み（字句のみ／埋め込みあり）・モデル・問い合わせの並べ方の組み合わせごとに、全問を解かせる。
// 問い合わせの state の先頭に付ける計測ID（--id）で、Ollama に残った計算や答えが効くかどうかを切り替える:
//   each（既定） 問い合わせごとに違うID。Ollama 側のキャッシュに当たらない状態で、1回ごとの速度を測る
//   none         付けない。本番と同じ問い合わせになる。精度を測るときに使う（時間は見ない）。
//                答えの確率は、同じ問い合わせでも流すたびにわずかに変わり（Ollama が前の計算をどこまで使い回すかが毎回同じにならない）、境目の問題が数問入れ替わる
//   run          1回の計測（設定1つぶん）で1つのID。前の計測の計算は効かず、その計測の中では使い回しが効く
// --same-screen は、同じ画面の問題を続けて送ったときに、何回目の問い合わせから速くなるかを見る測り方
// （--id run・--only ground と同じ動きで、同じ画面での何回目かごとの時間の表を足す。問題は、もともと画面ごとに続けて並んでいる）。
// Ollama に問い合わせる計測は1度に1つ。始めるときにロック（~/.mikiwame/measure.lock）を取る。

import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { Fixture } from './capture.ts';
import { readFixturesOrExit } from './fixtures.ts';
import { parseStep } from '../../src/steps.ts';
import { DEFAULT_MIN_MARGIN, createDecider } from '../../src/decider.ts';
import { createEmbedder } from '../../src/embed.ts';
import { DEFAULT_GROUND, judge } from '../../src/ground.ts';
import type { GroundOptions, Layout } from '../../src/ground.ts';
import { LAYOUT_JA, codeVersion, loadedModels, lockOrExit, missingModels, modelsOf, otherModels, parseIdMode, parseLayouts, rotation, withMeasureId } from '../measure.ts';
import type { IdMode } from '../measure.ts';
import { solve } from './solve.ts';
import { MIN_P, SETS, groundTable, runsJson, sameScreenTable } from './tally.ts';
import type { Run } from './tally.ts';

const { values: args } = parseArgs({
  options: {
    models: { type: 'string', default: 'strands-decider>d3:4b' },
    embed: { type: 'string', default: 'none,embeddinggemma' },
    fixtures: { type: 'string', default: 'bench/public/fixtures.json,bench/public/demo-fixtures.json' },
    only: { type: 'string' },
    site: { type: 'string' },
    out: { type: 'string', default: 'reports/bench' },
    // 二段構えで、1段目の1位と2位の差がこれ未満なら2段目に聞く
    'min-margin': { type: 'string', default: String(DEFAULT_MIN_MARGIN) },
    // モデルに見せる候補の数
    'top-k': { type: 'string', default: String(DEFAULT_GROUND.topK) },
    // 問い合わせの並べ方（実験用）。複数を指定したら、順に全部を測る。指定しなければ、いまの形
    layouts: { type: 'string' },
    // 問い合わせに付ける計測ID（each・run・none）。指定しなければ each（--same-screen のときは run）
    id: { type: 'string' },
    // 2以上なら、並べ方を回しながら（いまの形 → 絞った一覧 → いまの形 → …）繰り返す
    repeat: { type: 'string', default: '1' },
    // 出力のファイル名（拡張子なし）。指定しなければ public-<日時>
    name: { type: 'string' },
    // 計測に使うモデルが、同時に Ollama に載っていなければ、測らずに終わる（終了コード3）
    'require-loaded': { type: 'boolean', default: false },
    // 同じ画面の問題を続けて送ったときの、何回目の問い合わせかごとの時間を出す
    'same-screen': { type: 'boolean', default: false },
    verbose: { type: 'boolean', default: false },
  },
});

type Item = { id: string; set: string; site: string; page: string; variant: string; nth: number; fx: Fixture; step?: string; expect?: string[]; assertion?: string; truth?: boolean };
const groundItems: Item[] = [];
const judgeItems: Item[] = [];
for (const fx of readFixturesOrExit(args.fixtures!)) {
  if (args.site && !args.site.split(',').includes(fx.site)) continue;
  const set = fx.site === 'demo' ? 'デモ' : fx.lang === 'ja' ? '公開・日本語' : '公開・英語';
  const head = { set, site: fx.site, page: fx.page, fx };
  // 記録1つが、画面1つ。同じ画面の問題は続けて並ぶ（nth は、その画面の何問目か）
  fx.cases.forEach((c, i) => groundItems.push({ ...head, id: c.id, variant: c.variant, nth: i + 1, step: c.step, expect: c.expect }));
  for (const j of fx.judge) judgeItems.push({ ...head, id: j.id, variant: 'a', nth: 0, assertion: j.assertion, truth: j.expect });
}

const ID_NOTE: Record<IdMode, string> = {
  each: '問い合わせごとに違うID（Ollama に残った計算も答えも効かない）',
  run: '1回の計測（設定1つぶん）で1つのID（前の計測のぶんは効かず、その計測の中では、先頭が同じ問い合わせの計算を使い回せる）',
  none: '付けない（本番と同じ問い合わせ。Ollama に残った計算が使い回されるので、時間は見ない。答えの確率も、使い回され方でわずかに変わり、流すたびに境目の問題が数問入れ替わる）',
};

const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '-');
const quant = (xs: number[], q: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))] : NaN);
const ms = (x: number) => (Number.isFinite(x) ? `${x.toFixed(0)}ms` : '-');

const only = args['same-screen'] ? 'ground' : args.only;
const models = args.models!.split(',').filter(Boolean);
const embeds = only === 'judge' ? ['none'] : args.embed!.split(',').filter(Boolean);
const layouts = parseLayouts(args.layouts ?? 'current');
const idMode = parseIdMode(args.id ?? (args['same-screen'] ? 'run' : 'each'));
const repeat = Math.max(1, Math.floor(Number(args.repeat)) || 1);
const minMargin = Number(args['min-margin']);
const topK = Number(args['top-k']);
/** 設定の名前（並べ方は --layouts を指定したときだけ、何回目かは繰り返すときだけ付ける） */
function configName(model: string, embed: string, layout: Layout, round?: number): string {
  const mm = model.includes('>') && minMargin !== DEFAULT_MIN_MARGIN ? `（差${args['min-margin']}未満で2段目）` : '';
  return `${model}${mm}／${embed === 'none' ? '字句のみ' : embed}／候補${topK}${args.layouts ? `／${LAYOUT_JA[layout]}` : ''}${round !== undefined && repeat > 1 ? `（${round}回目）` : ''}`;
}
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const file = `${args.out}/${args.name ?? `public-${stamp}`}`;
const commit = codeVersion();
const startedAt = new Date().toISOString();

lockOrExit(`記録した画面の計測（bench/public/run.ts ${models.join(',')}／${layouts.map((l) => LAYOUT_JA[l]).join('・')}／ID ${idMode}／${groundItems.length}問）`);
mkdirSync(args.out!, { recursive: true });

const runs: Run[] = [];
for (const model of models) {
  const base = createDecider(model, { minMargin });
  await base.warmup?.();
  let judged = false;
  for (const embed of embeds) {
    if (args['require-loaded']) {
      // 埋め込みモデルも載せてから、全部が同時に載っているかを見る
      if (embed !== 'none') await createEmbedder(embed).query('warmup');
      const loaded = await loadedModels();
      const missing = loaded ? missingModels(modelsOf(model, embed), loaded) : modelsOf(model, embed);
      if (missing.length) {
        console.error(`計測に使うモデルが同時に載っていないので、測りません: ${missing.join('、')}（載っているもの: ${loaded ? loaded.join('、') || 'なし' : 'Ollama に聞けない'}）`);
        process.exit(3);
      }
    }
    for (const { item: layout, round } of rotation(layouts, repeat)) {
      // 計測ID と、埋め込みのキャッシュは、設定1つぶんの計測ごとに新しくする
      const decider = withMeasureId(base, idMode);
      const opts: GroundOptions = { ...DEFAULT_GROUND, topK, embedder: embed === 'none' ? undefined : createEmbedder(embed), layout };
      const run: Run = { config: configName(model, embed, layout, round), model, embed, layout, rep: round, idMode, commit, startedAt: new Date().toISOString(), loaded: { start: await loadedModels() }, contextTokens: base.contextTokens, ground: [], judge: [] };
      process.stdout.write(`\n${run.config}:`);
      if (only !== 'judge') {
        let n = 0;
        for (const it of groundItems) {
          const head = { id: it.id, set: it.set, site: it.site, page: it.page, variant: it.variant, nth: it.nth, layout };
          try {
            const r = await solve(decider, it.fx.snapshot, parseStep(it.step!), it.expect!, opts);
            run.ground.push({ ...head, ...r });
            if (args.verbose && !r.ok) console.log(`\n  ✗ ${it.id} 「${it.step}」 → ${r.chosen} p=${r.p.toFixed(2)}${r.inPool ? '' : '（絞り込みで落ちた）'}`);
          } catch (e) {
            run.ground.push({ ...head, ok: false, inPool: false, p: 0, margin: 0, rawMargin: 0, ms: 0, escalated: false, chosen: '-', req: '', considered: 0, total: it.fx.snapshot.candidates.length, err: (e as Error).message.slice(0, 200) });
          }
          if (++n % 50 === 0) process.stdout.write(` ${n}`);
        }
      }
      // 画面判定は、並べ方にも絞り込みにも依らないので、モデルごとに最初の1回だけ
      if (only !== 'ground' && !judged) {
        judged = true;
        for (const it of judgeItems) {
          try {
            const [v] = await judge(decider, it.fx.snapshot, [it.assertion!]);
            run.judge.push({ id: it.id, set: it.set, ok: (v.p >= 0.5) === it.truth, p: v.p, ms: v.ms });
            if (args.verbose && (v.p >= 0.5) !== it.truth) console.log(`\n  ✗ ${it.id} 「${it.assertion}」 p=${v.p.toFixed(2)} 正解 ${it.truth}`);
          } catch (e) {
            run.judge.push({ id: it.id, set: it.set, ok: false, p: 0, ms: 0 });
          }
        }
      }
      run.loaded.end = await loadedModels();
      runs.push(run);
      // 途中で止まっても、終わった設定のぶんは残るように、設定1つごとに書き出す
      writeFileSync(`${file}.json`, runsJson(runs));
    }
  }
}

// ---- 集計 ----
const lines: string[] = [];
const out = (s = '') => {
  lines.push(s);
  console.log(s);
};
const names = (xs?: string[]) => (xs ? xs.join('、') || 'なし' : '不明（Ollama に聞けない）');
out(`\n- 計測の日時: ${startedAt}（コード ${commit}）`);
out(`- 計測ID: ${ID_NOTE[idMode]}`);
for (const r of runs) {
  const gone = r.loaded.end ? missingModels(modelsOf(r.model, r.embed), r.loaded.end) : [];
  out(`- ${r.config}: 入力の上限 ${r.contextTokens ?? '-'}、載っていたモデル 始め ${names(r.loaded.start)}／終わり ${names(r.loaded.end)}${gone.length ? `　⚠ 終わりに載っていなかった: ${gone.join('、')}` : ''}`);
}
const others = [...new Set(runs.flatMap((r) => otherModels([...(r.loaded.start ?? []), ...(r.loaded.end ?? [])])))];
out(`- mikiwame のもの以外に載っていたモデル: ${others.length ? others.join('、') : 'なし'}`);

const gr = runs.filter((x) => x.ground.length);
out(`\n## 要素選択（記録した画面 ${new Set(groundItems.map((i) => i.fx)).size} 画面・${groundItems.length} 問、確率 ${MIN_P} 未満は「止める」）\n`);
for (const l of groundTable(gr.map((r) => ({ config: r.config, cascade: r.model.includes('>'), rows: r.ground })), { minMargin, times: idMode !== 'none' })) out(l);
if (gr.length) {
  const sites = [...new Set(groundItems.map((i) => i.site))];
  out('\n### サイト別の正解率（a: 画面の表記どおり / b: 言い換え）\n');
  out(`| 設定 | ${sites.map((s) => `${s} a | ${s} b`).join(' | ')} |`);
  out(`|---|${sites.map(() => '---|---').join('|')}|`);
  for (const r of gr) {
    const cells = sites.flatMap((s) => ['a', 'b'].map((v) => {
      const g = r.ground.filter((x) => x.site === s && x.variant === v);
      return g.length ? pct(g.filter((x) => x.ok).length, g.length) : '-';
    }));
    out(`| ${r.config} | ${cells.join(' | ')} |`);
  }
}
if (args['same-screen']) {
  out(`\n## 同じ画面が続くときの時間（同じ画面の問題を続けて送る。計測IDは1回の計測で1つ。${repeat} 回の繰り返しを合わせて数える）\n`);
  const table: string[] = [];
  for (const key of new Set(gr.map((r) => `${r.model}\t${r.embed}`))) {
    const mine = gr.filter((r) => `${r.model}\t${r.embed}` === key);
    const t = sameScreenTable(layouts.map((layout) => ({ name: configName(mine[0].model, mine[0].embed, layout), layout, reps: mine.filter((r) => r.layout === layout).map((r) => r.ground) })));
    table.push(...(table.length ? t.slice(2) : t));
  }
  for (const l of table) out(l);
  out('\n時間は、モデルの時間の中央値。「いまの形より得になるのは」は、同じ画面で n 手順を行ったときの合計（1回目 + 2回目 + 3回目以降 × (n − 2)）が、いまの形より短くなる最小の n。');
}
const jr = runs.filter((x) => x.judge.length);
if (jr.length) {
  out(`\n## 画面判定（${judgeItems.length} 問）\n`);
  out(`| モデル | ${SETS.join(' | ')} | 全体 | 中央値 |`);
  out(`|---|${SETS.map(() => '---').join('|')}|---|---|`);
  for (const r of jr) {
    const cells = [...SETS, '全体'].map((s) => {
      const j = r.judge.filter((x) => s === '全体' || x.set === s);
      return j.length ? `${pct(j.filter((x) => x.ok).length, j.length)}（${j.length}）` : '-';
    });
    out(`| ${r.model} | ${cells.join(' | ')} | ${ms(quant(r.judge.map((x) => x.ms), 0.5))} |`);
  }
}
const esc = gr.filter((r) => r.model.includes('>')).map((r) => `${r.config}: 2段目に回した率 ${pct(r.ground.filter((x) => x.escalated).length, r.ground.length)}`);
if (esc.length) out('\n' + esc.join('\n'));
writeFileSync(`${file}.md`, `# 公開の練習用サイトでの計測\n${lines.join('\n')}\n`);
writeFileSync(`${file}.json`, runsJson(runs));
console.log(`\n${file}.md に保存`);
