// ドラッグ＆ドロップ
//
// 動かすものと落とす先は、ほかの手順と同じように選ぶ（agent.ts の runDrag）。ここでは、落とす場所を決めて、マウスを動かす。
// 手順には、列の見出し（かんばんの「完了」）を書くのがふつうだが、見出しの上では受け付けず、その下の一覧だけが受け付ける画面が多い。
// 動かすものが入っている列と、落とす先の列は同じ作りなので、動かすものの入れ物に当たる所を、落とす先の列の中から探す。

import type { Locator, Page } from 'playwright';
import { onElement } from './in-page.ts';
import { StepError } from './record.ts';

/** 要素の左上からの距離（要素の外のこともある） */
type Spot = { x: number; y: number };
/** ドラッグの位置。from は、つかむ所（動かすものからの距離）、at は、落とす所（落とす先からの距離）。なければ、要素の真ん中 */
export type DragSpots = { from?: Spot; at?: Spot };

// ブラウザ内で実行する関数。外部の変数を参照しないこと
const placeToDrop = onElement((drop: Element, lib, _: undefined): { same?: true; at?: { x: number; y: number } } => {
  const { up, within, deepAll, kidsOf, visible } = lib;
  const source = deepAll('[data-jev-target="1"]')[0];
  if (!source || source === drop) return { same: true };
  // 文字が選択されたままだと、カードではなく、選択された文字をつかんでしまう（前のドラッグが効かなかったときに残る）
  if (!(source as HTMLElement).isContentEditable && !getSelection()?.isCollapsed) getSelection()?.removeAllRanges();
  if (within(source, drop) || within(drop, source)) return {};
  const alike = (a: Element, b: Element) => a.localName === b.localName && (a.classList[0] ?? '') === (b.classList[0] ?? '');
  // 両方が入っている、いちばん内側の入れ物と、そのすぐ下の、動かすものの列（from）と落とす先の列（to）
  let board = up(source);
  while (board && !within(board, drop)) board = up(board);
  if (!board) return {};
  const below = (el: Element) => {
    let n = el;
    while (up(n) && up(n) !== board) n = up(n)!;
    return n;
  };
  const [from, to] = [below(source), below(drop)];
  if (!alike(from, to)) return {};
  const path: Element[] = [];
  for (let n: Element = source; n !== from; n = up(n)!) path.unshift(n);
  // 動かすもの（カード）。その印がなければ、同じ作りのものと並んでいるものを、カードとみなす
  const grabs = (el: Element) => el.getAttribute('draggable') === 'true' || /^(grab|move)$/.test(getComputedStyle(el).cursor);
  const twin = (el: Element) => Array.from(el.parentElement?.children ?? []).some((x) => x !== el && alike(x, el));
  const card = [from, ...path].find(grabs) ?? path.find(twin) ?? source;
  if (card === from) return {};
  // 落とす先がカードなら、その上に落とす
  if (deepAll(card.localName, to).some((x) => alike(x, card) && grabs(x) === grabs(card) && within(x, drop))) return {};
  /** 空いている所（最後の中身の下。なければ真ん中）。落とす先の要素から遠すぎれば、上の端の近く */
  const free = (box: Element) => {
    const [r, d] = [box.getBoundingClientRect(), drop.getBoundingClientRect()];
    const kids = kidsOf(box).filter((n): n is Element => n.nodeType === 1 && visible(n as Element));
    const end = Math.max(r.top, ...kids.map((k) => k.getBoundingClientRect().bottom));
    let y = r.bottom - end >= 8 ? end + Math.min((r.bottom - end) / 2, 20) : (r.top + r.bottom) / 2;
    if (Math.abs(y - d.top) > innerHeight * 0.4) y = r.top + Math.min(r.height / 2, 20);
    return { at: { x: Math.round((r.left + r.right) / 2 - d.left), y: Math.round(y - d.top) } };
  };
  const beneath = (x: Element, head: Element) => {
    const [r, h] = [x.getBoundingClientRect(), head.getBoundingClientRect()];
    return r.top >= h.bottom - 1 && r.left < h.right && r.right > h.left;
  };
  let area = to;
  for (const level of path.slice(0, path.indexOf(card))) {
    const twins = deepAll(level.localName, area).filter((x) => alike(x, level));
    const holds = twins.find((x) => within(x, drop));
    const list = twins.find((x) => !within(x, drop) && x.getBoundingClientRect().height >= 8);
    // クラスのない要素だけの画面では、見出しも一覧と同じ作りに見える。真下に同じ作りのものがあれば、見出し（横に並ぶカレンダーの日とは違う）
    if (holds && !(list && holds === drop && beneath(list, drop))) {
      area = holds;
      continue;
    }
    return free(list ?? area);
  }
  // 一覧の中にある、カードではないもの（すきまの目印など）なら、その上に落とす。列のすぐ下にあるなら、見出し
  return area === to || path.indexOf(card) === 0 ? free(area) : {};
});

// 動かすものが、つまみ（⠿ の絵など）でしかつかめない作りなら、同じカードのつまみの位置。ブラウザ内で実行する関数
const gripOf = onElement((source: Element, lib, _: undefined): { x: number; y: number } | undefined => {
  const { up, within, deepAll, visible } = lib;
  const drop = deepAll('[data-jev-drop="1"]')[0];
  const grabs = (el: Element) => el.getAttribute('draggable') === 'true' || /^(-webkit-)?grab$|^move$/.test(getComputedStyle(el).cursor);
  for (let n: Element | null = source; n; n = up(n)) if (grabs(n)) return undefined;
  const s = source.getBoundingClientRect();
  for (let box: Element | null = source; box && box !== document.body && !(drop && within(box, drop)); box = up(box)) {
    const grips = deepAll('*', box).filter((x) => grabs(x) && !(up(x) && grabs(up(x)!)) && visible(x));
    if (!grips.length) continue;
    const g = grips[0].getBoundingClientRect();
    // 見出しを書いたのに、その下のカードをつかむことがないように、同じ行か、同じ項目の中のものだけ
    const beside = g.top < s.bottom && g.bottom > s.top;
    if (grips.length > 1 || !(beside || box.matches('li,tr,[role=row],[role=listitem]'))) return undefined;
    return { x: Math.round((g.left + g.right) / 2 - s.left), y: Math.round((g.top + g.bottom) / 2 - s.top) };
  }
  return undefined;
});

/**
 * つかんで、運んで、離す（書き出したテストにも、このまま載せる。外の変数は使わない）。
 * Playwright の dragTo は、押したすぐあとに落とす先までスクロールするので、離れた所へのドラッグでは、ブラウザがドラッグを始めない。
 * 先に少し動かして、つかんだことを画面に伝えてから、スクロールする
 */
export async function carry(page: Page, source: Locator, drop: Locator, spots: { from?: { x: number; y: number }; at?: { x: number; y: number } } = {}, opts: { timeout?: number; signal?: AbortSignal } = {}): Promise<void> {
  await source.hover(opts);
  const box = await source.boundingBox(opts);
  if (!box) throw new Error('動かすものが、画面から消えた');
  const start = { x: box.x + (spots.from?.x ?? box.width / 2), y: box.y + (spots.from?.y ?? box.height / 2) };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  try {
    // 少しの間押したままでないと、つかんだとみなさない画面がある（dnd-kit や SortableJS の delay。100〜250ミリ秒が多い）
    await page.waitForTimeout(300);
    await page.mouse.move(start.x + 12, start.y + 12, { steps: 4 });
    await drop.evaluate((el) => {
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    }, undefined, opts);
    const to = await drop.boundingBox(opts);
    if (!to) throw new Error('落とす先が、画面から消えた');
    const end = { x: to.x + (spots.at?.x ?? to.width / 2), y: to.y + (spots.at?.y ?? to.height / 2) };
    await page.mouse.move(end.x, end.y, { steps: 10 });
    // 着いてから、落とす場所を描き直す画面がある
    await page.waitForTimeout(50);
    await page.mouse.move(end.x + 1, end.y + 1);
  } catch (e) {
    // 途中で止まったら、元の所に戻して離す（つかんだままだと、次のマウスの動きがドラッグになる）
    await page.mouse.move(start.x, start.y).catch(() => {});
    await page.mouse.up().catch(() => {});
    throw e;
  }
  await page.mouse.up();
}

/** source を drop に落とす。つかんだ位置と落とした位置を返す */
export async function dragOnto(page: Page, source: Locator, drop: Locator, t: { timeout: number; signal?: AbortSignal }): Promise<DragSpots> {
  // 落とす先に何か重なっていないかは、つかむ前に確かめる（つかんだあとは、写しがカーソルについてきて、落とす先に重なる）
  await drop.hover({ ...t, trial: true });
  const { same, at } = await drop.evaluate(placeToDrop, undefined, { timeout: t.timeout });
  if (same) throw new StepError('動かすものと落とす先が、同じ要素になった（どちらも、画面の表記どおりに書く）', 'no-element');
  // マウスを載せると出てくるつまみもあるので、載せてから探す
  await source.hover(t);
  const from = await source.evaluate(gripOf, undefined, { timeout: t.timeout });
  const spots = { ...(from ? { from } : {}), ...(at ? { at } : {}) };
  await carry(page, source, drop, spots, t);
  return spots;
}
