// 要素を特定できずに止まったときの助言: 手順の「」の表記の要素が、閉じた欄（メニュー・タブ・折りたたみ）の中にあるか。
//
// 閉じた欄の中の要素は候補に出ないので、モデルは別の要素を低い確率で選ぶか「該当なし」と答える。
// 止まった文が「手順の書き方を画面の表記に近づけて」だけだと、本当の原因（先に欄を開く必要がある）が分からない。
// モデルが名前の違う要素（欄の見出しなど）を高い確率で選んだときも、押すと別の要素を押したまま通ってしまうので、これで止める（agent.ts）。

import type { Page } from 'playwright';
import { answered, evaluateIf, inPage } from './in-page.ts';
import type { InPage } from './in-page.ts';
import { normalizeShown } from './prune.ts';
import { clipMarked } from './redact.ts';
import type { Hide } from './redact.ts';
import type { Candidate } from './snapshot.ts';

/** 閉じた欄の中で見つけた要素: 同じ欄のほかの項目の名前と、見つけた要素の行き先（候補の dest と同じ、URL の全体） */
type Found = { items: string[]; dests: string[] };

/** 知らせに挙げる項目の名前は、この文字数で切る */
const MAX_ITEM = 30;

// ブラウザ内で実行する関数。外部の変数を参照しないこと（共通の部品は lib から使う）。
function findHiddenInPage(lib: InPage, { label }: { label: string }): Found | undefined {
  const { key, norm, deepAll, up, rendered, shut, destOf } = lib;
  const want = key(label);
  if (!want) return undefined;
  const ITEMS = 'a[href],button,summary,input[type=button],input[type=submit],[role=button],[role=link],[role=tab],[role=menuitem],[role=option]';
  const nameOf = (el: Element) => norm(el.getAttribute('aria-label') || el.textContent || (el as HTMLInputElement).value);
  const same = deepAll(ITEMS).filter((el) => key(nameOf(el)) === want);
  if (!same.length || same.some(rendered)) return undefined;
  // 閉じた欄: 隠れている祖先と、閉じている（大きさのない）祖先をたどった、いちばん外側
  const el = same[0];
  let box: Element = el;
  for (let e = up(el); e && e !== document.body && (!rendered(e) || shut(e)); e = up(e)) box = e;
  const items: string[] = [];
  for (const other of deepAll(ITEMS, box)) {
    const n = nameOf(other);
    if (n && key(n) !== want && !items.includes(n)) items.push(n);
    if (items.length >= 3) break;
  }
  return { items, dests: same.map(destOf).filter((h): h is string => Boolean(h)) };
}

const findInPage = inPage(findHiddenInPage);

/** 閉じた欄の中にあることを知らせる文 */
function hiddenHintText(label: string, items: string[], hide: Hide): string {
  const same = items.length ? `（同じ欄に${items.map((n) => `「${clipMarked(hide(n), MAX_ITEM)}」`).join('')}）` : '';
  return `「${label}」は画面の中にあるが、閉じた欄（メニュー・タブ・折りたたみなど）の中にあって見えていない${same}。先にその欄を開く手順を入れる`;
}

/**
 * label の名前の要素が、閉じた欄の中にだけあれば、そう知らせる文。次のときは undefined:
 * 画面の候補に同じ名前（を含む名前）の要素がある（見えている要素の問題なので、閉じた欄のことは言わない）、
 * 選んだ要素（picked）と、閉じた欄の中の要素の行き先が同じ（同じリンクの別の置き場所）、調べられなかった。
 * hide は、項目の名前を切り詰める前に、伏せる文字を印に替える処理。may は、label を渡してよい画面か（evaluateIf と同じ）
 */
export async function hiddenLabelHint(page: Page, label: string | undefined, candidates: Candidate[], picked?: Candidate, hide: Hide = (s) => s, may?: () => boolean): Promise<string | undefined> {
  const want = label ? normalizeShown(label) : '';
  if (!label || !want || candidates.some((c) => normalizeShown(c.name).includes(want))) return undefined;
  try {
    const found = await answered(evaluateIf(page, findInPage, { label }, may));
    if (!found || (picked?.dest && found.dests.includes(picked.dest))) return undefined;
    return hiddenHintText(label, found.items, hide);
  } catch {
    return undefined;
  }
}
