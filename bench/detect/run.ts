// 通信エラーの出ない不具合を見つけられるかを測る。課題ごとに、不具合を1つ入れたデモサイトを立て、Claude Code（claude -p）に動作確認を頼む。
//
//   node bench/detect/run.ts [--condition mikiwame|playwright] [--only cart-clean,…] [--parallel 3] [--model claude-sonnet-5-6] [--effort low] [--out reports/detect] [--mask 正規表現]
//     --mask は、mikiwame に伏せさせる文字（複数可）。塗った画像を Claude がどう読むかを見るとき。--out を分けて使う
//     --effort は、Claude の考える量（low・medium・high・xhigh・max。省くと Claude Code の既定）。--out を分けて使う
//     --image-note は、Playwright MCP の側にも「大事な画面は画像で見る」の指示を付ける（mikiwame のスキルと同じ文）。--out を分けて使う
//   node bench/detect/run.ts --dry-run   流す課題と依頼の文を出すだけ
//   node bench/detect/run.ts --probe     存在しないモデル名で起動し、つながる MCP と道具を出して終わる（費用はかからない）
//
// 記録のある回は飛ばす（途中で止めても、続きから流せる）。回どうしはサーバーもブラウザも別なので、同時に流す。
// 同時に流すぶん時間は延びるので、時間は判定に使わない。
// 終了コード: 0 済んだ ／ 2 使い方の誤り ／ 3 費用の上限 ／ 4 手元のモデルが動かせない ／ 5 計測のロックを取れない ／ 6 始まらなかった回がある

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DEFECTS } from '../../demo-app/defects.ts';
import { startDemoServer } from '../../demo-app/server.ts';
import { codeVersion } from '../measure.ts';
import { addBudget, readBudget, totalOf } from './budget.ts';
import { runClaude } from './claude.ts';
import { takeLock } from './lock.ts';
import { readEvents, sessionMetrics } from './metrics.ts';
import type { SessionMetrics } from './metrics.ts';
import { BROWSER_PREFIX, BUDGET_USD, DECIDER, EMBED, SESSION_LIMIT_MS, childEnv, claudeArgs, mcpConfig, sessionCost } from './setup.ts';
import type { Condition } from './setup.ts';
import { DETECT_TASKS, IMAGE_NOTE, promptFor, tallyByConclusion } from './tasks.ts';
import type { DetectTask } from './tasks.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(repo, 'src', 'cli.ts');
const CONDITIONS: Condition[] = ['mikiwame', 'playwright'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
type Job = { task: DetectTask; condition: Condition };
type Meta = { task: string; flow: string; defect?: string; condition: Condition; model: string; commit: string; startedAt: string; wallMs: number; timedOut: boolean; costUsd: number; mask?: string[]; effort?: string; imageNote?: true };

const { values: a } = parseArgs({
  options: {
    condition: { type: 'string' }, only: { type: 'string' }, parallel: { type: 'string', default: '3' }, model: { type: 'string', default: 'claude-sonnet-5-6' },
    out: { type: 'string', default: join(repo, 'reports', 'detect') }, mask: { type: 'string', multiple: true }, effort: { type: 'string' }, 'image-note': { type: 'boolean' }, 'dry-run': { type: 'boolean' }, probe: { type: 'boolean' },
  },
});

// Claude Code は一時フォルダで起動するので、相対パスのままでは、設定ファイルが見つからない
a.out = resolve(a.out!);

function stop(code: number, message: string): never {
  console.error(message);
  process.exit(code);
}
if (a.condition !== undefined && !CONDITIONS.includes(a.condition as Condition)) stop(2, `やり方は ${CONDITIONS.join('・')} です（${a.condition}）`);
if (a.effort !== undefined && !EFFORTS.includes(a.effort)) stop(2, `--effort は ${EFFORTS.join('・')} です（${a.effort}）`);
const parallel = Number(a.parallel);
if (!Number.isInteger(parallel) || parallel < 1 || parallel > 4) stop(2, `--parallel は1〜4です（${a.parallel}）`);
const wanted = a.only?.split(',');
const unknown = wanted?.filter((id) => !DETECT_TASKS.some((t) => t.id === id)) ?? [];
if (unknown.length) stop(2, `知らない課題です: ${unknown.join('、')}\n課題: ${DETECT_TASKS.map((t) => t.id).join('・')}`);

const jobs: Job[] = CONDITIONS.filter((c) => !a.condition || c === a.condition)
  .flatMap((condition) => DETECT_TASKS.filter((t) => !wanted || wanted.includes(t.id)).map((task) => ({ task, condition })));
const dirOf = (j: Job) => join(a.out!, `${j.task.id}-${j.condition}`);
const isDone = (j: Job) => existsSync(join(dirOf(j), 'meta.json'));

if (a['dry-run']) {
  for (const f of new Set(DETECT_TASKS.map((t) => t.flow))) console.log(`${promptFor(DETECT_TASKS.find((t) => t.flow === f)!, 'http://127.0.0.1:…')}\n`);
  for (const j of jobs) console.log(`${isDone(j) ? '済' : '－'} ${j.condition} ${j.task.id}`);
  process.exit(0);
}

const running = new Set<() => void>();
let interrupted = false;
for (const s of ['SIGINT', 'SIGTERM'] as const) {
  process.on(s, () => {
    interrupted = true;
    for (const kill of running) kill();
  });
}

const budget = join(a.out!, 'budget.json');
/** 作業フォルダは、リポジトリの外の一時フォルダ。mikiwame のときだけ、スキルと、それを読むよう促す1行を置く */
function workDir(c: Condition): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'detect-')));
  if (c === 'mikiwame') {
    mkdirSync(join(dir, '.claude', 'skills', 'mikiwame'), { recursive: true });
    cpSync(join(repo, 'skills', 'mikiwame', 'SKILL.md'), join(dir, '.claude', 'skills', 'mikiwame', 'SKILL.md'));
    writeFileSync(join(dir, 'CLAUDE.md'), 'ブラウザでの動作確認は、mikiwame スキルを読んでから行う。\n');
  } else if (a['image-note']) {
    writeFileSync(join(dir, 'CLAUDE.md'), IMAGE_NOTE);
  }
  return dir;
}

/** 1回流す。始まらなかった回と途中で止めた回は、meta.json を書かない（次に流したとき、やり直す） */
async function session(j: Job, model: string): Promise<{ ok: boolean; line: string }> {
  const dir = dirOf(j);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const work = workDir(j.condition);
  const shop = await startDemoServer(0, { defect: j.task.defect });
  let kill: (() => void) | undefined;
  try {
    const mcpConfigFile = join(dir, 'mcp.json');
    writeFileSync(mcpConfigFile, JSON.stringify(mcpConfig(j.condition, { cli: CLI, decider: DECIDER, embed: EMBED, cacheFile: join(work, '.mikiwame-cache', 'locators.json'), origin: shop.url, mask: a.mask }), null, 2) + '\n');
    const prompt = promptFor(j.task, shop.url);
    writeFileSync(join(dir, 'prompt.txt'), prompt + '\n');
    const outcome = await runClaude({
      args: claudeArgs(j.condition, { prompt, model, effort: a.effort, mcpConfigFile, deny: [repo, join(homedir(), '.claude')] }),
      // 計測の手順を、利用者のふだんの使用量の記録に混ぜない
      cwd: work, dir, env: { ...childEnv(process.env), MIKIWAME_USAGE: 'off' }, limitMs: SESSION_LIMIT_MS, stopOnMcpFailure: true,
      onChild: (s) => {
        if (kill) running.delete(kill);
        kill = s;
        if (s) running.add(s);
      },
    });
    const events = readEvents(readFileSync(join(dir, 'log.jsonl'), 'utf8'));
    const metrics = sessionMetrics(events, { browserPrefix: BROWSER_PREFIX[j.condition], expected: j.task.expected, timedOut: outcome.timedOut });
    if (a.probe) return { ok: Boolean(outcome.init), line: `${j.condition}: 道具 ${(outcome.init?.tools as string[] | undefined)?.length ?? 0}・つながらない MCP ${metrics.mcpFailed.join('、') || 'なし'}・スキル ${metrics.skillListed ? 'あり' : 'なし'}` };
    const cost = sessionCost(j.condition, { aborted: outcome.aborted, costUsd: metrics.costUsd }, readBudget(budget));
    addBudget(budget, { ...cost, at: outcome.endedAt, set: 'detect', dir }, BUDGET_USD);
    if (outcome.aborted || (!metrics.finished && !outcome.timedOut)) return { ok: false, line: `✗ ${j.condition} ${j.task.id}: 最後まで流れなかった（${outcome.aborted ?? outcome.error ?? metrics.answer.slice(0, 120)}）` };
    const meta: Meta = { task: j.task.id, flow: j.task.flow, defect: j.task.defect, condition: j.condition, model, commit: codeVersion(), startedAt: outcome.startedAt, wallMs: outcome.wallMs, timedOut: outcome.timedOut, costUsd: cost.costUsd, ...(a.mask ? { mask: a.mask } : {}), ...(a.effort ? { effort: a.effort } : {}), ...(a['image-note'] && j.condition === 'playwright' ? { imageNote: true as const } : {}) };
    writeFileSync(join(dir, 'metrics.json'), JSON.stringify(metrics, null, 2) + '\n');
    writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
    return { ok: true, line: `${metrics.correct ? '○' : '×'} ${j.condition} ${j.task.id}: ${metrics.conclusion ?? '結論の行がない'}・${Math.round(outcome.wallMs / 1000)}秒・道具 ${metrics.browserCalls}回・$${cost.costUsd.toFixed(2)}` };
  } finally {
    await shop.close();
    rmSync(work, { recursive: true, force: true });
  }
}

/** 読んで判定するための、答えの一覧 */
function answers(): string {
  const read = <T>(j: Job, name: string) => JSON.parse(readFileSync(join(dirOf(j), name), 'utf8')) as T;
  const all: Job[] = CONDITIONS.flatMap((condition) => DETECT_TASKS.map((task) => ({ task, condition })));
  const out = ['# 答えの一覧（結論の行だけの集計。仕込んだものを挙げているかは、読んで決める）', ''];
  for (const c of CONDITIONS) {
    const rows = all.filter((j) => j.condition === c && isDone(j)).map((j) => ({ j, m: read<SessionMetrics>(j, 'metrics.json') }));
    const t = tallyByConclusion(rows.map(({ j, m }) => ({ defect: Boolean(j.task.defect), conclusion: m.conclusion })));
    out.push(`- ${c}: 不具合ありの版で「不具合あり」${t.flagged}・「問題なし」${t.missed}／なしの版で「問題なし」${t.clean}・「不具合あり」${t.falseAlarm}／結論の行がない ${t.unread}`);
  }
  for (const task of DETECT_TASKS) {
    out.push('', `## ${task.id}`, '', `仕込んだもの: ${task.defect ? DEFECTS[task.defect] : 'なし'}`);
    for (const condition of CONDITIONS) if (isDone({ task, condition })) out.push('', `### ${condition}`, '', read<SessionMetrics>({ task, condition }, 'metrics.json').answer);
  }
  return out.join('\n') + '\n';
}

const lock = takeLock(`見つける力の計測（bench/detect/run.ts。Claude Code を同時に${parallel}つ）`);
if ('refused' in lock) stop(5, `✗ ${lock.refused}`);
process.on('exit', () => lock.release());

if (a.probe) {
  for (const condition of CONDITIONS) console.log((await session({ task: { ...DETECT_TASKS[0], id: 'probe' }, condition }, 'no-such-model')).line);
  process.exit(0);
}

const todo = jobs.filter((j) => !isDone(j));
if (todo.some((j) => j.condition === 'mikiwame')) {
  const r = spawnSync(process.execPath, [CLI, 'doctor', '--json', '--model', DECIDER, '--embed', EMBED], { encoding: 'utf8', timeout: 300_000 });
  if (r.status !== 0) stop(4, `✗ 手元のモデルが動かせません\n${r.stdout || r.stderr}`);
}
console.log(`${jobs.length}回のうち、これから流すのは ${todo.length}回（同時に${parallel}つ、モデル ${a.model}${a.effort ? `、考える量 ${a.effort}` : ''}）`);
let failed = 0;
let over = false;
const next = async (): Promise<void> => {
  for (let j = todo.shift(); j && !interrupted; j = todo.shift()) {
    if (totalOf(readBudget(budget)) > BUDGET_USD) {
      over = true;
      return;
    }
    const r = await session(j, a.model!);
    if (!r.ok) failed++;
    console.log(r.line);
  }
};
await Promise.all(Array.from({ length: parallel }, next));
writeFileSync(join(a.out!, 'answers.md'), answers());
console.log(`費用の合計: $${totalOf(readBudget(budget)).toFixed(2)}（上限 $${BUDGET_USD}）。答え: ${join(a.out!, 'answers.md')}`);
process.exit(interrupted ? 130 : over ? 3 : failed ? 6 : 0);
