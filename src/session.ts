// 開いたままのブラウザに、手順を少しずつ足していくセッション
//
// Claude が「何をするか」を決め、mikiwame が画面を操作する形の土台。Claude は画面が変わったときだけ
// 短い画面の説明を読み、その画面でする手順をまとめて渡す。手順ごとの要素の特定と操作は、
// 手元の意思決定モデルと Playwright が受け持つ。
// 通った手順は記録しておき、save() で YAML のシナリオとロケータのキャッシュに残す。
// 残したシナリオは mikiwame run で、Claude なしに何度でも流せる。

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright';
import { stringify } from 'yaml';
import { Agent } from './agent.ts';
import type { AgentOptions } from './agent.ts';
import { launch, newContext, openPage } from './browser.ts';
import type { Viewport } from './browser.ts';
import type { Login } from './config.ts';
import { CacheSession, LocatorCache } from './cache.ts';
import type { Decider } from './decider.ts';
import { oneLine, pathOf, pct, seconds } from './format.ts';
import { answered } from './in-page.ts';
import { refusedOrigin, refusedScheme } from './origins.ts';
import { buildOutline, formatBrief, formatOutline } from './outline.ts';
import type { Outline } from './outline.ts';
import { formatPageText, readPageText } from './page-text.ts';
import { readLinks } from './links.ts';
import { formatMany, pagesToRead, readMany } from './read-many.ts';
import { isConfigName, isStateFile, projectPath } from './paths.ts';
import { goOn } from './pause.ts';
import { planSteps, runSteps, startOf } from './play.ts';
import { preflight } from './preflight.ts';
import { headOf } from './prune.ts';
import { NO_DROP, NO_EFFECT } from './record.ts';
import type { StepRecord } from './record.ts';
import { MASKED, clipMarked, createRedactor, hideEncoded } from './redact.ts';
import type { Hide, Redactor } from './redact.ts';
import { addLateIncidents, runScenarios } from './runner.ts';
import type { RunResult } from './runner.ts';
import { loadScenarios } from './scenario.ts';
import { formatShots, takeShots } from './shot.ts';
import { settle, takeSnapshot } from './snapshot.ts';
import type { PageSnapshot } from './snapshot.ts';
import { ENV_REF, newRandom, parseStep, refNames } from './steps.ts';
import type { RandomValues, Step } from './steps.ts';
import { buildSummary } from './summary.ts';
import { readText } from './text.ts';

/** save_scenario が書くシナリオの先頭の行。これで始まらないファイルは上書きしない */
const SAVED_HEADER = '# mikiwame のセッションで記録したシナリオ';
/** 前に返した画像を、何枚前まで覚えておくか（古い画像は、Claude の側でもう見られないことがある） */
const SHOWN_KEPT = 6;
/** 記録したシナリオの1行目に付ける、中身の印。次に保存するとき、人が手で直したかを見分ける */
const markOf = (body: string) => createHash('sha256').update(body.replace(/\r\n/g, '\n')).digest('hex').slice(0, 12);

export type SessionOptions = {
  /**
   * MCP の手順で使える環境変数の名前。ほかの {{env.NAME}} を使う手順は断る
   * （画面の文に乗せられた Claude が、秘密の値を画面や外のサイトに送らないように）
   */
  envAllow?: string[];
  /** 相対パスの基準。省略すると、open() には完全な URL を渡す */
  baseUrl?: string;
  /** 対象のサイトの Basic 認証（URL に書いてあったもの） */
  login?: Login;
  decider: Decider;
  agent?: Partial<Omit<AgentOptions, 'decider' | 'cache'>>;
  /** 開始前に設定する Cookie（保存するシナリオにも書く） */
  cookies?: Record<string, string>;
  /** URL がこれ（正規表現）に一致する通信を止める */
  block?: string[];
  headed?: boolean;
  /** ロケータのキャッシュ。save() で、通った手順の要素を書き込む */
  cacheFile?: string;
  /** 新しく始めるときに読み込むブラウザの状態（ログインした状態など。Playwright の storageState の形式） */
  storageState?: string;
  /** 画面の大きさ（既定 1280×900） */
  viewport?: Viewport;
  /** Claude に返す文で伏せる文字（正規表現。メールアドレスや電話番号など）。合った所は「［伏せた値］」にする */
  mask?: string[];
};

/** 画面を読める状態でないときの知らせ（許可していないサイトに移っていた、ブラウザの失敗の画面が出ている） */
class UnreadableScreen extends Error {}

export type StepBrief = {
  number: number;
  text: string;
  status: 'passed' | 'failed';
  via: StepRecord['via'];
  chosen?: string;
  probability?: number;
  error?: string;
  alternatives?: { desc: string; p: number }[];
  /** 「…まで待つ」の手順が通ったとき、文字が出る（消える）までに待った時間 */
  waitedMs?: number;
  /** 手順の間に出たブラウザのダイアログと、押した答え */
  dialogs?: string[];
  /** 通ったが確かめたほうがよいこと。手順の実行中に起きたページの異常（JavaScript のエラーと500番台の応答）も、ここに並べる */
  warnings?: string[];
};

export type ActResult = {
  steps: StepBrief[];
  /** 失敗した手順より後で、実行しなかった手順 */
  notRun: string[];
  /** 実行後の画面の説明 */
  screen: string;
  /** Claude に返す本文（手順の結果と画面の説明） */
  text: string;
  /** 頼まれたときの、手順のあとの画面の画像 */
  images: Buffer[];
  ms: number;
  modelCalls: number;
};

/** 文か、文に使った変数の値（その中で使う変数の値も）に、環境変数があるか */
function usesEnv(s: string, vars: Record<string, string>, seen: string[] = []): boolean {
  if (s.match(ENV_REF)) return true;
  return refNames(s).some((n) => !seen.includes(n) && Object.hasOwn(vars, n) && usesEnv(vars[n], vars, [...seen, n]));
}

/** 改行の入りうる文（エラーなど）を、前の行の続きとして字下げする。画面の文が、返事の行の頭に来ないように */
const nested = (s: string) => s.replace(/\n/g, '\n     ');

/** 手順の記録を、返す分だけに短くする */
const briefOf = (r: StepRecord, number: number, hide: Hide): StepBrief => ({
  number, text: r.text, status: r.status, via: r.via,
  ...(r.chosen && r.kind !== 'expect' ? { chosen: oneLine(headOf(r.chosen)) } : {}),
  ...(r.probability !== undefined ? { probability: r.probability } : r.verdict !== undefined ? { probability: r.verdict } : {}),
  ...(r.error ? { error: r.error } : {}),
  ...(r.status === 'failed' && r.alternatives?.length ? { alternatives: r.alternatives } : {}),
  ...(r.status === 'passed' && r.step.kind === 'expectText' && r.step.timeoutMs !== undefined ? { waitedMs: r.totalMs } : {}),
  ...(r.browserDialogs?.length ? { dialogs: r.browserDialogs.map((d) => `ダイアログ「${clipMarked(hide(oneLine(d.message)), 60)}」→ ${d.answer}`) } : {}),
});

/** 手順1つの結果の文。1行目に結果、続きの行に理由・次点・注意 */
function briefLines(b: StepBrief): string {
  const head = `${b.status === 'passed' ? '✓' : '✗'} ${b.number}. ${b.text}${b.chosen ? ` → ${b.chosen}` : ''}${b.via === 'model' && b.probability !== undefined ? ` ${pct(b.probability)}` : b.via === 'cache' ? '（キャッシュ）' : b.via === 'label' ? '（表記が一致）' : ''}${b.waitedMs !== undefined ? `（${seconds(b.waitedMs)}秒待った）` : ''}${b.dialogs ? `（${b.dialogs.join('、')}）` : ''}`;
  const more = [
    // 手順の失敗の文や注意には、画面の文が入ることがある。続きの行は字下げして、行の頭に画面の文が来ないようにする
    ...(b.error ? [`   ${nested(b.error)}`] : []),
    ...(b.alternatives ?? []).slice(0, 2).map((a) => `   次点: ${oneLine(headOf(a.desc))} ${pct(a.p)}`),
    ...(b.warnings ?? []).map((w) => `   注意: ${nested(w)}`),
  ];
  return [head, ...more].join('\n');
}

/** 画面から読んだ文の中の、伏せる値を伏せる */
const hiddenBrief = (b: StepBrief, hide: Hide): StepBrief => ({ ...b, ...(b.chosen ? { chosen: hide(b.chosen) } : {}), ...(b.error ? { error: hide(b.error) } : {}), ...(b.alternatives ? { alternatives: b.alternatives.map((a) => ({ ...a, desc: hide(a.desc) })) } : {}) });

export class BrowserSession {
  private readonly opts: SessionOptions;
  private browser?: Browser;
  private context?: BrowserContext;
  private agent?: Agent;
  /** 最初の画面が開けて、手順を動かせる。開けなかったときは、次の open で始め直す */
  private started = false;
  /** 中身だけが落ちたタブ。閉じてはいないが、開き直しも読み取りもできない */
  private readonly crashed = new WeakSet<Page>();
  private store?: LocatorCache;
  private cache?: CacheSession;
  private random: RandomValues = newRandom();
  /** 通った手順（Claude が書いたままの文。{{random.email}} なども書き方のまま） */
  private recorded: string[] = [];
  private startUrl = '/';
  private count = 0;
  private chrome?: string;
  /** いまのブラウザを始めたときに読み込んだ状態のファイル（流し直しでも同じ状態から始める） */
  private state?: string;
  /** 呼び出しを1つずつ順に処理する（HTTP では別々のクライアントから同時に呼ばれうる） */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(opts: SessionOptions) {
    this.opts = opts;
  }

  /** いま操作しているタブ（手順で新しいタブが開いたら、そちらに移る） */
  get page(): Page | undefined {
    return this.agent?.page;
  }

  /** 記録している手順の数 */
  get steps(): number {
    return this.recorded.length;
  }

  /** 使った量（数だけ。mikiwame usage の記録に使う） */
  readonly usage = { started: Date.now(), toolCalls: {} as Record<string, number>, charsOut: 0, steps: 0, modelCalls: 0 };

  /** 道具の呼び出しを1回数える（MCP サーバーが、Claude に返した文字数と一緒に呼ぶ） */
  noteTool(tool: string, chars: number): void {
    this.usage.toolCalls[tool] = (this.usage.toolCalls[tool] ?? 0) + 1;
    this.usage.charsOut += chars;
  }

  /** 伏せる Cookie の値。短い値（dark・true など）は、秘密とみなさない */
  private secretCookies(): string[] {
    return Object.values(this.opts.cookies ?? {}).filter((v) => v.length >= 8);
  }

  /** 伏せるものを指定してあるか。なければ、画像はそのまま返せる */
  private hasSecrets(): boolean {
    return Boolean(this.opts.mask?.length || this.secretCookies().length || this.opts.envAllow?.some((name) => process.env[name]));
  }

  private redactor?: Redactor;
  private masks?: RegExp[];

  /**
   * Claude に返す文から、使える環境変数（envAllow）の値を {{env.NAME}} に戻し、伏せる指定に合う文字を［伏せた値］にする。
   * run_scenario や前のセッションで入れた値が、あとで画面に出ることもあるので、いまの手順で使ったかどうかは見ない。
   * ブラウザやモデルに渡す文は変えない（伏せるのは、外に出す文だけ）。
   * 文を切り詰めるときは、切り詰める前に当てる（切れ残りは、伏せる指定に合わなくなる）
   */
  readonly hide = (text: string): string => {
    // --cookie で渡した値（セッションの合言葉など）も、画面に映っていれば伏せる
    // 秘密らしい長さの値だけ伏せる。dark・true のような短い値まで伏せると、画面の文字が消え、書き換えも残せなくなる
    const cookies = this.secretCookies().map((value) => ({ value, mark: MASKED }));
    this.redactor ??= createRedactor(this.opts.envAllow ?? [], process.env, cookies);
    let out = this.redactor.clipped(text);
    this.masks ??= (this.opts.mask ?? []).map((m) => new RegExp(m, 'gu'));
    // 合った所に {{env.NAME}} があれば、その前後だけを伏せる（{{env.NAME}} は、画面にそう書いてあることもある）
    const mask = (s: string) => this.masks!.reduce((t, m) => t.replace(m, (hit) => hit.split(/(\{\{env\.[\w.]+\}\})/).map((part, i) => (i % 2 || !part ? part : MASKED)).join('')), s);
    if (this.masks.length) out = hideEncoded(mask(out), mask);
    // mikiwame の文は \n だけで行を分ける。\r・U+2028・U+2029 は画面から来たもの（題など）なので、行の区切りにさせない
    return out.replace(/[\r\u2028\u2029]/g, ' ');
  };

  /** 閉じる合図。閉じたあとは、待たせていた呼び出しも動かさない */
  private readonly closing = new AbortController();
  /** 流し直しの途中のもの（閉じるときに、後始末が済むのを待つ） */
  private readonly reruns = new Set<Promise<unknown>>();

  private notClosed() {
    if (this.closing.signal.aborted) throw new Error('セッションを閉じたので、実行しない');
  }

  /** 実行中の呼び出しをやめる合図 */
  private signal?: AbortSignal;

  /**
   * 頼まれた順に、1つずつ実行する。signal は、この呼び出しを取り消す合図（MCP のクライアントが取り消した、つながりが切れた）。
   * cut は、実行の途中で取り消されたときに、次の返事で知らせる文（取り消した呼び出しの返事は届かないので、画面を動かすものに付ける）
   */
  private serial<T>(fn: () => Promise<T>, signal?: AbortSignal, cut?: () => string): Promise<T> {
    const start = async () => {
      this.notClosed();
      if (signal?.aborted) throw new Error('取り消されたので、実行しない');
      this.signal = signal ? AbortSignal.any([this.closing.signal, signal]) : this.closing.signal;
      if (this.agent) this.agent.signal = this.signal;
      this.told = 0;
      try {
        const result = await fn();
        if (!signal?.aborted) {
          this.cuts.splice(0, this.told);
          return result;
        }
      } catch (e) {
        if (!signal?.aborted) throw e;
      }
      if (cut) this.noteCut(cut());
      throw new Error('取り消されたので、途中でやめた');
    };
    const run = this.queue.then(start, start);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** 取り消された呼び出しで、どこまで実行したか。次に届いた返事の頭に、1回だけ付ける */
  private readonly cuts: string[] = [];
  /** いまの返事に付けた、cuts の数。返事まで取り消されたら、その次の返事に付け直す */
  private told = 0;
  /** 続けて取り消された、同じ知らせは1つにまとめる */
  private noteCut(note: string) {
    if (this.cuts.at(-1) !== note) this.cuts.push(note);
  }
  private withCut(text: string): string {
    this.told = this.cuts.length;
    return [...this.cuts.map((note) => this.hide(`注意: ${note}`)), text].join('\n\n');
  }

  private resolveUrl(url: string): string {
    // --base-url がなければ、最初に開いたサイトの中のパスとして読む
    const base = this.opts.baseUrl ?? (this.started ? this.startUrl : undefined);
    if (!URL.canParse(url, base)) throw new Error(`開く URL を読めない: ${url}${base ? '' : '（--base-url がないときは、https://… から書く）'}`);
    if (url.match(ENV_REF)) throw new Error(`開く URL には環境変数を使わない（値がほかのサイトに渡らないように）: ${url}`);
    // 残りの {{…}} は、URL に書かれた文字。シナリオに保存して流し直すとき、変数と読まれないようにする
    return new URL(url, base).toString().replaceAll('{{', '%7B%7B').replaceAll('}}', '%7D%7D');
  }

  /** 保存するシナリオに書く URL。baseUrl と同じサイトならパスだけにする */
  private relative(url: string): string {
    if (!this.opts.baseUrl) return url;
    const u = new URL(url);
    return u.origin === new URL(this.opts.baseUrl).origin ? u.pathname + u.search + u.hash : url;
  }

  /**
   * 画面を開き、画面の説明を返す。最初の呼び出しと fresh のときは、ブラウザの状態と記録を新しくする。
   * それ以外は同じブラウザで移動し、「〜を開く」の手順として記録する。開けなかった画面（エラーを返したもの）は記録しない。
   */
  async open(url: string, fresh = false, state?: string, signal?: AbortSignal): Promise<string> {
    return (await this.show(url, { fresh, state }, signal)).text;
  }

  /** open と同じ。image なら、開いた画面の画像も返す */
  show(url: string, { fresh = false, state, image = false }: { fresh?: boolean; state?: string; image?: boolean } = {}, signal?: AbortSignal): Promise<{ text: string; images: Buffer[] }> {
    return this.serial(async () => {
      this.withheld = false;
      const target = this.resolveUrl(url);
      // http(s) でないページと、許可していないサイトは、ブラウザを開き直す前に断る（前の画面が使えるまま）
      const refused = refusedScheme(target) ?? refusedOrigin(target, this.opts.agent?.allowOrigins);
      if (refused) throw new Error(refused);
      const since = performance.now();
      // ブラウザが落ちた、操作していたタブが閉じた、のあとは、そのブラウザでは続けられない
      if (this.started) await this.agent!.backToOpener().catch(() => false);
      const lost = this.started && (!this.browser?.isConnected() || this.page!.isClosed() || this.crashed.has(this.page!));
      const restart = fresh || !this.started || lost || Boolean(state);
      if (restart) await this.reset(target, fresh, state);
      else await this.goto(target);
      // 開いたあとに通信してから別の画面に切り替わるサイトがあるので、その通信が終わるまで待つ
      await this.agent!.idle(since);
      // サーバーの側の転送で、許可していないサイトに移ったときは、その画面を見せずに断る
      const landed = refusedOrigin(this.page!.url(), this.opts.agent?.allowOrigins);
      if (landed) {
        await this.page!.goto('about:blank').catch(() => undefined);
        throw new Error(`${landed}（${this.relative(target)} が転送した）`);
      }
      const screen = await this.screen();
      if (restart) this.started = true;
      else {
        // 流し直すとき、パスだけの手順は、最初の画面のサイトで開く
        this.recorded.push(`${this.startUrl.startsWith('/') ? this.relative(target) : target} を開く`);
        this.count++;
      }
      // 開く間に起きたページの異常は、画面の説明の前に出す（どう扱うかは、読む側が決める）
      const notes = (this.agent!.takeIncidents()?.lines ?? []).map((l) => `注意: 画面を開く間に ${nested(l)}`);
      if (lost && !fresh && !state) notes.unshift('注意: ブラウザかタブが閉じていたので、新しいブラウザで始めた（ログインなどの状態と、手順の記録も新しくなった）');
      const shot = image ? await this.alongside() : undefined;
      return { text: this.withCut(this.hide([notes.join('\n'), screen, shot?.text].filter(Boolean).join('\n\n'))), images: shot?.images ?? [] };
    }, signal, () => `前の open_page は取り消されたので、途中でやめた（${url}。画面は、移っていないことも、移り終えていることもある）`);
  }

  private async goto(target: string) {
    const page = this.page!;
    for (let attempt = 0; ; attempt++) {
      try {
        await openPage(page, target, this.opts.agent?.navTimeout, this.signal);
        return;
      } catch (e) {
        // 前に開けなかった画面の代わりの、ブラウザの失敗の画面が遅れて出て、今度の移動を止めることがある。
        // 止まった移動がまだ続いていて、やり直しの移動とぶつかることもある。どちらも、落ち着くのを待って開き直す
        const by = (e as Error).message.match(/interrupted by another navigation to "([^"]*)"/)?.[1];
        if (attempt >= 3 || !(by?.startsWith('chrome-error:') || by === target)) throw e;
        await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      }
    }
  }

  /** いまの画面を読める状態でなければ、知らせの文を投げる */
  private async readable() {
    await this.agent!.backToOpener();
    const offsite = await this.agent!.leaveOffsite();
    if (offsite) throw new UnreadableScreen(offsite);
    if (this.page!.url().startsWith('chrome-error:')) throw new UnreadableScreen('画面が開けていない（ブラウザの失敗の画面が出ている。移る先が、応答しないか、許可していないか、通信を止めたサイト）。open_page で開き直す');
  }

  /**
   * 画面を読む。確かめてから読み終えるまでのあいだに、許可していないサイトへ移ることがある（遅れて動くスクリプト、サーバーの転送）ので、
   * 読んだあとの画面と、読んだ文と一緒に取った URL も確かめ、外のサイトの文は返さない
   */
  private async read<T extends { url: string }>(get: (page: Page) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      await this.readable();
      const got = await get(this.page!);
      await this.readable();
      if (!got.url.startsWith('chrome-error:') && !refusedOrigin(got.url, this.opts.agent?.allowOrigins)) return got;
      // 読んだのは外のサイトの画面で、そのあと戻っている。読み直す
      if (attempt >= 3) throw new UnreadableScreen('画面が移り続けていて、読めなかった。少し待ってから look で読み直す');
    }
  }

  private async reset(target: string, fresh: boolean, state?: string) {
    // Cookie は対象のサイト（baseUrl のホスト）にだけ付けるので、baseUrl がなければ、ブラウザを開く前に断る
    if (Object.keys(this.opts.cookies ?? {}).length && !this.opts.baseUrl) throw new Error('--cookie を使うときは、--base-url（または設定の baseUrl）も指定する（Cookie を付けるサイトを決めるため。Claude が開いた先のサイトには付けない）');
    // Claude が渡す状態のファイルは、プロジェクトのフォルダの中のものだけ読む（ほかのプロジェクトのログインを使わない）
    // 開けなかったときや、ブラウザが閉じたときの始め直しでは、前に頼まれた状態のファイルを引き継ぐ
    const storageState = state ? projectPath(state, { purpose: 'ブラウザの状態のファイル', allowHidden: true }) : fresh ? this.opts.storageState : (this.state ?? this.opts.storageState);
    if (storageState && !existsSync(storageState)) throw new Error(`ブラウザの状態のファイルがありません: ${storageState}（save_state で作る）`);
    // 形の違うファイルをブラウザに渡すと、読めなかった理由の文に、ファイルの中身が入る
    if (state && !isStateFile(storageState!)) throw new Error(`${state} はブラウザの状態のファイルではない（save_state で作る）`);
    // 動かせない構成は、ブラウザを開く前に止める。開き直すときは、前の画面を閉じる前に確かめる（止まっても、前の画面が使えるまま）
    await preflight(this.opts.decider, { embedder: this.opts.agent?.ground?.embedder });
    if (!this.browser?.isConnected()) this.browser = await launch(this.opts.headed);
    const context = await newContext(this.browser, {
      viewport: this.opts.viewport, storageState, block: this.opts.block, login: this.opts.login,
      // Cookie は対象のサイト（baseUrl のホスト）にだけ付ける。最初に開いたのが別のサイトでも、そこへは送らない
      cookies: { values: this.opts.cookies ?? {}, site: this.opts.baseUrl ?? target },
    });
    await this.context?.close().catch(() => undefined);
    this.started = false;
    this.context = context;
    this.state = storageState;
    this.store ??= this.opts.cacheFile ? new LocatorCache(this.opts.cacheFile) : undefined;
    this.cache = this.store ? new CacheSession(this.store) : undefined;
    this.context.on('page', (p) => void p.on('crash', () => this.crashed.add(p)));
    const page = await this.context.newPage();
    this.agent = new Agent(page, { ...this.opts.agent, refuseIgnoredUploads: true, envSites: this.envSites(), decider: this.opts.decider, cache: this.cache, useCache: Boolean(this.cache), hide: this.hide, baseUrl: this.opts.baseUrl ?? target, signal: this.signal });
    this.random = newRandom();
    this.recorded = [];
    this.count = 0;
    this.chrome = undefined;
    this.startUrl = this.relative(target);
    await this.agent.ready();
    await this.goto(target);
  }

  /** 画面を開く前に、画面の要ることを頼まれたら断る */
  private needsPage() {
    if (!this.started) throw new Error('まだ画面を開いていません（open_page で開く）');
  }

  private snapshot(): Promise<PageSnapshot> {
    return this.read((page) => takeSnapshot(page, { allowOrigins: this.opts.agent?.allowOrigins }));
  }

  private async outline(): Promise<Outline> {
    return buildOutline(await this.snapshot(), undefined, this.hide);
  }

  /** 画面の説明。full なら要素ごとの説明の1行と書き方の例をすべて出す */
  look(full = false, signal?: AbortSignal): Promise<string> {
    return this.serial(async () => {
      this.needsPage();
      if (full) return this.withCut(this.hide(formatOutline(await this.outline())));
      this.chrome = undefined;
      return this.withCut(this.hide(await this.screen()));
    }, signal);
  }

  /** 返した画像の印（位置と中身）と、どこを写したものか（新しいものから SHOWN_KEPT 枚） */
  private shown = new Map<string, string>();
  /** 直前の shoot で、送らなかった画像があるか（あとで画面を開くか、手順を流したら、false に戻す） */
  private withheld = false;

  /** 画面の画像と、添える文（look の image: true）。すぐ前に返したものと同じ画像は送らない。伏せる文字の映る所は、塗ってから返す。offset は、上から何 px 目から撮るか */
  shoot(offset = 0, signal?: AbortSignal): Promise<{ text: string; images: Buffer[] }> {
    return this.serial(async () => {
      this.needsPage();
      const { text, images } = await this.capture(offset);
      return { text: this.withCut(this.hide(text)), images };
    }, signal);
  }

  /** 画面を開いたあと、手順のあとに添える画像。撮れなくても、開いたことや手順の結果は失わない */
  private async alongside(): Promise<{ text: string; images: Buffer[] }> {
    try {
      return await this.capture(0);
    } catch (e) {
      return { text: `画像は返せなかった（${nested((e as Error).message)}）`, images: [] };
    }
  }

  private async capture(offset: number): Promise<{ text: string; images: Buffer[] }> {
    const shots = await this.read((page) => takeShots(page, { offset, hide: this.hasSecrets() ? this.hide : undefined, allowOrigins: this.opts.agent?.allowOrigins, signal: this.signal }));
    const path = oneLine(pathOf(shots.url));
    const marks = shots.shots.map((s) => `${s.from} ${createHash('sha256').update(s.jpeg).digest('hex')}`);
    const same = new Map<number, string>();
    // 続けて頼まれたら（前の画像が、もう見られないことがある）、同じ画像でも送る
    if (!this.withheld) for (const [i, m] of marks.entries()) if (this.shown.has(m)) same.set(i, this.shown.get(m)!);
    this.withheld = same.size > 0;
    for (const [i, s] of shots.shots.entries()) {
      this.shown.delete(marks[i]);
      this.shown.set(marks[i], `${path} の上から ${s.from}〜${s.to}px`);
    }
    this.shown = new Map([...this.shown].slice(-SHOWN_KEPT));
    return { text: formatShots({ ...shots, title: oneLine(shots.title) }, path, same), images: shots.shots.filter((_, i) => !same.has(i)).map((s) => s.jpeg) };
  }

  /** 最後に本文を読んだ画面と本文の長さ（続きを読むまでに本文が変わったかを見る） */
  private lastRead?: { url: string; length: number };

  /**
   * ページの本文を offset 字目から返す（look の text: true）。画面の説明の状態（ヘッダー・フッターを省くための記憶）は変えない。
   * section に区画（画面の説明の［…］の名前、ヘッダー・ダイアログなど）か欄の名前を渡すと、その中の文字だけを返す
   */
  readText(offset = 0, section?: string, signal?: AbortSignal): Promise<string> {
    return this.serial(async () => {
      this.needsPage();
      if (section) return this.withCut(this.hide(await this.readSection(section, offset)));
      // 画面の題と URL も本文と同じ読み取りで取る（遷移中のやり直しに入れるため）
      const { title, url, text: raw, unread } = await this.read((page) => readPageText(page, this.opts.agent?.allowOrigins));
      // 3,000字ずつに分ける前に伏せる（切れ目や、offset で値の途中から読ませた所に、切れ残りを出さない）
      const text = this.hide(raw);
      const out = formatPageText(title, url, text, offset, undefined, unread);
      // 続きを読むあいだに本文が変わると、offset は新しい本文の位置になり、黙って抜けや重なりが出る
      const prev = this.lastRead;
      this.lastRead = { url, length: text.length };
      if (offset === 0 || !prev || (prev.url === url && prev.length === text.length)) return this.withCut(this.hide(out));
      return this.withCut(this.hide(out).replace('\n', `\n注意: 前に読んだときから、本文が変わった（全${prev.length}字 → 全${text.length}字）。offset がずれているかもしれない。抜けると困るなら offset: 0 から読み直す\n`));
    }, signal);
  }

  /**
   * いまの画面と同じサイトの画面を、別のタブでまとめて読む（look の pages）。* を含むパスは、いまの画面のリンクのうち、合うものを全部指す。
   * find があれば、本文にその言葉があるかを、画面ごとに返す。操作中の画面と記録は変えない
   */
  readMany(pages: string[], find?: string, offset = 0, signal?: AbortSignal): Promise<string> {
    return this.serial(async () => {
      this.needsPage();
      const allowOrigins = this.opts.agent?.allowOrigins;
      const snap = await this.snapshot();
      const wanted = pagesToRead(pages, snap.url, snap.candidates, await readLinks(this.page!));
      if (offset && offset >= wanted.urls.length) throw new Error(`offset ${offset} は、読む画面の数（${wanted.urls.length}件）を超えている`);
      const got = await readMany(this.page!, wanted, { offset, allowOrigins, signal: this.signal, openMs: this.opts.agent?.navTimeout });
      return this.withCut(this.hide(formatMany(got, find, this.hide)));
    }, signal);
  }

  /** 区画・欄の中の文字を読む（「文字の確かめ」の区画の指定と同じ読み方） */
  private async readSection(section: string, offset: number): Promise<string> {
    const { read, title, url } = await this.read(async (page) => {
      const got = await readText(page, section, { allowOrigins: this.opts.agent?.allowOrigins });
      // URL は、文と同じ読み取りで取ったもの（別に取ると、そのあいだに移った先の URL になる）
      return { read: got, url: got?.url ?? page.url(), title: await page.title() };
    });
    if (!read) throw new Error('画面の切り替わりの途中で、読めませんでした。もう一度呼んでください');
    if (!read.found) {
      const names = [...new Set((await this.outline()).items.map((i) => (i.region === 'メイン' ? i.section : i.region)).filter(Boolean))];
      throw new Error(`「${section}」という区画・欄が画面にない。画面の区画: ${names.length ? names.join('、') : '（なし）'}`);
    }
    const body = this.hide(read.text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n'));
    return formatPageText(title, url, body, offset).replace('\n', `\n［${section}］の中（全${body.length}字）\n`);
  }

  private async screen(): Promise<string> {
    const brief = formatBrief(await this.outline(), this.chrome);
    this.chrome = brief.chrome;
    return brief.text;
  }

  /**
   * MCP の手順で使う環境変数を確かめる。許していない名前があるか、開く URL に環境変数があれば、エラーにする。
   * 伏せるのは Claude に返す文だけで、画面には生の値が渡るので、使える名前そのものを絞る。others は、手順の文ではないもの（シナリオの vars や、手順の値）
   */
  private checkEnv(texts: string[], others: string[] = []) {
    const allow = new Set(this.opts.envAllow ?? []);
    const denied = new Set<string>();
    for (const t of [...texts, ...others]) for (const m of t.matchAll(ENV_REF)) if (!allow.has(m[1])) denied.add(m[1]);
    if (denied.size) throw new Error(`MCP の手順で使えない環境変数: ${[...denied].join('、')}。使うなら、設定ファイルの envAllow（または mcp の --env-allow）に名前を足す`);
    for (const t of texts) {
      if (t.match(ENV_REF) && parseStep(t).kind === 'goto') throw new Error(`開く URL には環境変数を使わない（値がほかのサイトに渡らないように）: ${t}`);
    }
  }

  /** 環境変数の値を渡してよいサイト。対象のサイトも許可したサイトも決めていなければ、どこにも渡さない */
  private envSites(): string[] {
    return [...(this.opts.baseUrl ? [this.opts.baseUrl] : []), ...(this.opts.agent?.allowOrigins ?? [])];
  }

  /** 流し直すと、パスだけの手順は、最初の画面のサイトで開く。別のサイトで始めていれば、開いたサイトから書く */
  private replayable({ template, step }: { template: string; step: Step }): string {
    if (step.kind !== 'goto' || !step.url.startsWith('/') || !this.opts.baseUrl || this.startUrl.startsWith('/')) return template;
    const { url } = parseStep(template) as { url?: string };
    return url?.startsWith('/') ? template.replace(url, new URL(this.opts.baseUrl).origin + url) : template;
  }

  /** 手順をまとめて実行する。失敗したらそこで止め、残りは実行しない。通った手順は記録する。image なら、全部通ったあとの画面の画像も返す */
  act(texts: string[], signal?: AbortSignal, image = false): Promise<ActResult> {
    /** 実行し終えた手順 */
    const ran: string[] = [];
    return this.serial(async () => {
      this.withheld = false;
      this.needsPage();
      // 許していない環境変数を使う手順があれば、どれも実行せずに断る
      this.checkEnv(texts);
      const t0 = performance.now();
      const agent = this.agent!;
      const steps = planSteps(texts.map((template) => ({ template, step: parseStep(template) })), {}, this.random);
      const briefs: StepBrief[] = [];
      const done: StepRecord[] = [];
      let modelCalls = 0;
      let failed = false;
      await runSteps(agent, steps, this.count, (r) => {
        const k = r.index - this.count;
        modelCalls += r.modelCalls;
        done.push(r);
        briefs.push(briefOf(r, k + 1, this.hide));
        if (r.status === 'passed') ran.push(r.text);
        if (r.status === 'failed') failed = true;
        // 押しても画面が変わらなかったクリックは、効いていない可能性があるので記録しない（失敗とも数えない）
        else if (!failed && !r.noEffect) {
          // モデルで決めた手順は、モデルを呼ばずに同じ要素に決まる書き方にして残す（流し直すときに、モデルもキャッシュも要らない）
          // 伏せる文字や環境変数の値が入る書き換え（画面の文字から作った見分けの語など）は使わない
          this.recorded.push(r.rewrite && this.hide(r.rewrite) === r.rewrite ? r.rewrite : this.replayable(steps[k]));
        }
      });
      // 検証をまとめて判定したときは、失敗した検証より後の検証も結果が出ている（記録するのは失敗の手前まで）
      const notRun = steps.slice(briefs.length).map((s) => s.template);
      this.count += steps.length;
      goOn(signal);
      let screen: string;
      let readable = true;
      try {
        await agent.backToOpener();
        await settle(this.page!);
        screen = await this.screen();
      } catch (e) {
        // 手順のあとで許可していないサイトに移っていたら、その画面は返さない（画面を閉じて、その知らせを返す）。
        // ほかの理由で読めなくても、手順の結果は失わない。結果が返らないと、実行した手順をもう一度実行させてしまう
        const why = (e as Error).message;
        readable = false;
        screen = e instanceof UnreadableScreen ? why : `手順は実行し終えているが、そのあとの画面を読めなかった（${why.split('\n')[0]}）。同じ手順をもう一度実行せずに、look か open_page で画面を確かめる`;
      }
      // 最後の手順のあと、画面の説明を取り終えるまでに起きた異常は、最後に実行した手順に足す
      addLateIncidents(done, agent.takeIncidents());
      briefs.forEach((b, k) => {
        const warnings = (done[k].warnings ?? []).map((w) => (done[k].noEffect && (w === NO_EFFECT || w === NO_DROP) ? `${w}。この手順は記録していない` : w));
        const notes = [...warnings, ...(done[k].incidents?.lines ?? [])];
        if (notes.length) b.warnings = notes;
      });
      const ms = performance.now() - t0;
      const lines = briefs.map(briefLines);
      if (notRun.length) lines.push(`未実行: ${notRun.join(' / ')}`);
      const passed = briefs.filter((b) => b.status === 'passed').length;
      lines.push(`（${steps.length}手順中${passed}手順が通過、${(ms / 1000).toFixed(1)}秒、モデル呼び出し${modelCalls}回。記録した手順は計${this.recorded.length}）`);
      this.usage.steps += briefs.length;
      this.usage.modelCalls += modelCalls;
      // 途中で止まった画面は、頼まれた画面ではないので、撮らない
      const shot = !image || !readable ? undefined : failed ? { text: '画像は付けていない（手順が途中で止まったため。止まった画面を見るなら、look の image: true）', images: [] } : await this.alongside();
      const shown = this.hide(screen);
      return { steps: briefs.map((b) => hiddenBrief(b, this.hide)), notRun, screen: shown, text: this.withCut(this.hide([lines.join('\n'), screen, shot?.text].filter(Boolean).join('\n\n'))), images: shot?.images ?? [], ms, modelCalls };
    }, signal, () => `前の run_steps は取り消されたので、途中でやめた（${ran.length ? `${ran.length}手順は実行し終えている: ${ran.join(' / ')}` : '実行し終えた手順はない'}）`);
  }

  /** 記録した手順を YAML のシナリオに書き、通った手順の要素をキャッシュに書き込む */
  save(name: string, file: string): { file: string; steps: number; yaml: string } {
    if (!this.recorded.length) throw new Error('保存する手順がありません');
    // 書けるのは、プロジェクトのフォルダの中の .yaml/.yml だけ。手で書いたシナリオやほかのファイルは上書きしない
    const path = projectPath(file, { purpose: 'シナリオの保存先', write: true });
    if (isConfigName(path)) throw new Error(`設定ファイルの名前には保存しない（次から、設定として読まれる）: ${file}`);
    if (!/\.ya?ml$/i.test(path)) throw new Error(`シナリオの保存先は .yaml か .yml のファイルにする: ${file}`);
    const old = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    const mark = old?.split('\n', 1)[0].match(/、印 ([0-9a-f]+)）/)?.[1];
    if (old !== undefined && mark && mark !== markOf(old.slice(old.indexOf('\n') + 1))) throw new Error(`${file} は、記録したあとに書き換えられているので、上書きしない。別の名前で保存する`);
    if (old !== undefined && !old.startsWith(SAVED_HEADER)) throw new Error(`${file} は mikiwame が記録したシナリオではないので、上書きしない。別の名前で保存する`);
    const doc: Record<string, unknown> = { name, url: this.startUrl };
    doc.steps = this.recorded;
    // Cookie の値（セッションの合言葉など）はシナリオに書かず、流し直すときに要る名前だけを残す（シナリオはリポジトリに入れることが多い）
    const cookieNames = Object.keys(this.opts.cookies ?? {});
    const cookieNote = cookieNames.length ? `# 流し直すときに --cookie で渡す Cookie: ${cookieNames.join('、')}\n` : '';
    const body = `${cookieNote}${stringify(doc)}`;
    const yaml = `${SAVED_HEADER}（${new Date().toLocaleString('ja-JP')}、印 ${markOf(body)}）\n${body}`;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, yaml);
    if (this.cache) {
      this.cache.commit();
      // シナリオは書けている。覚えた要素を書けなくても、次に流すときに選び直すだけ
      try {
        this.store!.save();
      } catch (e) {
        console.error(`選んだ要素をキャッシュに保存できなかった: ${(e as Error).message}`);
      }
    }
    // ファイルには書いたとおりに残し、Claude に返す文では伏せる
    return { file, steps: this.recorded.length, yaml: this.hide(yaml) };
  }

  /** 頼まれた保存（終わっていれば、待つものはない） */
  private saving: Promise<void> = Promise.resolve();

  /** save と同じ。ただし、実行中の手順があれば、終わるのを待ってから保存する（MCP では、同時に呼ばれることがある） */
  saveWhenIdle(name: string, file: string, signal?: AbortSignal): Promise<{ file: string; steps: number; yaml: string }> {
    const saved = this.serial(async () => this.save(name, file), signal);
    this.saving = saved.then(() => {}, () => {});
    return saved;
  }

  /** いまのブラウザの状態（Cookie と localStorage）をファイルに残す。次のセッションで open の state に渡すと、ログインした状態で始まる */
  saveState(file: string, signal?: AbortSignal): Promise<string> {
    return this.serial(async () => {
      this.needsPage();
      // 書けるのは、プロジェクトのフォルダの中の *.state.json だけ（mikiwame init が .gitignore に入れる名前）
      // Playwright の慣わしの playwright/.auth/ のような、. で始まるフォルダも使える
      const path = projectPath(file, { purpose: 'ログインの状態の保存先', write: true, allowHidden: true });
      if (!path.endsWith('.state.json')) throw new Error(`ログインの状態の保存先は、名前を *.state.json にする（mikiwame init が .gitignore に入れる名前）: ${file}`);
      if (existsSync(path) && !isStateFile(path)) throw new Error(`${file} はブラウザの状態のファイルではないので、上書きしない。別の名前で保存する`);
      mkdirSync(dirname(path), { recursive: true });
      const st = await answered(this.context!.storageState({ path }), this.opts.agent?.pageTimeout);
      return `ログインの状態を保存しました: ${file}（Cookie ${st.cookies.length}件、localStorage ${st.origins.length}サイト）。次からは open_page の state にこのファイルを指定すると、この状態で始まる。パスワードと同じく秘密のファイルなので、リポジトリには入れない`;
    }, signal);
  }

  /**
   * 保存したシナリオを、別のブラウザで流し直す（いまのブラウザと記録には触らない）。保存したロケータのキャッシュを使うので、
   * 要素の特定にモデルをほとんど使わない。結果は、通ったかどうかと、失敗したときの手がかりだけの短い文にする
   */
  async runScenario(file: string, signal?: AbortSignal): Promise<string> {
    this.notClosed();
    const running = this.rerun(file, signal);
    const done = running.catch(() => {});
    this.reruns.add(done);
    try {
      const result = await running;
      goOn(signal);
      return result;
    } catch (e) {
      if (signal?.aborted) this.noteCut(`前の run_scenario（${file}）は取り消されたので、途中でやめた`);
      throw e;
    } finally {
      this.reruns.delete(done);
    }
  }

  private async rerun(file: string, signal?: AbortSignal): Promise<string> {
    // 続けて呼ばれた save_scenario が、まだ書いていないことがある
    await this.saving;
    const allow = (f: string) => projectPath(f, { purpose: '流すシナリオ' });
    const scenarios = loadScenarios([allow(file)], process.cwd(), allow);
    // 手順・変数・URL のどこかで、許していない環境変数を使うシナリオは流さない
    this.checkEnv([], [JSON.stringify(scenarios.map((sc) => ({ url: sc.url, vars: sc.vars, cookies: sc.cookies }))), ...scenarios.flatMap((sc) => sc.steps.flatMap((st) => [st.template, ...Object.values(st.step).filter((v): v is string => typeof v === 'string')]))]);
    // 手順の「開く」は、どの書き方（文でも { goto: … } でも）でも、読み取った後の URL で見る。URL に使った変数の値も、たどって見る
    const envUrl = scenarios.flatMap((sc) => [sc.url, ...sc.steps.flatMap((st) => (st.step.kind === 'goto' ? [st.step.url] : []))].filter((u) => usesEnv(u, sc.vars)))[0];
    if (envUrl) throw new Error(`開く URL には環境変数を使わない（値がほかのサイトに渡らないように）: ${envUrl}`);
    if (!scenarios.length) throw new Error(`シナリオがありません: ${file}`);
    if (!this.opts.baseUrl && scenarios.some((sc) => Object.values(sc.cookies).some((v) => usesEnv(v, sc.vars)))) {
      throw new Error('シナリオの cookies に環境変数を使うときは、--base-url（または設定の baseUrl）も指定する（値を送るサイトを決めるため）');
    }
    const reportDir = mkdtempSync(join(tmpdir(), 'mikiwame-rerun-'));
    try {
      const run = await runScenarios(scenarios, {
        baseUrl: this.opts.baseUrl ?? new URL(startOf(scenarios[0], undefined, newRandom())).origin,
        login: this.opts.login,
        decider: this.opts.decider,
        workers: 1,
        headed: Boolean(this.opts.headed),
        agent: { ...this.opts.agent, refuseIgnoredUploads: true, envSites: this.envSites() },
        cookies: this.opts.cookies ?? {},
        block: this.opts.block,
        cacheFile: this.opts.cacheFile,
        reportDir,
        screenshots: false,
        trace: false,
        hide: this.hide,
        storageState: this.state ?? this.opts.storageState,
        viewport: this.opts.viewport,
        signal: signal ? AbortSignal.any([this.closing.signal, signal]) : this.closing.signal,
      });
      this.notClosed();
      return this.hide(formatRerun(run));
    } finally {
      // 流し直しがキャッシュに書いた変更（消した項目も）を、このあとの手順でも使う
      this.store?.refresh();
      rmSync(reportDir, { recursive: true, force: true });
    }
  }

  /** 閉じる。実行中の手順と流し直しは、そこで止まる */
  async close() {
    this.closing.abort();
    await this.browser?.close();
    await Promise.all(this.reruns);
    this.browser = undefined;
    this.agent = undefined;
    this.started = false;
  }
}

/** 流し直しの結果を、シナリオごとに短くまとめる（通ったら1行。失敗したら、手順・理由・次に確かめること・疑わしい手順・画面の書き方の例） */
export function formatRerun(run: RunResult): string {
  const summary = buildSummary(run);
  const lines: string[] = [];
  for (const sc of run.scenarios) {
    const where = `${sc.name}（${sc.file}）`;
    const calls = sc.steps.reduce((n, s) => n + s.modelCalls, 0);
    const cached = sc.steps.filter((s) => s.via === 'cache').length;
    const ruled = sc.steps.filter((s) => s.via === 'label').length;
    const how = `${seconds(sc.durationMs)}秒、モデル呼び出し${calls}回、キャッシュで特定${cached}${ruled ? `、表記が一致${ruled}` : ''}`;
    if (sc.status === 'passed') {
      lines.push(`✓ ${where}: ${sc.steps.length}手順すべて通過（${how}）`);
      for (const w of summary.weakPasses.filter((x) => x.scenario === sc.name && x.file === sc.file)) lines.push(`   注意: ${w.number ? `${w.number}. ${w.text}` : w.text}: ${nested(w.why.join(' ／ '))}`);
      continue;
    }
    const f = summary.failures.find((x) => x.scenario === sc.name && x.file === sc.file);
    if (!f) {
      lines.push(`✗ ${where}: ${nested(sc.error ?? '失敗')}`);
      continue;
    }
    const st = f.step;
    lines.push(`✗ ${where}: ${st.number ? `${st.number}. ${st.text} で失敗` : st.text}${st.failure ? `（${st.failure}）` : ''}: ${nested(st.error ?? '')}`);
    lines.push(`   次に確かめること: ${nested(f.hint)}`);
    for (const s of f.suspects.slice(0, 3)) lines.push(`   疑わしい手順: ${s.number}. ${s.text}（${nested(s.why.join(' ／ '))}）`);
    if (f.screen) lines.push(`   失敗した画面: ${oneLine(f.screen.title)}（${oneLine(f.screen.url)}）\n${f.screen.lines.slice(0, 40).map((l) => `     ${oneLine(l)}`).join('\n')}`);
  }
  for (const n of summary.notes ?? []) lines.push(`注意: ${nested(n)}`);
  return lines.join('\n');
}
