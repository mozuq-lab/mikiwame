// 見せるモード（--show）
//
// 操作する要素を枠で囲み、手順の文と、要素をどう特定したか（モデルか、キャッシュか、確率はいくつか）を
// 画面に出してから操作する。デモや、シナリオを書いている途中の確認に使う。
//
// 表示は操作の前に消す。要素の抜き出しや画面の要約に、表示の文字が混ざらないようにするため。
// サイトの CSP に止められないよう、スタイルは adoptedStyleSheets で当てる。

import type { Locator, Page } from 'playwright';

export type ShowOptions = {
  /** 表示してから操作するまでの時間（ミリ秒） */
  ms: number;
  /** シナリオ名 */
  title?: string;
  /** シナリオの手順の数 */
  total?: number;
};

export type Tone = 'model' | 'label' | 'cache' | 'heal' | 'rule' | 'pass' | 'fail' | 'popup';

export type Caption = {
  /** 手順の番号（0始まり）。シナリオの開始・終了の表示では省く */
  index?: number;
  text: string;
  tone: Tone;
  /** 色付きの札に出す短い言葉（「モデル」「キャッシュ」など） */
  label: string;
  detail: string;
  /** 枠の上に出す短い言葉（「クリック」「97%」など） */
  badge?: string;
};

const COLORS: Record<Tone, string> = {
  model: '#00a862',
  label: '#0f766e',
  cache: '#2f6fde',
  heal: '#d98a00',
  rule: '#6b7280',
  pass: '#00a862',
  fail: '#e5484d',
  popup: '#8b5cf6',
};

const HOST = 'jev-show-overlay';

const CSS = `
.panel{position:fixed;left:50%;transform:translateX(-50%);width:min(940px,calc(100% - 48px));background:rgba(11,11,16,.93);color:#fff;
  border-radius:12px;padding:14px 20px 16px;font:15px/1.6 "Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif;
  box-shadow:0 10px 30px rgba(0,0,0,.35)}
.panel.bottom{bottom:24px}.panel.top{top:24px}
.head{color:#b8c2bd;font-size:13px}
.step{font-size:21px;font-weight:700;line-height:1.4;margin:2px 0 6px}
.chip{display:inline-block;color:#fff;font-size:13px;font-weight:700;border-radius:4px;padding:1px 8px;margin-right:8px;vertical-align:1px}
.box{position:fixed;border:3px solid;border-radius:6px;box-shadow:0 0 0 100vmax rgba(0,0,0,.22)}
.badge{position:absolute;left:-3px;bottom:100%;margin-bottom:4px;color:#fff;font:700 13px/1.5 "Hiragino Sans",sans-serif;border-radius:4px;padding:1px 8px;white-space:nowrap}
.badge.below{bottom:auto;top:100%;margin:4px 0 0}
`;

/** 表示を出し、opts.ms だけ待ってから消す */
export async function showCaption(page: Page, c: Caption, opts: ShowOptions, target?: Locator): Promise<void> {
  let rect: { x: number; y: number; w: number; h: number } | undefined;
  if (target) {
    await target.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
    rect = await target
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      }, undefined, { timeout: 1000 })
      .catch(() => undefined);
  }
  const head = [opts.title, c.index !== undefined && opts.total ? `手順 ${c.index + 1}/${opts.total}` : ''].filter(Boolean).join('　');
  await page
    .evaluate(({ host, css, head, c, color, rect }) => {
      document.querySelector(host)?.remove();
      const el = document.createElement(host);
      el.setAttribute('aria-hidden', 'true');
      el.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
      const root = el.attachShadow({ mode: 'closed' });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      root.adoptedStyleSheets = [sheet];
      const make = (tag: string, cls: string, text?: string) => {
        const e = document.createElement(tag);
        e.className = cls;
        if (text !== undefined) e.textContent = text;
        return e;
      };
      if (rect && rect.w > 0 && rect.h > 0) {
        const box = make('div', 'box');
        Object.assign(box.style, { left: `${rect.x - 5}px`, top: `${rect.y - 5}px`, width: `${rect.w + 10}px`, height: `${rect.h + 10}px`, borderColor: color });
        if (c.badge) {
          const b = make('div', rect.y < 40 ? 'badge below' : 'badge', c.badge);
          b.style.background = color;
          box.append(b);
        }
        root.append(box);
      }
      // 枠が画面の下半分にあるときは、説明を上に出して枠を隠さない
      const low = rect ? rect.y + rect.h / 2 > innerHeight * 0.55 : false;
      const panel = make('div', `panel ${low ? 'top' : 'bottom'}`);
      if (head) panel.append(make('div', 'head', head));
      panel.append(make('div', 'step', c.text));
      const line = make('div', 'detail');
      const chip = make('span', 'chip', c.label);
      chip.style.background = color;
      line.append(chip, document.createTextNode(c.detail));
      panel.append(line);
      root.append(panel);
      document.documentElement.append(el);
    }, { host: HOST, css: CSS, head, c, color: COLORS[c.tone], rect })
    .catch(() => {});
  await page.waitForTimeout(c.tone === 'fail' ? opts.ms * 2 : opts.ms);
  await clearCaption(page);
}

export async function clearCaption(page: Page): Promise<void> {
  await page.evaluate((host) => document.querySelector(host)?.remove(), HOST).catch(() => {});
}
