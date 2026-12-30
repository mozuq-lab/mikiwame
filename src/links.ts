// 画面のリンクを、開いてよいものと、開くだけで何かが変わりそうなものに分ける（巡回と、look のまとめ読みで共通）
//
// 同じ行き先を、「削除」と書いたリンクと、アイコンだけのリンクが指していることがある。1つずつ見ると、
// 消す名前のないほうから開いて消してしまうので、行き先ごとに、名前とアイコンの手がかりを全部集めてから決める。

import type { Page } from 'playwright';
import { inPage, readPage } from './in-page.ts';
import { isRiskyLink } from './risky-link.ts';

/** 行き先（# から後ろは除く）ごとの、リンクの名前・見えている文字・アイコンの手がかり */
export type PageLinks = Map<string, string[]>;

/**
 * 聞き返す文のうち、離れると書きかけのものが消える、という知らせ（行き先の操作ではない）。書きかけのものが、消えるものとして書いてある所だけ
 * （「作成した見積もりを破棄します」「変更申請を破棄しますか？」「編集内容を破棄して、この記事を削除しますか？」は、消す操作）
 */
const LEAVES = /(?:(?<![\p{Script=Han}\p{Script=Katakana}ー])(?:(?:入力|編集|変更)(?:(?:した|された)?内容|中の(?:内容|データ|文章|情報))|作成中の(?:内容|データ|文章)|変更)|(?:書きかけ|未保存)の[^はをが、。！？!?\n]{1,10})(?:[はが][^、。！？!?\n]{0,8}(?:破棄|削除|消去)され|を[^、。！？!?\n]{0,8}破棄)/gu;

/** # から後ろを除いた URL。同じ画面の中の位置の違いは、同じ行き先とみなす */
export function withoutHash(u: string): string {
  const url = new URL(u);
  url.hash = '';
  return url.toString();
}

/** 画面の全部のリンク（閉じたメニューの中のものも）を、行き先ごとにまとめる */
export async function readLinks(page: Page, ms?: number): Promise<PageLinks> {
  const found = await readPage(page, inPage((lib) => lib.deepAll('a[href],area[href]').map((a) => {
    // 開く（GET）のではなく、ほかの方法で送るリンク（Rails の data-method="delete" など）
    // 押しても開かず、JavaScript が別に送るものも（Laravel の onclick="event.preventDefault(); …submit()"、Alpine・Livewire の click.prevent、htmx の hx-delete）。
    // 聞き返して「はい」なら、その行き先に移るもの（location = this.href）は、開くリンク
    const code = (k: string) => a.getAttribute(k) ?? '';
    const moves = /location|href/i;
    const sends = ['data-method', 'data-turbo-method'].some((k) => /^(?:post|put|patch|delete)$/i.test(code(k)))
      || (/^\s*(?:window\.)?e(?:vent)?\.preventDefault\(\)/.test(code('onclick')) && /submit\(/.test(code('onclick')) && !moves.test(code('onclick')))
      || a.getAttributeNames().some((k) => /^(?:data-)?hx-(?:post|put|patch|delete)$/.test(k) || (/^(?:@|x-on:|wire:)click(?:\.[\w-]+)*\.prevent(?:\.|$)/.test(k) && !moves.test(code(k))));
    const href = (a as HTMLAnchorElement).href;
    const names = [a, ...a.querySelectorAll('[aria-label],[title],[alt]')].flatMap((n) => ['aria-label', 'title', 'alt'].map((k) => n.getAttribute(k) ?? ''));
    // 押したときに聞き返す文（onclick="return confirm('削除しますか？')"、Rails の data-confirm）も、名前と同じに見る
    const asks = [a.getAttribute('onclick')?.match(/confirm\(\s*(['"`])(.*?)\1/)?.[2], a.getAttribute('data-confirm'), a.getAttribute('data-turbo-confirm')].filter(Boolean).join('\n');
    const labels = [...names, a.textContent ?? '', lib.byIds(a, a.getAttribute('aria-labelledby') ?? '')].map(lib.norm).filter(Boolean);
    // 名前のある、絵の付いたリンク（「ゴミ箱の使い方」）は、名前で見る。「×」や「アイコン」だけなら、絵とクラス名でも見る
    if (labels.some((l) => l.length > 3 && !/^(?:icon|image|アイコン)$/i.test(l))) return { href, sends, asks, labels };
    // 飾りのクラス名（remove-underline、remove-margin）は、消すリンクの印ではない
    const deletes = [a.id, ...a.classList].some((w) => /(?:^|[-_])(?:delete|remove|trash|destroy)(?![a-z]|-(?:underline|decoration|border|outline|margin|padding|gap|space|shadow|bg|background|style)s?(?![a-z]))/i.test(w.replace(/([a-z])(?=[A-Z])/g, '$1-')));
    return { href, sends, asks, labels: [...labels, ...lib.iconWords(a), ...(deletes ? ['delete-icon'] : [])] };
  })), undefined, ms);
  const links: PageLinks = new Map();
  // 「#」や、いまの画面を指すリンク（JavaScript で動く「削除」など）の名前は、行き先の画面の名前ではない
  const here = withoutHash(page.url());
  // 送るリンクの名前（「削除」）は、同じ URL を開いたときの名前ではない。開くリンクがほかにないときだけ見る
  const opens = new Set<string>();
  for (const { href, sends, asks, labels } of [...found].sort((a, b) => Number(a.sends) - Number(b.sends))) {
    if (!URL.canParse(href)) continue;
    const to = withoutHash(href);
    if (to === here || (sends && opens.has(to))) continue;
    if (!sends) opens.add(to);
    links.set(to, [...(links.get(to) ?? []), ...labels, asks.replace(LEAVES, '')]);
  }
  return links;
}

/** 開くだけで何かが変わりそうな行き先か。links に同じ行き先のリンクがあれば、その名前も見る */
export function risky(url: string, links: PageLinks, more: readonly string[] = []): boolean {
  const to = withoutHash(url);
  return isRiskyLink(to, [...(links.get(to) ?? []), ...more]);
}
