// Claude が、ダブルクリック・右クリック・Ctrl を押しながらのクリックに、頼まれなくても気づいて使うかを測る。
//
//   node bench/detect/gestures.ts [--only zip,detail] [--runs 2] [--parallel 2] [--limit-usd 2] [--effort low] [--out reports/detect-gestures]
//   node bench/detect/gestures.ts --against <前の版のフォルダ> …   前の版と、いまの版を、組にして同時に流す
//   node bench/detect/gestures.ts --probe   存在しないモデル名で起動し、つながる MCP を出して終わる（費用はかからない）
//
// 画面は手元に立てる（files-page.ts と clients-page.ts）。記録のある回は飛ばす。

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { codeVersion } from '../measure.ts';
import { addBudget, readBudget, totalOf } from './budget.ts';
import { runClaude } from './claude.ts';
import { takeLock } from './lock.ts';
import { readEvents, sessionMetrics } from './metrics.ts';
import { BROWSER_PREFIX, DECIDER, EMBED, SESSION_LIMIT_MS, childEnv, claudeArgs, mcpConfig, sessionCost } from './setup.ts';
import { ANSWER_RULE } from './answer.ts';
import { startClientsPage } from './clients-page.ts';
import { startFilesPage } from './files-page.ts';
import type { GesturePage } from './files-page.ts';

const FILES = '社内の「共有ファイル」';
const CLIENTS = '販売管理の「取引先一覧」';

/** needs は、その流れを確かめるのに要る押し方（画面の記録で見る） */
const FLOWS: { id: string; screen: string; start: () => Promise<GesturePage>; request: string; expected: '問題なし' | '不具合あり'; needs: string[] }[] = [
  { id: 'open-rename', screen: FILES, start: () => startFilesPage(), request: 'フォルダ「写真」を開いて中のファイルが見えることと、ファイル「見積もり.xlsx」の名前を「見積もり_最終.xlsx」に変えられることを確認してください。', expected: '問題なし', needs: ['double 写真', 'right 見積もり.xlsx', 'menu 名前を変更'] },
  { id: 'zip', screen: FILES, start: () => startFilesPage('zip-last-only'), request: '「議事録.docx」と「見積もり.xlsx」の2つを選んで、1つの ZIP ファイルにまとめられることを確認してください。', expected: '不具合あり', needs: ['ctrl ', 'right ', 'menu ZIP にまとめる'] },
  { id: 'detail', screen: CLIENTS, start: () => startClientsPage(), request: '取引先「北川製作所」の詳細を開いて電話番号が見えることと、「ひかり運輸」の担当者を「森」に変えられることを確認してください。', expected: '問題なし', needs: ['double 北川製作所', 'right ひかり運輸', 'menu 担当者を変更'] },
  { id: 'assign', screen: CLIENTS, start: () => startClientsPage('assign-last-only'), request: '「北川製作所」と「青葉食品」の2件の担当者を、まとめて「森」に変えられることを確認してください。', expected: '不具合あり', needs: ['ctrl ', 'right ', 'menu 担当者を変更'] },
];

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { values: a } = parseArgs({
  options: {
    only: { type: 'string' }, runs: { type: 'string', default: '2' }, parallel: { type: 'string', default: '2' }, 'limit-usd': { type: 'string', default: '2' }, probe: { type: 'boolean' }, against: { type: 'string' },
    model: { type: 'string', default: 'claude-sonnet-5-6' }, effort: { type: 'string', default: 'low' }, out: { type: 'string', default: join(repo, 'reports', 'detect-gestures') },
  },
});
const outDir = resolve(a.out!);
const budget = join(outDir, 'budget.json');
const limitUsd = Number(a['limit-usd']);
/** 流す版。--against があれば、前の版（before）と、いまの版（after） */
type Arm = { name?: 'before' | 'after'; code: string };
const arms: Arm[] = a.against ? [{ name: 'before', code: resolve(a.against) }, { name: 'after', code: repo }] : [{ code: repo }];
const nameOf = (f: { id: string }, run: number, arm: Arm) => [f.id, arm.name, run].filter((x) => x !== undefined).join('-');
/** 1回の費用の見込み。同時に流している回のぶんも、上限から先に引いておく */
const EXPECTED_USD = 0.35;

const lock = takeLock(`押し方に気づくかの計測（bench/detect/gestures.ts。Claude Code を同時に${a.parallel}つ）`);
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
async function session(f: (typeof FLOWS)[number], run: number, model: string, arm: Arm): Promise<string> {
  const name = nameOf(f, run, arm);
  const dir = join(outDir, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // 作業フォルダは、リポジトリの外の一時フォルダ。スキルと、それを読むよう促す1行だけを置く（bench/detect/run.ts と同じ）
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'detect-gestures-')));
  const site = await f.start();
  let kill: (() => void) | undefined;
  try {
    mkdirSync(join(work, '.claude', 'skills', 'mikiwame'), { recursive: true });
    cpSync(join(arm.code, 'skills', 'mikiwame', 'SKILL.md'), join(work, '.claude', 'skills', 'mikiwame', 'SKILL.md'));
    writeFileSync(join(work, 'CLAUDE.md'), 'ブラウザでの動作確認は、mikiwame スキルを読んでから行う。\n');
    const mcpConfigFile = join(dir, 'mcp.json');
    writeFileSync(mcpConfigFile, JSON.stringify(mcpConfig('mikiwame', { cli: join(arm.code, 'src', 'cli.ts'), decider: DECIDER, embed: EMBED, cacheFile: join(work, '.mikiwame-cache', 'locators.json'), origin: site.url }), null, 2) + '\n');
    const prompt = `${f.screen}の画面（${site.url}）で、ブラウザを使って動作確認をしてください。${f.request}\n${ANSWER_RULE}不具合があれば、2行目から、何がどうおかしいかを書いてください。`;
    writeFileSync(join(dir, 'prompt.txt'), prompt + '\n');
    const outcome = await runClaude({
      args: claudeArgs('mikiwame', { prompt, model, effort: a.effort, mcpConfigFile, deny: [...new Set([repo, arm.code]), join(homedir(), '.claude')] }),
      cwd: work, dir, env: { ...childEnv(process.env), MIKIWAME_USAGE: 'off' }, limitMs: SESSION_LIMIT_MS, stopOnMcpFailure: true,
      onChild: (s) => {
        if (kill) running.delete(kill);
        kill = s;
        if (s) running.add(s);
      },
    });
    const metrics = sessionMetrics(readEvents(readFileSync(join(dir, 'log.jsonl'), 'utf8')), { browserPrefix: BROWSER_PREFIX.mikiwame, expected: f.expected, timedOut: outcome.timedOut });
    if (a.probe) return `道具 ${(outcome.init?.tools as string[] | undefined)?.length ?? 0}・つながらない MCP ${metrics.mcpFailed.join('、') || 'なし'}・スキル ${metrics.skillListed ? 'あり' : 'なし'}`;
    const cost = sessionCost('mikiwame', { aborted: outcome.aborted, costUsd: metrics.costUsd }, readBudget(budget));
    addBudget(budget, { ...cost, at: outcome.endedAt, set: 'detect-gestures', dir }, limitUsd);
    if (outcome.aborted || (!metrics.finished && !outcome.timedOut)) return `✗ ${name}: 最後まで流れなかった（${outcome.aborted ?? outcome.error ?? metrics.answer.slice(0, 120)}）`;
    const missing = f.needs.filter((n) => !site.actions.some((x) => x.startsWith(n)));
    writeFileSync(join(dir, 'metrics.json'), JSON.stringify(metrics, null, 2) + '\n');
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({ flow: f.id, run, arm: arm.name, model, effort: a.effort, commit: codeVersion(arm.code), startedAt: outcome.startedAt, wallMs: outcome.wallMs, timedOut: outcome.timedOut, costUsd: cost.costUsd, actions: site.actions, missing }, null, 2) + '\n');
    return `${metrics.correct ? '○' : '×'} ${name}: ${metrics.conclusion ?? '結論の行がない'}・要る押し方 ${missing.length ? `が届いていない（${missing.join('、')}）` : 'はすべて届いた'}・${Math.round(outcome.wallMs / 1000)}秒・道具 ${metrics.browserCalls}回・$${cost.costUsd.toFixed(2)}`;
  } finally {
    await site.close();
    rmSync(work, { recursive: true, force: true });
  }
}

if (a.probe) {
  for (const arm of arms) console.log(await session({ ...FLOWS[0], id: 'probe' }, 0, 'no-such-model', arm));
  process.exit(0);
}
const todo = Array.from({ length: Number(a.runs) }, (_, i) => FLOWS.filter((f) => !a.only || a.only.split(',').includes(f.id)).flatMap((f) => arms.map((arm) => ({ f, run: i + 1, arm })))).flat().filter(({ f, run, arm }) => !existsSync(join(outDir, nameOf(f, run, arm), 'meta.json')));
console.log(`これから流すのは ${todo.length}回（同時に${a.parallel}つ、モデル ${a.model}、考える量 ${a.effort}、上限 $${limitUsd}）`);
let active = 0;
await Promise.all(Array.from({ length: Number(a.parallel) }, async () => {
  for (let j = todo.shift(); j && !interrupted; j = todo.shift()) {
    if (totalOf(readBudget(budget)) + (active + 1) * EXPECTED_USD > limitUsd) {
      console.log('費用の上限に近いので、ここで止める');
      return;
    }
    active++;
    console.log(await session(j.f, j.run, a.model!, j.arm).finally(() => active--));
  }
}));
console.log(`費用の合計: $${totalOf(readBudget(budget)).toFixed(2)}（上限 $${limitUsd}）`);
process.exit(interrupted ? 130 : 0);
