// 画面の中に、ダイアログが出ているか。
//
// ブラウザの確認（confirm）に答えたあとの「ダイアログの「OK」をクリック」が、画面の中のダイアログを指すのか、もう答えた確認を指すのかを分けるのに使う。
// 取り違えると、画面の「キャンセル」や「確定」を押してしまうので、確かなものだけをダイアログとみなす。決められなければ、答えの書き方を伝えて止まる。
// 役割（role）のない箱は、次のすべてに当たるもの。
//   - 直前の操作のあとに現れた（見た目や class の名前だけでは、画面を包む箱や、入力すると出る「保存」の帯と区別が付かない）
//   - 作りがダイアログ（kindOf）。新しい画面、横の引き出し、完了のトースト、増えた行ではない
//   - 操作の前の画面が残っている（別の画面に替わったあとは、どの箱も新しく見える）
//   - 聞かれている答えと同じ名前のボタンがある（「はい、続ける」は「はい」。「OK」を頼まれて、「確定」のボタンでは決めない）
// 役割のある箱でも、うしろを操作できるもの（Cookie の帯、チャットの窓）は、答えのボタンが、その外にだけあるなら数えない。

import type { Frame, JSHandle, Page } from 'playwright';
import { readFrames } from './frames.ts';
import { PageStuckError, answered, inPage } from './in-page.ts';
import type { InPage } from './in-page.ts';
import { FRAME_QUICK_MS } from './snapshot.ts';

/** 画面が残っているかを見るための、見出しとボタンの名前。links: どちらもない画面なので、小さい見出しとリンクで見たもの */
type Outside = { heads: string[]; controls: string[]; links?: boolean };
/** 操作の前の1つの枠。見えていた箱（plain は、確かなダイアログではないもの）と、箱の外の見出しとボタンの名前 */
type Seen = { boxes: Set<Element>; plain: Element[] } & Outside;
export type Boxes = Map<Frame, JSHandle<Seen>>;

/**
 * 役割のない箱の作り。
 * sure: 前の画面のボタンの半分が残っていれば、ダイアログ（うしろが透ける覆い。四方に隙間を空けて中央に浮いた、ダイアログの名前（class）の箱）。操作で「受付中」が「承認済み」に変わる見出しもある。帯の見出しだけが残っているなら、次の画面。
 * over: 前の画面の見出しも全部残っていれば、ダイアログ（浮いていて、ダイアログの名前が付いている。濃い覆い）。
 * on: 前の画面が見えたままのときだけ、ダイアログ（流れの中の、名前の付いた箱。中央に浮いた、名前のない箱。画面を覆う、色のない包み）。
 * veil: 中にボタンのない、うしろが透ける覆い。これと一緒に現れた浮いた箱は、over
 * 「confirm」「sheet」は、入力の次の確認の画面や表の名前でもあるので、浮いていても on。画面の端に付いた、透けない箱は、新しい画面か、引き出しか、帯
 */
const kindOf = (el: Element): 'sure' | 'over' | 'on' | 'veil' | undefined => {
  if (el.matches('button,a,input,select,textarea,label,[role=button]')) return undefined;
  const name = el.getAttribute('class') ?? '';
  const named = /(?:^|[-_\s])(?:modal|dialog(?!ue)|popup|lightbox|fancybox)|(?:Modal|Dialog|Popup|Lightbox)(?![a-z])/.test(name);
  const { position, backgroundColor, opacity } = getComputedStyle(el);
  if (position !== 'fixed' && position !== 'absolute') return named ? 'on' : undefined;
  const r = el.getBoundingClientRect();
  const [w, h] = [document.documentElement.clientWidth, innerHeight];
  const covers = r.left <= 0 && r.top <= 0 && r.right >= w && r.bottom >= h;
  const alpha = /^rgba|\//.test(backgroundColor) ? parseFloat(backgroundColor.match(/([\d.]+)\)$/)?.[1] ?? '1') : 1;
  // 覆いの色が、ほとんど透けない（0.95以上の）ものは、新しい画面。中にボタンのある箱の opacity は、ふわっと出る途中の画面のこともあるので、見ない
  if (covers && alpha > 0 && alpha < 0.95) return alpha <= 0.85 ? 'sure' : 'over';
  if (covers && alpha > 0 && alpha * parseFloat(opacity) <= 0.85 && !el.querySelector('button,a,input,[role=button]')) return 'veil';
  const apart = r.left > 0 && r.top > 0 && r.right < w && r.bottom < h && r.left < w / 2 && r.right > w / 2 && r.top < h / 2 && r.bottom > h / 2;
  if (named) return position === 'fixed' && apart ? 'sure' : 'over';
  if (/(?:^|[-_\s])(?:confirm|sheet)|(?:Confirm|Sheet)(?![a-z])/.test(name)) return 'on';
  return position === 'fixed' && (apart || (covers && alpha === 0)) ? 'on' : undefined;
};

/** 画面の中に見えている、作りがダイアログの箱 */
const boxesIn = ({ deepAll, visible }: InPage, kind: typeof kindOf): Element[] => deepAll('*', document.body).filter((el) => {
  if (!kind(el)) return false;
  const r = el.getBoundingClientRect();
  return r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight && visible(el);
});

/** 箱の外の、見出しとボタンの名前（同じ名前は1つ）。画面が残っているかを見るのに使う。一覧を描き直すと要素は新しくなるので、名前で比べる。「予約（3件）」の数は、操作で変わるので見ない */
const outsideOf = ({ deepAll, up, key }: InPage, boxes: Element[], keep: (el: Element) => boolean, links = false): Outside => {
  const inBox = (el: Element) => {
    for (let at: Element | null = el; at; at = up(at)) if (boxes.includes(at)) return true;
    return false;
  };
  const names = (selector: string) => [...new Set(deepAll(selector).filter((el) => keep(el) && !inBox(el)).map((el) => (key(el.textContent) || key(['aria-label', 'name', 'placeholder', 'value', 'type'].map((a) => el.getAttribute(a)).find(Boolean) ?? '')).replace(/\d[\d,.]*/g, '#')))];
  return links ? { heads: names('h3,h4,h5,h6'), controls: names('a[href]'), links } : { heads: names('h1,h2,[role=heading]'), controls: names('button,input,select,textarea,[role=button]') };
};

type Parts = { kindOf: typeof kindOf; boxesIn: typeof boxesIn; outsideOf: typeof outsideOf };

const seenIn = inPage((lib, _: undefined, parts: Parts): Seen => {
  const boxes = parts.boxesIn(lib, parts.kindOf);
  // 画面の全部が、固定の包みの中にあることも、見出しとボタンのない、リンクだけの画面のこともある
  const ways = [() => parts.outsideOf(lib, boxes, lib.visible), () => parts.outsideOf(lib, [], lib.visible), () => parts.outsideOf(lib, boxes, lib.visible, true), () => parts.outsideOf(lib, [], lib.visible, true)];
  let proof = ways[0]();
  for (const way of ways.slice(1)) if (!proof.heads.length && !proof.controls.length) proof = way();
  return { boxes: new Set(boxes), plain: boxes.filter((el) => parts.kindOf(el) === 'on'), ...proof };
}, { kindOf, boxesIn, outsideOf });

/** 操作のあとに現れた、ダイアログとみなせる箱 */
const freshIn = (lib: InPage, seen: Seen | undefined, parts: Parts): Element[] => {
  if (!seen) return [];
  const fresh = parts.boxesIn(lib, parts.kindOf).filter((el) => !seen.boxes.has(el));
  if (!fresh.length) return [];
  /** 前の画面のボタンの半分と、見出しの全部が残っているか（all）。part は、見出しの言葉だけが変わったもの（「受付中」が「承認済み」）で、見出しの数が減っていれば、本文が次の画面に替わっている。どちらもなかった画面では、分からない */
  const stays = (keep: (el: Element) => boolean): 'all' | 'part' | undefined => {
    const now = parts.outsideOf(lib, fresh, keep, seen.links);
    if (!(seen.heads.length + seen.controls.length) || seen.controls.filter((c) => now.controls.includes(c)).length * 2 < seen.controls.length) return undefined;
    return seen.heads.every((h) => now.heads.includes(h)) ? 'all' : seen.controls.length && now.heads.length >= seen.heads.length ? 'part' : undefined;
  };
  const veiled = fresh.some((el) => parts.kindOf(el) === 'veil');
  const kept = stays(() => true);
  // うしろを inert にするダイアログもある。押せなくなっただけで、画面は見えている
  const inSight = (el: Element) => lib.visible(el) || (el.closest('[inert]') !== null && el.checkVisibility({ visibilityProperty: true }));
  // 前に出ていた、ただの包みや箱が消えていれば、そこが次の画面に替わったのかもしれない
  const shown = kept === 'all' && stays(inSight) === 'all' && seen.plain.every((el) => el.isConnected && inSight(el));
  return fresh.filter((el) => {
    const kind = parts.kindOf(el);
    if (kind === 'sure') return kept !== undefined;
    return kind !== 'veil' && (kind === 'over' || (veiled && getComputedStyle(el).position === 'fixed') ? kept === 'all' : shown);
  });
};

const lookFor = inPage((lib, { seen, answers }: { seen: Seen | undefined; answers: string[] }, parts: Parts & { freshIn: typeof freshIn }) => {
  const { deepAll, visible, key, within } = lib;
  const words = answers.map(key);
  const namesOf = (el: Element) => {
    const img = el.querySelector('img[alt]');
    return [el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('alt'), el.getAttribute('value'), img && img.getAttribute('alt')];
  };
  /** 答えと同じ名前のボタンか。飾りの記号（「✓ OK」）と、「、」のあと（「はい、続ける」）は除いて比べる */
  const says = (el: Element) => namesOf(el).flatMap((n) => [key(n), key((n ?? '').split(/[、,]/)[0])])
    .some((n) => words.some((w) => n === w || n.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') === w)) && visible(el);
  // ボタンが div や span で作ってあることもある。中の要素に分かれているときは、外側の1つが当たればよい
  const answersIn = (root: Element) => deepAll('*', root).some(says);
  const roled = deepAll('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]').filter(visible);
  /** 答えが、役割のある箱の中にあるか。「モーダルを閉じる」や、名前のない絵だけのボタン、枠の中のことがあるので、ないと決めるのは、外に同じ名前のものがあるときだけ */
  const inside = () => roled.some((d) => deepAll('iframe', d).length > 0 || deepAll('*', d).some((el) => namesOf(el).some((n) => words.some((w) => key(n).includes(w)))));
  const outside = () => deepAll('*', document.body).some((el) => says(el) && !roled.some((d) => within(d, el) || within(el, d)));
  return {
    up: lib.openModals().length > 0 || (roled.length > 0 && (inside() || !outside())) || parts.freshIn(lib, seen, parts).some(answersIn),
    /** 枠の中に、答えのボタンがあるか（枠が、現れた箱の中にあるかは、外側の画面で見る） */
    says: window !== window.top && answersIn(document.body),
  };
}, { kindOf, boxesIn, outsideOf, freshIn });

/** 枠（iframe）が、現れた箱そのものか、その中にあるか */
const inFresh = inPage((lib, { seen, frame }: { seen: Seen | undefined; frame: Node }, parts: Parts & { freshIn: typeof freshIn }): boolean => {
  const fresh = parts.freshIn(lib, seen, parts);
  for (let at: Element | null = frame as Element; at; at = lib.up(at)) if (fresh.includes(at)) return true;
  return false;
}, { kindOf, boxesIn, outsideOf, freshIn });

/** 画面と、中の枠を読む。読めないもの（切り替わりの途中、答えない枠、許可していないサイトの枠）は入れない。画面そのものが答えなければ、PageStuckError */
async function readAll<T>(page: Page, o: { ms: number; frameMs?: number; allowOrigins?: string[] }, read: (f: Frame) => Promise<T>): Promise<Map<Frame, T>> {
  const top = await answered(read(page.mainFrame()), o.ms).catch((e): undefined => { if (e instanceof PageStuckError) throw e; });
  const { got } = await readFrames(page, { ms: o.frameMs, allowOrigins: o.allowOrigins }, (at) => read(at.frame));
  return new Map([...(top === undefined ? [] : [[page.mainFrame(), top] as const]), ...got.map(({ at, value }) => [at.frame, value] as const)]);
}

/** 操作の前の画面を、枠ごとに覚える。前に覚えたもの（old）は捨てる */
export async function boxesBefore(page: Page, old: Boxes | undefined, ms: number, allowOrigins?: string[]): Promise<Boxes> {
  for (const handle of old?.values() ?? []) void handle.dispose().catch(() => undefined);
  return readAll(page, { ms, frameMs: FRAME_QUICK_MS, allowOrigins }, (f) => f.evaluateHandle(seenIn, undefined) as Promise<JSHandle<Seen>>);
}

/** 操作のあとに、答え（answers）を聞いているダイアログが、画面の中に出ているか。seen は、操作の前の画面 */
export async function dialogUp(page: Page, seen: Boxes | undefined, answers: string[], ms: number, allowOrigins?: string[]): Promise<boolean> {
  // 画面を読み込み直したあとは、前の画面の要素を渡せない。役割のあるものだけを見る
  const look = (f: Frame) => f.evaluate(lookFor, { seen: seen?.get(f), answers }).catch(() => f.evaluate(lookFor, { seen: undefined, answers }));
  const looks = [...await readAll(page, { ms, allowOrigins }, look)];
  if (looks.some(([, { up }]) => up)) return true;
  for (const [f, { says }] of looks) {
    for (let at = f, outer = says ? f.parentFrame() : null; outer; at = outer, outer = at.parentFrame()) {
      const parent = outer;
      const framed = at.frameElement().then((frame) => parent.evaluate(inFresh, { seen: seen?.get(parent), frame }));
      if (await answered(framed, ms).catch(() => false)) return true;
    }
  }
  return false;
}
