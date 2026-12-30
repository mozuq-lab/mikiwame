// ブラウザの準備（起動・画面の大きさ・Cookie・止める通信）と、画面を開く処理

import { chromium } from 'playwright';
import type { Browser, BrowserContext, Page, Response } from 'playwright';
import type { Login } from './config.ts';
import { answered } from './in-page.ts';
import { goOn } from './pause.ts';

/** 画面の大きさ */
export type Viewport = { width: number; height: number };

/** 画面の言語 */
export const LOCALE = 'ja-JP';
export const DEFAULT_VIEWPORT: Viewport = { width: 1280, height: 900 };

export type ContextOptions = {
  /** 画面の大きさ（既定 1280×900） */
  viewport?: Viewport;
  /** 相対の URL の起点 */
  baseUrl?: string;
  /** 読み込む、ブラウザの状態のファイル（ログインした状態など） */
  storageState?: string;
  /** 付ける Cookie と、付けるサイトの URL。ほかのサイトには送らない */
  cookies?: { values: Record<string, string>; site: string };
  /** Basic 認証のユーザー名とパスワード */
  login?: Login;
  /** 止める通信の URL（正規表現） */
  block?: string[];
  /** 録画を残すフォルダ */
  videoDir?: string;
};

/** コマンドの指定から、どの道具でも同じように当てるもの */
export type BrowserSetup = Pick<ContextOptions, 'viewport' | 'storageState' | 'block'>;

export function launch(headed = false): Promise<Browser> {
  return chromium.launch({ headless: !headed });
}

export async function newContext(browser: Browser, opts: ContextOptions = {}): Promise<BrowserContext> {
  const viewport = opts.viewport ?? DEFAULT_VIEWPORT;
  const context = await browser.newContext({
    locale: LOCALE,
    viewport,
    ...(opts.baseUrl ? { baseURL: opts.baseUrl } : {}),
    ...(opts.login ? { httpCredentials: opts.login } : {}),
    ...(opts.storageState ? { storageState: opts.storageState } : {}),
    ...(opts.videoDir ? { recordVideo: { dir: opts.videoDir, size: viewport } } : {}),
  });
  if (opts.block?.length) await context.route(new RegExp(opts.block.join('|')), (r) => r.abort());
  if (opts.cookies) await addCookies(context, opts.cookies.values, opts.cookies.site);
  return context;
}

/** 名前が __Host- か __Secure- で始まる Cookie か。Secure の印を付けないと、ブラウザが断る（http://localhost でも、印を付ければ送られる） */
export const needsSecure = (name: string): boolean => /^__(?:Host|Secure)-/i.test(name);

/** http でも、ブラウザが Secure の印の付いた Cookie を送るホスト（自分のコンピューター） */
export const LOCAL_HOST = /^(?:localhost|.+\.localhost|127(?:\.\d+){3}|\[::1\])$/;

/** Cookie を、site のホストにだけ付ける */
export async function addCookies(context: BrowserContext, values: Record<string, string>, site: string): Promise<void> {
  const { hostname: domain, protocol, origin } = new URL(site);
  // 付けても、ブラウザは黙って送らないので、ログインしていない画面で手順が進む
  const unsent = protocol === 'http:' && !LOCAL_HOST.test(domain) ? Object.keys(values).filter(needsSecure) : [];
  if (unsent.length) throw new Error(`Cookie「${unsent.join('」「')}」は、https でないサイト（${origin}）には付けられない（__Host- と __Secure- で始まる名前の Cookie は、ブラウザが https でしか送らない）`);
  const cookies = Object.entries(values).map(([name, value]) => ({ name, value, domain, path: '/', ...(needsSecure(name) ? { secure: true } : {}) }));
  if (cookies.length) await context.addCookies(cookies);
}

/** 画面の移動を待つ長さ（ミリ秒） */
export const NAV_TIMEOUT_MS = 30_000;
/** 移動の取り消しを待つ長さ（ミリ秒） */
const CANCEL_MS = 2000;

/**
 * 終わらない画面の移動を取り消す（もとの画面と、入力した値は残る）。応答しない画面への移動が残っていると、
 * もとの画面の読み取りもスクリーンショットも、その応答を待ち続けて終わらない（window.stop() を呼ぶことも待たされる）
 */
export async function cancelNavigation(page: Page): Promise<void> {
  try {
    const cdp = await answered(page.context().newCDPSession(page), CANCEL_MS);
    // 切り離しは、画面のスクリプトが止まっていると返らないので、待たない
    await answered(cdp.send('Page.stopLoading'), CANCEL_MS).finally(() => void cdp.detach().catch(() => {}));
  } catch {
    // 画面が閉じているときは、取り消すものがない。画面が答えないときは、あとの読み取りが時間切れになる
  }
}

/** 画面の移動（go）が時間切れになったら、移動を取り消してから、エラーを投げ直す。signal で取り消されたら、待つのをやめる */
export async function orCancel<T>(page: Page, go: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  goOn(signal);
  const stop = () => void cancelNavigation(page);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    return await go();
  } catch (e) {
    goOn(signal);
    if ((e as Error).name === 'TimeoutError') await cancelNavigation(page);
    throw e;
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

/** 画面を開く。応答しなければ、移動を取り消してから、エラーを投げる */
export function openPage(page: Page, url: string, timeout = NAV_TIMEOUT_MS, signal?: AbortSignal): Promise<Response | null> {
  return orCancel(page, () => page.goto(url, { waitUntil: 'domcontentloaded', timeout }), signal);
}
