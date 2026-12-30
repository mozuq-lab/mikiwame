// シナリオを並列で実行する

import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright';
import { Agent } from './agent.ts';
import type { AgentOptions } from './agent.ts';
import { launch, newContext } from './browser.ts';
import type { Viewport } from './browser.ts';
import type { Login } from './config.ts';
import { CacheSession, LocatorCache } from './cache.ts';
import type { Decider, StageTrouble } from './decider.ts';
import { answered } from './in-page.ts';
import { mergeIncidents } from './incidents.ts';
import type { Incidents } from './incidents.ts';
import { buildOutline, outlineLines } from './outline.ts';
import { orStopped } from './pause.ts';
import { cookiesOf, openStart, planSteps, redactRecord, redactorOf, redactorOfAll, runSteps, startOf } from './play.ts';
import { newRandom, substitute } from './steps.ts';
import { plainError } from './action-error.ts';
import type { RandomValues } from './steps.ts';
import { preflight } from './preflight.ts';
import type { StepRecord } from './record.ts';
import type { Hide, Redactor } from './redact.ts';
import type { Scenario } from './scenario.ts';
import { showCaption } from './show.ts';
import { takeAllowed } from './snapshot.ts';

export type RunOptions = {
  baseUrl: string;
  /** 対象のサイトの Basic 認証（URL に書いてあったもの） */
  login?: Login;
  decider: Decider;
  workers: number;
  headed: boolean;
  agent: Partial<Omit<AgentOptions, 'decider' | 'cache'>>;
  /** すべてのシナリオに設定するCookie */
  cookies: Record<string, string>;
  /** URLがこれ（正規表現）に一致する通信を止める。広告や解析タグなど */
  block?: string[];
  cacheFile?: string;
  reportDir: string;
  screenshots: boolean;
  trace: boolean;
  /** シナリオごとに画面を録画する（reportDir/videos/） */
  video?: boolean;
  /** ページの異常（JavaScript のエラーと500番台の応答）が1件でもある手順を、失敗にする。既定は、記録して知らせるだけ */
  strict?: boolean;
  /** 始める前に読み込むブラウザの状態（Cookie と localStorage。ログインした状態など）。Playwright の storageState の形式 */
  storageState?: string;
  /** シナリオが通ったら、そのときのブラウザの状態をこのファイルに残す（シナリオが1つのときだけ） */
  saveStorageState?: string;
  /** 画面の大きさ（既定 1280×900） */
  viewport?: Viewport;
  /** 手順の記録と、失敗した画面の説明から、伏せる文字を隠す処理（MCP の mask など） */
  hide?: Hide;
  /** シナリオの外（設定の cookies など）で使った環境変数の名前。値を {{env.NAME}} に戻す */
  envNames?: string[];
  /** 途中でやめる合図。受けたら、手順の途中でもやめ、残りのシナリオを流さずに終わる */
  signal?: AbortSignal;
  onEvent?: (e: RunEvent) => void;
};
/** シナリオ1つに渡すもの。others は、同じ回のほかのシナリオで使った環境変数の値を戻す道具 */
type PlayOptions = RunOptions & { others: Redactor };

export type ScenarioResult = {
  name: string;
  file: string;
  /** シナリオの開始URL（baseUrl からの相対） */
  url: string;
  /** シナリオに書いた cookies（書き出したテストで、同じものを付けるため。--cookie や設定のものは入れない） */
  cookies?: Record<string, string>;
  tags: string[];
  status: 'passed' | 'failed';
  steps: StepRecord[];
  skipped: string[];
  durationMs: number;
  screenshot?: string;
  trace?: string;
  video?: string;
  error?: string;
  /** 失敗した画面の要素の一覧（書き方の例つき）。手順を画面の表記に合わせて直すため */
  failedScreen?: { url: string; title: string; lines: string[] };
  /** 最初に画面を開く間に起きたページの異常（手順の実行中のものは、手順の記録に付く） */
  loadIncidents?: Incidents;
  /** 最初に画面を開く間に、ブラウザのダイアログ（confirm など）が出た */
  loadDialogs?: true;
  /** --strict で、画面を開く間の異常のために、手順を1つも実行せずに止めた */
  stoppedAtLoad?: boolean;
};

export type RunResult = {
  startedAt: string;
  baseUrl: string;
  model: string;
  workers: number;
  /** 画面の大きさ（書き出したテストの頭に書く） */
  viewport?: Viewport;
  durationMs: number;
  scenarios: ScenarioResult[];
  stats: RunStats;
  /** 答えなかった下位のモデル（あったときだけ） */
  modelTroubles?: StageTrouble[];
  /** 選んだ要素を、キャッシュのファイルに保存できなかった理由（あったときだけ） */
  cacheTrouble?: string;
};

export type RunStats = {
  scenarios: number;
  passed: number;
  failed: number;
  steps: number;
  modelCalls: number;
  modelMs: number;
  cacheHits: number;
  /** 表記が一致する要素が1つだけで、モデルを呼ばずに決めた手順（「」の表記と名前が同じ、または画面の説明の例と同じ） */
  labelHits: number;
  healed: number;
  dismissed: number;
  targetedSteps: number;
  /** ページの異常の件数（手順のものと、画面を開く間のものの合計） */
  incidents: number;
};

export type RunEvent =
  | { type: 'scenario-start'; scenario: Scenario; worker: number }
  | { type: 'step'; scenario: Scenario; record: StepRecord }
  | { type: 'scenario-end'; scenario: Scenario; result: ScenarioResult };

/** --strict：異常の付いた、通った手順を失敗にする。失敗にしたら true（ほかの理由で失敗している手順は、その理由のままにする） */
function failOnIncidents(rec: StepRecord): boolean {
  if (rec.status !== 'passed' || !rec.incidents) return false;
  rec.status = 'failed';
  rec.failure = 'page-error';
  rec.error = `この手順の実行中に、ページで異常が起きた（--strict）: ${rec.incidents.lines[0]}`;
  return true;
}

/** 最後の手順のあとに残っていた異常を、最後に実行した手順に足す（手順がなければ何もしない） */
export function addLateIncidents(steps: StepRecord[], late: Incidents | undefined): void {
  const last = steps.at(-1);
  if (last && late) last.incidents = mergeIncidents(last.incidents, late);
}

/**
 * 手順を流し終えたあとの始末。残っていた異常を、最後に実行した手順に足す。手順を1つも実行していなければ、
 * 画面を開く間のものとして残す。strict なら、通っていたその手順とシナリオを失敗にする
 * （ほかの理由ですでに失敗しているシナリオでは、その理由を書き換えない）
 */
export function closeIncidents(result: ScenarioResult, late: Incidents | undefined, strict: boolean): void {
  const last = result.steps.at(-1);
  if (!last) {
    const all = mergeIncidents(result.loadIncidents, late);
    if (all) result.loadIncidents = all;
    return;
  }
  addLateIncidents(result.steps, late);
  if (strict && result.status === 'passed' && failOnIncidents(last)) {
    result.status = 'failed';
    result.error = `${last.index + 1}. ${last.text}: ${last.error}`;
  }
}

function slug(s: string): string {
  return s.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'scenario';
}

/** 残すファイル（トレース・録画・スクリーンショット）の名前。同じ名前になるシナリオには、2つ目から番号を付ける */
function fileNames(scenarios: Scenario[]): string[] {
  const used = new Set<string>();
  return scenarios.map((sc) => {
    const name = slug(sc.name);
    let unique = name;
    // 大文字と小文字だけが違う名前は、macOS と Windows では同じファイルになる
    for (let n = 2; used.has(unique.toLowerCase()); n++) unique = `${name}-${n}`;
    used.add(unique.toLowerCase());
    return unique;
  });
}

const newResult = (sc: Scenario): ScenarioResult => ({ name: sc.name, file: sc.file, url: sc.url, tags: sc.tags, status: 'passed', steps: [], skipped: [], durationMs: 0 });

const LEFT_UNRUN = '途中でやめたので、残りの手順を流していない';
/** やめる合図のあと、流している手順が自分で終わるのを待つ長さ（ミリ秒） */
const STOP_GRACE_MS = 2000;

/** 流していないシナリオの結果（途中でやめた、ブラウザが閉じた） */
function notRun(sc: Scenario, why: string): ScenarioResult {
  return { ...newResult(sc), status: 'failed', error: `${why}ので、流していない`, skipped: sc.steps.map((s) => s.step.text) };
}

/**
 * シナリオを1つ流し、結果を result に書く。準備（Cookie を付ける、など）や後始末が失敗しても、このシナリオの失敗にして、ほかのシナリオの結果を失わない
 */
async function runScenario(browser: Browser, sc: Scenario, fileName: string, opts: PlayOptions, store: LocatorCache | undefined, worker: number, result: ScenarioResult): Promise<ScenarioResult> {
  const t0 = performance.now();
  opts.onEvent?.({ type: 'scenario-start', scenario: sc, worker });
  let context: BrowserContext | undefined;
  let page: Page | undefined;
  /** 最初の画面の URL */
  let start = '';
  /** {{random.*}} の値。URL・Cookie・手順で、同じ値を使う */
  const random = newRandom();
  /** 準備か後始末の失敗。手順の失敗が先にあれば、その理由を残す */
  const fail = (doing: string, e: unknown) => {
    if (result.status === 'failed') return;
    result.status = 'failed';
    result.error = `${doing}: ${redactorOf(sc, opts.envNames).text(plainError(e))}`;
  };
  try {
    // 決まらない変数があれば、書いたままの文字の画面を開かずに、始める前に止める
    start = startOf(sc, opts.baseUrl, random);
    // {{env.NAME}} は書いた所にだけ残す。値と同じ文字を戻すと、「/admin/login」と直に書いた所まで、環境変数になる
    result.url = substitute(sc.url, sc.vars, { keepEnv: true, keepRandom: true });
    context = await newContext(browser, {
      viewport: opts.viewport, baseUrl: opts.baseUrl, login: opts.login, storageState: opts.storageState, block: opts.block,
      cookies: { values: { ...opts.cookies, ...cookiesOf(sc, { random }) }, site: opts.baseUrl },
      videoDir: opts.video ? join(opts.reportDir, 'videos') : undefined,
    });
    if (opts.trace) await context.tracing.start({ screenshots: true, snapshots: true });
    page = await context.newPage();
  } catch (e) {
    fail('シナリオを始める準備ができなかった（URL・Cookie・ブラウザの状態・画面の大きさなど）', e);
    result.skipped = sc.steps.map((s) => s.step.text);
  }
  if (context && page) {
    await play(page, sc, start, fileName, opts, store, result, random);
    if (opts.trace) {
      const file = join('traces', `${fileName}.zip`);
      await context.tracing.stop({ path: join(opts.reportDir, file) }).then(() => (result.trace = file)).catch(() => {});
    }
    if (opts.saveStorageState && result.status === 'passed') {
      try {
        mkdirSync(dirname(resolve(opts.saveStorageState)), { recursive: true });
        await answered(context.storageState({ path: opts.saveStorageState }), opts.agent.pageTimeout);
      } catch (e) {
        fail('ブラウザの状態を保存できなかった', e);
      }
    }
  }
  const video = page?.video();
  // ブラウザが落ちていれば、閉じるものはもうない
  await context?.close().catch(() => {});
  const recorded = await video?.path().catch(() => undefined);
  if (recorded) {
    const file = join('videos', `${fileName}.webm`);
    try {
      renameSync(recorded, join(opts.reportDir, file));
      result.video = file;
    } catch {
      // 録画を書き終える前にブラウザが落ちたときは、ファイルがない
      if (existsSync(recorded)) result.video = recorded;
    }
  }
  result.durationMs = performance.now() - t0;
  opts.onEvent?.({ type: 'scenario-end', scenario: sc, result });
  return result;
}

/** シナリオの画面を開き、手順を流して、結果を result に書く。失敗した画面の説明とスクリーンショットも残す */
async function play(page: Page, sc: Scenario, start: string, fileName: string, opts: PlayOptions, store: LocatorCache | undefined, result: ScenarioResult, random: RandomValues): Promise<void> {
  const show = opts.agent.show ? { ...opts.agent.show, title: sc.name, total: sc.steps.length } : undefined;
  // 選んだ要素はシナリオが通るまで仮置きにする（失敗した回の誤りをキャッシュに残さないため）
  const cache = store ? new CacheSession(store) : undefined;
  const to = redactorOf(sc, opts.envNames);
  /** 記録と画面の説明に当てる処理。シナリオに書いた環境変数の値と、伏せる指定に合う文字を消す */
  const hide = (t: string) => (opts.hide ?? String)(to.clipped(t));
  const agent = new Agent(page, { ...opts.agent, baseUrl: start, signal: opts.signal, decider: opts.decider, cache, show, hide });
  /** 最後に通った検証の手順。シナリオが失敗したとき、ここまでに選んだ要素は確かめられたものとして残す */
  let verifiedThrough = -1;

  /** 最初の画面が開いたか。開けなかったときは空の画面なので、失敗した画面の一覧とスクリーンショットを付けない */
  let opened = false;
  if (Object.keys(sc.cookies).length) result.cookies = cookiesOf(sc, { keepEnv: true, keepRandom: true });
  /** 記録に出す異常の文に入った環境変数の値を、{{env.NAME}} に戻す */
  const redact = (found: Incidents | undefined): Incidents | undefined => found && { ...found, lines: found.lines.map((t) => opts.others.text(to.text(t))) };

  try {
    await agent.ready();
    await openStart(page, sc, start, { ...opts.agent, signal: opts.signal }, () => (opened = true));
    const steps = planSteps(sc.steps, sc.vars, random);
    // 画面を開く間に起きた異常は、最初の手順に混ぜずに、シナリオに付ける
    const load = redact(agent.takeIncidents());
    if (load) result.loadIncidents = load;
    if (agent.dialogsShown) result.loadDialogs = true;
    if (load && opts.strict) {
      result.status = 'failed';
      result.stoppedAtLoad = true;
      result.error = `画面を開く間に、ページで異常が起きた（--strict）: ${load.lines[0]}`;
      result.skipped = steps.map((s) => s.shown.text);
      steps.length = 0;
    } else if (show) await showCaption(page, { text: sc.name, tone: 'rule', label: 'シナリオ開始', detail: `${sc.steps.length} 手順を ${opts.decider.name} で実行する` }, { ...show, ms: show.ms * 1.5 });
    const { ran, failed } = await runSteps(agent, steps, 0, (r) => {
      redactRecord(r, to, random, opts.others);
      if (opts.strict) failOnIncidents(r);
      if (r.status === 'passed' && r.kind.startsWith('expect')) verifiedThrough = r.index;
      result.steps.push(r);
      opts.onEvent?.({ type: 'step', scenario: sc, record: r });
    });
    if (failed || ran < steps.length) {
      result.status = 'failed';
      result.error = failed ? `${failed.index + 1}. ${failed.text}: ${failed.error}` : LEFT_UNRUN;
      if (failed && opts.signal?.aborted && !result.error.includes('途中でやめた')) result.error += '（途中でやめた）';
      result.skipped = steps.slice(ran).map((s) => s.shown.text);
    }
  } catch (e) {
    result.status = 'failed';
    result.error = opts.others.text(to.text(plainError(e)));
  }
  // 最後の手順のあとに残っていた異常も、落とさずに付ける（このために待つことはしない。その時点で届いているものだけ）
  closeIncidents(result, redact(agent.takeIncidents()), Boolean(opts.strict));
  if (result.status === 'passed') cache?.commit();
  else cache?.rollback(verifiedThrough);

  if (show) {
    const calls = result.steps.reduce((n, s) => n + s.modelCalls, 0);
    const hits = result.steps.filter((s) => s.via === 'cache').length;
    const done = result.steps.filter((s) => s.status === 'passed').length;
    // 結果の表示は飾りなので、画面が閉じていたり応答しなかったりしても、実行を止めない
    const caption = showCaption(agent.page, {
      text: sc.name,
      tone: result.status === 'passed' ? 'pass' : 'fail',
      label: result.status === 'passed' ? '成功' : '失敗',
      detail: `${done}/${sc.steps.length} 手順が通過。モデル呼び出し ${calls} 回、キャッシュで特定 ${hits} 回`,
    }, { ...show, ms: show.ms * 2 }).catch(() => {});
    await Promise.race([caption, new Promise((r) => setTimeout(r, show.ms * 4 + 5000).unref())]);
  }
  // 失敗した画面を残す。許可していないサイトに移っていたら、その画面は残さず、移ったことを最後の手順の注意にする
  const left = result.status === 'failed' && opened ? await agent.leaveOffsite() : undefined;
  const last = result.steps.at(-1);
  if (left && last) last.warnings = [...(last.warnings ?? []), left];
  const keepScreen = result.status === 'failed' && opened && !left;
  if (keepScreen) {
    try {
      const snap = await takeAllowed(agent.page, opts.agent.allowOrigins);
      const said = (t: string) => opts.others.clipped(hide(t));
      result.failedScreen = { url: said(snap.url), title: said(snap.title), lines: outlineLines(buildOutline(snap, undefined, said)) };
    } catch {
      // 画面が閉じている、許可していないサイトに移ったなどで取れなければ、なしで進める
    }
  }
  if (keepScreen && opts.screenshots) {
    mkdirSync(join(opts.reportDir, 'screens'), { recursive: true });
    const file = join('screens', `${fileName}-${Date.now().toString(36)}.png`);
    await agent.page.screenshot({ path: join(opts.reportDir, file), fullPage: true }).then(() => (result.screenshot = file)).catch(() => {});
  }
}

/** 画面の要素を1つ選ぶ手順の種類（モデル・キャッシュ・表記の一致のどれかで決まる） */
export const TARGETED: ReadonlySet<string> = new Set(['click', 'fill', 'select', 'check', 'hover', 'drag', 'expectState', 'upload']);

export function computeStats(results: ScenarioResult[]): RunStats {
  const steps = results.flatMap((r) => r.steps);
  return {
    scenarios: results.length,
    passed: results.filter((r) => r.status === 'passed').length,
    failed: results.filter((r) => r.status === 'failed').length,
    steps: steps.length,
    modelCalls: steps.reduce((n, s) => n + s.modelCalls, 0),
    modelMs: steps.reduce((n, s) => n + s.modelMs, 0),
    cacheHits: steps.filter((s) => s.via === 'cache').length,
    labelHits: steps.filter((s) => s.via === 'label').length,
    healed: steps.filter((s) => s.healed).length,
    dismissed: steps.reduce((n, s) => n + (s.dismissed?.length ?? 0), 0),
    targetedSteps: steps.filter((s) => TARGETED.has(s.kind)).length,
    incidents: steps.reduce((n, s) => n + (s.incidents?.count ?? 0), 0) + results.reduce((n, r) => n + (r.loadIncidents?.count ?? 0), 0),
  };
}

export async function runScenarios(scenarios: Scenario[], opts: RunOptions): Promise<RunResult> {
  const t0 = performance.now();
  const startedAt = new Date().toISOString();
  mkdirSync(opts.reportDir, { recursive: true });
  const cache = opts.cacheFile ? new LocatorCache(opts.cacheFile) : undefined;
  // 動かせない構成（モデルが同時に載らない、など）は、ブラウザを開く前に止める
  try {
    await orStopped(preflight(opts.decider, { embedder: opts.agent?.ground?.embedder }), opts.signal);
  } catch (e) {
    // モデルの読み込みを待つ間にやめたら、どのシナリオも流していない結果にする
    if (!opts.signal?.aborted) throw e;
  }
  const browser = opts.signal?.aborted ? undefined : await launch(opts.headed);
  const results: ScenarioResult[] = new Array(scenarios.length);
  /** 流し始めたシナリオの、そこまでの結果。やめたときに、答えないモデルなどを待っていて終わらなければ、これを使う */
  const ongoing = new Map<number, { result: ScenarioResult; t0: number }>();
  /** 結果をまとめ終えた。残っているシナリオからの知らせは、もう伝えない */
  let over = false;
  const emit = (e: RunEvent) => over || opts.onEvent?.(e);
  const names = fileNames(scenarios);
  const others = redactorOfAll(scenarios);
  let next = 0;
  const worker = async (w: number) => {
    // ブラウザが閉じたら（落ちた、人が窓を閉じた）、開き直さずに終わる
    while (browser && next < scenarios.length && !opts.signal?.aborted && browser.isConnected()) {
      const i = next++;
      const result = newResult(scenarios[i]);
      ongoing.set(i, { result, t0: performance.now() });
      results[i] = await runScenario(browser, scenarios[i], names[i], { ...opts, others, onEvent: emit }, cache, w, result);
    }
  };
  const { signal } = opts;
  let stop = () => {};
  let cacheTrouble: string | undefined;
  const stopped = new Promise<void>((r) => (stop = r));
  signal?.addEventListener('abort', stop);
  if (signal?.aborted) stop();
  try {
    const all = Promise.all(Array.from({ length: Math.max(1, Math.min(opts.workers, scenarios.length)) }, (_, w) => worker(w)));
    // やめる合図のあとは、手順が自分で終わるのを少しだけ待つ（ブラウザを閉じれば、画面への操作は続かない）
    await Promise.race([stopped.then(() => answered(all, STOP_GRACE_MS).catch(() => {})), all]);
  } finally {
    signal?.removeEventListener('abort', stop);
    await browser?.close().catch(() => {});
    // 書けなくても、流した結果は失わない
    try {
      cache?.save();
    } catch (e) {
      cacheTrouble = `選んだ要素を ${opts.cacheFile} に保存できなかった（次の回も、モデルに聞き直す）: ${(e as Error).message}`;
    }
  }
  const why = signal?.aborted ? '途中でやめた' : 'ブラウザが閉じた（中断したか、ブラウザが落ちた）';
  over = true;
  scenarios.forEach((sc, i) => {
    if (results[i]) return;
    const cut = ongoing.get(i);
    results[i] = cut
      ? { ...cut.result, status: 'failed', error: LEFT_UNRUN, steps: [...cut.result.steps], skipped: sc.steps.slice(cut.result.steps.length).map((s) => s.step.text), durationMs: performance.now() - cut.t0 }
      : notRun(sc, why);
    opts.onEvent?.({ type: 'scenario-end', scenario: sc, result: results[i] });
  });
  const troubles = opts.decider.troubles?.() ?? [];
  return {
    startedAt,
    ...(opts.viewport ? { viewport: opts.viewport } : {}),
    baseUrl: opts.baseUrl,
    model: opts.decider.name,
    workers: opts.workers,
    durationMs: performance.now() - t0,
    scenarios: results,
    stats: computeStats(results),
    ...(troubles.length ? { modelTroubles: troubles } : {}),
    ...(cacheTrouble ? { cacheTrouble } : {}),
  };
}
