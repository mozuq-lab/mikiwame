// 埋め込みの枠（iframe）の中を、枠ごとに読む。
//
// 対象は、画面に見えていて、ある程度の大きさがある枠だけ（計測や広告の、見えない小さな枠は入れない）。
// 許可していないサイトの枠（--allow-origin）と、答えない枠は読まず、数だけを返す。

import type { ElementHandle, Frame, FrameLocator, Locator, Page } from 'playwright';
import { PAGE_TIMEOUT_MS, PageStuckError, answered } from './in-page.ts';
import { refusedEnv, refusedOrigin, siteOf, withheldFrom } from './origins.ts';

/** 読む枠の数の上限 */
const MAX_FRAMES = 10;
/** 1つの枠の答えを待つ長さ（ミリ秒）。枠が止まっていても、画面全体の読み取りは止めない */
const FRAME_TIMEOUT_MS = 2000;

/** 見えている枠。label は、枠に付いた題（title か aria-label）、name は開発者の付けた名前 */
export type InnerFrame = { frame: Frame; /** 親の文書の iframe のうち、何番目か（Shadow DOM の中なら -1） */ index: number; label: string; name: string; /** いちばん外の画面から順の、枠の指し方（CSS セレクタ） */ path: string[]; /** 番号（1、枠の中の枠なら 1_2）。要素の id が、枠どうしで重ならないようにする */ no: string; /** いちばん外の画面の iframe のうち、何番目の中か */ outer: number };

export type FrameOptions = {
  /** 開いてよいサイト。ほかのサイトの枠は読まない */
  allowOrigins?: string[];
  /** 環境変数の値を渡して読むとき、渡してよいサイト。ほかのサイトの枠は読まない（枠のスクリプトは、探す関数を書き換えて、渡した文字を見られる） */
  envSites?: readonly string[];
  /** いちばん外の画面では、この番号の枠だけを見る（本文の範囲にあるもの） */
  only?: number[];
  /** 見る枠か。false の枠は、中の枠も含めて、ないものとして扱う（読まなかった数にも入れない） */
  accept?: (frame: Frame) => boolean;
  /** 1つの枠の答えを待つ長さ（ミリ秒） */
  ms?: number;
};

// ブラウザ内で実行する関数。外部の変数を参照しないこと（書き出したテストにも、このまま載せる）。
// shown: 見えていて、幅80px・高さ24px以上で、広告でない
export const frameFacts = (el: Element) => {
  const r = el.getBoundingClientRect();
  // 広告の枠は、テストの対象ではなく、押すと広告を押したことになるので、ないものとして扱う
  const ad = /^(google_ads_iframe|aswift_)/.test(el.id || el.getAttribute('name') || '') || /^(3rd party ad content|advertisement)$/i.test(el.getAttribute('title') ?? '');
  return {
    index: Array.from(document.querySelectorAll('iframe,frame')).indexOf(el),
    label: (el.getAttribute('title') || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim(),
    name: el.getAttribute('name') ?? '',
    shown: !ad && r.width >= 80 && r.height >= 24 && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
  };
};

/**
 * 枠の指し方。id・name・題・URL のうち、見分けられるもの（自動で付いた番号らしいものは使わない）。なければ、何番目か。ブラウザ内で実行する
 */
const selectorOf = (el: Element): string => {
  const root = el.getRootNode() as Document | ShadowRoot;
  const tries = [['id', el.id], ['name', el.getAttribute('name')], ['title', el.getAttribute('title')], ['src', el.getAttribute('src')?.split(/[?#]/)[0]]] as const;
  for (const [attr, v] of tries) {
    if (!v || v.length > 120 || (attr !== 'src' && /\d{4,}|[0-9a-f]{8,}/i.test(v))) continue;
    const sel = `${el.localName}[${attr}${attr === 'src' ? '^' : ''}="${v.replace(/["\\]/g, '\\$&')}"]`;
    if (root.querySelectorAll(sel).length === 1) return sel;
  }
  return `iframe >> nth=${Array.from(root.querySelectorAll('iframe')).indexOf(el as HTMLIFrameElement)}`;
};

/** 答えなかった枠と、その時刻。続けて何度も待たないように、しばらく聞かない */
const silent = new WeakMap<Frame, number>();
const SILENT_MS = 1000;

/**
 * 変わったか・落ち着いたかを見る枠: 同じサイトのもの（srcdoc なども）と、手順で操作したサイト（used）のもの。
 * 動き続ける広告の枠を待ち続けたり、その変化を、押した効き目と取り違えたりしないように、ほかの枠は見ない
 */
export const watched = (page: Page, used?: ReadonlySet<string>) => (frame: Frame): boolean => {
  const site = siteOf(frame.url());
  return site === undefined || site === 'null' || site === siteOf(page.url()) || Boolean(used?.has(site));
};

/** 枠のサイト。URL を持たない枠（srcdoc など）は、外側の枠のサイト。いちばん外の画面と同じなら undefined、どのサイトのものか分からなければ（data:）、空の文字 */
function siteAround(page: Page, frame: Frame): string | undefined {
  for (let at: Frame | null = frame; at && at !== page.mainFrame(); at = at.parentFrame()) {
    const site = siteOf(at.url());
    if (site !== undefined) return site === 'null' ? '' : site;
  }
  return undefined;
}

/** 枠が、環境変数の値を渡してはいけないサイトのものか（URL を持たない枠は、外側の枠で見る） */
export function withheldAround(page: Page, frame: Frame, sites: readonly string[] | undefined): boolean {
  const site = siteAround(page, frame);
  return site !== undefined && refusedEnv(site, sites) !== undefined;
}

/** 要素が枠の中にあれば、その枠のサイト（オリジン）。URL を持たない枠（srcdoc など）は、外側の枠のサイト。どの枠か、どのサイトのもの（data:）か分からなければ、空の文字 */
export async function originAround(page: Page, target: Locator | ElementHandle): Promise<string | undefined> {
  if (page.frames().length < 2) return undefined;
  const handle = 'ownerFrame' in target ? Promise.resolve(target) : target.elementHandle({ timeout: 1000 });
  const frame = await handle.then((h) => h?.ownerFrame()).catch(() => null);
  return frame ? siteAround(page, frame) : '';
}

/** 読んだ枠（got）と、見えているのに読まなかった枠の数（skipped: 許可していないサイトか、数の上限を超えたもの、failed: 答えないか、切り替わりの途中のもの） */
export type FramesRead<T> = { got: { at: InnerFrame; value: T }[]; skipped: number; failed: number };

/** 枠を画面の順に読む（枠の中の枠は、外の枠のすぐあと） */
export async function readFrames<T>(page: Page, o: FrameOptions, read: (at: InnerFrame, ms: number) => Promise<T>): Promise<FramesRead<T>> {
  const ms = o.ms ?? FRAME_TIMEOUT_MS;
  let skipped = 0;
  let failed = 0;
  let left = MAX_FRAMES;
  const visit = async (parent: Frame, only?: number[], above?: InnerFrame): Promise<{ at: InnerFrame; value: T }[]> => {
    const found = await Promise.all(parent.childFrames().filter((f) => !o.accept || o.accept(f)).map(async (frame) => {
      const facts = await answered(frame.frameElement().then(async (el) => ({ ...(await el.evaluate(frameFacts)), selector: await el.evaluate(selectorOf) })), parent === page.mainFrame() ? PAGE_TIMEOUT_MS : ms).catch(() => undefined);
      return facts && { frame, ...facts };
    }));
    // 親の読み取りのあとで消えた枠（facts がない）は、数えない
    const shown = found.filter((f) => f !== undefined).filter((f) => f.shown && (!only || only.includes(f.index))).sort((a, b) => a.index - b.index);
    const parts = await Promise.all(shown.map(async ({ frame, index, label, name, selector }, i) => {
      if (refusedOrigin(frame.url(), o.allowOrigins) || withheldFrom(frame, o.envSites) || left-- <= 0) return void skipped++;
      const at = { frame, index, label, name, path: [...(above?.path ?? []), selector], no: `${above ? `${above.no}_` : ''}${i + 1}`, outer: above?.outer ?? index };
      if (performance.now() - (silent.get(frame) ?? -SILENT_MS) < SILENT_MS) return void failed++;
      try {
        const value = await answered(read(at, ms), ms);
        return [{ at, value }, ...(await visit(frame, undefined, at))];
      } catch (e) {
        if (e instanceof PageStuckError) silent.set(frame, performance.now());
        failed++;
      }
    }));
    return parts.flatMap((p) => p ?? []);
  };
  const got = await visit(page.mainFrame(), o.only);
  return { got, skipped, failed };
}

/** 枠の中を指す元（path は InnerFrame の path）。path がなければ、画面そのもの */
export const rootOf = (page: Page, path: string[] = []): Page | FrameLocator => path.reduce<Page | FrameLocator>((root, sel) => root.frameLocator(sel), page);

/** 枠の呼び名。枠に付いた題がなければ、中の文書の題、開発者の付けた名前の順 */
export const frameName = (at: InnerFrame, title: string): string => (at.label || title.replace(/\s+/g, ' ').trim() || at.name || '名前なし').slice(0, 40);
