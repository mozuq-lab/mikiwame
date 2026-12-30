// 1つの手順を実行するエージェント
//
//   キャッシュ済みロケータ → なければ（外れたら）意思決定モデルで要素を選ぶ → Playwrightで操作 → 画面が落ち着くまで待つ
//
// 途中でポップアップが邪魔をしたら、モデルに閉じるボタンを選ばせてから操作し直す。

import { createHash } from 'node:crypto';
import type { ElementHandle, Frame, Locator, Page } from 'playwright';
import { actionErrorText, plainError, wasPressed } from './action-error.ts';
import { answersIn, BrowserDialogs } from './browser-dialogs.ts';
import { NAV_TIMEOUT_MS, openPage, orCancel } from './browser.ts';
import { watchMenu } from './context-menu.ts';
import { LocatorCache, buildStrategies, describeStrategy, elementOf, rememberedNames, resolveCached, sameLabel, steadyWords, toLocator } from './cache.ts';
import type { CacheEntry, LocatorStore, Strategy } from './cache.ts';
import { choiceCaption, verb } from './captions.ts';
import { checkDialog, checkText, checkUrl, readFrontModal } from './checks.ts';
import { stageLabel } from './decider.ts';
import type { Decider } from './decider.ts';
import { clip, oneLine, pct, seconds } from './format.ts';
import { DEFAULT_GROUND, chooseDismiss, dismissPool, exactLabelMatch, ground, judge, labelsOf, lastQuotedLabel, quotedLabel, sameNamed, trailingQuotedLabel } from './ground.ts';
import { dragOnto } from './drag.ts';
import { originAround, rootOf } from './frames.ts';
import type { GroundOptions, Grounding } from './ground.ts';
import { asksToDelete, deleteRefusal, destructiveLabel, unrequestedDelete } from './guard.ts';
import { hiddenLabelHint } from './hidden-hint.ts';
import { PAGE_TIMEOUT_MS, PageStuckError, answered, onElement } from './in-page.ts';
import type { Incidents } from './incidents.ts';
import { operate, press, refuseUnknownVerb } from './operate.ts';
import type { Hands } from './operate.ts';
import { OriginGuard, refusedEnv, refusedEnvIn, refusedScheme, withheldFrom } from './origins.ts';
import { OwnDialogs } from './own-dialog.ts';
import { boxesBefore, dialogUp } from './page-dialog.ts';
import type { Boxes } from './page-dialog.ts';
import { PageWatch } from './page-watch.ts';
import { goOn, orStopped, pause } from './pause.ts';
import { misfit, OUT_OF_ORDER } from './match.ts';
import { describe, headOf, normalizeShown, roleJa, shownCandidate, shownLabel, twinsOf } from './prune.ts';
import { MODEL_JUDGED, NO_DROP, NO_EFFECT, NO_MENU, StepError, TargetMoved, failureOf, warn } from './record.ts';
import type { StepRecord } from './record.ts';
import { clipMarked, hideCut } from './redact.ts';
import type { Hide } from './redact.ts';
import { entryNow, onlyEntry, readEntry } from './empty-check.ts';
import { checkRole } from './role-check.ts';
import { rewriteFor, ruleChoice } from './rule.ts';
import type { RuleMatch } from './rule.ts';
import { showCaption } from './show.ts';
import type { ShowOptions, Tone } from './show.ts';
import { bringIntoView, fingerprint, nameOf, occlusion, settle, shownTextOf, takeSnapshot, waitForChange } from './snapshot.ts';
import type { Candidate, PageSnapshot } from './snapshot.ts';
import { ACTIONS, needsTarget, outsideQuotes } from './steps.ts';
import type { DragStep, Step, TargetStep } from './steps.ts';
import { visualIssues } from './visual.ts';

export type AgentOptions = {
  decider: Decider;
  ground: GroundOptions;
  /** 選んだ要素の確率がこれ未満なら「特定できない」として失敗にする */
  minProbability: number;
  actionTimeout: number;
  expectTimeout: number;
  /** 画面が答えない（スクリプトが止まらないなど）とき、待つのをやめるまでの長さ */
  pageTimeout: number;
  /** 画面の移動（「〜を開く」と、押したあとの移動）を待つ長さ。過ぎたら、移動を取り消す */
  navTimeout: number;
  /** yes/no判定でこの確率以上なら合格 */
  noulThreshold: number;
  cache?: LocatorStore;
  useCache: boolean;
  /** 邪魔なダイアログをモデルに閉じさせる */
  autoDismiss: boolean;
  /** 画面判定にスクリーンショットも渡す（画像対応モデルのみ） */
  visionJudge: boolean;
  /** 見た目の崩れ（表示されない画像・横へのはみ出し）を、画面ごとに1回、手順の注意として知らせる */
  visualCheck: boolean;
  /** 対象のサイト。「/… を開く」は、いまの画面がほかのサイトでも、このサイトの画面を開く（省略すると、いまの画面のサイト） */
  baseUrl?: string;
  /** 途中でやめる合図。待つ手順と確かめを、すぐにやめる */
  signal?: AbortSignal;
  /** 移ってよいサイト（オリジン）。指定すると、ほかのサイトへの画面の移動を止めて、その手順を失敗にする（画像などの読み込みは止めない） */
  allowOrigins?: string[];
  /** 環境変数の値を渡してよいサイト（オリジン）。指定すると、値を使う手順を、ほかのサイトの画面や枠では実行しない（MCP。画面の文に乗せられた Claude に、秘密の値を送らせない） */
  envSites?: string[];
  /** アップロードで、git が無視するファイルを送らない（MCP。画面の文に乗せられた Claude に、秘密のファイルを送らせない） */
  refuseIgnoredUploads?: boolean;
  /** アップロードで送らない、秘密の値を書いたファイル（使っている設定ファイルと、ログインの状態のファイル） */
  secretFiles?: string[];
  /** 見せるモード：操作する要素と、その選び方を画面に出してから操作する（--show） */
  show?: ShowOptions;
  /**
   * 手順の記録に入れる、画面から読んだ文で、伏せる文字を印に替える処理。切り詰めたあとの切れ残りは、伏せる指定に合わないので、切り詰める前に当てる。
   * モデルとブラウザに渡す文には当てない
   */
  hide: Hide;
};

/** 選んだ要素の覚え方。key は、キャッシュのキーにする文（なければ、使いも覚えもしない）。once は、この回だけの値（{{random.id}}）。これが入ったロケータは覚えない。env は、手順が環境変数の値を使うか */
export type Memo = { key?: string; once?: string; env?: boolean };

const DEFAULT_AGENT: Omit<AgentOptions, 'decider'> = {
  ground: DEFAULT_GROUND,
  // ベンチマークでは、二段構えの最終確率が0.5以上なら98%正解し、0.5未満では半分しか当たらなかった
  minProbability: 0.5,
  actionTimeout: 3000,
  expectTimeout: 3000,
  pageTimeout: PAGE_TIMEOUT_MS,
  navTimeout: NAV_TIMEOUT_MS,
  noulThreshold: 0.5,
  useCache: true,
  autoDismiss: true,
  visionJudge: false,
  visualCheck: true,
  hide: (s) => s,
};

/**
 * Flutter Web の画面は、要素をキャンバスに描くので、既定では画面の木に要素が出ない（「Enable accessibility」の印だけ）。
 * 印（flt-semantics-placeholder）が現れたら押して、意味の木（ボタンや入力欄の要素）を出させる。
 * 印は Flutter Web にしかないので、ほかの画面では何もしない。いま開いている画面にも、これから開く画面にも効かせる
 */
function enableFlutterSemantics(page: Page): Promise<void> {
  const script = () => {
    const press = () => {
      const p = document.querySelector('flt-semantics-placeholder') as HTMLElement | null;
      if (p) p.click();
      return Boolean(p);
    };
    if (press()) return;
    const watch = new MutationObserver(() => {
      if (press()) watch.disconnect();
    });
    const start = () => watch.observe(document.documentElement, { childList: true, subtree: true });
    if (document.documentElement) start();
    else document.addEventListener('DOMContentLoaded', start, { once: true });
    // 印が出ない画面（Flutter 以外）で見張り続けないよう、しばらくしたらやめる
    setTimeout(() => watch.disconnect(), 30_000);
  };
  // 新しいタブにも効くよう、ブラウザの文脈に入れる（同じ文脈に2回入っても、押すのは1回）
  return Promise.all([page.context().addInitScript(script), page.evaluate(script).catch(() => undefined)]).then(() => undefined, () => undefined);
}

const stillSending = (name: string) => `前に押したときの通信が、まだ終わっていないので、「${name}」をもう一度押さなかった（二重に送ることがある）。先に「…と表示されるまで待つ」のように、終わったことが分かる手順を書く`;
/** どれを選んでいるかの確かめ（「「表示」で「一覧」が選択されている」）。欄が見つからなければ、その部品の状態を見る。画面の文字だけでは、モデルにも、どれが選ばれているかは分からない */
const PICKED = /(?:選択|選ば)(?:され|れ)て(?:いる|いない)/;
/** まだ終わっていないことを言う文字 */
const UNDERWAY = /中(?:です|…|\.{3}|。)?$|お待ち|しています|loading|sending|saving|processing|wait/i;
/** 要素を押すことになる手順。消す操作の止めを当てる */
const CLICKING = new Set<Step['kind']>(['click', 'check', 'select', 'upload']);
/** ダイアログを開くことのある手順 */
const OPENS = new Set<Step['kind']>(['click', 'press', 'drag', 'upload']);
/** めったにダイアログを開かない手順。たずねる文のあるものだけを、その手順で開いたものとみなす */
const MAY_ASK = new Set<Step['kind']>(['fill', 'hover', 'check', 'select']);
/** 覚えた要素を、名前が変わっていないかを見てから使う手順 */
const NAMED = new Set<Step['kind']>(['click', 'check', 'select', 'upload', 'hover', 'expectState']);
/** 画面の中身が変わると、別の要素を指すことになる言葉 */
const MOVES = /最初|最後|先頭|末尾|いちばん|一番|最も|もっとも|最新|最古|[0-9０-９一二三四五六七八九十]+\s*(?:行|番|件|つ|個|枚|人|段|列)目|今日|本日|昨日|明日|(?<![a-z])(?:first|last|latest|newest|oldest|cheapest|top|today|yesterday|tomorrow|\d+(?:st|nd|rd|th))(?![a-z])/i;
/** 選ぶものそのもの（ラジオボタンや選択肢）か */
const isChoice = onElement((el) => el.matches('input[type=radio],input[type=checkbox],[role=radio],[role=option],[role=menuitemradio]'));
/** 2つのロケータが、いまの画面で、同じ1つの要素を指しているか（待たない） */
async function isSame(a: Locator, b: Locator): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map((l) => l.elementHandles().catch(() => [])));
  return x.length === 1 && y.length === 1 && x[0].evaluate((e, other) => e === other, y[0]).catch(() => false);
}

/** 覚えた要素が、邪魔なダイアログを閉じたあとで、別のものに変わっていた。いまの画面で選び直せる */
class StaleError extends Error {}
/** いまの値が名前になることがある要素（入力欄と選択欄）か */
const namedByValue = onElement((el) => el.matches('input:not([type=checkbox],[type=radio],[type=button],[type=submit],[type=reset],[type=image],[type=file]),textarea,select,[role=textbox],[role=searchbox],[role=combobox],[role=listbox],[role=spinbutton],[role=slider],[contenteditable]:not([contenteditable=false])'));

/** 答えを決めてあるダイアログが、操作のあとに遅れて出るのを待つ長さ（ミリ秒。書き出したテストも同じ） */
export const LATE_DIALOG_MS = 2000;
/** クリックのあと画面が変わらないとき、変わるのを待つ長さ（ミリ秒。書き出したテストも同じ） */
export const EFFECT_WAIT_MS = 1500;
/** クリックで始まった通信が終わっていなければ、画面が変わるのをここまで待つ（ミリ秒。応答の遅い保存など） */
export const EFFECT_PENDING_MAX_MS = 10_000;
/** 送るボタンを続けて押す手順で、前に押したときの通信が始まるのを待つ長さ（ミリ秒）。入力を確かめてから送る画面がある */
const SEND_LATE_MS = 1200;
/** 押したことを覚えておく数 */
const PRESSED_KEPT = 5;
/** 前に押したボタン（was）がまだ見えていて、このボタン（el）とは別の行やカードのものか。画面の上と下にある同じ「注文する」は、行の名前が付いていないので、同じボタンとみなす */
function inOtherRow(el: Element, was: Node): boolean {
  const old = was as Element;
  if (!old.checkVisibility()) return false;
  let [a, b] = [el, old];
  while (a.parentElement && !a.parentElement.contains(old)) a = a.parentElement;
  while (b.parentElement && !b.parentElement.contains(el)) b = b.parentElement;
  const plain = (e: Element) => (e.textContent ?? '').replace(/\s+/g, '');
  /** このボタンの名前を除いた文字 */
  const says = (row: Element) => plain(row).replaceAll(plain(el) || ' ', '');
  const alike = a.localName === b.localName && (/^(?:tr|li|article|tbody)$/.test(a.localName) || a.getAttribute('role') === 'row' || a.className === b.className || [...a.classList].some((c) => b.classList.contains(c)));
  return a !== el && b !== old && alike && says(a) !== says(b);
}
/** 押すと何かを送る、続けて押すと2回送られるボタンの名前 */
const SENDS = /注文|購入|送信|送る|申し?込|支払|決済|登録|確定|予約|投稿|保存|作成|submit|order|buy|\bpay|send|save|create|book|register/i;


/** 要素の場所にある、画面の説明の要素の番号（自分か、いちばん近い外側のもの。なければ、中にあるもの） */
const candidatesAt = onElement((el, { closest, deepAll }): string[] => {
  const own = closest(el, '[data-jev-id]');
  return (own ? [own] : deepAll('[data-jev-id]', el)).map((e) => e.getAttribute('data-jev-id')!);
});

/** 要素のある、画面の中のダイアログの題 */
const modalAround = onElement((el, { openModals, within, modalTitle }): string | undefined => {
  const box = openModals().findLast((d) => within(d, el));
  return box && modalTitle(box);
});

/** 貼り付けのキー */
const PASTE = /(?:Control|Meta)\+(?:\w+\+)*v$|Shift\+Insert$/i;
/** 環境変数の値を、1度でも使ったか。クリップボードは、ブラウザを開き直しても残ることがあるので、Agent ごとには持たない */
let envUsed = false;

export class Agent {
  readonly opts: AgentOptions;
  /** 操作中のタブで起きること（通信・画面の移動・新しいタブ・異常）の見張り */
  private readonly watch: PageWatch;
  private readonly dialogs = new BrowserDialogs();
  private readonly origins: OriginGuard;
  /** 直前の手順で文字を入力した要素（「Enterキーを押す」をその要素に送るため） */
  private lastFilled?: Strategy;
  /** 直前の操作の前の画面（操作のあとに現れたダイアログを見分けるため） */
  private boxes?: Boxes;
  private readonly own: OwnDialogs;
  /** 直前に押した要素と、押した時刻・名前・手順の文。その通信が終わらないうちに、同じものをもう一度押さないため */
  private pressed: { el: ElementHandle | null; at: number; /** 押し終わった時刻 */ until: number; name: string; text: string; /** 終わったことを、画面で確かめる手順が通った */ done?: boolean }[] = [];
  /** 新しいタブに移る前に操作していたタブ（新しいものが後ろ）。移った先が自分で閉じたら、戻る */
  private openers: Page[] = [];
  /** 開く画面ごとに、Flutter Web の意味の木を有効にする仕掛けの準備 */
  private readonly preparing: Promise<void>;
  /** 知らせた見た目の崩れ（画面の URL と崩れの文）。同じ画面の同じ崩れは繰り返さない */
  private seenVisual = new Set<string>();
  /** 途中でやめる合図（MCP では、呼び出しごとに替える） */
  signal?: AbortSignal;

  constructor(page: Page, opts: Partial<AgentOptions> & { decider: Decider }) {
    this.opts = { ...DEFAULT_AGENT, ...opts };
    this.signal = opts.signal;
    this.own = new OwnDialogs(this.opts.pageTimeout);
    this.watch = new PageWatch(page, this.dialogs.answer, this.opts.hide);
    this.preparing = enableFlutterSemantics(page);
    this.origins = new OriginGuard(page, this.opts.allowOrigins);
  }

  /** 操作中のページ。クリックで新しいタブが開いたら、以降はそのタブを操作する */
  get page(): Page {
    return this.watch.page;
  }

  /** 最初の画面を開く前に待つ（許可したサイトの外への移動を止める仕掛けを、開く前に用意する） */
  async ready(): Promise<void> {
    await this.preparing;
    await this.origins.ready;
  }

  /** たまっているページの異常を取り出す（取り出したものは、次からは返さない）。画面を開く間のものを、手順と分けて受け取るのに使う */
  takeIncidents(): Incidents | undefined {
    return this.watch.takeIncidents();
  }

  /** 手順の終わりに、その間に起きた異常を記録に付ける。何も起きていなければ、記録には何も足さない */
  private noteIncidents(rec: StepRecord) {
    const found = this.watch.takeIncidents();
    if (found) rec.incidents = found;
  }

  /** 手順の操作で新しいタブが開いていたら、そちらに移る */
  private async followPopup(rec: StepRecord) {
    const p = this.watch.takePopup();
    if (!p || p.isClosed()) return;
    // 許可していないサイトを開こうとした新しいタブは、移らずに閉じる（手順は失敗にする）
    if (this.origins.stopped) {
      await p.waitForLoadState('domcontentloaded', { timeout: 1000 }).catch(() => {});
      if (!/^https?:/.test(p.url()) || this.origins.hasStopped(p.url())) {
        await p.close().catch(() => {});
        return;
      }
    }
    await p.waitForLoadState('domcontentloaded', { timeout: this.opts.pageTimeout }).catch(() => {});
    // 許可したサイトのページを開いたタブが、サーバーの転送で許可していないサイトに移っていたら、移らずに閉じる（手順は失敗にする）
    if (this.origins.refuses(p.url())) {
      this.origins.note(p.url());
      await p.close().catch(() => {});
      return;
    }
    this.origins.watch(p);
    this.openers.push(this.page);
    await this.watch.enter(p);
    this.lastFilled = undefined;
    rec.openedTab = true;
    await this.settled();
  }

  /** 操作していたタブが閉じていたら（ログインの窓が自分で閉じたなど）、開いた元のタブに戻る。戻ったら true */
  async backToOpener(): Promise<boolean> {
    if (!this.page.isClosed()) return false;
    let back: Page | undefined;
    while (this.openers.length && (!back || back.isClosed())) back = this.openers.pop();
    if (!back || back.isClosed()) return false;
    this.watch.comeBack(back);
    this.lastFilled = undefined;
    await this.settled();
    return true;
  }

  /** 操作したことのある、埋め込みの枠の中のサイト。枠の中の変化も、画面の変化として見る */
  private readonly framed = new Set<string>();

  /** 画面が落ち着くのを待つ（画面が答えなければ、pageTimeout で打ち切る） */
  private settled(): Promise<void> {
    return settle(this.page, { ms: this.opts.pageTimeout, used: this.framed });
  }

  /** いまの手順で、ボタンやリンクでなくても候補に入れる文字（ダブルクリックや右クリックの相手の、行やカード） */
  private labels: string[] | undefined;
  /** この実行で使った要素の、押す前の名前（キャッシュの項目ごとに、最後のもの） */
  private readonly namesUsed = new Map<string, string>();
  /** いまの手順が、環境変数の値を使うか */
  private env = false;

  /** 直前の右クリックで、メニューが出たか。次のクリックは、メニューの項目を押すものとみなす */
  private menu = false;

  /** 画面を読む。読んだのが許可していないサイトの画面なら、モデルにも渡さずに止める */
  private async look(maxText?: number): Promise<PageSnapshot> {
    const snap = await takeSnapshot(this.page, { maxText, ms: this.opts.pageTimeout, allowOrigins: this.opts.allowOrigins, labels: this.labels, envSites: this.env ? this.opts.envSites : undefined });
    if (this.origins.refuses(snap.url)) throw new StepError((await this.leaveOffsite()) ?? `許可していないサイトに移った: ${this.brief(snap.url, 80)}`, 'other');
    return snap;
  }

  /** 画面から読んだ文を、記録に入れるための1行にする（伏せてから、n 字に切る） */
  private brief(s: string, n: number): string {
    return clipMarked(this.opts.hide(oneLine(s)), n);
  }

  /** 記録に入れる要素の説明 */
  private describe(c: Candidate, maxLen?: number): string {
    return describe(shownCandidate(c, this.opts.hide), maxLen);
  }

  private newRecord(index: number, step: Step): StepRecord {
    return { index, text: step.text, kind: step.kind, step, status: 'passed', via: 'direct', modelCalls: 0, modelMs: 0, totalMs: 0, url: '' };
  }

  /**
   * 手順の外（前の手順が終わったあと）で、許可していないサイトに移っていたら、画面を閉じて（about:blank）、その知らせを返す。
   * 遅れて動くスクリプトや、許可したサイトの転送で移ることがあり、そのまま次の操作や読み取りをさせない
   */
  async leaveOffsite(): Promise<string | undefined> {
    const url = this.page.url();
    if (!this.origins.refuses(url)) return undefined;
    await this.page.goto('about:blank').catch(() => undefined);
    return `許可していないサイト（${new URL(url).origin}）に移っていたので、画面を閉じた。open_page か「/… を開く」で開き直す（移ってよいなら --allow-origin に足す）`;
  }

  /**
   * 1手順を実行する。template は、変数を置き換える前の文。
   * shown は記録と画面に出す手順（環境変数から入れた秘密の値を出さないため。省略すると step）。
   * memo は、選んだ要素の覚え方（省略すると、template をキーにする）
   */
  async run(step: Step, template: string, index: number, shown?: Step, memo: Memo = { key: template }): Promise<StepRecord> {
    const rec = this.newRecord(index, shown ?? step);
    const t0 = performance.now();
    this.watch.popup = undefined;
    this.watch.navStuck = false;
    await this.origins.ready;
    // 前の手順のあとで、少し遅れて閉じたタブからも戻る
    if (await this.backToOpener().catch(() => false)) rec.closedTab = 'before';
    const offsite = await this.leaveOffsite();
    if (offsite) {
      rec.status = 'failed';
      rec.failure = 'other';
      rec.error = offsite;
      rec.totalMs = performance.now() - t0;
      rec.url = this.page.url();
      return rec;
    }
    this.origins.reset();
    const acts = ACTIONS.has(step.kind);
    /** 直前の操作で出て、もう答えたブラウザのダイアログ */
    const answeredDialog = step.kind === 'click' ? this.dialogs.answered(step.text) : undefined;
    this.dialogs.begin(step.text, acts);
    /** この操作の前に決めてあった、ダイアログへの答え（操作のあとも残っていたら、ダイアログが出なかった） */
    const armed = acts && this.dialogs.plans.length > 0;
    let stuck = false;
    this.env = memo.env === true;
    try {
      this.checkEnvSite(this.page.url());
      if (this.env) envUsed = true;
      // 「確認ダイアログでキャンセルを押す」を、ダイアログを出す操作のあとに書いたもの。画面のダイアログがなければ、押すのは別のボタンになる
      if (answeredDialog && !(await this.dialogShown(answersIn(step.text)))) {
        throw new StepError(`ブラウザのダイアログ「${this.brief(answeredDialog.message, 60)}」には、もう${answeredDialog.answer}と答えた。答えは、ダイアログを出す操作の前の行に「次の確認ダイアログでキャンセルを押す」のように書く（画面の中のボタンを押すなら、「「OK」をクリック」のように、ボタンの名前だけを書く）`, 'other');
      }
      if (acts) this.boxes = await boxesBefore(this.page, this.boxes, this.opts.pageTimeout, this.opts.allowOrigins);
      this.labels = step.kind === 'click' && step.how ? labelsOf(step.target) : undefined;
      if (step.kind === 'click') await this.untilAnswered(step);
      if (step.kind === 'expectState' && step.state === 'empty') await this.checkEmpty(step, rec);
      else if (needsTarget(step)) await this.runTargeted(step, template, rec, memo);
      else if (step.kind === 'drag') await this.runDrag(step, rec);
      else {
        if (step.kind === 'press') await this.notTwiceByKey(step);
        if (OPENS.has(step.kind)) await this.own.before(this.page);
        await this.runDirect(step, rec, (other) => this.runTargeted(other, template, rec, memo));
        await this.revealDirect(step, rec);
      }
      await this.followPopup(rec);
      if (await this.backToOpener()) rec.closedTab = 'after';
      if (step.kind === 'fill' && rec.strategy) this.lastFilled = rec.strategy;
      else if (step.kind !== 'press' && step.kind !== 'wait' && step.kind !== 'dialog' && !step.kind.startsWith('expect')) this.lastFilled = undefined;
    } catch (e) {
      rec.status = 'failed';
      rec.error = clipMarked(actionErrorText(this.opts.hide((e as Error).message)), 400);
      rec.failure = failureOf(e);
      if (e instanceof StepError && e.hiddenTarget) rec.hiddenTarget = true;
      stuck = e instanceof PageStuckError;
      this.noteStagesOff(rec);
      await this.reveal(rec, 'fail', '失敗', clip(rec.error, 160));
    }
    this.labels = undefined;
    // 「処理中」と出ているのを確かめただけでは、終わっていない
    if (step.kind === 'expectText' && !step.negate && rec.status === 'passed' && !UNDERWAY.test(step.value)) for (const p of this.pressed) p.done = true;
    if ((OPENS.has(step.kind) || MAY_ASK.has(step.kind)) && !stuck) await this.own.after(this.page);
    // 止めた移動のあとは、ブラウザの失敗の画面（転送で移ったときは、許可していないサイトの画面）が出ているので、もとの画面に戻す
    if (this.origins.stopped && (this.page.url().startsWith('chrome-error:') || this.origins.refuses(this.page.url()))) {
      await this.page.goBack({ waitUntil: 'domcontentloaded', timeout: this.opts.actionTimeout }).catch(() => null);
      await this.settled().catch(() => {});
    }
    // 止めた移動が原因なので、遷移の失敗（ERR_BLOCKED_BY_CLIENT）などのエラーの文も、こちらに置き換える
    if (this.origins.stopped) {
      rec.status = 'failed';
      rec.failure = 'other';
      rec.error = this.origins.stoppedText(this.opts.hide);
    }
    // 答えを決めてあるのにまだ出ていなければ、少し遅れて出る（サーバーに聞いてから確かめるなど）のを待つ
    if (armed && rec.status === 'passed' && this.dialogs.plans.length) {
      const waiting = this.dialogs.plans.length;
      await this.waitLate(t0, async () => !this.dialogs.plans.length);
      if (this.dialogs.plans.length < waiting) await this.settled().catch(() => {});
    }
    rec.totalMs = performance.now() - t0;
    rec.url = this.page.url();
    const dialogs = this.dialogs.end();
    if (dialogs.length) rec.browserDialogs = dialogs;
    // ダイアログが出た手順は、書き換えると、流し直したときの答えが変わることがあるので、書き換えの案を付けない
    if (dialogs.length) delete rec.rewrite;
    if (this.dialogs.refused !== undefined) warn(rec, `「${this.brief(this.dialogs.refused, 40)}」の確かめは消す操作に見えますが、手順の文に消す指示がないのでキャンセルしました。消すなら、手順に「削除」などと書くか、直前に「次の確認ダイアログでOKを押す」と書いてください`);
    if (this.dialogs.withheld !== undefined) warn(rec, `入力ダイアログをキャンセルしました。${this.dialogs.withheld}`);
    const left = armed ? this.dialogs.leftover() : undefined;
    if (left) warn(rec, `ダイアログが出なかった（決めた答え: ${left.accept ? (left.value !== undefined ? `「${left.value}」と入力` : 'OK') : 'キャンセル'}）。答えは、ダイアログを出す操作の直前に書く`);
    if (this.watch.navStuck) warn(rec, `画面の移動が${seconds(this.opts.navTimeout)}秒待っても終わらなかったので、取り消して、移る前の画面のまま進めた`);
    if (step.kind !== 'wait' && step.kind !== 'dialog' && !stuck) await this.noteVisual(rec);
    this.noteIncidents(rec);
    return rec;
  }

  /** 操作より少し遅れて出るものを、出るまで待つ。since からの通信が残っている間は、その応答を最大 EFFECT_PENDING_MAX_MS まで待ち、そのあと LATE_DIALOG_MS まで待つ */
  private async waitLate(since: number, done: () => Promise<boolean>): Promise<boolean> {
    const late = Math.min(LATE_DIALOG_MS, this.opts.actionTimeout);
    for (let end = performance.now() + late; !(await done()); await pause(50)) {
      if (this.watch.busy(since) && performance.now() < since + EFFECT_PENDING_MAX_MS) end = performance.now() + late;
      if (performance.now() >= end || this.page.isClosed() || this.signal?.aborted) return false;
    }
    return true;
  }

  /** 画面の中のダイアログが見えているか。枠の中のものと、少し遅れて出るものも見る */
  private dialogShown(answers: string[]): Promise<boolean> {
    return this.waitLate(performance.now() - EFFECT_PENDING_MAX_MS / 2, () => dialogUp(this.page, this.boxes, answers, this.opts.pageTimeout, this.opts.allowOrigins));
  }

  /** いまの画面の見た目の崩れのうち、まだ知らせていないものを、手順の注意にする */
  private async noteVisual(rec: StepRecord) {
    if (!this.opts.visualCheck || this.page.isClosed()) return;
    const url = this.page.url().split('#')[0];
    for (const issue of await visualIssues(this.page, this.opts.hide)) {
      const key = `${url}|${issue}`;
      if (this.seenVisual.has(key)) continue;
      this.seenVisual.add(key);
      warn(rec, issue);
    }
  }

  /** 続けて並んだ検証文をまとめて1回で判定する。その間に起きたページの異常は、先頭の記録に付ける */
  async runExpectations(steps: { step: Extract<Step, { kind: 'expect' }>; index: number; shown?: Step }[]): Promise<StepRecord[]> {
    const back = await this.backToOpener().catch(() => false);
    // 前の手順が終わったあとで許可していないサイトに移っていたら、その画面では判定しない
    const offsite = await this.leaveOffsite();
    if (offsite) {
      return steps.map((s) => ({ ...this.newRecord(s.index, s.shown ?? s.step), status: 'failed' as const, failure: 'other' as const, error: offsite, url: this.page.url() }));
    }
    const recs = await this.judgeExpectations(steps);
    if (recs.length) this.noteIncidents(recs[0]);
    if (recs.length && back) recs[0].closedTab = 'before';
    return recs;
  }

  private async judgeExpectations(steps: { step: Extract<Step, { kind: 'expect' }>; index: number; shown?: Step }[]): Promise<StepRecord[]> {
    const t0 = performance.now();
    const recs = steps.map((s) => this.newRecord(s.index, s.shown ?? s.step));
    const pending = new Set(recs.map((_, i) => i));
    const deadline = performance.now() + this.opts.expectTimeout;
    let judged: string | undefined;
    try {
      if (this.opts.decider.judges === false) throw new StepError(`この確かめは、モデルなし（${this.opts.decider.name}）では判定できない。文字があるかどうかなら「「…」と表示されている」のように、画面の文字を「」で囲んで書く。言葉で書いたまま確かめるなら、モデルを使う（--model）`, 'other');
      for (;;) {
        const idx = [...pending];
        const snap = await this.look(4000);
        // 画面が前に判定したときと同じなら、答えも同じなので、聞き直さない（スクリーンショットも渡すときは、文字に出ない違いがある）
        const now = JSON.stringify([snap.url, snap.title, snap.fullText, snap.modal, snap.candidates.map((c) => describe(c))]);
        if (now === judged && !this.opts.visionJudge) {
          if (performance.now() > deadline) break;
          await pause(200, this.signal);
          await this.settled();
          continue;
        }
        judged = now;
        const shot = this.opts.visionJudge && this.opts.decider.vision ? (await this.page.screenshot({ type: 'jpeg', quality: 60 })).toString('base64') : undefined;
        const verdicts = await orStopped(judge(this.opts.decider, snap, idx.map((i) => steps[i].step.assertion), { screenshot: shot }), this.signal);
        verdicts.forEach((v, k) => {
          const r = recs[idx[k]];
          r.via = 'model';
          r.model = v.model;
          r.verdict = v.p;
          r.modelCalls++;
          r.modelMs += v.ms / idx.length;
          for (const n of v.notes ?? []) warn(r, n);
          if (v.p >= this.opts.noulThreshold) pending.delete(idx[k]);
        });
        // 画面がまだ変化中かもしれないので、期限まで少し待って判定し直す
        if (!pending.size || performance.now() > deadline) break;
        await pause(400, this.signal);
        await this.settled();
      }
      for (const i of pending) {
        recs[i].status = 'failed';
        recs[i].failure = 'judged-false';
        recs[i].error = `画面が条件を満たしていない（確率 ${(recs[i].verdict ?? 0).toFixed(2)}）: 「${steps[i].step.assertion}」`;
        this.noteStagesOff(recs[i]);
      }
    } catch (e) {
      // 先に確かめ終わったものは、成功のまま残す
      for (const i of pending) {
        recs[i].status = 'failed';
        recs[i].failure = failureOf(e);
        recs[i].error = this.opts.hide(plainError(e));
      }
    }
    if (this.opts.show) {
      for (const r of recs) {
        const ok = r.status === 'passed';
        const by = r.model ? `${r.model.split('→').pop()} ` : '';
        await this.reveal(r, ok ? 'pass' : 'fail', 'モデルで確認', `画面の要約を ${by}に渡して yes/no で判定。「はい」の確率 ${pct(r.verdict)}${ok ? '' : '。条件を満たしていない'}`);
      }
    }
    const total = performance.now() - t0;
    for (const r of recs) {
      r.totalMs = total / recs.length;
      r.url = this.page.url();
    }
    return recs;
  }

  /** 検証文を1つ、モデルに判定させて、手順の記録に入れる */
  private async judgeOne(step: Extract<Step, { kind: 'expect' }>, rec: StepRecord): Promise<void> {
    const [r] = await this.judgeExpectations([{ step, index: rec.index }]);
    Object.assign(rec, { via: r.via, model: r.model, verdict: r.verdict, modelCalls: r.modelCalls, modelMs: r.modelMs });
    if (r.status === 'failed') throw new StepError(r.error ?? '', r.failure);
  }

  /** 欄に値がないことを、いつもの確かめの時間まで待って確かめる。規則で決められない欄なら、モデルに判定させる */
  private async checkEmpty(step: Extract<Step, { kind: 'expectState' }>, rec: StepRecord): Promise<void> {
    for (const deadline = performance.now() + this.opts.expectTimeout; ; await pause(100, this.signal)) {
      const snap = await this.look();
      const c = onlyEntry(step, snap.candidates);
      const late = performance.now() > deadline;
      // 読む間に描き直されたら、次の回で見る
      const got = c && (await elementOf(this.page, c).evaluate(readEntry, quotedLabel(step) ?? '', { timeout: 1000 }).catch(() => 'moved' as const));
      if (got === 'moved' && !late) continue;
      if (!c || !got || got === 'moved') return this.judgeOne({ kind: 'expect', text: step.text, assertion: `${step.target}が空欄である` }, rec);
      const empty = !got.value && !got.unread;
      if (!empty && !late) continue;
      this.noteGrounding(rec, { candidate: c, probability: 1, margin: 1, ranked: [{ id: c.id, p: 1, desc: this.describe(c) }], considered: 1, total: snap.candidates.length, ms: 0, model: '', exact: true });
      rec.strategy = (await buildStrategies(this.page, c, step.target))[0];
      if (rec.strategy) rec.locator = describeStrategy(rec.strategy);
      rec.operation = { by: 'state', attr: 'value' };
      if (!empty) throw new StepError(`${headOf(this.describe(c))}は空欄ではない（${entryNow(got, this.opts.hide)}）`, 'state-mismatch');
      return;
    }
  }

  /** targeted は、画面の要素を選ぶ手順として流し直す処理 */
  private async runDirect(step: Step, rec: StepRecord, targeted: (other: TargetStep) => Promise<void>) {
    const page = this.page;
    switch (step.kind) {
      case 'goto': {
        // 「/orders を開く」は、支払いなどのほかのサイトに移っていても、対象のサイトの画面
        const from = step.url.startsWith('/') ? this.opts.baseUrl : undefined;
        const url = new URL(step.url, from ?? (page.url().startsWith('http') ? page.url() : undefined)).toString();
        const refused = refusedScheme(url);
        if (refused) throw new StepError(refused, 'other');
        await openPage(page, url, this.opts.navTimeout, this.signal);
        await this.settled();
        return;
      }
      case 'press': {
        // 入力の直後のキー操作は、その入力欄に送る。ページ全体に送ると、途中で出たダイアログにフォーカスを奪われることがある
        const last = this.lastFilled ? toLocator(page, this.lastFilled) : undefined;
        const usable = async (l: Locator) => (await l.count()) === 1 && (await l.isVisible());
        const missing = (e: unknown) => {
          if (e instanceof PageStuckError) throw e;
          return false;
        };
        const into = last && (await answered(usable(last), this.opts.pageTimeout).catch(missing)) ? last : undefined;
        await this.checkPaste(step.key, into);
        if (into) {
          if (this.opts.autoDismiss) {
            const cov = await occlusion(into).catch(() => ({ covered: false, inModal: false }));
            if (cov.covered && cov.inModal) await this.dismissModals(rec, into);
          }
          await this.withNavigation(() => into.press(step.key, { timeout: this.opts.actionTimeout, noWaitAfter: true, signal: this.signal }));
          rec.strategy = this.lastFilled;
          rec.locator = describeStrategy(this.lastFilled!);
        } else {
          await this.withNavigation(() => answered(page.keyboard.press(step.key), this.opts.pageTimeout));
        }
        this.lastFilled = undefined;
        return;
      }
      case 'wait':
        await pause(step.ms, this.signal);
        // 自分で閉じるタブ（ログインの窓など）なら、開いた元のタブに戻って続けられる
        if (page.isClosed() && !this.openers.some((p) => !p.isClosed())) throw new StepError('待っている間に、画面が閉じた（中断したか、ブラウザが落ちた）', 'other');
        return;
      case 'dialog':
        this.dialogs.plan({ accept: step.accept, value: step.value, ...(this.env ? { sites: this.opts.envSites } : {}) });
        return;
      case 'back': {
        const before = page.url();
        await this.withNavigation(() => orCancel(page, () => page.goBack({ waitUntil: 'domcontentloaded', timeout: this.opts.navTimeout }), this.signal).then(() => undefined, (e: Error) => {
          // 戻る先が応答しない。ほかの失敗は、下で画面の URL を見て決める
          if (e.name === 'TimeoutError' || e instanceof StepError) throw e;
        }));
        await this.settled();
        // 戻る先がない（この画面から履歴が始まっている）か、何も開いていない画面に戻ってしまった
        if (page.url() === before || page.url() === 'about:blank') {
          if (page.url() === 'about:blank') await page.goForward({ waitUntil: 'domcontentloaded', timeout: this.opts.pageTimeout }).catch(() => null);
          throw new StepError('戻る先の画面がない（この画面から履歴が始まっている）。前の画面を開くなら、その URL を「/… を開く」と書く', 'other');
        }
        return;
      }
      case 'reload':
        await this.withNavigation(() => orCancel(page, () => page.reload({ waitUntil: 'domcontentloaded', timeout: this.opts.navTimeout }), this.signal).then(() => undefined));
        await this.settled();
        return;
      case 'expectDialog':
        return checkDialog(page, () => [...this.dialogs.last, ...this.dialogs.log], step, this.opts.expectTimeout, this.opts.hide, this.signal);
      case 'expectText':
        return checkText({ page, signal: this.signal, allowOrigins: this.opts.allowOrigins, envSites: this.env ? this.opts.envSites : undefined, expectTimeout: this.opts.expectTimeout, pageTimeout: this.opts.pageTimeout, hide: this.opts.hide, judge: (assertion) => {
          if (!PICKED.test(outsideQuotes(step.text))) return this.judgeOne({ kind: 'expect', text: step.text, assertion }, rec);
          const stateOf = (s: typeof step) => ({ kind: 'expectState' as const, text: s.text, target: `「${s.scope}」の「${s.value}」`, state: s.negate ? 'unchecked' as const : 'checked' as const });
          rec.kind = 'expectState';
          if (rec.step.kind === 'expectText') rec.step = stateOf(rec.step);
          return targeted(stateOf(step));
        } }, step, rec);
      case 'expectRole':
        return checkRole({ page, signal: this.signal, allowOrigins: this.opts.allowOrigins, envSites: this.env ? this.opts.envSites : undefined, expectTimeout: this.opts.expectTimeout, pageTimeout: this.opts.pageTimeout }, step, rec);
      case 'expectUrl':
        return checkUrl(page, step, this.opts.expectTimeout, this.opts.hide, this.signal);
      case 'expect':
        return this.judgeOne(step, rec);
      default:
        throw new StepError(`未対応の手順です: ${step.kind}`);
    }
  }

  private async runTargeted(step: TargetStep, template: string, rec: StepRecord, memo: Memo) {
    // 同じ文の手順でも、右クリックのメニューが開いているときは、別の要素（項目）を指す
    // URL に入れた乱数は、回ごとに変わるので、書いた形に戻す（戻さないと、覚えた要素を次の回に使えず、項目だけが増える）
    const url = memo.once ? this.page.url().split(memo.once).join('{{random.id}}') : this.page.url();
    const key = memo.key === undefined ? undefined : LocatorCache.key(url, this.menu ? `${memo.key}（開いたメニュー）` : memo.key);
    if (key !== undefined && (await this.actFromCache(step, key, rec))) return;
    let moved: { was: Candidate; snap: PageSnapshot; error: TargetMoved } | undefined;
    for (let again = 0; ; again++) {
      const { snap, g } = await this.choose(step, rec);
      if (moved) {
        const place = g.candidate && (await answered(moved.error.trail?.evaluate(placeOf, g.candidate.id) ?? Promise.resolve(undefined), 500).catch(() => undefined));
        // 描き直されて別の要素になっていても、同じ場所にあり、前も今も、その名前の要素が画面に1つだけなら、同じものとみなす
        const only = place === 'inside' && [moved.snap, snap].every((s) => s.candidates.filter((c) => c.role === moved!.was.role && c.name === moved!.was.name).length === 1) && g.candidate!.section === moved.was.section;
        if (!g.candidate || !sameIntent(step.text, moved.was, g.candidate, place === 'same' || only)) throw moved.error;
      }
      // モデルで決めたら、次からモデルを呼ばずに同じ要素に決まる書き方を添える（変数を使う手順は、値が変わるので添えない）。
      // 消す指示のある手順も添えない：書き換えると消す指示がなくなり、流し直したときに消す確かめをキャンセルしてしまう
      if (g.candidate && !g.exact && !template.includes('{{') && !asksToDelete(step.text)) {
        const rewrite = rewriteFor(snap, step, g.candidate);
        // 画面の名前に {{…}} があれば使わない（保存したシナリオを流すときに、画面の選んだ変数や環境変数が置き換わってしまう）
        if (rewrite && !rewrite.includes('{{')) rec.rewrite = rewrite;
      }
      let candidate: Candidate;
      try {
        candidate = await this.approve(step, snap, g);
      } catch (e) {
        if (!moved && (await this.clickText(step, rec, key, memo.once, e))) return;
        throw e;
      }
      const twins = this.noteTwins(step, candidate, snap, rec);
      // 見分けのつかない要素は、覚えても、同じものを指せるとは限らない
      try {
        return await this.actOnChosen(step, snap, { ...g, candidate, ...(twins ? { unconfirmed: true } : {}) }, rec, key, memo.once);
      } catch (e) {
        // 画面に入れると中身が変わる画面（見えてから在庫を読むカードなど）では、変わったあとの画面で選び直す
        if (!(e instanceof TargetMoved) || again >= MOVED_RETRIES) throw e;
        moved = { was: candidate, snap, error: e };
      }
    }
  }

  /**
   * ふつうのクリックで、押す要素が決まらずに止まる（why）とき、手順の「」とぴったり同じ文字が、ボタンでもリンクでもない所に
   * 1つだけあれば、そこを押す（一覧の行を選ぶなど）。押したら true。押しても画面が変わらなければ、もとの理由で止める
   * （ボタンがなくなり、同じ文字の見出しだけが残った画面を、通してしまわないように）。
   * 止まるところだけで試すので、いま決まる手順と、モデルへの問いは変わらない。
   * 選んだ要素を、名前が違うと退けたときは試さない（同じ文字が別の所にもあれば、頼まれていないほうを押すことがある）
   */
  private async clickText(step: TargetStep, rec: StepRecord, key: string | undefined, once: string | undefined, why: unknown): Promise<boolean> {
    const label = quotedLabel(step);
    if (step.kind !== 'click' || step.how || label === undefined || !(why instanceof StepError) || why.hiddenTarget || why.refused || !['no-element', 'low-confidence'].includes(why.kind)) return false;
    this.labels = labelsOf(step.target);
    const snap = await this.look();
    const only = exactLabelMatch(step, snap.candidates);
    if (!only) return false;
    const g: Grounding = { candidate: only, probability: 1, margin: 1, ranked: [], considered: 1, total: snap.candidates.length, ms: 0, model: '', exact: true };
    const candidate = await this.approve(step, snap, g);
    this.noteGrounding(rec, g);
    const { warnings } = rec;
    await this.actOnChosen(step, snap, { ...g, candidate }, rec, key, once);
    if (rec.noEffect) {
      rec.warnings = warnings;
      throw new StepError(`${why.message}。同じ文字の所を押してみたが、画面は変わらなかった（もう選ばれている行なら、この手順は要らない）`, why.kind);
    }
    warn(rec, `「${this.brief(label, 20)}」は、ボタンでもリンクでもない文字なので、その文字の所を押した`);
    return true;
  }

  /** 同じ名前や、見分けのつかない要素がほかにもあれば、注意を付ける。見分けのつかない要素の数を返す */
  private noteTwins(step: TargetStep, candidate: Candidate, snap: PageSnapshot, rec: StepRecord): number {
    const twins = twinsOf(candidate, snap.candidates).length;
    if (twins) warn(rec, `見分けのつかない要素が、ほかに${twins}つある（${this.describe(candidate, 60)}）。いちばん前のものを使ったので、違う要素のことがある`);
    else {
      const others = sameNamed(step, candidate, snap.candidates);
      const names = others.slice(0, 2).map((c) => this.describe(c, 60)).join('、');
      if (others.length) warn(rec, `「${this.brief(candidate.name, 20)}」という名前の要素は、ほかにもある: ${names}${others.length > 2 ? ` など${others.length}個` : ''}。違うものを操作していたら、種類や場所も書く（「…」のボタン、など）`);
    }
    return twins;
  }

  /**
   * ドラッグ＆ドロップ。落とす先と、動かすものを、「マウスを乗せる」手順と同じ選び方で1つずつ選ぶ。
   * どちらも覚えない（動かすと場所が変わるものなので、覚えたロケータが、次の回に別のものを指しやすい。表記どおりに書けば、モデルは要らない）
   */
  private async runDrag(step: DragStep, rec: StepRecord) {
    const page = this.page;
    const marks = ['data-jev-drop', 'data-jev-target'] as const;
    const unmark = async () => {
      for (const attr of marks) for (const f of page.frames()) await f.evaluate((a) => document.querySelectorAll(`[${a}]`).forEach((el) => el.removeAttribute(a)), attr).catch(() => {});
    };
    try {
      for (let again = 0; ; again++) {
        const to = await this.pickForDrag(step.to, marks[0], rec);
        // 落とすと消える所（ゴミ箱など）には、手順にそう書いてあるときだけ落とす
        const label = unrequestedDelete(step.to, to.candidate.name, to.candidate.hints, to.candidate.shown);
        if (label !== undefined) throw new StepError(deleteRefusal(shownLabel(to.candidate, label, this.opts.hide), roleJa(to.candidate.role)), 'unrequested-delete');
        const from = await this.pickForDrag(step.target, marks[1], rec);
        if (JSON.stringify(from.candidate.frame) !== JSON.stringify(to.candidate.frame)) throw new StepError('埋め込みの枠（iframe）の内と外をまたぐドラッグはできない', 'action-failed');
        // 選んでいる間に描き直されたら、選び直す
        if (!(await answered(to.locator.count())) && again < MOVED_RETRIES) continue;
        const name = (c: Candidate) => headOf(this.describe(c));
        rec.chosen = `${name(from.candidate)} → ${name(to.candidate)}`;
        await this.reveal(rec, rec.via === 'model' ? 'model' : 'label', 'ドラッグ', `${clip(name(to.candidate), 60)} に落とす`, from.locator, verb(step));
        await this.actChecked(step, from.locator, rec, async () => {
          const spots = await dragOnto(page, from.locator, to.locator, { timeout: this.opts.actionTimeout, signal: this.signal });
          rec.operation = { by: 'drag', to: to.strategies[0], ...spots };
        });
        if (from.strategies.length) {
          rec.locator = describeStrategy(from.strategies[0]);
          rec.strategy = from.strategies[0];
        }
        return;
      }
    } finally {
      if (!page.isClosed()) await answered(unmark(), 1000).catch(() => {});
    }
  }

  /** ドラッグで使う要素を1つ選んで、印（attr）を付ける。選び方の記録は、2つのうち確信の低いほうを残す */
  private async pickForDrag(written: string, attr: string, rec: StepRecord): Promise<{ candidate: Candidate; locator: Locator; strategies: Strategy[] }> {
    // 「「完了」の列」は、「完了」と同じ（表記の一致で決まり、モデルが要らない）
    const target = written.replace(/^(「[^」]+」)\s*の?\s*(?:列|レーン|カード|タスク|行|枠|区画|予定|ファイル|フォルダ)$/, '$1');
    const step: TargetStep = { kind: 'hover', text: `${target}にマウスを乗せる`, target };
    this.labels = labelsOf(target);
    const own: StepRecord = { ...rec, step, warnings: undefined, probability: undefined, modelCalls: 0, modelMs: 0 };
    let stopped = true;
    try {
      const { snap, g } = await this.choose(step, own);
      const candidate = await this.approve(step, snap, g);
      this.noteTwins(step, candidate, snap, own);
      const found = elementOf(this.page, candidate);
      await this.checkEnvAt(found);
      const strategies = await buildStrategies(this.page, candidate, target);
      await found.evaluate((el, a) => el.setAttribute(a, '1'), attr, { timeout: 1000 });
      const locator = rootOf(this.page, candidate.frame).locator(`[${attr}="1"]`);
      if (candidate.blocked && this.opts.autoDismiss) await this.dismissModals(own, locator);
      stopped = false;
      return { candidate, locator, strategies };
    } finally {
      const { via, model, probability, margin, chosen, alternatives, considered, total } = own;
      if (stopped || rec.probability === undefined || (probability ?? 1) < rec.probability) Object.assign(rec, { via, model, probability, margin, chosen, alternatives, considered, total });
      rec.modelCalls += own.modelCalls;
      rec.modelMs += own.modelMs;
      if (own.waited) rec.waited = own.waited;
      if (own.dismissed) Object.assign(rec, { dismissed: own.dismissed, dismissals: own.dismissals });
      for (const w of own.warnings ?? []) warn(rec, w);
    }
  }

  /**
   * 覚えていた要素を押さないほうがよい理由（押してよければ undefined）。名前のない要素（アイコンだけのボタン）は、
   * 名前では分からないので、画面を読み直して、選ぶときと同じ手がかり（アイコンの名前など）で見る。アイコンの字形だけの名前も、名前がないのと同じ
   */
  private async whyNotPress(locator: Locator): Promise<string | undefined> {
    const why = (label: string | undefined) => (label === undefined ? undefined : `覚えていた要素「${this.opts.hide(label)}」は消す操作に見えるので押さず、選び直した`);
    const name = await nameOf(locator);
    if (/[\p{L}\p{N}]/u.test(name)) return why(destructiveLabel(name, [], await shownTextOf(locator)));
    const { candidates } = await this.look();
    // 覚えていたのが、ボタンの中の絵や、ボタンを包んだ要素のこともある
    const ids = await locator.evaluate(candidatesAt, undefined, { timeout: 1000 }).catch((): string[] => []);
    const at = candidates.filter((x) => ids.includes(x.id));
    if (!at.length) return '覚えていた要素が、いまの画面で何のボタンか分からないので使わず、選び直した';
    return why(at.map((c) => destructiveLabel(c.name, c.hints, c.shown)).find((l) => l !== undefined));
  }

  /** 次に使うときに、同じ要素かを確かめるための名前。確かめない手順と、いまの値が名前になる要素（「色で「青」を選ぶ」の、色の欄も）では undefined */
  private async nameToCheck(step: TargetStep, locator: Locator): Promise<string | undefined> {
    if (!NAMED.has(step.kind) || (await locator.evaluate(namedByValue, undefined, { timeout: 1000 }).catch(() => false))) return undefined;
    // 欄の名前も書いた「選ぶ」（「プラン」で「プレミアム」を選ぶ）は、選ぶものそのものを覚えているときだけ
    if (step.kind === 'select' && step.target.trim() && !(await locator.evaluate(isChoice, undefined, { timeout: 1000 }).catch(() => false))) return undefined;
    return nameOf(locator);
  }

  /** 覚えていた要素を使わないほうがよい理由（使ってよければ、why は undefined）。name は、同じ要素かを確かめた、いまの名前 */
  private async whyNotUse(step: TargetStep, entry: CacheEntry, locator: Locator): Promise<{ why?: string; name?: string }> {
    if (MOVES.test(outsideQuotes(step.text))) return { why: '順番や時で変わるものを指す手順なので、覚えていた要素は使わず、選び直した' };
    // 手順の頼んでいない「削除」などになっていたら押さない（古いキャッシュが違う要素を指していると考える）。
    // 名前（aria-label）と見えている文字が違えば、見えている文字も見る（「保存」と名付けた「削除」ボタン）
    const deletes = CLICKING.has(step.kind) && !asksToDelete(step.text) ? await this.whyNotPress(locator) : undefined;
    if (deletes !== undefined) return { why: deletes };
    // 手順の「」の表記と名前が同じ要素が、ほかにあれば使わない（前にモデルが選び違えた要素が残っていることがある）。
    // 名前が表記と同じなら、画面を読み直さずにそのまま使う
    const label = quotedLabel(step);
    const had = await nameOf(locator);
    // 行や区画の名前も書いた手順は、名前が同じでも、別の行の要素のことがある
    const looks = label !== undefined ? normalizeShown(had) !== normalizeShown(label) : lastQuotedLabel(step) !== undefined;
    const snap = looks ? await this.look() : undefined;
    const id = snap && (await locator.getAttribute('data-jev-id', { timeout: 1000 }).catch(() => null));
    const exact = snap && exactLabelMatch(step, snap.candidates);
    if (exact && id !== exact.id) return { why: `覚えていた要素「${this.brief(had, 20)}」は、手順の「${label}」と名前が同じ要素と違うので、選び直した` };
    // testid や id は同じまま、別のボタンに変わっていることがある（「確認」が「注文を確定する」になった）。
    // いまの名前が、覚えたときとも、手順の「」とも違えば使わない
    const was = rememberedNames(entry);
    const name = await this.nameToCheck(step, locator);
    if (name !== undefined && was.length && !was.some((w) => sameLabel(this.opts.hide(name), w, step.text)) && (label === undefined || normalizeShown(name) !== normalizeShown(label))) return { why: `覚えていた要素の名前が「${clip(was[0], 20)}」から「${this.brief(name, 20)}」に変わっているので、選び直した` };
    // 選ぶときと同じ照合（approve）を、覚えていた要素にも当てる
    const chosen = snap?.candidates.find((c) => c.id === id);
    const wrong = snap && chosen && (await this.misfit(step, chosen, snap));
    return wrong ? { why: `覚えていた要素「${this.brief(had, 20)}」は、${wrong}ので、選び直した` } : { name };
  }

  /** 覚えていたロケータで操作する。操作したら true。使えなければ false（呼び出し側が選び直す） */
  private async actFromCache(step: TargetStep, key: string, rec: StepRecord): Promise<boolean> {
    const page = this.page;
    const cache = this.opts.useCache ? this.opts.cache : undefined;
    const entry = cache?.get(key);
    if (!cache || !entry) return false;
    // 手順が要素の名前だけを書いているなら、名前で確かめられる。ほかの言葉（どの行のものか、など）もあるなら、覚えた行の中にあるかも確かめる
    const named = quotedLabel(step) !== undefined || entry.strategies.some((s) => s.by === 'role' && normalizeShown(s.name) === normalizeShown(step.target));
    // 覚えた行の文字には、手順に書いた環境変数の値が入る。枠の中がほかのサイトに変わっていたら、探さずに選び直す
    const frames = this.env ? entry.strategies.flatMap((s) => (s.frame ? [s.frame] : [])).slice(0, 1) : [];
    const resolve = async () => {
      this.checkEnvSite(page.url());
      for (const f of frames) if (await this.checkEnvAt(rootOf(page, f).locator(':root')).then(() => false, () => true)) return undefined;
      return resolveCached(page, entry, this.opts.pageTimeout, !named);
    };
    let found = await resolve();
    // 画面がまだ読み込み中なら、描画を待ってから探し直す（SPAの初回表示など）
    for (let i = 0; !found && this.watch.busy() && i < 3; i++) {
      if (!(await waitForChange(page, 1500))) break;
      await this.settled();
      found = await resolve();
    }
    // 使ってよいかを確かめる。使わないなら、理由を注意に残して、選び直す
    let name: string | undefined;
    const check = async () => {
      if (!found) return;
      // 裏にあるかを見ると、要素を画面に入れるので、描き直す一覧では、別の行になることがある。見たあとは、探し直す
      if (await this.own.front(this.page)) {
        found = (await this.behindOwn(found.locator)) ? undefined : (await this.settled(), await resolve());
        if (!found) return;
      }
      const checked = await this.whyNotUse(step, entry, found.locator);
      name = checked.name;
      if (checked.why === undefined) return;
      warn(rec, checked.why);
      found = undefined;
    };
    await check();
    // スクロールで描き直す一覧では、画面に入れると、同じ要素が別の行になっていることがある。探し直し、もう一度確かめてから操作する
    for (let i = 0; found && i < 3 && (await bringIntoView(found.locator)); i++) {
      await this.settled();
      found = await resolve();
      await check();
    }
    if (found) {
      try {
        await this.reveal(rec, 'cache', 'キャッシュ', `保存済みのロケータ ${clip(describeStrategy(found.strategy), 60)} で特定。モデルは呼ばない`, found.locator, verb(rec.step));
        // 操作の前に使ったことを記録する（操作で失敗しても、シナリオが失敗したらこの項目を疑えるように）
        cache.hit(key, rec.index);
        const { locator } = found;
        // 邪魔なダイアログを閉じると、裏の画面が読み直されることがある。閉じたら、探し直して、もう一度確かめる
        const still = async () => {
          await this.settled();
          found = await resolve();
          await check();
          // 指し方が変わっても（お知らせの間だけ、裏が aria-hidden になる画面など）、同じ要素なら、そのまま押せる
          if (!found || !(await isSame(found.locator, locator))) throw new StaleError();
        };
        await this.actChecked(step, locator, rec, () => operate(this.hands(entry.strategies), step, locator, rec), still);
        rec.via = 'cache';
        rec.locator = describeStrategy(found.strategy);
        rec.strategy = found.strategy;
        if (name !== undefined) {
          rec.name = this.opts.hide(name);
          this.namesUsed.set(key, rec.name);
        }
        rec.chosen = this.opts.hide(entry.description);
        return true;
      } catch (e) {
        if (!(e instanceof StaleError) && (wasPressed(e) || !/Timeout|intercept|not visible|detached/i.test(String(e)))) {
          rec.via = 'cache';
          throw e;
        }
      }
    }
    rec.healed = true;
    return false;
  }

  /** 画面の要素から、手順の対象を選ぶ。見つからなくても、画面がまだ描画の途中なら待ってから選び直す */
  private async choose(step: TargetStep, rec: StepRecord): Promise<{ snap: PageSnapshot; g: Grounding }> {
    let deadline = performance.now() + this.opts.actionTimeout;
    let snap = await this.look();
    for (let attempt = 0, moved = 0; ; attempt++) {
      // 画面の説明の例を写した手順で、その例の要素が1つだけなら、モデルを呼ばずに決める（「」の表記だけの手順は、ground の表記の一致でも決まる）
      const rule = ruleChoice(snap, step);
      if (rule) return { snap, g: this.noteRule(rec, rule, snap) };
      const found = await orStopped(ground(this.opts.decider, snap, step, this.opts.ground), this.signal);
      const g = { ...found, ranked: found.ranked.map((r) => {
        const c = snap.candidates.find((x) => x.id === r.id);
        return c ? { ...r, desc: this.describe(c, this.opts.ground.maxDescLen) } : r;
      }) };
      this.noteGrounding(rec, g);
      // 頼んだ名前と違うものを選んだときは、その名前の要素が遅れて出ることもあるので、選べなかったときと同じに待つ
      const wrong = g.candidate && (await this.misfit(step, g.candidate, snap)) !== undefined;
      // 手順で開いた編集の画面などの中身が、遅れて出ることもある。裏にある同じ名前のものは使わずに待つ
      const behind = g.candidate !== undefined && !wrong && (await this.behindOwn(g.candidate));
      if (g.candidate && !wrong && !behind && g.probability >= this.opts.minProbability) {
        if (g.exact) return { snap, g };
        // モデルが考えている間に、画面が変わっていることがある。選んだ要素が、いまも同じものかを確かめてから押す
        const now = await this.look();
        const kept0 = (c: Candidate) => c.was === g.candidate!.id;
        const still = sameElement(now, g.candidate, kept0, moved >= MOVED_RETRIES ? step.text : undefined);
        if (still) return { snap: now, g: { ...g, candidate: still } };
        // まわりの文字だけが動き続ける画面（お知らせが流れるなど）では、選び直してもまた変わる
        const kept = moved >= MOVED_RETRIES ? keptElement(snap, now, g.candidate, kept0) : undefined;
        if (kept) {
          warn(rec, `選んでいる間に、まわりの文字が変わり続けた（「${this.brief(g.candidate.around ?? g.candidate.context, 30)}」→「${this.brief(kept.around ?? kept.context, 30)}」）。要素は同じなので、そのまま操作した`);
          return { snap: now, g: { ...g, candidate: kept } };
        }
        if (moved++ >= MOVED_RETRIES) throw new StepError(`選んでいる間に画面が変わり続けて、押す要素が定まらない（選んだ要素: ${this.describe(g.candidate)}）`, 'action-failed');
        snap = now;
        // 考えるのにかかった時間は、描画を待つ時間に数えない
        deadline = performance.now() + this.opts.actionTimeout;
        rec.waited = attempt + 1;
        continue;
      }
      const left = deadline - performance.now();
      if (attempt >= 2 || left < 300) return { snap, g };
      // モデルが考えている間に画面が変わっていれば（入力の候補が遅れて出たなど）、待たずに選び直す
      const now = await this.look();
      if (signature(now) === signature(snap)) {
        if (!(await waitForChange(this.page, behind ? left : Math.min(left, 3000)))) return { snap, g };
        await this.settled();
        snap = await this.look();
      } else snap = now;
      rec.waited = attempt + 1;
    }
  }

  /** 選んだ要素が、手順の「」の表記と合わない理由（合っていれば undefined） */
  private async misfit(step: TargetStep, c: Candidate, snap: PageSnapshot): Promise<string | undefined> {
    // 行の名前は、要素のある枠に渡して探す。環境変数の値が入っていれば、渡してよいサイトの枠かを先に見る
    if (this.env) await this.checkEnvAt(elementOf(this.page, c));
    return misfit(elementOf(this.page, c), step, c, snap);
  }

  /** 手順で開いたダイアログの裏にあって、操作できない要素か。ダイアログの外に作られた選択肢（開いた一覧など）は、裏ではない */
  private async behindOwn(at: Candidate | Locator): Promise<boolean> {
    if (!this.opts.autoDismiss || ('role' in at && !at.blocked) || (await this.own.front(this.page)) === undefined) return false;
    const cov = await occlusion('role' in at ? elementOf(this.page, at) : at).catch(() => ({ covered: false }));
    return cov.covered;
  }

  /** 選んだ要素を操作してよいかを確かめて、返す。選べていない・確信がない・消す操作に見えるときは、理由を付けて止める */
  private async approve(step: TargetStep, snap: PageSnapshot, g: Grounding): Promise<Candidate> {
    const page = this.page;
    // 選んでいる間に、ほかのサイトの画面に移っていることもある（このあと、手順の「」の文字を画面で探す）
    this.checkEnvSite(page.url());
    const mayTell = this.env ? () => !refusedEnv(page.url(), this.opts.envSites) : undefined;
    // 止まるときは、手順の「」の表記の要素が閉じた欄の中にないかを見て、あれば知らせる（先に欄を開けばよい）
    const hidden = !g.candidate || g.probability < this.opts.minProbability ? await hiddenLabelHint(page, lastQuotedLabel(step), snap.candidates, undefined, this.opts.hide, mayTell) : undefined;
    if (!g.candidate) throw new StepError(`操作する要素を特定できない（モデルの答え:「該当なし」）。候補: ${g.ranked.slice(0, 3).map((r) => `${r.desc} ${(r.p * 100).toFixed(0)}%`).join(' | ')}${hidden ? `。${hidden}` : ''}`, 'no-element', { hiddenTarget: Boolean(hidden) });
    if (g.probability < this.opts.minProbability) throw new StepError(`操作する要素を確信をもって特定できない（最有力でも ${(g.probability * 100).toFixed(0)}%: ${this.describe(g.candidate)}）。${hidden ?? '手順の書き方を画面の表記に近づけてください'}`, 'low-confidence', { hiddenTarget: Boolean(hidden) });
    // クリックの手順が「」の表記で終わる（その表記が押す要素の名前）のに、モデルが名前の違う要素を選び、その名前の要素は閉じた欄の中にしかない。
    // 押すと別の要素（欄の見出しなど）を押したまま通ってしまうので、押さずに知らせる。
    // 入力・選択の手順は、「」が欄のラベルで、名前の違う欄を選ぶのが普通なので見ない。行き先が同じリンクを選んだときも止めない
    const named = step.kind === 'click' ? trailingQuotedLabel(step) : undefined;
    if (named && !normalizeShown(g.candidate.name).includes(normalizeShown(named))) {
      const shut = await hiddenLabelHint(page, named, snap.candidates, g.candidate, this.opts.hide, mayTell);
      if (shut) throw new StepError(`手順の要素が画面に見えていない（モデルは${roleJa(g.candidate.role)}「${shownLabel(g.candidate, g.candidate.name, this.opts.hide)}」を選んだが、名前が違う）。${shut}`, 'no-element', { hiddenTarget: true });
    }
    // 状態の確かめは、押して確かめることがないので、違う要素の状態を見て通っても気づけない。「」の表記が、要素の名前にもまわりにもなければ止める
    const about = step.kind === 'expectState' ? lastQuotedLabel(step) : undefined;
    if (about) {
      const c = g.candidate;
      const texts = [c.name, c.shown, c.context, c.around, c.section, c.value, ...(c.hints ?? [])].map((t) => normalizeShown(t ?? ''));
      if (!texts.some((t) => t.includes(normalizeShown(about)))) throw new StepError(`「${about}」という名前の要素が画面にない（モデルが選んだのは、${roleJa(c.role)}「${shownLabel(c, c.name, this.opts.hide)}」）。画面の表記どおりに書く`, 'no-element');
    }
    // 頼んだ名前の要素が画面にないと、モデルは、近い意味の要素（反対のこともある）を高い確率で選ぶ。押したあとでは気づけない
    const wrong = await this.misfit(step, g.candidate, snap);
    if (wrong !== undefined) throw new StepError(`モデルが選んだ${roleJa(g.candidate.role)}「${shownLabel(g.candidate, g.candidate.name, this.opts.hide)}」は、${wrong}ので、操作しなかった。${wrong === OUT_OF_ORDER ? '「「林」の行の「編集」」のように、行の名前で書く' : '「」には、画面の表記をそのまま書く'}`, 'no-element', { refused: true });
    // 押すことになる手順（クリック・チェック・選択・アップロード）は、どれも消す操作に見える要素を押さない
    if (CLICKING.has(step.kind)) {
      const label = unrequestedDelete(step.text, g.candidate.name, g.candidate.hints, g.candidate.shown);
      if (label !== undefined) throw new StepError(deleteRefusal(shownLabel(g.candidate, label, this.opts.hide), roleJa(g.candidate.role)), 'unrequested-delete');
    }
    return g.candidate;
  }

  /** 選んだ要素を操作し、次からモデルを呼ばずに済むよう、その要素を指すロケータを覚える */
  private async actOnChosen(step: TargetStep, snap: PageSnapshot, g: Grounding & { candidate: Candidate }, rec: StepRecord, key?: string, once?: string) {
    const page = this.page;
    // 操作前に、要素を指すロケータを作っておく（遷移すると作れなくなるため）
    let locator = elementOf(page, g.candidate);
    const target = rootOf(page, g.candidate.frame).locator('[data-jev-target="1"]');
    const mark = (l: Locator) => l.evaluate((el) => el.setAttribute('data-jev-target', '1'), undefined, { timeout: 1000 });
    const unmark = () => target.evaluateAll((els) => els.forEach((el) => el.removeAttribute('data-jev-target'))).catch(() => {});
    await mark(locator);
    const trail = await locator.evaluateHandle(trailOf, undefined, { timeout: 1000 });
    try {
      locator = target;
      /** 画面が変わったあとで、選んだ要素が、いまも同じものかを確かめて、印を付け直す */
      const find = async (when: string) => {
        const now = await this.look();
        const marked = await locator.getAttribute('data-jev-id', { timeout: 200 }).catch(() => null);
        const kept = (c: Candidate) => c.id === marked;
        // 閉じたダイアログの文字がまわりの文字に入っていると、同じ要素でも、まわりの文字が変わって見える
        const still = sameElement(now, g.candidate, kept, step.text) ?? keptElement(snap, now, g.candidate, kept);
        if (!still) {
          const moved = new TargetMoved(`${when}、選んだ要素がなくなった（${this.describe(g.candidate)}）`, 'action-failed');
          moved.trail = trail;
          throw moved;
        }
        await unmark();
        await mark(elementOf(page, still));
      };
      // ダイアログを閉じると、裏の画面が作り直されることがある
      if (g.candidate.blocked && this.opts.autoDismiss && (await this.dismissModals(rec, locator))) await find('ダイアログを閉じたら');
      // 見えている行だけを描く一覧では、画面に入れると、同じ要素が別の行になっていることがある
      for (let i = 0; i < 3 && (await bringIntoView(locator)); i++) {
        await this.settled();
        await find('画面に入るようにスクロールしたら');
      }
      const jevId = (await locator.getAttribute('data-jev-id', { timeout: 1000 })) ?? g.candidate.id;
      // 手順の文（環境変数の値が入ることがある）を、要素のある枠に渡して、行を絞る語を探すので、その前に確かめる
      await this.checkEnvAt(locator);
      const strategies: Strategy[] = await buildStrategies(page, { ...g.candidate, id: jevId }, step.target);
      // 押すと名前が変わるボタン（「追加」が「追加済み」になる）もあるので、押す前の名前を覚える
      const pressed = await this.nameToCheck(step, locator);
      const name = pressed === undefined ? undefined : this.opts.hide(pressed);
      if (name !== undefined) rec.name = name;
      const caption = choiceCaption(rec);
      await this.reveal(rec, caption.tone, caption.label, caption.detail, locator, caption.badge);
      await this.actChecked(step, locator, rec, () => operate(this.hands(strategies), step, locator, rec), () => find('画面が変わるのを待ったら'));
      if (strategies.length) {
        // 2段目に確かめられなかった選択は残さない（通ったシナリオでも、違う要素を押していることがある。次の回で、2段目に聞き直す）。
        // 押しても画面が変わらなかった要素も残さない（違う要素を押した可能性がある）
        // この回だけの値（{{random.id}}）が入ったロケータも残さない（前の回の行が画面に残っていると、次の回でそちらを押す）
        const lasting = !once || !JSON.stringify(strategies).includes(once);
        const otherName = key === undefined ? undefined : this.namesUsed.get(key);
        if (key !== undefined && name !== undefined) this.namesUsed.set(key, name);
        if (key !== undefined && lasting && !g.unconfirmed && !rec.noEffect) this.opts.cache?.set(key, { strategies, ...(name === undefined ? {} : { name }), ...(otherName === undefined || otherName === name ? {} : { otherName }), description: this.describe(g.candidate), model: g.model }, rec.index);
        rec.locator = describeStrategy(strategies[0]);
        rec.strategy = strategies[0];
      }
    } finally {
      if (!page.isClosed()) await answered(unmark(), 1000).catch(() => {});
    }
  }

  /** 見せるモードのときだけ、手順と要素の選び方を画面に出す */
  private async reveal(rec: StepRecord, tone: Tone, label: string, detail: string, target?: Locator, badge?: string) {
    if (!this.opts.show) return;
    await answered(showCaption(this.page, { index: rec.index, text: rec.text, tone, label, detail, badge }, this.opts.show, target), this.opts.show.ms + this.opts.pageTimeout).catch(() => {});
  }

  /** 要素を使わない手順（遷移・キー操作・規則での検証）を、終わった後に画面に出す */
  private async revealDirect(step: Step, rec: StepRecord) {
    if (!this.opts.show) return;
    switch (step.kind) {
      case 'goto':
        return this.reveal(rec, 'rule', '移動', `${step.url} を開いた`);
      case 'press':
        return this.reveal(rec, 'rule', 'キー操作', `${step.key} キーを押した`);
      case 'expectText': {
        const hit = step.negate ? undefined : this.page.getByText(step.value).first();
        return this.reveal(rec, 'pass', '規則で確認', `画面に「${clip(step.value, 30)}」が${step.negate ? 'ない' : 'ある'}。モデルは使わない`, hit, step.negate ? undefined : 'あった');
      }
      case 'expectUrl':
        return this.reveal(rec, 'pass', '規則で確認', `URLが「${step.pattern}」${step.exact ? 'と同じ' : 'を含む'}${step.negate ? 'ことはない' : ''}。モデルは使わない`);
    }
  }

  /**
   * モデルの答えで止まった手順に、下位の段を呼ばずに決めたことを書き添える。
   * 呼ぶのをやめたあとは、問い合わせごとの注意が付かない（知らせは1回だけ）。そのままだと、止まった理由が
   * 手順の書き方にあるように読めてしまう。失敗はシナリオに1つなので、行が増えるのも1行まで
   */
  private noteStagesOff(rec: StepRecord) {
    if (!rec.failure || !MODEL_JUDGED.has(rec.failure)) return;
    for (const t of this.opts.decider.troubles?.() ?? []) {
      if (t.off && !rec.warnings?.some((w) => w.includes(stageLabel(t)))) warn(rec, `${stageLabel(t)}を呼ばずに決めた（答えないので、この実行では呼ぶのをやめている）`);
    }
  }

  /** 画面の説明の例と同じ形の手順で決めた要素を、表記の一致（ground の exactLabelMatch）と同じように記録する（モデルは呼んでいない） */
  private noteRule(rec: StepRecord, rule: RuleMatch, snap: PageSnapshot): Grounding {
    const g: Grounding = { candidate: rule.candidate, probability: 1, margin: 1, ranked: [{ id: rule.candidate.id, p: 1, desc: this.describe(rule.candidate) }], considered: 1, total: snap.candidates.length, ms: 0, model: '', exact: true };
    this.noteGrounding(rec, g);
    return g;
  }

  private noteGrounding(rec: StepRecord, g: Grounding) {
    rec.via = g.exact ? 'label' : 'model';
    if (!g.exact) {
      rec.model = g.model;
      rec.modelCalls++;
      rec.modelMs += g.ms;
    }
    rec.probability = g.probability;
    rec.margin = g.margin;
    rec.chosen = g.candidate ? this.describe(g.candidate) : '（該当なし）';
    rec.alternatives = g.ranked.slice(1, 4).map((r) => ({ desc: r.desc, p: r.p }));
    rec.considered = g.considered;
    rec.total = g.total;
    for (const n of g.notes ?? []) warn(rec, n);
  }

  /**
   * 開いているモーダルを閉じる。target が押せるようになったら止める。
   * 前に同じダイアログ（題名とボタンの並びと中の文が同じ）を閉じたボタンを覚えていれば、モデルを呼ばずにそれを押す
   */
  private async dismissModals(rec: StepRecord, target?: Locator): Promise<boolean> {
    let any = false;
    let skipSaved = false;
    for (let i = 0; i < 3; i++) {
      goOn(this.signal);
      if (target && !(await occlusion(target).catch(() => ({ covered: true }))).covered) break;
      const snap = await this.look();
      // どう答えるかは、手順に書いてもらう。名前や文からは、どのボタンが「やめる」ほうかを決められないことが多い
      if (!snap.modal) break;
      const title = hideCut(snap.modal.title, snap.modal.uncut, this.opts.hide);
      const own = await this.own.front(this.page);
      if (own) {
        const names = own.buttons.filter(Boolean).slice(0, 6).map((b) => `「${this.brief(b, 20)}」`).join('');
        const next = names ? `ダイアログへの答えを、先に手順に書く（中のボタン: ${names}）` : 'ひとりでに消えるものなら、先に「「…」が消えるまで待つ」と、中の文を書く';
        throw new StepError(`手順で開いたダイアログ「${clipMarked(title, 40)}」が前に出ているので、裏の要素は操作できない。${next}`, 'action-failed');
      }
      const key = dialogKey(snap);
      const saved = skipSaved ? undefined : this.opts.cache?.get(key);
      let found = saved ? await resolveCached(this.page, saved, this.opts.pageTimeout) : undefined;
      // 覚えていたボタンが、いまの画面で「削除」などを指していたら使わない（閉じるのに消す操作は押さない）
      if (found && (await this.whyNotPress(found.locator)) !== undefined) {
        skipSaved = true;
        continue;
      }
      let button: Locator;
      let name: string;
      let strategies: Strategy[];
      /** 同じ名前のボタンが2つある（× と「閉じる」）などで、ロケータが1つに決まらないときの、名前での指し方 */
      let twin: Strategy | undefined;
      let model = '';
      let unconfirmed = false;
      if (found && saved) {
        button = found.locator;
        name = this.opts.hide(saved.description);
        strategies = [found.strategy];
      } else {
        const g = await orStopped(chooseDismiss(this.opts.decider, snap), this.signal);
        for (const n of g?.notes ?? []) warn(rec, n);
        if (!g?.candidate) break;
        rec.modelCalls++;
        rec.modelMs += g.ms;
        // 違うボタン（「登録する」など）を押さないよう、手順の要素と同じ確率の下限を当てる
        if (g.probability < this.opts.minProbability) {
          warn(rec, `ポップアップ「${clipMarked(title, 30)}」を閉じるボタンを確信をもって選べないので、押さなかった（最有力でも ${pct(g.probability)}: 「${clipMarked(shownLabel(g.candidate, g.candidate.name, this.opts.hide), 20)}」）。閉じる手順を書く`);
          break;
        }
        strategies = await buildStrategies(this.page, g.candidate);
        twin = { by: 'role', role: g.candidate.role, name: g.candidate.name };
        button = elementOf(this.page, g.candidate);
        name = shownLabel(g.candidate, g.candidate.name, this.opts.hide);
        model = g.model;
        unconfirmed = Boolean(g.unconfirmed);
      }
      const how = found ? `前に閉じたときと同じ「${clip(name, 20)}」を押す。モデルは呼ばない` : `モデルが「${clip(name, 20)}」を選んで閉じる`;
      await this.reveal(rec, 'popup', 'ポップアップ', `手順にない「${clipMarked(title, 30)}」が操作の邪魔なので、${how}`, button, '閉じる');
      goOn(this.signal);
      // 書き出したテストが、題の同じ別のダイアログと見分けるのに使う。伏せる文字があれば、残さない
      const front = await this.page.evaluate(readFrontModal, false).catch(() => null);
      const text = front && front.title === (snap.modal.uncut ?? snap.modal.title) && this.opts.hide(front.text) === front.text ? front.text.slice(0, 1000) : undefined;
      // 書き出したテストが、同じ印のまま別のものに変わったボタンを押さないように
      const label = this.opts.hide(await nameOf(button));
      try {
        await press(button.click({ timeout: this.opts.actionTimeout, signal: this.signal }));
      } catch (e) {
        // 覚えていたボタンが押せなければ、モデルに選び直させる
        if (!found || wasPressed(e)) throw e;
        skipSaved = true;
        continue;
      }
      (rec.dismissed ??= []).push(`${title} →「${name}」`);
      // 書き出したテストがダイアログを探すのに使うので、題は伏せない（環境変数の値は、記録に入れるときに戻す）
      (rec.dismissals ??= []).push({ dialog: snap.modal.uncut ?? snap.modal.title, dialogRole: snap.modal.role, ...(text === undefined ? {} : { text }), ...(front ? { choices: front.choices.map((c) => this.opts.hide(c)) } : {}), button: name, name: label, strategy: strategies.find((x) => x.by !== 'roleIn' || x.name) ?? twin });
      any = true;
      await this.settled();
      // 押したボタンが消えた（ダイアログが閉じた）ときだけ覚える
      if (!found && !unconfirmed && strategies.length && !(await answered(button.isVisible(), this.opts.pageTimeout).catch(() => true))) {
        this.opts.cache?.remember(key, { strategies, description: name, model });
      }
    }
    return any;
  }

  /** これまでに出たブラウザのダイアログの数（画面を開く間に出たものがあれば、書き出したテストも、開く前から答える） */
  get dialogsShown(): number {
    return this.dialogs.log.length;
  }

  /** いまの手順が環境変数の値を使うなら、渡してよいサイトの画面かを確かめる */
  private checkEnvSite(url: string) {
    const refused = this.env ? refusedEnv(url, this.opts.envSites) : undefined;
    if (refused) throw new StepError(refused);
  }

  /** 要素のある画面と枠が、環境変数の値を渡してよいサイトかを確かめて、枠のサイトを返す */
  private async checkEnvAt(target: Locator | ElementHandle): Promise<string | undefined> {
    const origin = await originAround(this.page, target);
    for (const at of [this.page.url(), ...(origin === undefined ? [] : [origin])]) this.checkEnvSite(at);
    return origin;
  }

  /** 環境変数の値を使ったあとの貼り付けは、渡してよいサイトの画面と枠でだけ（コピーした値を、ほかのサイトに運べないように）。into は、キーを送る欄 */
  private async checkPaste(key: string, into?: Locator) {
    if (!envUsed || !this.opts.envSites || !PASTE.test(key)) return;
    // 送る欄が決まっていなければ、カーソルのある枠を見る。答えない枠は、カーソルがあるものとみなす
    const focused = (f: Frame) => answered(f.evaluate(() => document.hasFocus()), 1000).catch(() => true);
    const inner = into ? [] : this.page.frames().slice(1);
    const at = await Promise.all(inner.map(focused));
    const origin = into && (await originAround(this.page, into));
    const refused = refusedEnvIn(this.page, this.opts.envSites, inner.filter((_, i) => at[i])) ?? (origin === undefined ? undefined : refusedEnv(origin, this.opts.envSites));
    if (refused) throw new StepError(`${refused}（貼り付けは、環境変数の値を運ぶことがある）`);
  }

  /** 要素に操作（run）を加える。クリックとドラッグのときは、前後で画面が変わったかを確かめ、変わらなければ注意を付ける。still は act と同じ */
  private async actChecked(step: TargetStep | DragStep, locator: Locator, rec: StepRecord, run: () => ReturnType<typeof operate>, still?: () => Promise<void>) {
    // 要素を選んでいる間に画面が移ることも、要素がほかのサイトの枠の中にあることもあるので、操作の直前にも見る
    const origin = await this.checkEnvAt(locator);
    const box = await locator.evaluate(modalAround, undefined, { timeout: 1000 }).catch(() => undefined);
    if (box !== undefined) rec.inDialog = box;
    if (origin) this.framed.add(origin);
    // 押さずに止める手順では、ポップアップも閉じず、押したとも覚えない
    if (step.kind === 'click') await refuseUnknownVerb(step, locator);
    const right = step.kind === 'click' && step.how === 'right';
    const mark = right || (step.kind === 'click' && step.how === 'long') ? await watchMenu(locator, this.opts.pageTimeout) : undefined;
    let before: { fp: string | undefined; events: number; at: number } | undefined;
    // 比べる元は、押す直前に取る（邪魔なポップアップを閉じた変化を、クリックが効いたと数えない）
    await this.act(step, locator, rec, run, async () => {
      if (step.kind === 'click') await this.notTwice(locator, step, still);
      if (step.kind === 'click' || step.kind === 'drag') before = { fp: await fingerprint(this.page, this.opts.pageTimeout, this.framed), events: this.watch.events, at: performance.now() };
    }, still);
    if (step.kind === 'click' && this.pressed.length) this.pressed.at(-1)!.until = performance.now();
    if (before && !this.page.isClosed() && !(await this.changedSince(before, locator))) {
      rec.noEffect = true;
      warn(rec, step.kind === 'drag' ? NO_DROP : NO_EFFECT);
      if (right) warn(rec, NO_MENU);
    }
    if (step.kind === 'click') this.menu = (await mark?.()) ?? false;
  }

  /** 前に押したのと同じ名前のものを押す手順なら、前に押したときの通信が終わるまで待つ（終わると、画面が次のものに替わることが多い） */
  private async untilAnswered(step: TargetStep) {
    const label = quotedLabel(step);
    const last = this.pressed.findLast((p) => step.text === p.text || (label !== undefined && normalizeShown(label) === normalizeShown(p.name)));
    if (last && (await this.waitAnswer(last))) await this.settled();
  }

  /** 押したこと（last）で始まった通信が終わるまで、押してから最大 EFFECT_PENDING_MAX_MS 待つ。待ったら true */
  private async waitAnswer(last: { at: number; until: number; name: string }): Promise<boolean> {
    let waited = false;
    // 送るボタンは、入力を確かめてから、遅れて送り始めることがある
    const quiet = SENDS.test(last.name) ? last.until + SEND_LATE_MS : 0;
    for (;;) {
      const [now, busy] = [performance.now(), this.watch.startedBy(last.at) || this.watch.sendingSince(last.at)];
      if (this.signal?.aborted || now > last.at + EFFECT_PENDING_MAX_MS || (!busy && now >= quiet)) return waited;
      waited = true;
      await pause(50);
    }
  }

  /**
   * 前に押したのと同じ要素を、その通信が終わらないうちに、もう一度押さない（申し込みや支払いが、2回送られることがある）。押してよければ、押すものとして覚える。
   * 待つ間に、一覧が描き直されて、同じ要素が次の行のものになることがあるので、待ったら still で確かめ直す
   */
  private async notTwice(locator: Locator, step: TargetStep, still?: () => Promise<void>) {
    let name = await nameOf(locator).catch(() => '');
    for (const last of [...this.pressed]) {
      // 作り直されたボタンは、同じ要素ではなくなる。同じ文の手順なら、送っている間は押さない
      const busy = () => this.watch.sendingSince(last.at) || (same && this.watch.startedBy(last.at));
      const same = last.el !== null && (await locator.evaluate((el, was) => el === was, last.el, { timeout: 1000 }).catch(() => false));
      const remade = async () => SENDS.test(last.name) && normalizeShown(last.name) === normalizeShown(name) && !(last.el && (await locator.evaluate(inOtherRow, last.el, { timeout: 1000 }).catch(() => false)));
      if ((!same && step.text !== last.text && !(await remade())) || !busy()) continue;
      await this.waitAnswer(last);
      goOn(this.signal);
      if (busy() && !last.done) throw new StepError(stillSending(this.brief(last.name, 20)), 'action-failed');
      await this.settled();
      await still?.();
      name = await nameOf(locator).catch(() => '');
    }
    this.remember(await locator.elementHandle({ timeout: 1000 }).catch(() => null), name, step.text);
  }

  /** 押したことを覚える */
  private remember(el: ElementHandle | null, name: string, text: string) {
    this.pressed.push({ el, at: performance.now(), until: performance.now(), name, text });
    while (this.pressed.length > PRESSED_KEPT) void this.pressed.shift()!.el?.dispose().catch(() => {});
  }

  /** Enter やスペースのキーが、押したばかりのボタンや、送ったばかりのフォームに当たるなら、前の通信が終わるまで押さない */
  private async notTwiceByKey(step: Extract<Step, { kind: 'press' }>) {
    if (!/^(?:Enter|NumpadEnter|Space| )$/.test(step.key)) return;
    const at = await answered(this.page.evaluateHandle(() => document.activeElement), this.opts.pageTimeout).then((h) => h.asElement(), () => null);
    const name = at ? await at.evaluate((el) => (el as HTMLElement).innerText ?? '').catch(() => '') : '';
    for (const last of [...this.pressed]) {
      if (!last.el || !at || !(await at.evaluate((el, was) => el === was, last.el).catch(() => false))) continue;
      if (await this.waitAnswer(last)) await this.settled();
      goOn(this.signal);
      if (this.watch.sendingSince(last.at)) throw new StepError(stillSending(this.brief(last.name, 20) || step.key), 'action-failed');
    }
    this.remember(at, name, step.text);
  }

  /**
   * 操作の前（before）から、画面が変わったか。新しいタブ・ダウンロード・ブラウザのダイアログも、変わったとみなす。
   * 変わっていなければ、最大 EFFECT_WAIT_MS、指紋を取り直しながら変わるのを待つ（文字や属性だけが遅れて変わる画面もあるので、
   * 要素の出入りだけを見る waitForChange ではなく、指紋そのものを比べる）
   */
  private async changedSince(before: { fp: string | undefined; events: number; at: number }, target: Locator): Promise<boolean> {
    const moved = async () => {
      if (this.watch.events !== before.events || this.watch.popup) return true;
      const now = await fingerprint(this.page, this.opts.pageTimeout, this.framed);
      return now === undefined || before.fp === undefined || now !== before.fp;
    };
    if (await moved()) return true;
    // 入力欄を押してカーソルを置いただけのクリックも、効いたとみなす（画面が変わったときは、押した要素が消えていて待たされるので見ない）
    if (await focusedForTyping(target)) return true;
    // クリックで始まった通信が残っていれば、応答を待つ（最大 EFFECT_PENDING_MAX_MS）
    // 取り消されたら、押したことは変わらないので、待たずに終える
    const pending = () => this.watch.busy(before.at) && performance.now() < before.at + EFFECT_PENDING_MAX_MS;
    const end = performance.now() + EFFECT_WAIT_MS;
    while (performance.now() < end || pending()) {
      if (this.signal?.aborted) return true;
      await pause(100);
      if (await moved()) {
        await this.settled();
        return true;
      }
    }
    // 通信が終わった直後に画面を描くことがあるので、最後に落ち着くのを待ってもう一度比べる
    await this.settled();
    return moved();
  }

  /** 要素に操作を加える。ポップアップに邪魔されたら閉じてもう一度試す。ready は、押す直前に呼ぶ。still は、ポップアップを閉じたあとに、いまも同じ要素かを確かめる（違えば投げる） */
  private async act(step: TargetStep | DragStep, locator: Locator, rec: StepRecord, run: () => ReturnType<typeof operate>, ready: () => Promise<void>, still?: () => Promise<void>) {
    const once = async () => {
      await ready();
      // 押す前から出ているダイアログは、この操作で開いたものではない
      if (OPENS.has(step.kind) || MAY_ASK.has(step.kind)) await this.own.before(this.page, MAY_ASK.has(step.kind));
      goOn(this.signal);
      const check = await this.withNavigation(run);
      await check?.();
    };
    if (this.opts.autoDismiss) {
      const cov = await occlusion(locator).catch(() => ({ covered: false, inModal: false }));
      if (cov.covered && cov.inModal && (await this.dismissModals(rec, locator))) await still?.();
    }
    try {
      await once();
    } catch (e) {
      // 押したら自分で閉じるタブ（ログインの窓など）は、押せている
      if (step.kind === 'click' && this.page.isClosed() && this.openers.length) return;
      // 押せるのを待つ間に取り消された
      if (!wasPressed(e)) goOn(this.signal);
      if (!this.opts.autoDismiss || wasPressed(e) || !/intercepts pointer events|Timeout/i.test(String(e))) throw e;
      if (!(await this.dismissModals(rec, locator))) throw e;
      await still?.();
      await once();
    }
  }

  /** 操作（operate）に渡す道具と設定。strategies は、押すと作り直される要素を探し直すのに使う */
  private hands(strategies: Strategy[]): Hands {
    const { actionTimeout, expectTimeout, pageTimeout, refuseIgnoredUploads, secretFiles } = this.opts;
    const page = this.page;
    return {
      page, signal: this.signal, actionTimeout, expectTimeout, pageTimeout, refuseIgnoredUploads, secretFiles, hide: this.opts.hide,
      again: strategies.map((s) => toLocator(page, s)),
      look: () => this.look(),
      settled: () => this.settled(),
      print: () => fingerprint(page, pageTimeout, this.framed),
      opened: (p) => { this.watch.popup = p; },
      mayHand: this.env && this.opts.envSites ? async (el) => void (await this.checkEnvAt(el)) : undefined,
      watchedByOthers: () => this.env && page.frames().some((f) => withheldFrom(f, this.opts.envSites)),
    };
  }

  /** 操作で画面遷移が始まったら、新しい画面の読み込みと描画が落ち着くまで待つ */
  private async withNavigation<T>(fn: () => Promise<T>): Promise<T> {
    const before = performance.now();
    const done = await fn();
    await pause(20);
    await this.watch.navigated(before, this.opts.navTimeout, this.signal);
    await this.idle(before);
    // 通信のあとや、少し遅れて始まる移動もある
    if (await this.watch.navigated(before, this.opts.navTimeout, this.signal)) await this.idle(before);
    return done;
  }

  /**
   * 画面が落ち着くまで待つ。since より後に始まった通信（画面を描くためのデータの取得など）が終わるのも、
   * 最大 maxMs 待つ。押したあとに通信してから次の画面を描くサイトで、描く前の画面を読まないように
   */
  async idle(since: number, maxMs = 2500): Promise<void> {
    await this.settled();
    const end = performance.now() + maxMs;
    if (!this.watch.busy(since)) return;
    while (this.watch.busy(since) && performance.now() < end && !this.signal?.aborted) await pause(50);
    await this.settled();
  }
}

/** 要素が文字を打てる欄で、いまカーソルがそこにあるか（読めなければ false） */
async function focusedForTyping(locator: Locator): Promise<boolean> {
  return locator
    .evaluate((el) => {
      // Shadow DOM の中の欄にカーソルがあるとき、document.activeElement は、その外側の要素になる
      if (el !== (el.getRootNode() as Document | ShadowRoot).activeElement) return false;
      if (el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable) return true;
      return el instanceof HTMLInputElement && !['button', 'submit', 'reset', 'checkbox', 'radio', 'image', 'file', 'range', 'color'].includes(el.type);
    }, undefined, { timeout: 500 })
    .catch(() => false);
}

/** モデルが選んでいる間に画面が変わったとき、選び直す回数 */
const MOVED_RETRIES = 2;
const numbers = (s: string) => new Set(s.normalize('NFKC').match(/\d+(?:[.,]\d+)*/g));
/** 要素の名前と、まわりの文字 */
const nearText = (c: Candidate) => [c.name, c.around ?? c.context, c.section].join(' ');

const trailOf = (el: Element): Element[] => {
  const out = [el];
  for (let p = el.parentElement; p; p = p.parentElement) out.push(p);
  return out;
};
/** 選び直した要素（id）が、前に選んだ要素そのもの（same）か、残っているいちばん近い祖先の中にある（inside）か */
const placeOf = (trail: Element[], id: string): 'same' | 'inside' | undefined => {
  const home = trail.find((e) => e.isConnected);
  if (home === trail[0]) return home.getAttribute('data-jev-id') === id ? 'same' : undefined;
  return home?.querySelector(`[data-jev-id="${id}"]`) ? 'inside' : undefined;
};

/**
 * 選び直した要素（now）が、前に選んだもの（was）と同じつもりのものか。名前が同じで、手順（text）の言葉のうち、was のまわりにあったものが、now のまわりにもある。
 * 言葉の切れ目は分からないので、2文字ずつ比べる（「りんごの「カートに入れる」」の「りん」「んご」）。
 * 手順に、どれのことかを決める言葉がなければ、DOM の同じ場所にあるもの（same）だけを、同じとみなす
 */
function sameIntent(text: string, was: Candidate, now: Candidate, same: boolean): boolean {
  if (was.role !== now.role || was.name !== now.name) return false;
  const [before, after] = [was, now].map((c) => normalizeShown(nearText(c)));
  const labels = [...text.matchAll(/[「『"“]([^「」『』"“”]+)[」』"”]/g)].map((m) => normalizeShown(m[1]));
  const pairs = [...normalizeShown(text)].map((c, i, all) => c + (all[i + 1] ?? '')).filter((p) => /^[\p{L}\p{N}ー]{2}$/u.test(p));
  if (![...labels, ...pairs].every((l) => !before.includes(l) || after.includes(l))) return false;
  const written = [...numbers(text)].filter((n) => numbers(nearText(was)).has(n));
  if (!written.every((n) => numbers(nearText(now)).has(n))) return false;
  const name = normalizeShown(was.name);
  return same || written.length > 0 || labels.some((l) => l !== name && before.includes(l)) || pairs.filter((p) => !name.includes(p) && before.includes(p)).length > 1;
}

/**
 * 前に選んだ要素と同じものを、いまの画面から探す。同じに見えるものがいくつもあれば、kept（DOM の同じ場所か）で決める。
 * loose に手順の文を渡すと、数字だけの違い（残り時間や個数の表示）は同じとみなす。ただし、手順に書かれた番号（「注文 1001 番」）が変わっていれば別のもの
 */
function sameElement(snap: PageSnapshot, was: Candidate, kept: (c: Candidate) => boolean, loose?: string): Candidate | undefined {
  const idOf = (c: Candidate, f: (s: string) => string) => [c.role, f(c.name), f(c.around ?? c.context), f(c.section), c.region, (c.frame ?? []).join(' '), c.dest ?? ''].join('\u0001');
  const find = (f: (s: string) => string, ok: (c: Candidate) => boolean = () => true) => {
    const hits = snap.candidates.filter((c) => idOf(c, f) === idOf(was, f) && ok(c));
    return hits.find(kept) ?? (hits.length === 1 ? hits[0] : undefined);
  };
  const exact = find((s) => s);
  if (exact || loose === undefined) return exact;
  const near = (c: Candidate) => numbers(nearText(c));
  const written = [...numbers(loose)].filter((n) => near(was).has(n));
  return find((s) => s.replace(/\d+/g, '#'), (c) => written.every((n) => near(c).has(n)));
}

/** 画面の操作できる要素の並び。モデルが考えている間に画面が変わったかを見分ける */
function signature(snap: PageSnapshot): string {
  return snap.url + '\n' + snap.candidates.map((c) => `${c.role}|${c.name}|${c.states.join(',')}`).join('\n');
}

/**
 * ダイアログを閉じたボタンを覚えておくキー。題名・ボタンの並び・中の文が同じなら、同じダイアログとみなす（題はどれも「確認」という画面がある）。
 * 中の文は、日付や件数を除いて比べる。長く、伏せる値も入りうるので、そのままは残さない
 */
export function dialogKey(snap: PageSnapshot): string {
  const text = createHash('sha256').update(steadyWords(snap.modal?.text ?? '')).digest('hex').slice(0, 12);
  return `ダイアログ :: ${snap.modal?.title ?? ''} :: ${dismissPool(snap).map((c) => c.name).join(' / ')} :: ${text}`;
}

/**
 * 前に選んだ要素が、まわりの文字だけ変わって、いまの画面に残っているもの。kept は、同じ要素（DOM の同じ場所）かどうか。
 * 同じ役割と名前の要素がほかにもあるときは、どの行・カードのものかをまわりの文字で見分けているので、残っているとはみなさない
 */
function keptElement(before: PageSnapshot, now: PageSnapshot, was: Candidate, kept: (c: Candidate) => boolean): Candidate | undefined {
  const alike = (s: PageSnapshot) => s.candidates.filter((c) => c.role === was.role && c.name === was.name);
  const [c, ...others] = alike(now);
  return c && !others.length && alike(before).length === 1 && kept(c) && c.dest === was.dest ? c : undefined;
}
