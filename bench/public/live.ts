// 公開の練習用サイトで、シナリオ（examples/public/）を実際に流す
//
//   node bench/public/live.ts [--site hotel,sauce] [--model strands-decider>d3:4b] [--embed embeddinggemma] [--passes 2]
//
// サイトごとに1本ずつ順番に流す（相手は公開のサイトなので並列にしない）。
// 1回目はキャッシュなし（全部モデルで要素を選ぶ）、2回目は1回目のキャッシュを使う。

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createDecider } from '../../src/decider.ts';
import { createEmbedder } from '../../src/embed.ts';
import { DEFAULT_GROUND } from '../../src/ground.ts';
import { loadScenarios } from '../../src/scenario.ts';
import { runScenarios } from '../../src/runner.ts';
import type { RunResult } from '../../src/runner.ts';
import { formatScenario, writeReports } from '../../src/report.ts';
import { lockOrExit } from '../lock.ts';

const SITES: Record<string, string> = {
  hotel: 'https://hotel-example-site.takeyaqa.dev',
  sauce: 'https://www.saucedemo.com',
  toolshop: 'https://practicesoftwaretesting.com',
  orangehrm: 'https://opensource-demo.orangehrmlive.com',
  autoex: 'https://automationexercise.com',
  demoqa: 'https://demoqa.com',
};

// 広告や解析タグ。広告が差し込む要素（キーワードのリンクや全画面広告）は、テストの対象ではないので止める
const ADS = ['googlesyndication', 'doubleclick', 'adservice', 'googletagservices', 'google-analytics', 'googletagmanager', 'adsystem', 'fundingchoices', 'criteo', 'taboola', 'pubmatic', 'rubiconproject', 'adnxs'];

const { values: a } = parseArgs({
  options: {
    site: { type: 'string', default: Object.keys(SITES).join(',') },
    model: { type: 'string', default: process.env.MIKIWAME_MODEL ?? 'strands-decider>d3:4b' },
    embed: { type: 'string', default: 'embeddinggemma' },
    passes: { type: 'string', default: '2' },
    out: { type: 'string', default: 'reports/public-live' },
    label: { type: 'string', default: '' },
  },
});

lockOrExit(`公開のサイトの計測（bench/public/live.ts ${a.site} ${a.model}）`);

type Row = { site: string; pass: string; run: RunResult };
const rows: Row[] = [];
mkdirSync(a.out!, { recursive: true });
for (const site of a.site!.split(',')) {
  const scenarios = loadScenarios([`examples/public/${site}`]);
  const cacheFile = `${a.out}/${site}-cache.json`;
  rmSync(cacheFile, { force: true });
  for (let i = 1; i <= Number(a.passes); i++) {
    const label = i === 1 ? '初回' : `${i}回目`;
    const run = await runScenarios(scenarios, {
      baseUrl: SITES[site], decider: createDecider(a.model!), workers: 1, headed: false, cookies: {}, block: ADS,
      cacheFile, reportDir: `${a.out}/${site}/${label}`, screenshots: true, trace: false,
      agent: {
        useCache: true,
        // 公開サイトは応答が遅いことがあるので、操作と検証の待ち時間をデモより長めにとる
        actionTimeout: 8000,
        expectTimeout: 8000,
        ground: { ...DEFAULT_GROUND, embedder: a.embed === 'none' ? undefined : createEmbedder(a.embed!) },
      },
    });
    writeReports(run, `${a.out}/${site}/${label}`);
    rows.push({ site, pass: label, run });
    const s = run.stats;
    console.log(`${site} ${label}: ${s.passed}/${s.scenarios} 成功・${(run.durationMs / 1000).toFixed(1)}秒・モデル ${s.modelCalls} 回（平均 ${(s.modelMs / Math.max(1, s.modelCalls)).toFixed(0)}ms）・キャッシュ ${s.cacheHits}/${s.targetedSteps}`);
    for (const r of run.scenarios) console.log(formatScenario(r, r.status === 'failed'));
  }
}

const md = [
  `| サイト | 回 | 成功 | 時間 | 手順 | モデル呼び出し | 1回平均 | キャッシュで特定 | 閉じたポップアップ |`,
  '|---|---|---|---|---|---|---|---|---|',
  ...rows.map(({ site, pass, run }) => {
    const s = run.stats;
    return `| ${site} | ${pass} | ${s.passed}/${s.scenarios} | ${(run.durationMs / 1000).toFixed(1)}秒 | ${s.steps} | ${s.modelCalls} | ${(s.modelMs / Math.max(1, s.modelCalls)).toFixed(0)}ms | ${s.cacheHits}/${s.targetedSteps} | ${s.dismissed} |`;
  }),
].join('\n');
console.log('\n' + md);
writeFileSync(`${a.out}/summary${a.label ? '-' + a.label : ''}.md`, md + '\n');
