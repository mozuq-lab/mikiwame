// 「「氏名」が空欄である」の確かめ
//
// 欄の値がないことを規則で決めるのは、その名前の入力欄が1つだけあり、値がその欄の中に入る、ふつうの作りのときだけ。
// 作り込んだ選択欄（react-select・Ant Design・Vuetify など）や札の並ぶ欄は、選んだ値を欄の外に書き、欄の値はいつも空なので、
// ここでは決めずに、モデルに判定させる。

import { FILL_ROLES, quotedLabel } from './ground.ts';
import { onElement } from './in-page.ts';
import { normalizeShown } from './prune.ts';
import { clipMarked } from './redact.ts';
import type { Hide } from './redact.ts';
import type { Candidate } from './snapshot.ts';
import type { Step } from './steps.ts';
import { withoutMarks } from './wording.ts';

/** 手順の「」と名前がちょうど同じ（必須・任意の印は数えない）入力欄が、1つだけあれば、それ */
export function onlyEntry(step: Step, candidates: Candidate[]): Candidate | undefined {
  const label = quotedLabel(step);
  if (label === undefined) return undefined;
  const want = normalizeShown(label);
  const hits = candidates.filter((c) => !c.blocked && FILL_ROLES.includes(c.role) && [normalizeShown(c.name), normalizeShown(withoutMarks(c.name))].includes(want));
  return hits.length === 1 ? hits[0] : undefined;
}

/** 欄の値 */
export type Entry = { value: string; secret: boolean; /** 日付や数として読めない文字が入っている（値としては取り出せない） */ unread: boolean };

/** 欄の値を読む。値がないのに、選んだ値を外に書く作りかもしれなければ undefined。label は、欄の名前 */
export const readEntry = onElement((el, lib, label: string): Entry | undefined => {
  // 選択欄は、いま見えている選択肢の文字（「選択してください」は、空欄ではない）
  if (el instanceof HTMLSelectElement) return { value: Array.from(el.selectedOptions, (o) => o.label).join('・').trim(), secret: false, unread: false };
  if (!(el instanceof HTMLTextAreaElement) && !(el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'range', 'color', 'file', 'hidden'].includes(el.type))) return undefined;
  const got: Entry = { value: el.value, secret: el.type === 'password', unread: el.validity.badInput };
  if (got.value || got.unread) return got;
  const PART = '[role]:not([role=textbox],[role=searchbox]),[readonly],[aria-haspopup],[aria-autocomplete],[aria-expanded]';
  if (el.matches(PART) || (lib.up(el) && lib.closest(lib.up(el)!, '[role=combobox],[role=spinbutton],[aria-haspopup]'))) return undefined;
  // 欄のまわりの、選んだ値かもしれない文字（札など）を探す。欄の名前、必須・任意の印、記号、欄に結び付けた説明、うしろのボタン（「検索」）は違う
  const bare = (s: string | null) => lib.key(s).replace(/必須|任意|required|optional|[^\p{L}\p{N}]/gu, '');
  const notes = `${el.getAttribute('aria-describedby') ?? ''} ${el.getAttribute('aria-errormessage') ?? ''}`.split(/\s+/).filter(Boolean);
  const told = (n: Node): boolean => {
    if (n.nodeType === 3) return !['', bare(label)].includes(bare(n.textContent));
    if (n.nodeType !== 1 || n === el) return false;
    const e = n as Element;
    if (e.matches('label,script,style,template,noscript') || notes.includes(e.id) || (getComputedStyle(e).display !== 'contents' && !e.checkVisibility({ checkVisibilityCSS: true }))) return false;
    if (e.matches('button,[role=button],a[href]') && el.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) return false;
    return bare(e.getAttribute('alt')) !== '' || lib.kidsOf(e).some(told);
  };
  // 欄の部品のまとまり: ほかの欄・欄の名前・見出しや段落の入っていない、いちばん外の箱
  const ENTRY = 'input:not([type=hidden]),textarea,select';
  const EDGE = 'label,p,h1,h2,h3,h4,h5,h6,form,fieldset,table,hr';
  let part: Element = el;
  for (let box = lib.up(el); box && !box.matches(`${EDGE},tr,td,th,section,main,dialog,[role=dialog],body`); box = lib.up(box)) {
    if (lib.deepAll(ENTRY, box).some((x) => x !== el) || lib.deepAll(EDGE, box).length) break;
    part = box;
  }
  if (told(part)) return undefined;
  // まとまりの前に並ぶ札。名前・ほかの欄・見出しなどに当たるまで（うしろに並ぶのは、「20文字まで」のような説明が多い）
  for (let n = part.previousSibling; n; n = n.previousSibling) {
    if (n.nodeType === 1 && ((n as Element).matches(`${ENTRY},${EDGE},br`) || lib.deepAll(`${ENTRY},${EDGE}`, n as Element).length)) break;
    if (told(n)) return undefined;
  }
  return got;
});

/** 空欄ではない欄の、いまの様子 */
export function entryNow(e: Entry, hide: Hide): string {
  if (e.unread) return '読めない文字が入っている';
  if (e.secret) return '値が入っている';
  return e.value.trim() ? `いまの値: 「${clipMarked(hide(e.value.replace(/\s+/g, ' ').trim()), 40)}」` : '空白だけが入っている';
}
