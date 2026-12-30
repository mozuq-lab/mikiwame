// 開いてよいサイト（オリジン）の判断と、ほかのサイトへの画面の移動を止める仕掛け（--allow-origin）

import type { Frame, Page } from 'playwright';
import { clip } from './format.ts';
import { clipMarked } from './redact.ts';
import type { Hide } from './redact.ts';

/**
 * 開けるのは http と https のページだけ。file:// で手元のファイルを読んだり、data: で偽の画面を作ったりさせない
 * （MCP では、画面の文に乗せられた Claude が開く先を決めることがある）
 */
export function refusedScheme(url: string): string | undefined {
  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    return `開く先の URL が読めない: ${clip(url, 80)}`;
  }
  return /^https?:$/.test(protocol) ? undefined : `http と https のページだけを開く: ${clip(url, 80)}`;
}

/**
 * URL の示すサイト。blob: は、それを作ったサイト。data: は、どのサイトが作ったか分からないので 'null'。
 * 自分の URL を持たない枠（空、about:blank、about:srcdoc）と、サイトでない画面（chrome-error: など）は undefined（外側の枠のサイトで見る）
 */
export function siteOf(url: string): string | undefined {
  if (!URL.canParse(url)) return undefined;
  const { protocol, origin } = new URL(url);
  return /^(?:https?|blob|data):$/.test(protocol) ? origin : undefined;
}

/** 許可していないサイトなら、その理由の文（許可を指定していなければ、どのサイトでもよい） */
export function refusedOrigin(url: string, allow: string[] | undefined): string | undefined {
  if (!allow?.length) return undefined;
  const site = siteOf(url);
  if (site === undefined) return undefined;
  const origins = allow.map((o) => new URL(o).origin);
  return origins.includes(site) ? undefined : `許可していないサイトは開かない: ${site === 'null' ? 'data: の画面' : site}（許可: ${origins.join('、')}）。開いてよいなら --allow-origin に足す`;
}

/**
 * 環境変数の値を渡してよいサイト（sites）でなければ、その理由の文。sites の指定がなければ、どのサイトでもよい。
 * 画面の移動を止める許可（refusedOrigin）と違って、空の指定は「どこにも渡さない」
 */
export function refusedEnv(url: string, sites: readonly string[] | undefined): string | undefined {
  if (!sites) return undefined;
  const { origin } = new URL(url || 'about:blank');
  if (sites.some((s) => new URL(s).origin === origin)) return undefined;
  return `環境変数の値を渡すのは、対象のサイト（--base-url）と、許可したサイト（--allow-origin）の画面だけ: いまは ${origin === 'null' ? 'サイトの画面ではない' : origin}`;
}

/** 環境変数の値を渡してはいけないサイトの枠か。URL を持たない枠（srcdoc など）は、外側の枠で決まるので、違うとみなす */
export function withheldFrom(frame: Frame, sites: readonly string[] | undefined): boolean {
  return siteOf(frame.url()) !== undefined && refusedEnv(frame.url(), sites) !== undefined;
}

/** 画面と、その中の枠（frames）のどれかが、環境変数の値を渡してよいサイトでなければ、その理由の文。URL を持たない枠（srcdoc など）は、外側の枠で見る */
export function refusedEnvIn(page: Page | null, sites: readonly string[] | undefined, frames: readonly Frame[] = page?.frames() ?? []): string | undefined {
  return [page?.url() ?? '', ...frames.filter((f) => withheldFrom(f, sites)).map((f) => f.url())].map((u) => refusedEnv(u, sites)).find(Boolean);
}

/** 許可したサイトの外への画面の移動を止める。許可の指定がなければ、何もしない */
export class OriginGuard {
  /** 仕掛けの準備（最初の画面を開く前に待つ） */
  readonly ready: Promise<void>;
  /** 手順の間に止めた、許可したサイトの外への移動 */
  private blocked: string[] = [];
  private readonly allow?: string[];

  constructor(page: Page, allow: string[] | undefined) {
    this.allow = allow?.length ? allow : undefined;
    this.ready = this.allow ? this.install(page, this.allow) : Promise.resolve();
  }

  /** 許可していないサイトなら、その理由の文 */
  refuses(url: string): string | undefined {
    return refusedOrigin(url, this.allow);
  }

  /** 手順の始めに、止めた移動の記録を空にする */
  reset() {
    this.blocked = [];
  }

  /** 止めた移動の URL（なければ undefined） */
  get stopped(): string | undefined {
    return this.blocked[0];
  }

  /** 止めた移動の URL か */
  hasStopped(url: string): boolean {
    return this.blocked.includes(url);
  }

  /** 許可していないサイトに移ったことを記録する */
  note(url: string) {
    if (!this.blocked.includes(url)) this.blocked.push(url);
  }

  /** 止めた移動があった手順の、失敗の文。hide は、URL を切り詰める前に、伏せる文字を印に替える処理 */
  stoppedText(hide: Hide): string {
    return `許可していないサイトへの移動を止めた: ${clipMarked(hide(this.blocked[0]), 120)}（許可: ${this.allow!.map((o) => new URL(o).origin).join('、')}）。移ってよいなら --allow-origin に足す`;
  }

  /** 許可したサイトの外への画面の移動（新しいタブも）を止める。止めた移動は、手順の終わりに失敗にする */
  private async install(page: Page, allow: string[]) {
    const origins = new Set(allow.map((o) => new URL(o).origin));
    const outside = (url: URL) => /^https?:$/.test(url.protocol) && !origins.has(url.origin);
    await page.context().route(outside, async (route) => {
      const req = route.request();
      let top = false;
      if (req.isNavigationRequest()) {
        try {
          top = req.frame().parentFrame() === null;
        } catch {
          // 新しいタブの最初の移動は、タブのフレームができる前に届く（フレームを引けない）。画面の移動として止める
          top = true;
        }
      }
      if (!top) return route.fallback();
      this.blocked.push(req.url());
      return route.abort('blockedbyclient');
    });
    this.watch(page);
  }

  /** サーバーの側の転送（302 など）は、移動を止める仕掛けを通らずに移ってしまう。移った後に気づいて、手順の終わりに戻す（新しいタブにも付ける） */
  watch(page: Page) {
    if (!this.allow) return;
    page.on('framenavigated', (f) => {
      if (f !== page.mainFrame()) return;
      const url = f.url();
      if (this.refuses(url)) this.note(url);
    });
  }
}
