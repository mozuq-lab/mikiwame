// 操作中のタブで起きることを見張る: 通信、画面の移動、新しいタブ、ダウンロード、ブラウザのダイアログ、ページの異常

import type { Dialog, Page, Request } from 'playwright';
import { cancelNavigation } from './browser.ts';
import { answered } from './in-page.ts';
import { IncidentLog, httpErrorText, jsErrorText } from './incidents.ts';
import type { Incidents } from './incidents.ts';
import { pause } from './pause.ts';
import type { Hide } from './redact.ts';

/** 移動の応答が終わってから、画面が切り替わるのを待つ長さ（ミリ秒）。過ぎたら、画面にならない応答（ダウンロードなど）とみなす */
const NAV_SWAP_MS = 500;
/** 取り消されたあと、始まっていた移動の終わりを待つ長さ（ミリ秒）。送信のあとの画面が、すぐに出ることが多い */
const NAV_GRACE_MS = 1500;
/** 異常として拾う応答の種類（画面の表示に関わる通信）。画像やスタイルシートなどは含めない */
const INCIDENT_TYPES = new Set(['document', 'xhr', 'fetch']);
/** 通信の失敗をそのまま投げただけのエラー（Chromium の文）。通信の失敗は拾わない決まりなので、これも拾わない（--block で止めた通信など） */
const NETWORK_FAILURE = /^Failed to fetch$/;
/** 失敗した通信の URL を、タブごとに覚えておく数（新しいものから） */
const FAILED_URLS_KEPT = 50;


/** 押してからこの間（ミリ秒）に始まった通信を、押したことで始まったものとみなす */
const CAUSED_MS = 500;

export class PageWatch {
  /** 操作中のタブ */
  page: Page;
  /** 画面の指紋に出ない出来事（新しいタブ・ダウンロード・ブラウザのダイアログ・読み込み直し）の数。クリックが効いたかを見るのに使う */
  events = 0;
  /** 手順の実行中に開いた新しいタブ（target="_blank" のリンクや window.open） */
  popup?: Page;
  /** 始まった画面の移動が、待っても終わらなかったので、取り消した */
  navStuck = false;
  private navRequestedAt = 0;
  private navCommittedAt = 0;
  /** 始まった画面の移動の要求と、それが終わった時刻（応答が画面にならない移動：ダウンロードや 204 を見分ける） */
  private navRequest?: Request;
  private navEndedAt = 0;
  /** 読み込み中のリクエスト（画面の描画に関わるものだけ）と、始まった時刻。描画の途中かどうかの目安にする */
  private loading = new Map<Request, number>();
  /** 実行中に起きたページの異常（JavaScript のエラーと500番台の応答）。手順の終わりに取り出して、記録に付ける */
  private readonly incidents: IncidentLog;
  private watched = new WeakSet<Page>();
  /** ブラウザのダイアログ（confirm・prompt・alert・離れる前の確かめ）に答える処理 */
  private readonly onDialog: (d: Dialog) => Promise<void>;

  /** hide は、異常の文から、伏せる文字を印に替える処理 */
  constructor(page: Page, onDialog: (d: Dialog) => Promise<void>, hide?: Hide) {
    this.page = page;
    this.incidents = new IncidentLog(hide);
    this.onDialog = onDialog;
    this.listen(page);
  }

  /** 操作するタブを、開いたばかりのタブに移す */
  async enter(page: Page) {
    const from = this.page;
    // 新しいタブの最初の応答は、タブが開いたという通知より前に届くので、通信を聞くだけでは拾えない。画面自身の記録から読む
    const status = await answered(page.evaluate(() => (performance.getEntriesByType('navigation')[0] as { responseStatus?: number } | undefined)?.responseStatus), 1000).catch(() => undefined);
    if (status !== undefined && status >= 500) this.incidents.add(httpErrorText(status, 'GET', page.url(), from.url()));
    this.page = page;
    this.loading.clear();
    this.listen(page);
  }

  /** 操作するタブを、前に操作していたタブに戻す */
  comeBack(page: Page) {
    this.page = page;
    this.loading.clear();
  }

  /** 開いた新しいタブを取り出す（取り出したら忘れる） */
  takePopup(): Page | undefined {
    const p = this.popup;
    this.popup = undefined;
    return p;
  }

  /** たまっているページの異常を取り出す（取り出したものは、次からは返さない） */
  takeIncidents(): Incidents | undefined {
    return this.incidents.take();
  }

  /** since より後に始まった通信が、まだ終わっていないか（省略すると、いつ始まったものでも） */
  busy(since = 0): boolean {
    return [...this.loading.values()].some((t) => t >= since);
  }

  /** at に押したことで始まった（そのすぐあとに始まった）通信が、まだ終わっていないか。画面が続けている別の通信（答えを待ち続けるものなど）は数えない */
  startedBy(at: number): boolean {
    return [...this.loading.values()].some((t) => t >= at && t < at + CAUSED_MS);
  }

  /** at のあとに始まった、何かを送る通信（GET でないもの）が、まだ終わっていないか */
  sendingSince(at: number): boolean {
    return [...this.loading].some(([r, t]) => t >= at && !/^(?:GET|HEAD|OPTIONS)$/.test(r.method()));
  }

  /** since のあとに始まった画面の移動が、まだ終わっていなければ待つ。待ったら true。timeout を過ぎたら（signal で取り消されたあとは、少し待って）、移動を取り消す */
  async navigated(since: number, timeout: number, signal?: AbortSignal): Promise<boolean> {
    const moving = () => this.navRequestedAt > since && this.navCommittedAt < this.navRequestedAt;
    if (!moving()) return false;
    let end = performance.now() + timeout;
    const hurry = () => (end = Math.min(end, performance.now() + NAV_GRACE_MS));
    if (signal?.aborted) hurry();
    signal?.addEventListener('abort', hurry, { once: true });
    while (moving() && !this.page.isClosed()) {
      // 応答が終わっても画面が切り替わらない（ダウンロード、中身のない応答、止めた移動）
      if (this.navEndedAt && performance.now() - this.navEndedAt > NAV_SWAP_MS) break;
      if (performance.now() > end) {
        this.navStuck = true;
        await cancelNavigation(this.page);
        break;
      }
      await pause(20);
    }
    signal?.removeEventListener('abort', hurry);
    return true;
  }

  private listen(page: Page) {
    const LOADS = new Set(['document', 'script', 'xhr', 'fetch']);
    const done = (r: Request) => {
      this.loading.delete(r);
      if (r === this.navRequest) this.navEndedAt = performance.now();
    };
    page.on('request', (r) => {
      if (page === this.page && r.isNavigationRequest() && r.frame() === page.mainFrame()) {
        this.navRequestedAt = performance.now();
        this.navRequest = r;
        this.navEndedAt = 0;
      }
      if (page === this.page && LOADS.has(r.resourceType())) this.loading.set(r, performance.now());
    });
    page.on('requestfinished', done);
    page.on('requestfailed', done);
    // ダイアログを聞くと、Playwright は自動で閉じなくなる。画面の指紋に出ない出来事なので、クリックが効いたかを見るのにも数える
    page.on('dialog', (d) => {
      this.events++;
      void this.onDialog(d);
    });
    page.on('framenavigated', (f) => {
      if (page !== this.page || f !== page.mainFrame()) return;
      this.navCommittedAt = performance.now();
      // 同じ内容の画面を読み込み直しただけでも、クリックは効いたとみなす
      this.events++;
    });
    page.on('download', () => void this.events++);
    page.on('popup', (p) => {
      if (page !== this.page) return;
      this.events++;
      this.popup = p;
      // 新しいタブの読み込み中に起きた異常も拾えるよう、開いた時点から聞く
      this.collect(p);
    });
    this.collect(page);
  }

  /** ページの異常を聞く。操作中のタブと、手順で開いたばかりのタブのものだけを拾う */
  private collect(page: Page) {
    if (this.watched.has(page)) return;
    this.watched.add(page);
    const ours = () => page === this.page || page === this.popup;
    // 応答が1つも返らずに失敗した通信（--block で止めたもの、つながらないもの）の URL。通信の失敗は拾わない決まりなので、
    // それをそのまま投げた JavaScript のエラーも拾わない。fetch の失敗の文には URL がないが、部品の読み込み（import()）や
    // 同期の通信では、文に URL が入る。応答が返った通信（404 で部品が読めない、など）は、アプリの不具合なので拾う
    const failed: string[] = [];
    const responded = new WeakSet<Request>();
    page.on('requestfailed', (r) => {
      if (responded.has(r)) return;
      failed.push(r.url());
      if (failed.length > FAILED_URLS_KEPT) failed.shift();
    });
    page.on('pageerror', (e) => {
      const message = e.message || String(e);
      if (ours() && !NETWORK_FAILURE.test(message) && !failed.some((u) => message.includes(u))) this.incidents.add(jsErrorText(message));
    });
    page.on('response', (r) => {
      responded.add(r.request());
      if (!ours() || r.status() < 500) return;
      const req = r.request();
      if (!INCIDENT_TYPES.has(req.resourceType())) return;
      // 同じサイトかどうかは、いまの画面の URL と比べて決める。まだ何も開いていないタブ（about:blank）では、開こうとしている先と比べる
      const here = /^https?:/.test(page.url()) ? page.url() : r.url();
      this.incidents.add(httpErrorText(r.status(), req.method(), r.url(), here));
    });
  }
}
