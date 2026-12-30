// ロケータのキャッシュ（自己修復つき）
//
// モデルが一度選んだ要素は、Playwrightのロケータ（ロール＋名前、ラベル、id など）に直して保存する。
// 次回からはモデルを呼ばずにロケータで掴む。UIが変わって掴めなくなったら、モデルで選び直して上書きする。

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Locator, Page } from 'playwright';
import { MENU_REGION } from './context-menu.ts';
import { rootOf } from './frames.ts';
import { PAGE_TIMEOUT_MS, PageStuckError, answered, onElement } from './in-page.ts';
import { normalizeShown } from './prune.ts';

/** 要素の指し方。frame は、埋め込みの枠（iframe）の中にあるときの、外側から順の、枠の指し方 */
export type Strategy = { frame?: string[] } & (
  | { by: 'testid'; value: string }
  // loose: 名前の前後にアイコンの文字（Font Awesome の ::before など）が付いていても一致させる
  | { by: 'role'; role: string; name: string; loose?: boolean }
  | { by: 'label'; text: string }
  /** 見えている文字（ボタンでもリンクでもない、行やカードの文字）。nth は、右クリックのメニューの項目と同じ文字が、ほかにもあるときの何番目か */
  | { by: 'text'; text: string; nth?: number }
  // nth: 同じ属性の要素が複数ある（商品カードと、ホバーで出る同じリンクなど）ときの何番目か
  | { by: 'css'; selector: string; nth?: number }
  /** cell は、hasText が、行の1つの欄の文字の全体（「商品1」。「商品10」の一部ではない） */
  | { by: 'roleIn'; container: string; hasText: string; cell?: boolean; role: string; name: string }
);

export type CacheEntry = {
  strategies: Strategy[];
  /** 覚えたときの、要素の名前（環境変数の値は {{env.NAME}} に戻したもの）。前の版で覚えた項目にはない */
  name?: string;
  /** 同じ実行の中で、同じ手順の文がもう1つの名前の要素も選んだとき、その名前（押すたびに「開く」と「閉じる」が入れ替わるボタン） */
  otherName?: string;
  description: string;
  model: string;
  savedAt: string;
  hits: number;
};

export type NewEntry = Omit<CacheEntry, 'hits' | 'savedAt'>;

/** エージェントが使うキャッシュの口。LocatorCache そのものか、シナリオ単位で仮置きする CacheSession */
export interface LocatorStore {
  get(key: string): CacheEntry | undefined;
  /** 保存済みの項目で要素を特定した（step: 何番目の手順か） */
  hit(key: string, step?: number): void;
  /** モデルが選んだ要素を保存する（step: 何番目の手順か） */
  set(key: string, entry: NewEntry, step?: number): void;
  /** その場で確かめられた選択を、すぐに保存する（押したら閉じたポップアップのボタンなど） */
  remember(key: string, entry: NewEntry): void;
}

/** 覚えたときの要素の名前。名前の欄がない項目では、名前で指す形から読む（どちらもなければ空） */
export function rememberedNames(entry: CacheEntry): string[] {
  if (typeof entry.name === 'string') return [entry.name, ...(typeof entry.otherName === 'string' ? [entry.otherName] : [])];
  for (const s of entry.strategies) {
    if (s.by === 'role' || s.by === 'roleIn') return [s.name];
    if (s.by === 'label' || s.by === 'text') return [s.text];
  }
  return [];
}

/**
 * 文字から、流すたびに変わるもの（日付・時刻・経った時間・曜日・件数・「NEW」の印）を除く。手順（step）に書いてあるものは残す。数は、ほかの形のものが残る。
 * 曜日・午前午後・月は、画面と書き方が違っても（「月曜の9時」と「9:00（月）」、「朝9時」と「9:00 AM」）、手順に出てくるなら残す
 */
export function steady(s: string, step = ''): string {
  const said = normalizeShown(step);
  const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  const DAY = '(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)';
  const [week, noon, month] = [`[月火水木金土日]曜|\\([月火水木金土日]\\)|\\b${DAY}\\b`, '午前|午後|[朝昼夕夜](?!食)|[朝昼夕夜]食.*?\\d\\s*[:時]|\\d\\s*[:時].*?[朝昼夕夜]食|\\d\\s*[ap]\\.?m\\b|\\b[ap]\\.?m\\.?\\s*\\d', `\\d\\s*月|\\d/\\d|\\b${MONTH}\\b`].map((s) => new RegExp(s, 'i').test(step.normalize('NFKC')));
  const CHANGING = [
    /\d+\s*(?:秒|分|時間)前?|\d+\s*(?:日|週間|[かカヶケ]月|年)前|たった今|\d+\s*(?:second|minute|min|hour|day|week|month|year)s? ago|just now/gi,
    ...(noon ? [] : [/(?:午前|午後|[ap]\.?m\.?)\s*(?=\d)|(?<=\d\s*)[ap]\.?m\b/gi]),
    ...(week ? [] : [/(?<=\d.*)(?:[月火水木金土日]曜日?|\(\s*[月火水木金土日]\s*\))/g, new RegExp(`\\b${DAY}\\b\\.?(?=[\\s,]*(?:\\d|${MONTH}\\b))|(?<=\\d[\\s,]*)\\b${DAY}\\b`, 'gi')]),
    ...(month ? [] : [new RegExp(`\\b${MONTH}\\b\\.?(?=[\\s,]*\\d)|(?<=\\d\\s*)\\b${MONTH}\\b`, 'gi')]),
    /(?<=\S)\s+(?:new!?|新着|未読)\s*\d*件?\s*$|(?<=\S)\s+\d[\d,]*\s*(?:(?:件|個|点|通)(?:\s*の?\s*(?:未読|新着))?|unread|new|items?|messages?|notifications?)\s*$/gi, /^\s*(?:NEW!?|新着)\s+(?=\S)/g, /\(\s*\d[\d,]*\s*(?:件|個|点|人|名|枚|本|冊|回|通)?\s*\)/g,
  ];
  return CHANGING.reduce((t, re) => t.replace(re, (m) => (said.includes(normalizeShown(m)) ? m : ' ')), s.normalize('NFKC'));
}
/** 流すたびに変わるものを除いた、言葉だけ（文字のほかは除く） */
export const steadyWords = (s: string, step = ''): string => steady(s, step).toLowerCase().replace(/[^\p{L}]/gu, '');

/**
 * 要素の名前（now）が、覚えたとき（was）と同じか。前後の記号（アイコンの字）は見ない。流すたびに変わるもの
 * （「カート（2）」の件数、「3分前」、「12/26(土)」の曜日、「NEW」の印。件数だけの名前は、件数がなくなることもある）の違いも見ない。
 * ただし、手順（step）に書いてある所は、流すたびに変わるものではない（「商品1」と「商品2」、「1月1日の予約」と「1月2日の予約」、「午前9:00」と「午後9:00」）
 */
export function sameLabel(now: string, was: string, step: string): boolean {
  // 「+1」と「-1」、「A+」と「A-」は、記号が名前
  const [signNow, signWas] = [now, was].map((s) => s.normalize('NFKC').trim().match(/^[+\-−](?=\s*\d)|(?<=[A-Za-z])[+\-−]$/)?.[0]);
  if (signNow && signWas && signNow !== signWas) return false;
  // 手順に書いた「＋」「−」は、名前の終わりの記号のこと（「「数量」の＋」と、「数量 +」「数量 −」）
  const [endNow, endWas, asked] = [now, was, step].map((s) => s.normalize('NFKC').replace(/[−–➖]/g, '-').replace(/➕/g, '+').trim());
  if (/(?<![a-z\d])[+-](?![a-z\d])/i.test(asked) && /[+-]$/.test(endNow) && /[+-]$/.test(endWas) && endNow.at(-1) !== endWas.at(-1)) return false;
  const [x, y] = [now, was].map((s) => normalizeShown(s).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') || normalizeShown(s));
  if (x === y) return true;
  const w = steadyWords(now, step);
  if (w !== steadyWords(was, step)) return false;
  // 文字のない名前どうし（数・日付・時刻だけ）。絵だけのボタンに付くのは、件数だけ
  const timed = (s: string) => /\d|^(?:たった今|just now)$/i.test(s.normalize('NFKC').trim());
  if (w === '' && !(x === '' || y === '' ? /^\d[\d.,]*$/.test(x + y) : timed(now) && timed(was))) return false;
  // 数と、その前の文字
  const numbers = (s: string): string[] => [...s.normalize('NFKC').toLowerCase().replace(/(?<=\d),(?=\d{3})/g, '').matchAll(/([^\d]*)(\d+)/g)].map((m) => `${(m[1].match(/[\p{L}:/.-]+/gu) ?? []).join('')} ${m[2].replace(/^0+(?=\d)/, '')}`);
  // 「1番目」の数は、並びの順で、名前の中の数ではない。名前にも「1枚目の写真」とあれば、名前の数
  const named = was.normalize('NFKC').replace(/\s+/g, '');
  const ordinal = (s: string) => (named.includes(s.replace(/\s+/g, '')) ? s : ' ');
  const [has, written] = [numbers(steady(now, step)), numbers(step.normalize('NFKC').replace(/\d+\s*(?:番|つ|個|件|行|列|枚|段)目/g, ordinal)).map((n) => n.split(' ')[1])];
  return numbers(steady(was, step)).every((n, i, had) => !written.includes(n.split(' ')[1]) || (had.length === has.length ? has[i].split(' ')[1] === n.split(' ')[1] : has.includes(n)));
}

type GetByRoleRole = Parameters<Page['getByRole']>[0];

const ARIA_ROLES = new Set([
  'button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'listbox', 'spinbutton', 'tab', 'switch',
  'option', 'menuitem', 'menuitemcheckbox', 'slider',
]);

/** 前後に文字や数字以外（アイコンの字形や空白）が付いていてもよい、名前の正規表現 */
export function looseName(name: string): RegExp {
  return new RegExp(`^[^\\p{L}\\p{N}]*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\p{L}\\p{N}]*$`, 'u');
}

/** 画面を読んだときに付けた番号で、要素を指す */
export const elementOf = (page: Page, c: { id: string; frame?: string[] }): Locator => rootOf(page, c.frame).locator(`[data-jev-id="${c.id}"]`);

export function toLocator(page: Page, s: Strategy): Locator {
  const root = rootOf(page, s.frame);
  switch (s.by) {
    case 'testid':
      return root.getByTestId(s.value);
    case 'role':
      return root.getByRole(s.role as GetByRoleRole, s.loose ? { name: looseName(s.name) } : { name: s.name, exact: true });
    case 'label':
      return root.getByLabel(s.text, { exact: true });
    case 'text':
      return s.nth === undefined ? root.getByText(s.text, { exact: true }) : root.getByText(s.text, { exact: true }).nth(s.nth);
    case 'css':
      return s.nth === undefined ? root.locator(s.selector) : root.locator(s.selector).nth(s.nth);
    case 'roleIn':
      // 名前のない要素（ラベルが結び付いていない入力欄など）は、区画の中のロールだけで指す
      return root.locator(s.container).filter({ hasText: s.hasText }).getByRole(s.role as GetByRoleRole, s.name ? { name: s.name, exact: true } : undefined);
  }
}

export function describeStrategy(s: Strategy): string {
  const at = (s.frame ?? []).map((f) => `frameLocator('${f}').`).join('');
  return at + describeOwn(s);
}

function describeOwn(s: Strategy): string {
  switch (s.by) {
    case 'testid': return `getByTestId('${s.value}')`;
    case 'role': return s.loose ? `getByRole('${s.role}', { name: ${looseName(s.name)} })` : `getByRole('${s.role}', { name: '${s.name}' })`;
    case 'label': return `getByLabel('${s.text}')`;
    case 'text': return `getByText('${s.text}')${s.nth === undefined ? '' : `.nth(${s.nth})`}`;
    case 'css': return `locator('${s.selector}')${s.nth === undefined ? '' : `.nth(${s.nth})`}`;
    case 'roleIn': return `locator('${s.container}').filter({ hasText: '${s.hasText}' }).getByRole('${s.role}'${s.name ? `, { name: '${s.name}' }` : ''})`;
  }
}

/**
 * 要素を指すロケータの候補を作り、いまの画面でその要素だけを指すものを最大3つ返す。
 * hint（手順の対象の文）に出てくる語で行やカードを絞れるときは、その形を先頭にする
 * （「注文ORD-1000の詳細」のように、名前が同じ要素が並ぶうちの1つを指す手順のため）。
 */
export async function buildStrategies(page: Page, { id: jevId, role, frame, region }: { id: string; role: string; frame?: string[]; region?: string }, hint = ''): Promise<Strategy[]> {
  const el = elementOf(page, { id: jevId, frame });
  const framed = <S extends Strategy>(s: S): S => (frame ? { ...s, frame } : s);
  // Playwright のロケータで引く（開いた Shadow DOM の中の要素にも届く。document.querySelector は届かない）
  const info = await el.first().evaluate((el, { hint }) => {
    const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
    const ownName = norm((el as HTMLElement).innerText);
    // 文脈になる最小の入れ物（カードや表の行）と、その入れ物を1つに絞れる語
    let container: string | undefined;
    let hasText: string | undefined;
    let hinted = false;
    let cell = false;
    const said = (box: Element, w: string) => ` ${norm((box as HTMLElement).innerText).toLowerCase()} `.includes(` ${w.toLowerCase()} `);
    /** 入れ物の文字のうち、同じ種類の入れ物の中で、ここにしかない語。words は、使ってよい語 */
    const narrow = (wordsOf: (box: HTMLElement) => string[]): boolean => {
      let a = el.parentElement;
      for (let d = 0; a && a !== document.body && d < 6; d++, a = a.parentElement) {
        const c = a.cloneNode(true) as Element;
        c.querySelectorAll('a,button,input,select,textarea,[role],[aria-hidden=true]').forEach((n) => n.remove());
        c.querySelectorAll('*').forEach((n) => n.after(' '));
        if (norm(c.textContent).length < 2) continue;
        const cls = Array.from(a.classList).find((x) => /^[a-z][\w-]*$/i.test(x));
        const sel = a.tagName.toLowerCase() + (cls ? `.${cls}` : '');
        const peers = Array.from(document.querySelectorAll(sel));
        // 語として含むかで数える（「梅の間」は、「紅梅の間」の行には当たらない）。使うとき（inRow）も、同じ見方で探す
        const unique = wordsOf(a).find((w) => peers.filter((p) => said(p, w)).length === 1);
        if (!unique) continue;
        container = sel;
        hasText = unique;
        cell = Array.from(a.querySelectorAll('*')).some((n) => norm(n.textContent) === unique);
        return true;
      }
      return false;
    };
    // リンクの文字（商品名など）も含めた入れ物の文字から探す
    const usable = (w: string) => w.length >= 2 && w !== ownName && !/^[¥$€\d,.:/%\s-]+$/.test(w);
    // 手順に出てくる語は、いちばん長い並びで使う（「商品 1」を「商品」だけにすると、ほかの商品の行にも当たる）
    let inStep = false;
    const named = (box: HTMLElement) => {
      const found = box.innerText.split(/[\t\n]+/).flatMap((cell) => {
        const w = norm(cell).split(' ');
        return w.flatMap((_, i) => w.slice(i, i + 6).map((_, k) => w.slice(i, i + k + 1).join(' ')));
      }).filter((s) => usable(s) && hint.includes(s)).sort((x, y) => y.length - x.length);
      if (found.length) inStep = true;
      return found;
    };
    hinted = narrow(named);
    // 手順の言葉が行にあるのに、それでは1つに絞れなければ、覚えない。ほかの語（「利用中」などの状態）で覚えると、次の回に別の行を指すことがある
    if (!hinted && !inStep) narrow((box) => norm(box.innerText).split(' ').filter(usable));
    const input = el as HTMLInputElement;
    // テスト用の属性（data-test・data-cy など）と、何を指すかを表す data-*-id 属性（data-product-id など）。
    // data-qa は同梱のデモサイトで計測の正解を示す印に使っているので、ここでは使わない
    const testAttr = ['data-test', 'data-cy', 'data-test-id', 'data-e2e'].find((a) => el.hasAttribute(a));
    const idAttr = Array.from(el.attributes).find((a) => /^data-[\w-]*id$/i.test(a.name) && !['data-jev-id', 'data-testid', 'data-test-id'].includes(a.name) && a.value && a.value.length <= 40);
    const href = el.tagName === 'A' ? el.getAttribute('href') : null;
    return {
      testAttr: testAttr ? `[${testAttr}="${el.getAttribute(testAttr)}"]` : undefined,
      idAttr: idAttr ? `${el.tagName.toLowerCase()}[${idAttr.name}="${idAttr.value}"]` : undefined,
      href: href && !href.startsWith('#') && !href.startsWith('javascript:') && href.length <= 120 ? `a[href="${href}"]` : undefined,
      testid: el.getAttribute('data-testid') ?? undefined,
      id: el.id || undefined,
      name: el.getAttribute('name') ?? undefined,
      type: el.tagName === 'INPUT' ? input.type : undefined,
      value: el.tagName === 'INPUT' ? input.value : undefined,
      tag: el.tagName.toLowerCase(),
      container, hasText, hinted, cell,
    };
  }, { hint }, { timeout: 1000 }).catch(() => null);
  if (!info) return [];

  const accName = await el.evaluate((el) => {
    // Playwright と同じ名前で引けるかは後で数えて確かめるので、ここでは素直に作る
    // （アクセシブルネームには、アイコンの字形も入る。それを名前に書くと、アイコンを替えただけで見つからなくなる）
    const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
    const lb = el.getAttribute('aria-labelledby');
    if (lb) return norm(lb.split(/\s+/).map((i) => document.getElementById(i)?.textContent ?? '').join(' '));
    const al = el.getAttribute('aria-label');
    if (al) return norm(al);
    if (el instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(el.type) && el.value) return norm(el.value);
    if (el instanceof HTMLInputElement && el.type === 'image') return norm(el.alt);
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) {
      const labels = (el as HTMLInputElement).labels;
      if (labels?.length) return norm(labels[0].textContent);
      return norm(el.getAttribute('placeholder'));
    }
    return norm((el as HTMLElement).innerText);
  });

  const tries: Strategy[] = [];
  const scoped: Strategy | undefined = ARIA_ROLES.has(role) && info.container && info.hasText ? { by: 'roleIn', container: info.container, hasText: info.hasText, ...(info.cell ? { cell: true } : {}), role, name: accName } : undefined;
  if (scoped && info.hinted) tries.push(scoped);
  if (info.testid) tries.push({ by: 'testid', value: info.testid });
  if (info.testAttr) tries.push({ by: 'css', selector: info.testAttr });
  if (ARIA_ROLES.has(role) && accName) tries.push({ by: 'role', role, name: accName }, { by: 'role', role, name: accName, loose: true });
  if (['input', 'select', 'textarea'].includes(info.tag) && accName) tries.push({ by: 'label', text: accName });
  // 番号で終わる id（add-0）は、並びが変わると別の行を指すことがあるので、行の文字で指す形より後に回す
  const byId: Strategy | undefined = info.id && !/\d{4,}|[0-9a-f]{8,}|^:r/i.test(info.id) ? { by: 'css', selector: `#${cssEscape(info.id)}` } : undefined;
  const numbered = /\d$/.test(info.id ?? '');
  if (byId && !numbered) tries.push(byId);
  if (info.name && (info.type === 'radio' || info.type === 'checkbox') && info.value) tries.push({ by: 'css', selector: `input[name="${info.name}"][value="${info.value}"]` });
  else if (info.name) tries.push({ by: 'css', selector: `${info.tag}[name="${info.name}"]` });
  if (scoped && !info.hinted) tries.push(scoped);
  if (byId && numbered) tries.push(byId);
  if (info.href) tries.push({ by: 'css', selector: info.href });
  if (info.idAttr) tries.push({ by: 'css', selector: info.idAttr });
  // 役割のない要素と、表のセルや行（gridcell など）は、見えている文字で指す
  if (!ARIA_ROLES.has(role) && accName && accName.length <= 80) tries.push({ by: 'text', text: accName });

  const ok: Strategy[] = [];
  for (let s of tries.map(framed)) {
    if (ok.length >= 3) break;
    // 名前の完全一致で引けたなら、前後の文字を許す版は要らない
    if (s.by === 'role' && s.loose && ok.some((o) => o.by === 'role')) continue;
    try {
      let loc = toLocator(page, s);
      const n = await answered(loc.count());
      if (n > 1 && n <= 4 && ((s.by === 'css' && s.selector === info.idAttr) || (s.by === 'text' && region === MENU_REGION))) {
        // 同じ商品を指すリンクが複数ある（カードとホバー用の重ねた部品など）か、メニューの項目と同じ文字がほかにもある。何番目かで指す
        const nth = await loc.evaluateAll((els, id) => els.findIndex((e) => e.getAttribute('data-jev-id') === id), jevId);
        if (nth < 0) continue;
        s = { ...s, nth };
        loc = toLocator(page, s);
      } else if (n > 1 && n <= MAX_ROWS && s.by === 'roleIn') {
        const mine = await inOwnRow(loc, n, s);
        if (!mine) continue;
        loc = mine;
      } else if (n !== 1) continue;
      if ((await loc.getAttribute('data-jev-id', { timeout: 500 })) !== jevId) continue;
      ok.push(s);
    } catch {
      // ロールが Playwright の対象外などで作れないロケータは飛ばす
    }
  }
  // 手順が名前のほかに行やカードも書いているとき（hint と名前が違うとき）に、同じ行かを後で確かめられるよう、行の文字で指す形を必ず入れる
  if (scoped && ok.length >= 3 && !ok.some((s) => s.by === 'roleIn')) {
    const n = await answered(toLocator(page, framed(scoped)).count()).catch(() => 0);
    if (n === 1) ok[ok.length - 1] = framed(scoped);
  }
  return ok;
}

function cssEscape(s: string): string {
  return s.replace(/([^\w-])/g, '\\$1');
}

/** 本体を見えなくしたチェックボックス・ラジオボタンで、押せるラベルが見えているか */
async function labelVisible(loc: Locator): Promise<boolean> {
  return loc.evaluate((el) => Array.from((el as HTMLInputElement).labels ?? []).some((l) => {
    const r = l.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && l.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  }), undefined, { timeout: 1000 }).catch(() => false);
}

type RoleIn = Extract<Strategy, { by: 'roleIn' }>;

/**
 * 要素が、覚えた行・カード（container の、hasText を語として含むもの）の中にあるか。
 * hasText は、空白で区切った語として覚えているので、同じ区切りで比べる（「商品1」を「商品10」の行に当てない）
 */
const inRow = onElement((el, { up, hasWords }, row: { container: string; hasText: string }) => {
  for (let a = up(el); a; a = up(a)) if (a.matches(row.container) && hasWords(a, row.hasText)) return true;
  return false;
});
/** 書き出したテストに添える、同じ見分け方の関数（行が、その文字を語として含むか） */
export const HAS_WORDS_SOURCE = onElement((el, { hasWords }, text: string) => hasWords(el, text)).toString();

/** 行の文字で指したロケータが、名前の似た行（「商品1」と「商品10」、「梅の間」と「紅梅の間」）にも当たるときに見る数 */
const MAX_ROWS = 20;
const rowOf = (l: Locator, r: RoleIn) => l.evaluate(inRow, { container: r.container, hasText: r.hasText }, { timeout: 1000 });
/** 似た行にも当たった n 個のうち、その行にあるもの。1つに決まらなければ undefined */
async function inOwnRow(loc: Locator, n: number, r: RoleIn): Promise<Locator | undefined> {
  const mine: Locator[] = [];
  for (let i = 0; i < n; i++) if (await rowOf(loc.nth(i), r)) mine.push(loc.nth(i));
  return mine.length === 1 ? mine[0] : undefined;
}

/**
 * 保存済みのロケータで要素を探す。1つに定まって見えているものだけ返す。
 * 行やカードの文字で指した要素（roleIn が先頭）は、ほかのロケータで見つかっても、その行の中になければ使わない
 * （「りんご」の行が消えて、残った「みかん」の行の「追加」が、名前だけで1つに定まってしまうことがある）。
 * inSameRow なら、行の文字で指す形が2番目以降にあるとき（覚えたときに1行しかなかったなど）も、同じように確かめる。
 * 画面が ms を過ぎても答えなければ、PageStuckError
 */
export async function resolveCached(page: Page, entry: CacheEntry, ms: number = PAGE_TIMEOUT_MS, inSameRow = false): Promise<{ locator: Locator; strategy: Strategy } | undefined> {
  const row = entry.strategies.find((s, i): s is RoleIn => s.by === 'roleIn' && (i === 0 || inSameRow));
  for (const s of entry.strategies) {
    try {
      let loc = toLocator(page, s);
      const n = await answered(loc.count(), ms);
      if (n > 1 && n <= MAX_ROWS && s.by === 'roleIn') {
        const mine = await inOwnRow(loc, n, s);
        if (!mine) continue;
        loc = mine;
      } else if (n !== 1) continue;
      if (!(await answered(loc.isVisible(), ms)) && !(await labelVisible(loc))) continue;
      const within = row ?? (s.by === 'roleIn' ? s : undefined);
      if (within && !(await rowOf(loc, within))) continue;
      return { locator: loc, strategy: s };
    } catch (e) {
      if (e instanceof PageStuckError) throw e;
      continue;
    }
  }
  return undefined;
}

export class LocatorCache implements LocatorStore {
  private entries: Record<string, CacheEntry> = {};
  /** まだファイルに書いていない変更（undefined は、消した項目） */
  private readonly changed = new Map<string, CacheEntry | undefined>();
  /** ファイルにある項目を使った回数の、まだ書いていない分 */
  private readonly newHits = new Map<string, number>();
  readonly file: string;

  constructor(file: string) {
    this.file = file;
    this.refresh();
  }

  /** ファイルを読み直し、まだ書いていない変更を重ねる。開いている間に、ほかの実行（流し直しなど）が書いた変更を取り込む */
  refresh() {
    try {
      const read = JSON.parse(readFileSync(this.file, 'utf8')) as unknown;
      // 手で直して壊れた項目などは、覚えていないものとして扱う（使うと、その手順が内部のエラーで失敗する）
      const usable = (e: unknown) => { const s = (e as CacheEntry | null)?.strategies; return Array.isArray(s) && s.length > 0 && s.every((x) => x && typeof x === 'object'); };
      this.entries = read && typeof read === 'object' && !Array.isArray(read) ? Object.fromEntries(Object.entries(read).filter(([, e]) => usable(e))) : {};
    } catch {
      this.entries = {};
    }
    for (const [key, n] of this.newHits) if (this.entries[key]) this.entries[key].hits += n;
    for (const [key, entry] of this.changed) {
      if (entry) this.entries[key] = entry;
      else delete this.entries[key];
    }
  }

  static key(url: string, stepTemplate: string): string {
    let path = url;
    try {
      const u = new URL(url);
      path = u.pathname + u.search;
    } catch {
      // URLでなければそのまま使う
    }
    return `${path} :: ${stepTemplate}`;
  }

  get(key: string): CacheEntry | undefined {
    return this.entries[key];
  }

  hit(key: string) {
    const e = this.entries[key];
    if (!e) return;
    e.hits++;
    if (!this.changed.has(key)) this.newHits.set(key, (this.newHits.get(key) ?? 0) + 1);
  }

  set(key: string, entry: NewEntry) {
    this.change(key, { ...entry, hits: 0, savedAt: new Date().toISOString() });
  }

  remember(key: string, entry: NewEntry) {
    this.set(key, entry);
  }

  delete(key: string) {
    this.change(key, undefined);
  }

  private change(key: string, entry: CacheEntry | undefined) {
    if (entry) this.entries[key] = entry;
    else delete this.entries[key];
    this.changed.set(key, entry);
    this.newHits.delete(key);
  }

  get size(): number {
    return Object.keys(this.entries).length;
  }

  save() {
    if (!this.changed.size && !this.newHits.size) return;
    this.refresh();
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.entries, null, 2));
    renameSync(tmp, this.file);
    this.changed.clear();
    this.newHits.clear();
  }
}

/**
 * 1つのシナリオの間だけ、保存を仮置きにする。
 * シナリオが通ったら確定する。失敗したら、最後に通った検証より後の手順で選んだ要素は捨て、
 * その範囲で使った保存済みの項目は消す。誤って選んだ要素がキャッシュに残ると、次の回から
 * モデルに聞かずに同じ誤りを繰り返すため。
 */
export class CacheSession implements LocatorStore {
  private readonly base: LocatorCache;
  private readonly staged = new Map<string, { entry: NewEntry; step: number }>();
  /** 保存済みの項目を使った手順（キーごとに最後のもの） */
  private readonly used = new Map<string, number>();

  constructor(base: LocatorCache) {
    this.base = base;
  }

  get(key: string): CacheEntry | undefined {
    const s = this.staged.get(key);
    return s ? { ...s.entry, hits: 0, savedAt: '' } : this.base.get(key);
  }

  hit(key: string, step = Number.MAX_SAFE_INTEGER) {
    if (this.staged.has(key)) return;
    this.used.set(key, step);
    this.base.hit(key);
  }

  set(key: string, entry: NewEntry, step = Number.MAX_SAFE_INTEGER) {
    this.staged.set(key, { entry, step });
  }

  remember(key: string, entry: NewEntry) {
    this.base.set(key, entry);
  }

  /** シナリオが通った。仮置きをすべて確定する */
  commit() {
    for (const [k, s] of this.staged) this.base.set(k, s.entry);
    this.staged.clear();
    this.used.clear();
  }

  /** シナリオが失敗した。verifiedThrough は最後に通った検証の手順（なければ -1） */
  rollback(verifiedThrough: number) {
    for (const [k, s] of this.staged) if (s.step <= verifiedThrough) this.base.set(k, s.entry);
    for (const [k, step] of this.used) {
      const kept = this.staged.get(k);
      if (step > verifiedThrough && !(kept && kept.step <= verifiedThrough)) this.base.delete(k);
    }
    this.staged.clear();
    this.used.clear();
  }
}
