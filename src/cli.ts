// mikiwame のコマンドライン
//
//   mikiwame run [シナリオのファイル/ディレクトリ...]   シナリオを実行する
//   mikiwame triage <URL>                              画面を巡回して異常を仕分ける
//   mikiwame inspect <URL> "<手順>"                    モデルに見せる候補と選択結果を表示する
//   mikiwame outline [URL] [--after シナリオ:N]         画面の要素の一覧と、シナリオの書き方の例を表示する
//   mikiwame lint [パス...]                            シナリオの手順の解釈を、実行する前に確かめる
//   mikiwame mcp [--http]                              開いたままのブラウザを操作する MCP サーバーを起動する
//   mikiwame doctor                                    この機械で動くかを確かめる
//   mikiwame demo                                      テスト対象のデモサイトを起動する

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { ENV_REF, substitute } from './steps.ts';
import type { Page } from 'playwright';
import { CacheSession, LocatorCache } from './cache.ts';
import { UsageError, httpUrl, splitLogin } from './config.ts';
import type { BrowserSetup } from './browser.ts';
import type { RunResult } from './runner.ts';
import type { Login } from './config.ts';
import { createDecider } from './decider.ts';
import { createEmbedder } from './embed.ts';
import { DEFAULT_GROUND } from './ground.ts';
import type { GroundOptions } from './ground.ts';
import { DEFAULT_REPORT, HELP, NO_CONFIG, loadConfig, parseCommandLine, readOptions, roughCommandLine } from './options.ts';
import { playScenario, redactorOf } from './play.ts';
import { headOf } from './prune.ts';
import { createRedactor } from './redact.ts';
import type { Hide } from './redact.ts';
import { REPORT_FILES, formatScenario, formatSummary, writeReports } from './report.ts';
import { runScenarios } from './runner.ts';
import { loadScenarios } from './scenario.ts';
import { buildSummary } from './summary.ts';

const args = process.argv.slice(2);
const rough = roughCommandLine(args);

/** run の結果の出力先（設定ファイルを読む前に止まったときは、コマンドラインの指定か既定の場所） */
let reportDir = rough.report ?? DEFAULT_REPORT;

/** run が結果を出せずに止まったことを、要約（summary.json）に書く。前の回の要約（ok: true かもしれない）を残さない */
function writeStopped(message: string): string {
  const stopped = JSON.stringify({ ok: false, error: message }, null, 2);
  try {
    mkdirSync(reportDir, { recursive: true });
    writeFileSync(join(reportDir, 'summary.json'), stopped);
  } catch (e) {
    console.error(`止まった理由を ${join(reportDir, 'summary.json')} に書けません: ${(e as Error).message}`);
  }
  return stopped;
}

/** 理由を出して終わる。--json のときは、標準出力だけを読む相手にも分かるように、標準出力の JSON でも返す */
function quit(message: string, code: number): never {
  console.error(message);
  const stopped = rough.command === 'run' ? writeStopped(message) : JSON.stringify({ ok: false, error: message }, null, 2);
  if (rough.json) console.log(stopped);
  process.exit(code);
}

/** 設定とオプションの値を読む。誤りがあれば、使い方の誤りとして終わる */
function reading<T>(read: () => T): T {
  try {
    return read();
  } catch (e) {
    if (e instanceof UsageError) quit(e.message, 2);
    throw e;
  }
}

/** 移ってよいサイトに、対象のサイトを足す（指定がなければ、移動は止めない） */
function allowedWith(base: string | undefined): string[] | undefined {
  if (!o.allowOrigins.length) return undefined;
  return [...new Set([...(base ? [new URL(base).origin] : []), ...o.allowOrigins])];
}

// 使い方を見るだけのときは、設定ファイルに誤りがあっても止めない
const config = reading(() => (rough.help || !rough.command ? NO_CONFIG : loadConfig(rough.config)));
if (!rough.report && config.values.report) reportDir = config.values.report;
const { values: cli, positionals } = reading(() => parseCommandLine(args));
const o = reading(() => readOptions(cli, config));

function groundOptions(): GroundOptions {
  // 埋め込みは意思決定モデルより軽いので、待つ時間は半分にする（既定で15秒と60秒）
  const embedder = o.embed && o.embed !== 'none' ? createEmbedder(o.embed, { timeoutMs: o.modelTimeoutMs / 2, loadTimeoutMs: o.loadTimeoutMs / 2 }) : undefined;
  return { ...DEFAULT_GROUND, topK: o.topK, embedder };
}

/** 手順を流すときの設定。どのコマンドでも同じにする（移ってよいサイトなどの指定が、コマンドによって効かないことのないように） */
function agentOptions(base: string | undefined) {
  return {
    ground: groundOptions(), minProbability: o.minProbability, visionJudge: o.visionJudge, allowOrigins: allowedWith(base),
    secretFiles: [config.file, o.storageState, o.saveStorageState].filter((f): f is string => Boolean(f)),
  };
}

/** シナリオを読む。ない・読めないのは、テストの失敗（終了コード1）ではなく、使い方の誤り（2）にする */
function scenariosAt(paths: string[]) {
  try {
    return loadScenarios(paths);
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
}

/** 準備に使うシナリオ（--setup・--after）を1つ読む */
function scenarioAt(option: string, path: string) {
  const [sc] = scenariosAt([path]);
  if (!sc) throw new UsageError(`${option} のシナリオが見つからない: ${path}`);
  return sc;
}

function newDecider() {
  // 2段目が答えなければ1段目の答えで続ける（手順の「注意:」と、実行の終わりの1行で知らせる）
  return createDecider(o.model, { minMargin: o.minMargin, timeoutMs: o.modelTimeoutMs, loadTimeoutMs: o.loadTimeoutMs, continueOnNoAnswer: true });
}

const [command, ...rest] = positionals;

/** 渡した URL が、設定した対象のサイトか（そうなら、--server のサーバーを起動して待つ） */
const isOwnSite = (url: string) => Boolean(o.server && (cli.server || (o.baseUrl && URL.canParse(o.baseUrl) && new URL(o.baseUrl).origin === new URL(url).origin)));

/** 対象のサイト。login は、URL に書いてあったユーザー名とパスワード（url からは除いてある） */
type Target = { url: string; login?: Login; stop: () => Promise<void>; /** この合図を、サーバーの側では受けない */ leave?: (signals: NodeJS.Signals[]) => void };

/** given は、コマンドに直に渡した URL（triage・outline） */
async function baseUrlOrDemo(given?: string): Promise<Target> {
  if (given && !isOwnSite(given)) return { ...splitLogin(given), stop: async () => {} };
  if (o.demo && !given) {
    const { startDemoServer } = await import('../demo-app/server.ts');
    const s = await startDemoServer(0);
    return { url: s.url, stop: s.close };
  }
  if (!given && !o.baseUrl) throw new UsageError('テスト対象のURLを --base-url、環境変数 MIKIWAME_BASE_URL、設定ファイルの baseUrl のどれかで指定してください（デモサイトなら --demo）');
  const { url, login } = splitLogin(given ?? httpUrl(o.baseUrlFrom, o.baseUrl!));
  if (!o.server) return { url, login, stop: async () => {} };
  const { startServer } = await import('./server.ts');
  try {
    const s = await startServer({ command: o.server, url, timeoutMs: o.serverTimeoutMs });
    // 標準出力は MCP の通信に使うので、知らせは標準エラーに出す
    console.error(s.reused ? `サーバーはもう応答しているので、起動せずに使います: ${url}` : `サーバーを起動しました: ${o.server}（${url}）`);
    return { url, login, stop: s.stop, leave: s.leave };
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
}

/** ブラウザの準備の指定。画面を開くどのコマンドにも、同じように当てる */
function browserSetup(): BrowserSetup {
  if (o.storageState && !existsSync(o.storageState)) throw new UsageError(`ブラウザの状態のファイルがありません: ${o.storageState}（--save-storage-state で作る）`);
  return { storageState: o.storageState, viewport: o.viewport, block: o.block };
}

/**
 * 付ける Cookie。値の {{env.NAME}} は、環境変数の値に置き換える（設定ファイルに、値をそのまま書かずに済むように）。
 * opened は、コマンドに直に渡した URL。設定ファイルの Cookie は、設定した対象のサイトのものなので、違うサイトを開くときは付けない
 * （ログインの合言葉などを、関わりのないサイトに送らないため。--cookie で渡したものは、そのサイトに付けるつもりのもの）
 */
function siteCookies(opened?: string): Record<string, string> {
  const own = !opened || (o.baseUrl && URL.canParse(o.baseUrl) && new URL(o.baseUrl).hostname === new URL(opened).hostname);
  const left = own ? [] : Object.keys(o.cookies).filter((k) => !Object.hasOwn(o.givenCookies, k));
  if (left.length) console.error(`設定ファイルの cookies（${left.join('、')}）は、付けない（${o.baseUrl ? '開くのが、baseUrl と違うサイト' : '対象のサイト（baseUrl）が決まっていない'}なので）。付けるなら、--cookie で渡す`);
  try {
    return Object.fromEntries(Object.entries(own ? o.cookies : o.givenCookies).map(([k, v]) => [k, substitute(v, {})]));
  } catch (e) {
    throw new UsageError(`cookies（--cookie と設定ファイル）を読めません: ${(e as Error).message}`);
  }
}

/** 付ける Cookie の値に使った環境変数の名前。画面に出たとき、結果に値を残さないため */
const cookieEnv = (): string[] => Object.values(o.cookies).flatMap((v) => [...v.matchAll(ENV_REF)].map((m) => m[1]));

/** 待ち受けるポートが空いているかを、始める前に確かめる。使われていると、理由の分かりにくい長いエラーで落ちる */
async function freePort(port: number): Promise<number> {
  if (port) {
    await new Promise<void>((resolve, reject) => {
      const probe = createServer();
      probe.once('error', (e: NodeJS.ErrnoException) => reject(new UsageError(e.code === 'EADDRINUSE' ? `ポート ${port} は、ほかのプログラムが使っています。--port で別の番号を指定してください（0 なら、空いている番号を選ぶ）` : `ポート ${port} で待ち受けられません: ${e.message}`)));
      probe.listen(port, '127.0.0.1', () => probe.close(() => resolve()));
    });
  }
  return port;
}

async function cmdRun() {
  let scenarios = scenariosAt(rest.length ? rest : o.scenarios);
  if (o.grep) scenarios = scenarios.filter((s) => [s.name, s.file, ...s.tags].some((x) => x.includes(o.grep!)));
  if (!scenarios.length) throw new UsageError('実行するシナリオがありません');
  if (o.saveStorageState && scenarios.length !== 1) throw new UsageError(`--save-storage-state は、シナリオを1つだけ流すときに使います（${scenarios.length}個あります。--grep で絞る）`);
  const setup = { ...browserSetup(), cookies: siteCookies() };
  // 途中で止められても（Ctrl+C など）、前の回の要約が、この回の結果に見えないようにする。終わったら、結果の要約で上書きする
  writeStopped('実行が途中で終わった（中断したか、まだ終わっていない）');
  for (const f of REPORT_FILES) rmSync(join(reportDir, f), { force: true });
  if (o.clearCache) rmSync(o.cacheFile, { force: true });
  const target = await baseUrlOrDemo();
  const decider = newDecider();
  // 止める合図（端末を閉じた、CI の時間切れなど）を受けたら、待つ手順の終わりを待たずに、そこまでの結果を書いて終わる
  const stop = new AbortController();
  let stoppedBy = 0;
  let stoppedAt = 0;
  for (const [s, n] of [['SIGTERM', 15], ['SIGHUP', 1]] as const) process.on(s, () => {
    // もう一度受けたら、結果を書き終えるのを待たずに終わる（起動したサーバーは、exit の後始末で止まる）。
    // npm や timeout から流すと、1回の合図が続けて2回届くので、2秒のうちは同じ1回とみなす
    if (stoppedBy) return performance.now() - stoppedAt > 2000 ? process.exit(stoppedBy) : undefined;
    stoppedBy = 128 + n;
    stoppedAt = performance.now();
    stop.abort();
  });
  target.leave?.(['SIGTERM', 'SIGHUP']);
  // --json のときは、標準出力を要約の JSON だけにする（経過は標準エラーへ）
  const log = o.json ? console.error : console.log;
  log(`${scenarios.length} シナリオを実行します（${target.url}、モデル ${decider.name}、並列 ${o.workers}）`);
  try {
    const run = await runScenarios(scenarios, {
      baseUrl: target.url,
      login: target.login,
      decider,
      workers: o.workers,
      headed: o.headed,
      ...setup,
      signal: stop.signal,
      envNames: cookieEnv(),
      cacheFile: o.noCache ? undefined : o.cacheFile,
      reportDir: o.report,
      screenshots: true,
      trace: o.trace,
      video: o.video,
      strict: o.strict,
      saveStorageState: o.saveStorageState,
      agent: { ...agentOptions(target.url), show: o.show ? { ms: o.showMs } : undefined, useCache: !o.noCache },
      onEvent: (e) => {
        if (e.type === 'scenario-end') log(formatScenario(e.result, o.verbose, o.report));
      },
    });
    log(formatSummary(run));
    const { recordUsage } = await import('./usage.ts');
    const st = run.stats;
    recordUsage({ at: new Date().toISOString(), kind: 'run', scenarios: st.scenarios, passed: st.passed, failed: st.failed, steps: st.steps, modelCalls: st.modelCalls, cacheHits: st.cacheHits, labelHits: st.labelHits, targetedSteps: st.targetedSteps, durationMs: Math.round(run.durationMs) });
    const files = writeReports(run, o.report);
    log(`レポート: ${files.html}　要約: ${files.summary}`);
    if (o.json) console.log(JSON.stringify(buildSummary(run), null, 2));
    process.exitCode = stoppedBy || (run.stats.failed ? 1 : 0);
  } catch (e) {
    // Ctrl+C では、Playwright が先にブラウザを閉じる。起動の記録が続く長いエラーではなく、何が起きたかを出す
    const [first] = (e as Error).message.split('\n');
    throw /has been closed/.test(first) ? new Error(`実行の途中でブラウザが閉じた（中断したか、ブラウザが落ちた）: ${first}`) : e;
  } finally {
    await target.stop();
  }
  // やめたときは、モデルへの問い合わせなどが残っていても、待たずに終わる
  if (stoppedBy) process.stdout.write('', () => process.exit(stoppedBy));
}

async function cmdTriage() {
  const { triage, formatTriage } = await import('./triage.ts');
  const setup = cli.setup === undefined ? undefined : scenarioAt('--setup', cli.setup);
  const browser = browserSetup();
  for (const s of cli.seed ?? []) if (!URL.canParse(s, 'http://localhost')) throw new UsageError(`--seed は、対象のサイトの URL か、/ で始まるパスで指定してください: ${s}`);
  const target = await baseUrlOrDemo(rest[0] && httpUrl('巡回を始める画面', rest[0]));
  const decider = newDecider();
  try {
    let prepare: ((page: Page) => Promise<void>) | undefined;
    let hide: Hide = createRedactor(cookieEnv()).clipped;
    const agent = agentOptions(target.url);
    if (setup) {
      hide = redactorOf(setup, cookieEnv()).clipped;
      prepare = async (page) => {
        await playScenario(page, setup, target.url, decider, agent, cookieEnv());
        console.log(`準備のシナリオ「${setup.name}」を実行しました`);
      };
    }
    // デモサイトは、最初に Cookie の確認が全画面に重なる。ほかのサイトには、頼まれていない Cookie を付けない
    const cookies = { ...(o.demo ? { consent: 'all' } : {}), ...siteCookies(rest[0]) };
    const result = await triage(target.url, { decider, login: target.login, maxPages: o.maxPages, cookies, browser, workers: o.workers, reportDir: o.report, seeds: cli.seed, prepare, hide, embedder: prepare && agent.ground.embedder, allowOrigins: agent.allowOrigins });
    console.log(formatTriage(result));
    // 画面を1つも確かめられなかったときも、問題なしにしない
    process.exitCode = result.stopped || !result.pages.length || result.pages.some((p) => p.flags.length) ? 1 : 0;
  } finally {
    await target.stop();
  }
}

async function cmdInspect() {
  const { inspect } = await import('./inspect.ts');
  const [url, step] = rest;
  if (!url || !step) throw new UsageError('使い方: mikiwame inspect <URL> "<手順>"');
  const { url: opened, login } = splitLogin(httpUrl('開く画面', url));
  await inspect(opened, step, { browser: browserSetup(), login, decider: newDecider(), cookies: siteCookies(opened), envNames: cookieEnv(), ground: groundOptions(), headed: o.headed, allowOrigins: allowedWith(opened) });
}

async function cmdOutline() {
  const { captureOutline } = await import('./capture.ts');
  const { formatOutline } = await import('./outline.ts');
  let after: { scenario: ReturnType<typeof scenarioAt>; upTo?: number } | undefined;
  if (cli.after) {
    const m = cli.after.match(/^(.*?)(?::(\d+))?$/)!;
    after = { scenario: scenarioAt('--after', m[1]), upTo: m[2] ? Number(m[2]) : undefined };
  }
  const browser = browserSetup();
  // 「//ホスト/…」は、サイトから書いた URL（パスではない）
  const url = rest[0]?.startsWith('//') ? `${o.baseUrl && URL.canParse(o.baseUrl) ? new URL(o.baseUrl).protocol : 'http:'}${rest[0]}` : rest[0];
  const absolute = url && /^https?:\/\//i.test(url);
  const target = await baseUrlOrDemo(absolute ? url : undefined);
  try {
    const cache = !o.noCache && after ? new CacheSession(new LocatorCache(o.cacheFile)) : undefined;
    const out = await captureOutline({
      url: absolute ? target.url : (url ?? '/'),
      baseUrl: target.url,
      login: target.login,
      after,
      decider: after ? newDecider() : undefined,
      agent: { ...agentOptions(target.url), useCache: Boolean(cache), cache },
      cookies: siteCookies(absolute ? url : undefined),
      envNames: cookieEnv(),
      browser,
      headed: o.headed,
    });
    // 途中の手順が失敗すると、見たい画面まで進んでいない。一覧は出すが、終了コードで分かるようにする
    if (out.steps?.some((s) => s.status === 'failed')) process.exitCode = 1;
    if (o.json) {
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    for (const s of out.steps ?? []) console.log(`${s.status === 'passed' ? '✓' : '✗'} ${s.number}. ${s.text}${s.chosen ? ` → ${headOf(s.chosen)}` : ''}${s.error ? `\n    ${s.error}` : ''}`);
    if (out.steps?.length) console.log('');
    console.log(formatOutline(out));
  } finally {
    await target.stop();
  }
}

async function cmdUsage() {
  const { readUsage, summarizeUsage } = await import('./usage.ts');
  console.log(summarizeUsage(readUsage(), o.days));
}

async function cmdInit() {
  const { initProject, NEXT_STEPS } = await import('./init.ts');
  if (cli['base-url'] !== undefined) httpUrl('--base-url', cli['base-url']);
  for (const line of initProject(process.cwd(), { baseUrl: cli['base-url'], server: cli.server })) console.log(line);
  console.log(`\n${NEXT_STEPS}`);
}

async function cmdMcp() {
  const { BrowserSession } = await import('./session.ts');
  const { serveStdio, serveHttp } = await import('./mcp.ts');
  const { recordUsage } = await import('./usage.ts');
  // 対象のサイトは省略できる（そのときは open_page に完全な URL を渡す）
  if (Object.keys(o.cookies).length && !o.demo && !o.baseUrl) throw new UsageError('--cookie を使うときは、--base-url（または設定の baseUrl）も指定する（Cookie を付けるサイトを決めるため。Claude が開いた先のサイトには付けない）');
  const port = cli.http ? await freePort(o.port ?? 4180) : 0;
  const target: Omit<Target, 'url'> & { url?: string } = o.demo || o.baseUrl ? await baseUrlOrDemo() : { stop: async () => {} };
  const decider = newDecider();
  const session = new BrowserSession({
    baseUrl: target.url,
    login: target.login,
    decider,
    agent: { ...agentOptions(target.url), show: o.show ? { ms: o.showMs } : undefined },
    cookies: siteCookies(),
    block: o.block,
    headed: o.headed,
    cacheFile: o.noCache ? undefined : o.cacheFile,
    storageState: o.storageState,
    viewport: o.viewport,
    mask: o.mask,
    envAllow: o.envAllow,
  });
  // 使った量は、終わるときに1回だけ残す。Ctrl+C では、起動したサーバーやブラウザの側の始末が先にプロセスを終えることがあるので、
  // どの終わり方でも通る exit で書く
  process.once('exit', () => {
    const u = session.usage;
    if (Object.keys(u.toolCalls).length) recordUsage({ at: new Date().toISOString(), kind: 'mcp', toolCalls: u.toolCalls, charsOut: u.charsOut, steps: u.steps, modelCalls: u.modelCalls, durationMs: Date.now() - u.started });
  });
  const stop = async () => {
    await session.close();
    await target.stop();
  };
  if (!cli.http) {
    await serveStdio(session);
    await stop();
    // 後始末は済んでいる。止めた手順の待ち時間などが残っていても、待たずに終わる
    process.exit();
  }
  const h = await serveHttp(session, port);
  // 案内を出したらすぐ止められてもよいように、先に待ち始める。SIGHUP は、端末を閉じたとき
  const stopped = new Promise<void>((resolve) => {
    for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(s, () => resolve());
  });
  // 標準出力は使わない（標準入出力でつなぐときと同じく、案内は標準エラーへ）
  console.error(`MCP サーバー: ${h.url}（対象 ${target.url ?? '指定なし'}、モデル ${decider.name}）`);
  await stopped;
  // 先にブラウザを閉じて、実行中の手順を止める（終わるまで、つながりも閉じない）
  await stop();
  await h.close();
  process.exit();
}

async function cmdLint() {
  const { lintScenario, formatLint } = await import('./lint.ts');
  const paths = rest.length ? rest : o.scenarios;
  const results = scenariosAt(paths).map(lintScenario);
  if (!results.length) throw new UsageError(`点検するシナリオがありません: ${paths.join(' ')}`);
  console.log(o.json ? JSON.stringify(results, null, 2) : formatLint(results));
  process.exitCode = results.some((r) => [...(r.issues ?? []), ...r.steps.flatMap((s) => s.issues)].some((i) => i.level === 'error')) ? 1 : 0;
}

async function cmdExport() {
  const { exportRun } = await import('./export.ts');
  const file = rest[0] ?? `${o.report}/results.json`;
  if (!existsSync(file)) throw new UsageError(`実行結果が見つかりません: ${file}（先に mikiwame run を実行してください）`);
  const out = cli.out ?? 'exported';
  let run: RunResult | undefined;
  try {
    run = JSON.parse(readFileSync(file, 'utf8')) as RunResult;
  } catch {
    // JSON として読めないものも、下で断る
  }
  if (!Array.isArray(run?.scenarios) || !run.scenarios.every((s) => Array.isArray(s.steps))) throw new UsageError(`${file} は、mikiwame run の結果（results.json）ではない`);
  let written: string[];
  const notes: string[] = [];
  try {
    written = exportRun(run, out, (line) => notes.push(line));
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  for (const w of written) console.log(`書き出しました: ${w}`);
  for (const n of notes) console.error(n);
  const failed = run.scenarios.filter((s) => s.status !== 'passed');
  if (failed.length) console.error(`通っていないシナリオが${failed.length}件ある（${failed.slice(0, 5).map((s) => s.name).join('、')}${failed.length > 5 ? ' ほか' : ''}）。test.fixme にして、動かないようにした。直して流し直してから、書き出し直す`);
}

async function cmdDoctor() {
  const { runDoctor, doctorTitle, formatCheck } = await import('./doctor.ts');
  // モデルの読み込みに数分かかることがある。何も出ないと固まって見えるので、終わった確認から出す
  if (!o.json) console.log(doctorTitle(o.model, o.embed));
  console.error('モデルを読み込んで確かめます。モデルの大きさとディスクの速さによって、数分かかることがあります');
  const report = await runDoctor({ model: o.model, embed: o.embed, timeoutMs: o.modelTimeoutMs, loadTimeoutMs: o.loadTimeoutMs, onCheck: (c) => void (o.json || console.log(formatCheck(c))) });
  console.log(o.json ? JSON.stringify(report, null, 2) : report.verdict);
  process.exitCode = report.ok ? 0 : 1;
}

async function cmdDemo() {
  const { startDemoServer } = await import('../demo-app/server.ts');
  const s = await startDemoServer(await freePort(o.port ?? 4173));
  console.log(`こもれび雑貨店（デモ）: ${s.url}`);
  console.log('第2版の画面: ?__variant=b ／ 仕込みバグ: ?__bugs=1 ／ 元に戻す: ?__variant=a&__bugs=0');
}

if (cli.help || !command) {
  console.log(HELP);
} else {
  const commands: Record<string, () => Promise<void>> = { usage: cmdUsage, init: cmdInit, run: cmdRun, triage: cmdTriage, inspect: cmdInspect, outline: cmdOutline, lint: cmdLint, mcp: cmdMcp, export: cmdExport, doctor: cmdDoctor, demo: cmdDemo };
  const fn = commands[command];
  if (!fn) {
    console.error(`不明なコマンド: ${command}\n\n${HELP}`);
    process.exit(2);
  }
  try {
    await fn();
  } catch (e) {
    quit((e as Error).message, e instanceof UsageError ? 2 : 1);
  }
}
