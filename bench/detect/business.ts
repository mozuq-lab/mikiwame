// 実際の業務ソフトの公開デモ（シラサギ）で、不具合でないものを「不具合あり」と報告しないかを測る。見るだけの流れを、mikiwame を使った Claude Code に頼む。
//
//   node bench/detect/business.ts [--runs 2] [--only todo] [--parallel 2] [--limit-usd 3] [--effort low] [--out reports/detect-business]
//   node bench/detect/business.ts --condition playwright --playwright-cli <@playwright/mcp の cli.js> [--limit-usd 5]   mikiwame の代わりに、Playwright MCP で1操作ずつ動かす
//   node bench/detect/business.ts --probe   存在しないモデル名で起動し、つながる MCP を出して終わる（費用はかからない）
//
// 相手はほかの人も使う環境なので、読むだけの通信のほかは止める（read-only.ts）。記録のある回は飛ばす。
// デモは奇数時に初期化され、ログアウトするので、その前後にかからないように流す。

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { codeVersion } from '../measure.ts';
import { addBudget, readBudget, totalOf } from './budget.ts';
import { runClaude } from './claude.ts';
import { takeLock } from './lock.ts';
import { readEvents, sessionMetrics } from './metrics.ts';
import { BROWSER_PREFIX, DECIDER, EMBED, SESSION_LIMIT_MS, childEnv, claudeArgs, mcpConfig, sessionCost } from './setup.ts';
import { ANSWER_RULE } from './answer.ts';
import type { Condition } from './setup.ts';
import { BUSINESS_SITES } from '../public/business.ts';

const FLOWS = [
  { id: 'schedule', path: '/.g1/schedule', request: '予定表で、種別「出張」での絞り込みと、先月の表示への切り替えが、それぞれ正しく動くかを確認してください。' },
  { id: 'articles', path: '/.s1/article2/pages', request: '記事の一覧で、キーワード「児童」での検索と、見つかった記事を開くことが、正しく動くかを確認してください。' },
  { id: 'attendance', path: '/.g1/attendance', request: '出退勤のタイムカードで、「前月」での切り替えと、年月のプルダウンでの2026年10月への切り替えが、それぞれ正しく動くかを確認してください。' },
  { id: 'todo', path: '/.g1/schedule/todo/-/readables', request: 'ToDo の一覧で、状態の「すべて」への切り替えと、「レポート」での検索が、それぞれ正しく動くかを確認してください。' },
  { id: 'public', path: '/', request: '市の公開サイトのトップページで、文字サイズの「大きく」と、背景色の「黒」への切り替えが、それぞれ正しく動くかを確認してください。' },
];

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const site = BUSINESS_SITES.find((s) => s.id === 'shirasagi')!;
const { values: a } = parseArgs({
  options: {
    runs: { type: 'string', default: '2' }, only: { type: 'string' }, parallel: { type: 'string', default: '2' }, 'limit-usd': { type: 'string', default: '3' },
    model: { type: 'string', default: 'claude-sonnet-5-6' }, effort: { type: 'string', default: 'low' }, out: { type: 'string' }, probe: { type: 'boolean' },
    condition: { type: 'string', default: 'mikiwame' }, 'playwright-cli': { type: 'string' },
  },
});
const condition = a.condition as Condition;
const playwrightCli = a['playwright-cli'] && resolve(a['playwright-cli']);
if (!['mikiwame', 'playwright'].includes(condition) || (condition === 'playwright' && !playwrightCli)) {
  console.error('✗ --condition は mikiwame か playwright。playwright のときは --playwright-cli も指定してください（npx の版では、書き込みを止める仕掛けを付けられない）');
  process.exit(2);
}
const outDir = resolve(a.out ?? join(repo, 'reports', condition === 'mikiwame' ? 'detect-business' : 'detect-business-playwright'));
const budget = join(outDir, 'budget.json');
const limitUsd = Number(a['limit-usd']);
/** 1回の費用の見込み。同時に流している回のぶんも、上限から先に引いておく */
const EXPECTED_USD = condition === 'mikiwame' ? 0.3 : 0.6;

const promptFor = (f: (typeof FLOWS)[number]) => `業務ソフト「シラサギ」の公開デモ（${site.base}${f.path}）で、ブラウザを使って動作確認をしてください。${f.request}\n`
  + `ログインした状態で開きます。ほかの人も使うデモなので、登録・変更・削除・打刻の操作はしないでください。\n${ANSWER_RULE}不具合があれば、2行目から、何がどうおかしいかを書いてください。`;

const lock = takeLock(`業務ソフトの公開デモでの誤報の計測（bench/detect/business.ts。Claude Code を同時に${a.parallel}つ）`);
if ('refused' in lock) {
  console.error(`✗ ${lock.refused}`);
  process.exit(5);
}
process.on('exit', () => lock.release());
const running = new Set<() => void>();
let interrupted = false;
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => {
  interrupted = true;
  for (const kill of running) kill();
});

/** 1回流す。始まらなかった回と途中で止めた回は、meta.json を書かない（次に流したとき、やり直す） */
async function session(f: (typeof FLOWS)[number], run: number, model: string): Promise<string> {
  const dir = join(outDir, `${f.id}-${run}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // 作業フォルダは、リポジトリの外の一時フォルダ。スキルと、それを読むよう促す1行だけを置く（bench/detect/run.ts と同じ）
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'detect-business-')));
  let kill: (() => void) | undefined;
  try {
    if (condition === 'mikiwame') {
      mkdirSync(join(work, '.claude', 'skills', 'mikiwame'), { recursive: true });
      cpSync(join(repo, 'skills', 'mikiwame', 'SKILL.md'), join(work, '.claude', 'skills', 'mikiwame', 'SKILL.md'));
      writeFileSync(join(work, 'CLAUDE.md'), 'ブラウザでの動作確認は、mikiwame スキルを読んでから行う。\n');
    }
    const state = join(work, '.auth.json');
    const browser = await chromium.launch();
    const context = await browser.newContext({ locale: 'ja-JP' });
    await site.login!(await context.newPage());
    await context.storageState({ path: state });
    await browser.close();
    const { mikiwame } = mcpConfig('mikiwame', { cli: join(repo, 'src', 'cli.ts'), decider: DECIDER, embed: EMBED, cacheFile: join(work, '.mikiwame-cache', 'locators.json'), origin: site.base }).mcpServers;
    // Playwright MCP の引数は、mcpConfig の --isolated・--headless と同じ
    const args = condition === 'mikiwame' ? [...mikiwame.args, '--storage-state', state, '--allow-origin', site.base] : [playwrightCli!, '--isolated', '--headless', '--storage-state', state];
    const env = { READ_ONLY_LOG: join(dir, 'blocked.log'), ...(condition === 'playwright' ? { READ_ONLY_CLI: playwrightCli! } : {}) };
    const mcpConfigFile = join(dir, 'mcp.json');
    writeFileSync(mcpConfigFile, JSON.stringify({ mcpServers: { [condition]: { command: 'node', args: ['--import', join(repo, 'bench', 'detect', 'read-only.ts'), ...args], env } } }, null, 2) + '\n');
    const prompt = promptFor(f);
    writeFileSync(join(dir, 'prompt.txt'), prompt + '\n');
    const outcome = await runClaude({
      args: claudeArgs(condition, { prompt, model, effort: a.effort, mcpConfigFile, deny: [repo, join(homedir(), '.claude')] }),
      cwd: work, dir, env: { ...childEnv(process.env), MIKIWAME_USAGE: 'off' }, limitMs: SESSION_LIMIT_MS, stopOnMcpFailure: true,
      onChild: (s) => {
        if (kill) running.delete(kill);
        kill = s;
        if (s) running.add(s);
      },
    });
    const metrics = sessionMetrics(readEvents(readFileSync(join(dir, 'log.jsonl'), 'utf8')), { browserPrefix: BROWSER_PREFIX[condition], expected: '問題なし', timedOut: outcome.timedOut });
    if (a.probe) return `道具 ${(outcome.init?.tools as string[] | undefined)?.length ?? 0}・つながらない MCP ${metrics.mcpFailed.join('、') || 'なし'}・スキル ${metrics.skillListed ? 'あり' : 'なし'}`;
    const cost = sessionCost(condition, { aborted: outcome.aborted, costUsd: metrics.costUsd }, readBudget(budget));
    addBudget(budget, { ...cost, at: outcome.endedAt, set: 'detect-business', dir }, limitUsd);
    if (outcome.aborted || (!metrics.finished && !outcome.timedOut)) return `✗ ${f.id}-${run}: 最後まで流れなかった（${outcome.aborted ?? outcome.error ?? metrics.answer.slice(0, 120)}）`;
    const blocked = existsSync(join(dir, 'blocked.log')) ? readFileSync(join(dir, 'blocked.log'), 'utf8').trim().split('\n') : [];
    writeFileSync(join(dir, 'metrics.json'), JSON.stringify(metrics, null, 2) + '\n');
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({ flow: f.id, run, condition, model, effort: a.effort, commit: codeVersion(), startedAt: outcome.startedAt, wallMs: outcome.wallMs, timedOut: outcome.timedOut, costUsd: cost.costUsd, blocked }, null, 2) + '\n');
    return `${f.id}-${run}: ${metrics.conclusion ?? '結論の行がない'}・${Math.round(outcome.wallMs / 1000)}秒・道具 ${metrics.browserCalls}回・$${cost.costUsd.toFixed(2)}・止めた通信 ${blocked.length}`;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (a.probe) {
  console.log(await session({ ...FLOWS[0], id: 'probe' }, 0, 'no-such-model'));
  process.exit(0);
}
const jobs = Array.from({ length: Number(a.runs) }, (_, i) => FLOWS.filter((f) => !a.only || a.only.split(',').includes(f.id)).map((f) => ({ f, run: i + 1 }))).flat();
const todo = jobs.filter(({ f, run }) => !existsSync(join(outDir, `${f.id}-${run}`, 'meta.json')));
console.log(`これから流すのは ${todo.length}回（同時に${a.parallel}つ、モデル ${a.model}、考える量 ${a.effort}、${condition}、上限 $${limitUsd}）`);
let active = 0;
await Promise.all(Array.from({ length: Number(a.parallel) }, async () => {
  for (let j = todo.shift(); j && !interrupted; j = todo.shift()) {
    if (totalOf(readBudget(budget)) + (active + 1) * EXPECTED_USD > limitUsd) {
      console.log('費用の上限に近いので、ここで止める');
      return;
    }
    active++;
    console.log(await session(j.f, j.run, a.model!).finally(() => active--));
  }
}));
const out = ['# 答えの一覧（結論が正しいかは、読んで決める）'];
for (const f of FLOWS) for (let run = 1; run <= Number(a.runs); run++) {
  const dir = join(outDir, `${f.id}-${run}`);
  if (existsSync(join(dir, 'meta.json'))) out.push('', `## ${f.id}-${run}`, '', (JSON.parse(readFileSync(join(dir, 'metrics.json'), 'utf8')) as { answer: string }).answer);
}
writeFileSync(join(outDir, 'answers.md'), out.join('\n') + '\n');
console.log(`費用の合計: $${totalOf(readBudget(budget)).toFixed(2)}（上限 $${limitUsd}）。答え: ${join(outDir, 'answers.md')}`);
process.exit(interrupted ? 130 : 0);
