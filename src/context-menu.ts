// 右クリックで出たメニュー
//
// メニューの項目は、役割（menuitem）もカーソルの形もない、ただの文字のことがある（elFinder など）。ふだんの読み方では拾えないので、
// 右クリックの前に見えていた要素を覚えておき、あとから浮いて現れたものをメニューとみなして、印（data-jev-menu）を付ける。
// 印の付いたメニューの中の項目は、画面を読むとき（snapshot.ts）に、文字で拾う。

import type { Locator } from 'playwright';
import { answered, inPage, onElement } from './in-page.ts';
import { pause } from './pause.ts';

/** メニューの項目の、画面の中での場所の名前（画面の説明の見出しにもなる） */
export const MENU_REGION = '開いたメニュー';

/** メニューが出るのを待つ長さ。行の色が先に変わり、メニューは少し遅れて出る画面がある */
const MENU_WAIT_MS = 600;

// ブラウザ内で実行する関数。外部の変数を参照しないこと（共通の部品は lib から使う）。
/** いま見えている要素。前の右クリックで出たメニューは、同じ要素がもう一度使われるので、入れない */
const shownNow = onElement((_: Element, { deepAll, visible, closest }, __: undefined) => new Set(deepAll('*').filter((el) => !closest(el, '[data-jev-menu]') && visible(el))));

/** 右クリックのあとで現れた、浮いている要素に印を付けて、その数を返す */
const markMenus = inPage(({ deepAll, visible, up, textOf }, seen: Set<Element>) => {
  deepAll('[data-jev-menu]').forEach((el) => el.removeAttribute('data-jev-menu'));
  const floats = new Set(deepAll('*').filter((el) => !seen.has(el) && visible(el) && ['absolute', 'fixed'].includes(getComputedStyle(el).position) && textOf(el)));
  let n = 0;
  for (const el of floats) {
    let above = up(el);
    while (above && !floats.has(above)) above = up(above);
    if (above) continue;
    el.setAttribute('data-jev-menu', '1');
    n++;
  }
  return n;
});

/** 右クリックの前に呼ぶ。返した関数を、右クリックのあとに呼ぶと、出たメニューに印を付けて、メニューが出たかを返す */
export async function watchMenu(target: Locator, ms: number): Promise<() => Promise<boolean>> {
  const seen = await answered(target.evaluateHandle(shownNow, undefined, { timeout: 1000 }), ms).catch(() => undefined);
  return async () => {
    if (!seen) return false;
    try {
      for (const end = performance.now() + MENU_WAIT_MS; ; await pause(50)) {
        if (await answered(seen.evaluate(markMenus as (s: Set<Element>) => number), ms)) return true;
        if (performance.now() >= end) return false;
      }
    } catch {
      // 右クリックで画面が移った
      return false;
    } finally {
      await answered(seen.dispose(), 1000).catch(() => {});
    }
  };
}
