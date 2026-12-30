// 見た目の崩れを見つける（モデルは使わない）。手順の注意として知らせる。
//
// - 表示されない画像: 読み込みが終わったのに中身のない画像（リンク切れ・形式の誤り）。読み込み中のもの（loading=lazy など）は数えない
// - 横へのはみ出し: ページの幅が画面の幅より広い（スマホの幅で、表や帯が画面からはみ出す）。
//   横に送れる枠（overflow-x: auto）の中の広い表は、ページは広がらないので数えない

import type { Page } from 'playwright';
import { answered } from './in-page.ts';
import { hideCut } from './redact.ts';
import type { Hide } from './redact.ts';

/** 1つの画面で知らせる画像の数（それより多ければ、数だけ添える） */
const IMAGES_SHOWN = 3;
/** はみ出しとみなす幅（px）。端数の丸めで1px広がることがある */
const OVERFLOW_SLACK = 2;

/** 知らせの文。quoted は、画面の文字（limit 字に切って、「」に入れて head の後に出す） */
type Issue = { head: string; quoted?: string; limit?: number; tail?: string };

function inPage(arg: { images: number; slack: number }): Issue[] {
  const out: Issue[] = [];
  const LONGEST = 1000;
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  };
  const broken = [...document.images].filter((img) => img.complete && img.naturalWidth === 0 && (img.currentSrc || img.src) && shown(img));
  for (const img of broken.slice(0, arg.images)) {
    let where = img.currentSrc || img.src;
    try {
      const u = new URL(where);
      where = u.origin === location.origin ? u.pathname : `${u.host}${u.pathname}`;
    } catch {
      // URL として読めなければ、そのまま出す
    }
    const alt = (img.alt || img.title || '').trim();
    out.push(alt ? { head: '画像が表示されていない: ', quoted: alt.slice(0, LONGEST), limit: 30, tail: `（${where}）` } : { head: `画像が表示されていない: ${where}` });
  }
  if (broken.length > arg.images) out.push({ head: `画像が表示されていない: ほかに${broken.length - arg.images}個` });

  const root = document.scrollingElement ?? document.documentElement;
  const view = window.innerWidth;
  const hidden = (el: Element | null) => Boolean(el) && /hidden|clip/.test(getComputedStyle(el!).overflowX);
  if (root.scrollWidth > view + arg.slack && !hidden(document.documentElement) && !hidden(document.body)) {
    // はみ出している要素のうち、親ははみ出していない、いちばん外側のもの
    const over = (el: Element) => el.getBoundingClientRect().right > view + arg.slack;
    const outer = [...document.body.querySelectorAll('*')].filter((el) => over(el) && shown(el) && (!el.parentElement || el.parentElement === document.body || !over(el.parentElement)));
    const widest = outer.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0];
    const issue: Issue = { head: `横にはみ出している（ページの幅 ${root.scrollWidth}px、画面の幅 ${view}px）` };
    if (widest) {
      const cls = [...widest.classList].slice(0, 2).map((c) => `.${c}`).join('');
      issue.head += `: ${widest.tagName.toLowerCase()}${widest.id ? `#${widest.id}` : ''}${cls}`;
      issue.quoted = (widest.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, LONGEST);
      issue.limit = 20;
    }
    out.push(issue);
  }
  return out;
}

/** いまの画面の見た目の崩れ。読めなければ（画面の切り替わりの途中など）、なしとする。hide は、切り詰める前に、伏せる文字を印に替える処理 */
export async function visualIssues(page: Page, hide: Hide = (s) => s): Promise<string[]> {
  const issues = await answered(page.evaluate(inPage, { images: IMAGES_SHOWN, slack: OVERFLOW_SLACK })).catch((): Issue[] => []);
  return issues.map(({ head, quoted, limit = 0, tail = '' }) => hide(head) + (quoted ? `「${hideCut(quoted.slice(0, limit), quoted, hide)}」` : '') + hide(tail));
}
