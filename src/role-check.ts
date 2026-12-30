// 役割と名前で書いた確かめ（「「エラーメッセージ」（alert）が表示されていない」）
//
// 名前が画面の文字に出ない部品（aria-label を付けたエラー欄、絵だけのボタン）は、「「…」と表示されていない」では、
// 出たままでも通ってしまう。役割の合う部品のうち、その名前のものが見えているかを、モデルを使わずに見る。

import type { Frame, Page } from 'playwright';
import { readFrames } from './frames.ts';
import { PAGE_TIMEOUT_MS, answered, onElements } from './in-page.ts';
import { refusedEnv } from './origins.ts';
import { pause } from './pause.ts';
import { StepError, warn } from './record.ts';
import type { StepRecord } from './record.ts';
import type { Step } from './steps.ts';
import { readText } from './text.ts';
import { NOTICE_ROLES } from './wording.ts';

type RoleStep = Extract<Step, { kind: 'expectRole' }>;
type Role = Parameters<Page['getByRole']>[0];

/** 名前がないと、頼んだものか決められない部品。画面の動きで出て、名前は見えている文字からは決まらない（ボタンや見出しの名前は、見えている文字で決まる） */
export const NAMELESS_ROLES = [...NOTICE_ROLES, 'dialog', 'alertdialog', 'progressbar'];

/**
 * 部品の名前と比べる形。全角と半角・大文字と小文字・空白の違いを見ない。
 * part なら、名前に含むものも。そうでなければ、名前の全体（前とうしろに付いた必須・任意の印は除く）
 */
export function namePattern(name: string, part: boolean): RegExp {
  const safe = (c: string) => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  // 半角のカナの書き方。濁点は、別の1文字になる
  const kana = new Map();
  for (let n = 0xff61; n <= 0xff9f; n++) for (const mark of ['ﾟ', 'ﾞ', '']) kana.set(`${String.fromCharCode(n)}${mark}`.normalize('NFKC'), `${String.fromCharCode(n)}${mark}`);
  // 1文字ずつ、全角と半角のどちらでも合うようにする
  const chars = (name.replace(/\.{3}/g, '…').replace(/\s+/g, '').match(/[\uff66-\uff9d][ﾞﾟ]?|./gsu) ?? []).map((c) => {
    const plain = c.normalize('NFKC');
    const code = plain.length === 1 ? plain.charCodeAt(0) : 0;
    const wide = code > 0x20 && code < 0x7f ? String.fromCharCode(code + 0xfee0) : '';
    return `(?:${[...new Set([c, plain, wide, kana.get(plain) ?? ''])].filter(Boolean).map(safe).join('|')})`;
  });
  const body = chars.join('\\s*');
  const mark = '(?:必須|任意|required|optional)';
  return new RegExp(part ? body : `^\\s*(?:[*＊※]|[（(［【]\\s*${mark}\\s*[）)］】]|\\s)*${body}(?:[*＊※]|[（(［【]?\\s*${mark}\\s*[）)］】]?|\\s)*$`, 'i');
}

/** 役割の合う部品（els）のうち、人に見えているもの（yes）と、見えているか決められないもの（unsure）の数 */
export const readParts = onElements((els, lib, role: string): { yes: number; unsure: number } => {
  // 中身を見せるための部品。中に何も出ていなければ、場所だけがあって、出ていない
  const holder = /^(?:alert|status|log|dialog|alertdialog|heading)$/.test(role);
  // 見た目を別の要素に描かせて、本体を透明や1ドットにすることの多い、入力の部品
  const skinned = /^(?:checkbox|radio|switch|slider|combobox)$/.test(role);
  const GRAPHIC = 'svg,img,canvas,video,input,select,textarea,iframe,progress,meter';
  /** 箱が、画面に描かれているか */
  const box = (e: Element): boolean | undefined => {
    const r = e.getBoundingClientRect();
    return r.width >= 2 && r.height >= 2 && lib.onScreen(e) && lib.drawnBox(e);
  };
  /** うしろの色 */
  const behind = (e: Element | null): string => {
    for (let a = e; a; a = lib.up(a)) {
      const { backgroundColor, backgroundImage } = getComputedStyle(a);
      if (backgroundImage !== 'none') return '';
      if (!lib.clear.test(backgroundColor)) return backgroundColor;
    }
    return 'rgb(255, 255, 255)';
  };
  /** 枠線、影、絵、うしろと違う色で、箱に何かが描いてあるか */
  const painted = (cs: CSSStyleDeclaration, on: Element | null): boolean =>
    ['top', 'right', 'bottom', 'left'].some((s) => parseFloat(cs.getPropertyValue(`border-${s}-width`)) > 0 && !lib.clear.test(cs.getPropertyValue(`border-${s}-color`))) ||
    (cs.boxShadow.match(/[a-z]+\([^)]*\)/g) ?? []).some((c) => !lib.clear.test(c)) ||
    cs.backgroundImage !== 'none' || (!lib.clear.test(cs.backgroundColor) && cs.backgroundColor !== behind(on));
  /** 中に、見えるもの（文字、絵、CSS で描くもの）があるか */
  const inside = (e: Element): (boolean | undefined)[] => {
    if (e.matches('script,style,template,noscript')) return [];
    if (e.matches(GRAPHIC)) return [box(e)];
    const drawn = (['::before', '::after'] as const).flatMap((p) => {
      const cs = getComputedStyle(e, p);
      if (/^(?:none|normal)$/.test(cs.content) || cs.display === 'none') return [];
      if (!/^(?:""|'')$/.test(cs.content)) return [box(e)];
      // 文字のない飾りは、もとの要素に大きさがなくても、はみ出して描かれることがある
      const size = (...of: string[]) => of.reduce((n, p) => n + (parseFloat(cs.getPropertyValue(p)) || 0), 0);
      const sized = size('width', 'border-left-width', 'border-right-width') >= 2 && size('height', 'border-top-width', 'border-bottom-width') >= 2;
      return sized && painted(cs, e) ? [box(e) || (lib.onScreen(e) ? undefined : false)] : [];
    });
    return [...drawn, ...(painted(getComputedStyle(e), lib.up(e)) ? [box(e)] : []), ...lib.kidsOf(e).flatMap((n) => {
      if (n.nodeType === 1) return inside(n as Element);
      return n.nodeType === 3 && /[^\s\u200b-\u200d\u2060\ufeff]/.test(n.textContent ?? '') && lib.onScreen(e) ? [lib.drawnText(n)] : [];
    })];
  };
  /** 本体が見えない入力の部品の、代わりの見た目（ラベルか、その部品だけを包む箱）が見えているか。まわりごと隠れていれば false、見た目が見つからなければ undefined */
  const skin = (el: Element): boolean | undefined => {
    const host = lib.up(el);
    if (!el.checkVisibility({ checkVisibilityCSS: true }) || (host && !lib.onScreen(host))) return false;
    if (Array.from((el as HTMLInputElement).labels ?? []).some((l) => inside(l).includes(true))) return true;
    // 絵や枠線、色で描いたもの。となりの文字は、見た目ではない
    const looks = (e: Element): boolean => (e.matches(GRAPHIC) || painted(getComputedStyle(e), lib.up(e)) ? box(e) === true : false) || lib.kidsOf(e).some((n) => n.nodeType === 1 && looks(n as Element));
    for (let a = host; a; a = lib.up(a)) {
      const r = a.getBoundingClientRect();
      if (r.height > 80 || (r.width > 80 && !/^(?:combobox|slider)$/.test(role)) || lib.deepAll('input,button,a[href],select,textarea,[role=button]', a).some((x) => x !== el)) return undefined;
      if (looks(a)) return true;
    }
    return undefined;
  };
  const seen = els.map((el): boolean | undefined => {
    const at = el.localName === 'option' ? (el.closest('select') ?? el) : el;
    const parts = holder ? inside(at) : [box(at), ...inside(at)];
    return parts.includes(true) || (skinned ? skin(at) : parts.includes(undefined) ? undefined : false);
  });
  return { yes: seen.filter((s) => s === true).length, unsure: seen.filter((s) => s === undefined).length };
});

/** 読み上げから外した所（ダイアログの裏など）。見えていることがある */
export const UNREAD = '[aria-hidden=true],[aria-hidden=true] *';

/**
 * 役割と名前の合う部品を数える。名前は、読み上げの名前（画面に出ていない文字と、読み上げない印は入らない）。
 * 読み上げから外した所の部品は、そのままでは探せないので、そこだけは、出ていない文字も入った名前で探す
 */
const countIn = (at: Page | Frame, role: string, name?: RegExp) =>
  at.getByRole(role as Role, { name }).or(at.getByRole(role as Role, { name, includeHidden: true }).and(at.locator(UNREAD))).evaluateAll(readParts, role);

/** shown: その名前の部品（part なら、名前に含むものも）の数 ／ unsure: 見えているか決められないものの数 ／ unnamed: 名前の付いていない部品の数。頼んだものかもしれない */
type Look = { shown: number; unsure: number; unnamed: number };
async function lookIn(at: Page | Frame, role: string, name: string, part: boolean): Promise<Look> {
  const { yes: shown, unsure } = await countIn(at, role, namePattern(name, part));
  if (!part || shown || !NAMELESS_ROLES.includes(role)) return { shown, unsure, unnamed: 0 };
  const [all, named] = [await countIn(at, role), await countIn(at, role, /\S/)];
  return { shown, unsure, unnamed: all.yes + all.unsure - named.yes - named.unsure };
}

/** 役割と名前の合う部品が、画面に見えているか（negate なら、見えていないか）を、いつもの確かめの時間まで待って確かめる。違えば StepError */
export async function checkRole(on: { page: Page; expectTimeout: number; pageTimeout: number; signal?: AbortSignal; allowOrigins?: string[]; envSites?: readonly string[] }, step: RoleStep, rec: StepRecord): Promise<void> {
  const { page } = on;
  const { role, name } = step;
  const sites = { allowOrigins: on.allowOrigins, envSites: on.envSites };
  const deadline = performance.now() + on.expectTimeout;
  for (;;) {
    if (page.isClosed()) throw new StepError(`画面が閉じているので、「${name}」（${role}）を確かめられない`, 'other');
    const refused = refusedEnv(page.url(), on.envSites);
    // 読めない瞬間（画面の切り替わりの途中）は undefined。あるともないとも決めずに、次の回で見る
    const seen = refused ? undefined : await (async () => {
      const count = (at: Page | Frame) => answered(lookIn(at, role, name, step.negate), Math.min(on.pageTimeout, PAGE_TIMEOUT_MS));
      const top = await count(page);
      const inner = await readFrames(page, sites, ({ frame }) => count(frame));
      const sum = (of: keyof Look) => inner.got.reduce((n, g) => n + g.value[of], top[of]);
      const text = await readText(page, undefined, { ms: on.pageTimeout, value: name, ...sites });
      return text && { shown: sum('shown'), unsure: sum('unsure'), unnamed: sum('unnamed'), text: (text.hits ?? []).some((h) => h.bounded), loading: text.loading || inner.failed > 0, skipped: inner.skipped + inner.failed };
    })().catch(() => undefined);
    const late = performance.now() > deadline;
    if (seen && !step.negate && seen.shown) return;
    if (seen && step.negate && !seen.shown && !seen.unsure && !seen.unnamed && !seen.text && (!seen.loading || late)) {
      if (seen.skipped) warn(rec, `中を見ていない埋め込みの枠が${seen.skipped}個ある（許可していないサイトか、答えない枠）。その中の部品は、確かめに入っていない`);
      return;
    }
    if (late) {
      if (refused) throw new StepError(refused);
      if (!seen) throw new StepError(`画面の切り替わりが終わらず、読めないので、「${name}」（${role}）を確かめられない`, 'other');
      if (!seen.shown && seen.unsure) throw new StepError(`「${name}」という名前の ${role} はあるが、見えているか決められない（透明な文字か、枠で切れている）`, step.negate ? 'text-present' : 'text-missing');
      if (!step.negate) throw new StepError(`「${name}」という名前の ${role} が、画面に見つからない${seen.text ? `（「${name}」という文字はあるが、${role} の名前ではない。文字だけを確かめるなら「「${name}」と表示されている」と書く）` : ''}`, 'text-missing');
      if (!seen.shown && seen.unnamed) throw new StepError(`名前の付いていない ${role} が表示されていて、「${name}」のことか決められない（その欄に aria-label で名前を付けるか、出ていないはずの文字で「「…」が表示されていない」と書く）`, 'text-present');
      const exact = seen.shown ? await lookIn(page, role, name, false).then((l) => l.shown, () => 0) : 0;
      throw new StepError(!seen.shown ? `「${name}」という文字が、${role} ではない所に表示されている` : exact ? `「${name}」という名前の ${role} が表示されている` : `「${name}」を名前に含む ${role} が表示されている`, 'text-present');
    }
    await pause(150, on.signal);
  }
}
