// 画面から「操作できる要素」と「画面の要約」を取り出す
//
// 各要素に data-jev-id を振り、あとでPlaywrightのロケータで掴めるようにする。
// ベンチマーク用の data-qa は qa として読むだけで、モデルに渡す説明には使わない。

import type { Frame, Locator, Page } from 'playwright';
import { MENU_REGION } from './context-menu.ts';
import { frameName, readFrames, watched, withheldAround } from './frames.ts';
import { PAGE_TIMEOUT_MS, PageStuckError, answered, inPage, onElement, readPage } from './in-page.ts';
import type { InPage } from './in-page.ts';
import { refusedOrigin, withheldFrom } from './origins.ts';
import { mapStrings } from './redact.ts';

export type Candidate = {
  id: string;
  /** 1つ前に画面を読んだときの id（そのとき画面になかった要素にはない） */
  was?: string;
  role: string;
  name: string;
  tag: string;
  /** 近くの文字（商品カードなら商品名と価格、表なら行の内容） */
  context: string;
  /** 埋め込みの枠（iframe）の中にあるときの、外側から順の、枠の指し方 */
  frame?: string[];
  /** 近くの文字の、切り詰める前のもの。説明の先が同じでも、別の行・カードの要素だと見分けるのに使う */
  around?: string;
  /** 属する区画の見出し（「関連商品」「お届け先」など） */
  section: string;
  /** ヘッダー／フッター／ダイアログ／メイン。枠の中の要素は「枠: 題」 */
  region: string;
  states: string[];
  value?: string;
  /** スライダーの範囲（「0〜100」）。モデルに渡す説明には入れない */
  range?: string;
  options?: string[];
  inModal: boolean;
  /** モーダルが開いていて、その外側にある（そのままでは押せない） */
  blocked: boolean;
  order: number;
  qa?: string;
  attrId?: string;
  attrName?: string;
  inputType?: string;
  /** 押すとオン・オフが切り替わるボタン（aria-pressed を持つ） */
  toggle?: boolean;
  /** ドラッグで動かせる（draggable の印か、つかむ形のカーソル）。モデルに渡す説明には入れない */
  drag?: true;
  /** リンクの行き先（同じサイトならパス。見せるために短くしたもの） */
  href?: string;
  /** リンクの行き先の全体（同じ行き先かを比べるのに使う。短くすると、別の行き先が同じに見える） */
  dest?: string;
  /** 開発者が付けた意味のある名前（name・id・クラス名・送信先など） */
  hints?: string[];
  /** 入力欄のあるフォームを送るボタン。モデルに渡す説明にだけ使う（外には出さない。marksOf） */
  sends?: boolean;
  /** 何を指すかの番号（data-product-id など）と、動きに関わる属性の全部。見分けのつかない要素が、同じものを指すかを見るのに使う（外には出さない） */
  item?: { id: string; all: string };
  /** 見えている文字。名前（aria-label など）と違うときだけ（「保存」と名付けた「削除」ボタンを見分ける） */
  shown?: string;
  /** 名前が、名前としては弱いもの（例文・説明・いまの値）から来ている。手順の表記と違っても、別の欄とは限らない。モデルに渡す説明には入れない */
  soft?: true;
  /** 名前のほかに、名前になりうるもの（結び付けたラベル・説明・例文）。モデルに渡す説明には入れない */
  also?: string[];
  /** 名前を作っている文字を、要素の切れ目で分けたもの（「お知らせ」と「3件」）。1つだけなら入れない。モデルに渡す説明には入れない */
  runs?: string[];
  /** 中にある、名前の付いたまとまり（role=toolbar の「書式」など）の名前。モデルに渡す説明には入れない */
  groups?: string[];
  /** 読む段で切り詰めた項目の、切り詰める前の全体。外に出す文で、伏せる文字を切れ目に残さないために使う（shownCandidate） */
  uncut?: Partial<Record<Cuttable, string>>;
};

/** 読む段で切り詰めることのある項目 */
type Cuttable = 'name' | 'context' | 'section' | 'value' | 'shown' | 'href';

export type PageSnapshot = {
  url: string;
  title: string;
  headings: string[];
  alerts: string[];
  modal?: { title: string; role: string; /** 切り詰めた題の、切り詰める前の全体 */ uncut?: string; /** 中の文の全部。伏せていないので、画面には出さない */ text?: string; /** そのうち、ボタンの名前を除いたもの */ said?: string };
  candidates: Candidate[];
  /** 画面の主要部分の表示テキスト（検証用。maxText で切り詰める） */
  text: string;
  /** text の中のどこかを切り詰めたとき、その切り詰める前の全体（uncut と同じ使い方） */
  uncutText?: string;
  /** ページ全体の表示テキスト（切り詰めない。決定的な検査用）。表の1行などの、行ごとに改行で分ける */
  fullText: string;
};

type ExtractOptions = { maxText: number; maxCandidates: number; /** この文字の要素は、操作できる要素でなくても候補に入れる（SnapshotOptions） */ labels?: string[]; /** 要素の id の頭に付けるもの（枠どうしで重ならないように） */ prefix: string; /** 右クリックで出たメニューの中の要素の region */ menuRegion: string };

// ブラウザ内で実行する関数。外部の変数を参照しないこと（共通の部品は lib から使う）。
function extractInPage(lib: InPage, opts: ExtractOptions) {
  const { norm, deepAll, up, within, closest, visible, destOf, iconWords } = lib;
  const rootOf = (el: Element) => el.getRootNode() as Document | ShadowRoot;
  // チェックボックスやラジオボタンの本体を見えなくして、ラベルの文字を押させる作り。見えるラベルがあれば操作できる
  const labelVisible = (el: Element) => {
    const labels = (el as HTMLInputElement).labels;
    // 見た目を作り替えたチェックボックス・ラジオボタンと、ファイルを選ぶボタン（ラベルだけが見え、ファイルの欄は隠してある）
    return el.tagName === 'INPUT' && ['checkbox', 'radio', 'file'].includes((el as HTMLInputElement).type) && Boolean(labels) && Array.from(labels!).some(visible);
  };
  const textOf = (el: Element) => norm(lib.textOf(el));
  const controlTags = ['input', 'select', 'textarea'];

  /** 切り詰めた文字の、切り詰める前の全体（長すぎるものは1,000字まで） */
  const wholes: Record<string, string> = Object.create(null);
  const cut = (s: string, n: number): string => {
    if (s.length <= n) return s;
    const head = s.slice(0, n);
    wholes[head] = s.slice(0, 1000);
    return head;
  };
  const whole = (s: string): string => wholes[s] ?? s;
  /** 切り詰めた項目だけを、切り詰める前の全体と一緒に返す */
  const uncutOf = <K extends string>(shownAs: Record<K, string | undefined>): Partial<Record<K, string>> | undefined => {
    const out: Partial<Record<K, string>> = {};
    let any = false;
    for (const k of Object.keys(shownAs) as K[]) {
      const s = shownAs[k];
      if (s === undefined || whole(s) === s) continue;
      out[k] = whole(s);
      any = true;
    }
    return any ? out : undefined;
  };

  const roleOf = (el: Element): string => {
    const r = el.getAttribute('role');
    if (r && !/^(none|presentation)\b/.test(r)) return r.split(/\s+/)[0];
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'select') return (el as HTMLSelectElement).multiple || (el as HTMLSelectElement).size > 1 ? 'listbox' : 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'input') {
      const t = (el.getAttribute('type') ?? 'text').toLowerCase();
      const map: Record<string, string> = {
        checkbox: 'checkbox', radio: 'radio', submit: 'button', button: 'button', reset: 'button', image: 'button',
        search: 'searchbox', number: 'spinbutton', range: 'slider', file: 'button',
      };
      return map[t] ?? 'textbox';
    }
    if ((el as HTMLElement).isContentEditable) return 'textbox';
    return 'generic';
  };

  // compareDocumentPosition の「後ろにある」。Node の定数は、画面が Node という名前を別のものに使っていることがあるので使わない
  const FOLLOWING = 4;

  const labelText = (label: Element) => {
    const c = label.cloneNode(true) as Element;
    c.querySelectorAll('input,select,textarea,button').forEach((n) => n.remove());
    return norm(c.textContent);
  };

  // for 属性で結び付けられていないラベル（<div><label>社員番号</label><div><input></div></div> のような書き方）。
  // 近い祖先から順に、その中にある結び付きのないラベルのうち、入力欄より前にある最後のものを使う。
  // その祖先がほかの入力欄も含んでいたら、どのラベルがどの欄のものか分からないので使わない
  const orphanLabel = (el: Element): string => {
    let a = el.parentElement;
    for (let depth = 0; a && a !== document.body && depth < 4; depth++, a = a.parentElement) {
      if (a.querySelectorAll('input:not([type=hidden]),select,textarea').length > 1) return '';
      const labels = Array.from(a.querySelectorAll('label')).filter((l) => !l.htmlFor && !l.querySelector('input,select,textarea') && l.compareDocumentPosition(el) & FOLLOWING);
      const l = labels[labels.length - 1];
      if (l) {
        const t = norm(l.textContent);
        if (t && t.length <= 40) return t;
      }
    }
    return '';
  };

  /** 見出しの文字。横に添えた説明（「?」を押すと出るもの）や必須の印を入れないように、直に書いた文字があれば、それだけを使う */
  const headingText = (h: Element): string => {
    const own = norm(Array.from(h.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
    const t = /[\p{L}\p{N}]/u.test(own) ? own : textOf(h);
    return t.length <= 40 ? t : '';
  };
  const FIELDS = 'input:not([type=hidden],[type=submit],[type=button],[type=reset],[type=image]),select,textarea';
  /** 欄の入った箱（dd・td）と、その左や上にある見出し（dt・行の th）。ラベルとして結び付いていない、業務の画面に多い書き方 */
  const headingBeside = (el: Element): { box: Element; text: string } | undefined => {
    const box = el.closest('dd,td');
    let h = box?.previousElementSibling;
    while (h && !h.matches(box!.tagName === 'DD' ? 'dt' : 'th')) h = h.previousElementSibling;
    const text = h ? headingText(h) : '';
    return text ? { box: box!, text } : undefined;
  };
  // dt の欄に入力欄が1つだけなら、dt がその欄の名前。いくつもあると、どれも同じ名前になるので使わない（まわりの文字には入れる）
  const termLabel = (el: Element): string => {
    const beside = headingBeside(el);
    return beside?.box.tagName === 'DD' && Array.from(beside.box.querySelectorAll(FIELDS)).filter(visible).length === 1 ? beside.text : '';
  };

  const nameOf = (el: Element): string => {
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      const t = lib.byIds(el, lb);
      if (t) return t;
    }
    const al = norm(el.getAttribute('aria-label'));
    if (al) return al;
    const tag = el.tagName.toLowerCase();
    if (controlTags.includes(tag)) {
      const input = el as HTMLInputElement;
      if (el.id) {
        const l = rootOf(el).querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (l) return labelText(l);
      }
      const wrap = el.closest('label');
      if (wrap) {
        const t = labelText(wrap);
        if (t) return t;
      }
      if (tag === 'input' && ['submit', 'button', 'reset'].includes(input.type)) return norm(input.value);
      if (tag === 'input' && input.type === 'image') return norm(input.alt) || norm(input.title);
      return orphanLabel(el) || norm(el.getAttribute('placeholder')) || norm(el.getAttribute('title')) || termLabel(el);
    }
    let t = textOf(el);
    if (!t) {
      t = norm(el.querySelector('img[alt]')?.getAttribute('alt'));
      // 「アイコン」「画像」のような、何の絵かを言わない alt は、絵の種類が分かるなら名前にしない（ゴミ箱の絵だと分からなくなる）
      if (/^(?:icon|image|img|アイコン|画像)$/i.test(t) && iconWords(el).length) t = '';
    }
    if (!t) t = norm(el.getAttribute('title'));
    return cut(t, 80);
  };

  /** 名前（name）が、例文・説明・いまの値から来たものか */
  const isSoft = (el: Element, name: string): boolean => {
    if (!name || (el as HTMLInputElement).labels?.length || norm(el.getAttribute('aria-label')) === name || lib.byIds(el, el.getAttribute('aria-labelledby') ?? '')) return false;
    if (controlTags.includes(el.tagName.toLowerCase())) return !el.matches('[type=submit],[type=button],[type=reset],[type=image]') && [el.getAttribute('placeholder'), el.getAttribute('title')].some((v) => norm(v) === name);
    return el.matches('[role=combobox],[aria-haspopup=listbox],[role=textbox],[role=searchbox],[contenteditable]:not([contenteditable=false])') || (el.matches('[role=switch]') && /^(?:on|off|オン|オフ|入|切)$/i.test(name));
  };
  const alsoOf = (el: Element, name: string): string[] | undefined => {
    const all = [...Array.from((el as HTMLInputElement).labels ?? []).map(labelText), norm(el.getAttribute('title')), norm(el.getAttribute('placeholder'))].filter((s) => s && s !== name).map((s) => cut(s, 80));
    return all.length ? all : undefined;
  };
  /** 名前を作っている文字を、要素の切れ目で分けたもの */
  const runsOf = (el: Element): string[] | undefined => {
    const labels = Array.from((el as HTMLInputElement).labels ?? []);
    const by = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((id) => (el.getRootNode() as Document).getElementById(id)).filter((e) => e !== null);
    const all: string[] = [];
    for (const box of by.length ? by : norm(el.getAttribute('aria-label')) ? [] : labels.length ? labels : [el]) {
      const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let n = texts.nextNode(); n && all.length < 12; n = texts.nextNode()) {
        const [text, own] = [norm(n.textContent), n.parentElement];
        if (text && own && !own.closest('script,style,select,textarea') && own.checkVisibility({ visibilityProperty: true })) all.push(cut(text, 80));
      }
    }
    return all.length > 1 ? all : undefined;
  };
  const groupsOf = (el: Element): string[] | undefined => {
    const all: string[] = [];
    for (let a = up(el); a && a !== document.body && all.length < 6; a = up(a)) {
      const label = lib.byIds(a, a.getAttribute('aria-labelledby') ?? '') || norm(a.getAttribute('aria-label'));
      if (label) all.push(cut(label, 80));
    }
    return all.length ? all : undefined;
  };

  const INTERACTIVE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=option],[role=combobox],[role=textbox],[role=searchbox],[role=spinbutton],[role=slider],[contenteditable=""],[contenteditable=true],[onclick],[tabindex]:not([tabindex="-1"])';

  const interactiveCount = new Map<Element, number>();
  const countInteractive = (a: Element) => {
    let n = interactiveCount.get(a);
    if (n === undefined) interactiveCount.set(a, (n = a.querySelectorAll(INTERACTIVE).length));
    return n;
  };
  const headingsIn = new Map<Element, Element[]>();
  const headingsOf = (box: Element) => {
    let hs = headingsIn.get(box);
    if (!hs) headingsIn.set(box, (hs = lib.headingsOf(box)));
    return hs;
  };

  // 要素を除いた「地の文」だけを取り出す（文脈探しの判定に使う）
  const plainText = (el: Element) => {
    const c = el.cloneNode(true) as Element;
    c.querySelectorAll(INTERACTIVE + ',[aria-hidden=true],script,style').forEach((n) => n.remove());
    return norm(c.textContent);
  };

  // 要素どうしの間に空白を入れてからテキストにする（<br> や隣り合うブロックがくっつかないように）
  const spacedText = (el: Element, drop: string) => {
    const c = el.cloneNode(true) as Element;
    c.querySelectorAll(drop).forEach((n) => n.remove());
    c.querySelectorAll('*').forEach((n) => n.after(' '));
    return norm(c.textContent);
  };

  /** まわりの文字に入れないもの */
  const UNSPOKEN = '[aria-hidden=true],script,style,select';
  // 価格や数量だけの文字（「$15.99」「¥1,200」「x 2」）。どの商品の行かの手がかりにならない
  const onlyFigures = (t: string) => (t.match(/\p{L}/gu) ?? []).length < 3;
  const look = (n: Element) => [n.tagName, n.getAttribute('type'), n.getAttribute('aria-label'), norm(n.textContent)].join('\u0001');
  /** box の中に、el と同じ見た目の、別の要素があるか */
  const holdsTwin = (box: Element, el: Element) => Array.from(box.querySelectorAll(INTERACTIVE)).some((n) => n !== el && !n.contains(el) && !el.contains(n) && look(n) === look(el));
  const ROW = 'li,tr,[role=row],[role=listitem]';
  /** 1つの答えを、何度も調べ直さない（行が何百もある表で、行の数の2乗の時間がかかるため） */
  const once = <T>(f: (el: Element) => T) => {
    const known = new Map<Element, T>();
    return (el: Element): T => {
      if (!known.has(el)) known.set(el, f(el));
      return known.get(el)!;
    };
  };
  /** 行の並びの中で、それぞれの見た目の要素がある行（いくつもの行にあれば null） */
  const rowOfLook = once((list) => {
    const at = new Map<string, Element | null>();
    for (const row of Array.from(list.children)) {
      for (const n of Array.from(row.querySelectorAll(INTERACTIVE))) {
        const k = look(n);
        const was = at.get(k);
        at.set(k, was === undefined || was === row ? row : null);
      }
    }
    return at;
  });
  const textOfRow = once((row) => (row.querySelector('select') ? spacedText(row, UNSPOKEN) : textOf(row)));
  /** 列の見出しの行（th が2つ以上ある行） */
  const headRows = once((table) => Array.from((table as HTMLTableElement).rows).filter((r) => Array.from(r.cells).filter((c) => c.tagName === 'TH').length > 1));
  /**
   * 操作がたくさん並ぶ行の文字（見えているものだけ）。名前のない要素（行を選ぶチェックボックスなど）と、
   * となりの行にも同じものがあるボタンにだけ付ける。行の中にさらに行があるもの（大きなメニューなど）は、行とみなさない
   */
  const rowText = (el: Element, name: string): string => {
    const row = up(el)?.closest(ROW);
    if (!row || row.querySelector(ROW)) return '';
    if (name && (!row.parentElement || rowOfLook(row.parentElement).get(look(el)) === row)) return '';
    const t = textOfRow(row);
    return t.length > 220 ? '' : norm(name ? t.replace(name, '') : t);
  };
  /** 同じ行に同じ見た目の要素が並ぶとき（「出勤」と「退勤」の「打刻」、権限の表のチェックボックス）、見分けるための列の見出し */
  const columnOf = (el: Element): string => {
    const cell = el.closest('td') as HTMLTableCellElement | null;
    const row = cell?.closest('tr');
    if (!cell || !row || !Array.from(row.cells).some((c) => c !== cell && holdsTwin(c, el))) return '';
    const heads = headRows(row.closest('table')!).find((r) => r !== row && r.cells.length === row.cells.length);
    const h = heads?.cells[cell.cellIndex];
    return h ? headingText(h) : '';
  };
  const unnamed = once((el) => !nameOf(el));
  /**
   * 一覧の全部の行を選ぶ、名前のないチェックボックスか。行の外（見出しの行や、一覧の上の帯）にあり、
   * あとに続く名前のないチェックボックスが、どれも別々の行に入っている
   */
  const picksAll = (el: Element): boolean => {
    if (roleOf(el) !== 'checkbox' || el.localName !== 'input') return false;
    const own = closest(el, ROW);
    if (own && !closest(el, 'thead,th')) return false;
    for (let a = up(el), depth = 0; a && a !== document.body && depth < 8; a = up(a), depth++) {
      const others = Array.from(a.querySelectorAll('input[type=checkbox]')).filter((b) => b !== el && unnamed(b));
      if (!others.length) continue;
      const at = others.map((b) => closest(b, ROW));
      return others.length > 1 && at.every((x) => x && x !== own) && new Set(at).size === at.length && Boolean(el.compareDocumentPosition(others[0]) & FOLLOWING);
    }
    return false;
  };
  /** 検索の言葉を入れる、名前のない欄か。欄が1つだけのフォームで、送るボタンが検索（虫めがねの絵を含む） */
  const searches = (el: Element): boolean => {
    if (el.localName !== 'input' || !/^(textbox|searchbox)$/.test(roleOf(el))) return false;
    if (closest(el, '[role=search],search')) return true;
    const form = (el as HTMLInputElement).form;
    if (!form || Array.from(form.elements).filter((x) => /^(input|textarea|select)$/.test(x.localName) && /^(textbox|searchbox|combobox)$/.test(roleOf(x)) && visible(x)).length > 1) return false;
    return Array.from(form.querySelectorAll('button,input[type=submit],[role=button]')).some((b) => /^(検索(する)?|search)$/i.test(nameOf(b)) || iconWords(b).includes('search-icon'));
  };
  /** 要素の近くの文字。欄の見出しと列の見出しを、先頭に足す（ほかの欄や列の見出しも一緒に入っていることがあるので、入っているだけでは足りない） */
  const aroundOf = (el: Element, name: string): string => {
    let t = nearOf(el, name);
    // 画面にない文字なので、かっこを付ける
    if (!name && picksAll(el)) return norm(`（一覧の全選択） ${t}`);
    if (!name && searches(el)) return norm(`（検索の欄） ${t}`);
    const beside = controlTags.includes(el.tagName.toLowerCase()) ? headingBeside(el)?.text : undefined;
    if (beside && beside !== name && !t.startsWith(beside)) t = `${beside} ${t}`;
    return norm(`${columnOf(el)} ${t}`);
  };
  /** 要素の近くの文字（切り詰めない。220文字まで） */
  const nearOf = (el: Element, name: string): string => {
    let a = up(el);
    let weak = '';
    // 同じボタンがほかにもある広さ（行やカードを並べた入れ物）か。そこまで広げると、どの行のボタンも同じ文字になり、見分けられない
    const holdsRows = (box: Element) => holdsTwin(box, el);
    for (let depth = 0; a && a !== document.body && depth < 6; depth++, a = up(a)) {
      // 操作できる要素をたくさん含む広い領域や、ヘッダー・フッターそのものの文字は手がかりにならないので使わない
      if (countInteractive(a) > 6) return weak || rowText(el, name);
      if (a.matches('header,footer,main,[role=banner],[role=contentinfo],[role=main]')) return weak;
      if (weak && holdsRows(a)) return weak;
      // 選択肢の文字は、まわりの文字に入れないので、長さにも数えない（選択肢の多いプルダウンの見出しが消える）
      if (textOf(a).length > 220 && (!a.querySelector('select') || spacedText(a, UNSPOKEN).length > 220)) return weak;
      const plain = plainText(a);
      if (plain.length >= 2 || /[\p{L}\p{N}]/u.test(plain)) {
        let t = spacedText(a, UNSPOKEN);
        if (name) t = norm(t.replace(name, ''));
        // 価格だけなら、商品名まで含む外側の要素をさらに探す
        if (onlyFigures(t)) {
          weak = t || weak;
          continue;
        }
        return t;
      }
    }
    return weak;
  };

  // 区画の見出し。el を渡したときは、el より前にある見出しだけを使う
  const headingOf = (box: Element, el?: Element): string => {
    const label = lib.labelOf(box);
    if (label !== undefined) return label;
    let hs = headingsOf(box);
    if (el) hs = hs.filter((h) => h.compareDocumentPosition(el) & FOLLOWING);
    const h = el ? hs[hs.length - 1] : hs[0];
    return h ? cut(textOf(h), 40) : '';
  };

  const sectionOf = (el: Element): string => {
    const parts: string[] = [];
    let a = up(el);
    // 見出しとの前後を比べる相手（Shadow DOM の外の区画と比べるときは、その部品のホスト）
    let at = el;
    while (a && a !== document.body && parts.length < 2) {
      while (rootOf(at) !== rootOf(a) && up(at)) at = up(at)!;
      if (a.matches('fieldset,section,[role=region],form,nav,aside,dialog,[role=dialog],[role=alertdialog],[role=tabpanel],table')) {
        const h = headingOf(a, at);
        if (h && !parts.includes(h)) parts.push(h);
      }
      a = up(a);
    }
    const joined = parts.join(' ＞ ');
    const all = parts.map(whole).join(' ＞ ');
    if (all !== joined) wholes[joined] = all;
    return joined;
  };

  const regionOf = (el: Element): string => {
    const d = closest(el, 'dialog,[role=dialog],[role=alertdialog]');
    if (d) return 'ダイアログ';
    if (closest(el, 'header,[role=banner]')) return 'ヘッダー';
    if (closest(el, 'footer,[role=contentinfo]')) return 'フッター';
    const nav = closest(el, 'nav,[role=navigation]');
    if (nav) return norm(nav.getAttribute('aria-label')) || 'ナビゲーション';
    return 'メイン';
  };

  // リンクの行き先を短く表す
  const hrefOf = (dest: string | undefined): string | undefined => {
    if (!dest) return undefined;
    const u = new URL(dest);
    if (u.origin !== location.origin) return u.host;
    if (u.pathname === location.pathname && u.search === location.search && u.hash.length <= 1) return '（この画面）';
    return cut(u.pathname + u.search + (u.hash.length > 1 ? u.hash : ''), 40);
  };
  // id・name・クラス名などのうち、意味の分かる英単語だけを手がかりにする（自動生成の値は捨てる）
  const SEMANTIC = /(delete|remove|trash|destroy|danger|cancel|close|dismiss|submit|edit|update|save|search|cart|checkout|login|logout|signin|signout|signup|register|next|prev|back|confirm|apply|coupon|subscribe|favorite|wishlist|qty|quantity|add)/i;
  const wordy = (v: string) => /^[a-z][a-z0-9_-]{1,47}$/i.test(v) && !/\d{3,}/.test(v) && /[a-z]{3,}/i.test(v);
  const shownOf = (el: Element, name: string): string | undefined => {
    // 入力欄とプルダウンの中の文字（選択肢など）は、名前を付け替えた文字ではないので見ない
    if (el.matches('select, textarea, input, [role=combobox], [role=listbox], [role=textbox], [role=spinbutton], [role=slider]')) return undefined;
    const t = cut(norm(lib.textOf(el)), 40);
    return t && t !== norm(name) ? t : undefined;
  };
  /**
   * 入力欄のあるフォームを送るボタン（1つに決まるときだけ）。同じ名前のタブやリンクと、見分けられるようにする。
   * 送信の種類のボタンがなければ、フォームに1つだけのボタンを、送るボタンとみなす（クリックの処理で送る作り）
   */
  const senders = new Map<Element, Element | undefined>();
  const senderOf = (form: HTMLFormElement): Element | undefined => {
    if (!senders.has(form)) {
      const parts = Array.from(form.elements).filter(visible);
      const fillable = parts.some((x) => controlTags.includes(x.tagName.toLowerCase()) && ['textbox', 'searchbox', 'spinbutton', 'combobox', 'listbox'].includes(roleOf(x)));
      const pressed = parts.filter((x) => x.matches('button,input[type=submit],input[type=button],input[type=image]') && (x as HTMLButtonElement).type !== 'reset');
      const submits = pressed.filter((x) => ['submit', 'image'].includes((x as HTMLButtonElement).type));
      const found = submits.length ? submits : pressed;
      senders.set(form, fillable && found.length === 1 ? found[0] : undefined);
    }
    return senders.get(form);
  };
  const sends = (el: Element): boolean => {
    const form = el.matches('button,input') ? (el as HTMLButtonElement).form : null;
    return !!form && senderOf(form) === el;
  };
  const hintsOf = (el: Element, name: string): string[] => {
    const out: string[] = [];
    const push = (v: string | null | undefined) => {
      if (v && wordy(v) && !out.includes(v)) out.push(v);
    };
    if (name.length <= 3) for (const w of iconWords(el)) out.push(w);
    const devName = el.getAttribute('name');
    push(devName);
    // 角かっこの付いた名前（item[start_at]）は、最後のかっこの中。見分ける手がかりのない、名前のない欄にだけ使う
    const inner = devName?.match(/\[([^\][]+)\]$/)?.[1] ?? '';
    if (!name && (inner.match(/\d/g) ?? []).length < 3) push(inner);
    if (el.id && SEMANTIC.test(el.id)) push(el.id);
    for (const c of Array.from(el.classList)) if (SEMANTIC.test(c)) push(c);
    const form = (el as HTMLButtonElement).form;
    const isSubmit = (el.tagName === 'BUTTON' && ((el as HTMLButtonElement).type || 'submit') === 'submit') || (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'submit');
    if (form && isSubmit) {
      const action = el.getAttribute('formaction') ?? form.getAttribute('action');
      if (action) {
        try {
          push(new URL(action, location.href).pathname.replace(/^\//, '').replace(/\//g, '-') || undefined);
        } catch {
          // 解釈できない送信先は使わない
        }
      }
    }
    return out.slice(0, 3);
  };

  // 要素が指すものの番号。テストや計測のための番号は、指すものと関わりなく付くので使わない
  const itemOf = (el: Element): Candidate['item'] => {
    const attrs = Array.from(el.attributes).filter((a) => (/^data-/.test(a.name) && !/^data-jev-/.test(a.name)) || /^on/.test(a.name) || ['href', 'name', 'value', 'type', 'formaction'].includes(a.name));
    const ids = attrs.filter((a) => /^data-([\w-]*-)?id$/.test(a.name) && !/test|track|gtm|analytics|-qa-|-cy-/.test(a.name) && a.value);
    const line = (list: Attr[]) => JSON.stringify(list.map((a) => [a.name, a.value]).sort());
    return ids.length ? { id: line(ids), all: line(attrs) } : undefined;
  };

  // 開いているモーダル（最後に現れたものを最前面とみなす）
  const modals = lib.openModals();
  const top = modals[modals.length - 1];

  const all = deepAll(INTERACTIVE).filter((el) => visible(el) || labelVisible(el) || lib.skinOf(el));
  // クリックで動くのに、ボタンやリンクとして書かれていない要素（div や span にクリック処理を付けただけのもの）。
  // マウスを乗せると指の形になる範囲の起点を拾う。ほかの操作できる要素を含むもの・含まれるもの、広すぎるものは除く
  /** ドラッグで動かせる要素か（draggable の印か、つかむ形のカーソル） */
  const grabs = (el: Element) => el.getAttribute('draggable') === 'true' || /^(-webkit-)?grab$|^move$/.test(getComputedStyle(el).cursor);
  const POINTER_TAGS = 'div,span,p,li,i,svg,img,td,th,a:not([href]),h2,h3,h4,h5,h6,dt,dd,figure';
  const area = innerWidth * innerHeight;
  // body のない文書（SVG など）では、根の要素から探す
  for (const el of deepAll(POINTER_TAGS, document.body ?? document.documentElement)) {
    if (closest(el, INTERACTIVE + ',label,[aria-hidden=true]')) continue;
    const points = (x: Element) => getComputedStyle(x).cursor === 'pointer';
    const like = points(el) ? points : grabs(el) ? grabs : undefined;
    if (!like) continue;
    // カーソルの形は、中の要素に受け継がれる。draggable の印は受け継がれないので、その要素が起点
    const parent = up(el);
    if (parent && like(parent) && el.getAttribute('draggable') !== 'true') continue;
    if (el.querySelector(INTERACTIVE)) continue;
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width * r.height > area * 0.15) continue;
    all.push(el);
  }
  // 手順の言葉と同じ文字の、行やカード。その名前の操作できる要素があれば、足さない
  const spots = new Map<Element, string>();
  for (const label of opts.labels ?? []) {
    const want = lib.key(label);
    if (!want || all.some((el) => lib.key(nameOf(el)) === want)) continue;
    const has = (el: Element) => lib.key(lib.textOf(el)).includes(want);
    const found: Element[] = [];
    // その文字を含む、いちばん内側の要素
    const dig = (el: Element) => {
      const kids = lib.kidsOf(el).filter((n): n is Element => n.nodeType === 1 && has(n as Element));
      if (kids.length) kids.forEach(dig);
      else if (visible(el) && !closest(el, 'input,select,textarea,option')) found.push(el);
    };
    if (document.body && has(document.body)) dig(document.body);
    const same = found.filter((el) => lib.key(lib.textOf(el)) === want);
    for (const el of (same.length ? same : found).slice(0, 20)) spots.set(el, cut(textOf(el), 80));
  }
  // 右クリックで出たメニュー（context-menu.ts が印を付けたもの）の項目。いちばん内側の文字ごとに拾う（項目の右に添えた、キーの組み合わせは除く）
  const menus = deepAll('[data-jev-menu]').filter(visible);
  const inMenu = (el: Element) => menus.some((m) => within(m, el));
  for (const menu of menus) {
    const dig = (el: Element) => {
      if (all.includes(el) || !visible(el)) return;
      const kids = lib.kidsOf(el);
      const text = textOf(el);
      if (el !== menu && kids.some((n) => n.nodeType === 3 && norm(n.textContent))) {
        if (text.length <= 80 && !/^(?:F\d{1,2}|[⌘⇧⌥⌃].*|(?:ctrl|control|shift|alt|option|cmd|command|meta)\s*[+-].*)$/i.test(text)) spots.set(el, text);
      } else kids.forEach((n) => n.nodeType === 1 && dig(n as Element));
    };
    dig(menu);
  }
  for (const el of spots.keys()) if (!all.includes(el)) all.push(el);
  const menuNames = new Set(menus.length ? all.filter(inMenu).map((el) => lib.key(spots.get(el) ?? nameOf(el))) : []);
  if (lib.hasShadow) {
    // Shadow DOM をまたぐ前後は compareDocumentPosition では決まらないので、画面をたどった順に並べる
    const order = new Map(deepAll('*').map((el, n) => [el, n]));
    all.sort((a, b) => order.get(a)! - order.get(b)!);
  } else all.sort((a, b) => (a === b ? 0 : a.compareDocumentPosition(b) & FOLLOWING ? -1 : 1));
  // 前に読んだときの id。続けて読んだ2つの画面で、同じ要素かどうかを見分けるのに使う
  const wasIds = all.map((el) => el.getAttribute('data-jev-id') ?? undefined);
  deepAll('[data-jev-id]').forEach((n) => n.removeAttribute('data-jev-id'));
  const candidates: (Candidate & { hints: string[] })[] = [];
  let i = 0;
  for (const [k, el] of all.entries()) {
    if (candidates.length >= opts.maxCandidates) break;
    const role = roleOf(el);
    const tag = el.tagName.toLowerCase();
    const name = spots.get(el) ?? nameOf(el);
    if (!name && role === 'generic') continue;
    // リンクの中に同じ名前のボタンが入れ子になっている（<a><button>Test Cases</button></a>）なら、外側だけを数える
    const above = up(el);
    const outer = above && closest(above, INTERACTIVE);
    if (outer && outer.hasAttribute('data-jev-id') && nameOf(outer) === name) continue;
    const id = `${opts.prefix}e${++i}`;
    el.setAttribute('data-jev-id', id);
    const dest = destOf(el);
    // スライダーのつまみは、値を書いて動かす
    const drag = role !== 'slider' && grabs(el);
    const states: string[] = [];
    const h = el as HTMLInputElement;
    if (h.disabled || el.getAttribute('aria-disabled') === 'true') states.push('無効');
    if ((role === 'checkbox' || role === 'radio') && tag === 'input') states.push(h.checked ? 'チェックあり' : 'チェックなし');
    const ac = el.getAttribute('aria-checked');
    if (ac) states.push(ac === 'true' ? 'オン' : 'オフ');
    if (el.getAttribute('aria-pressed') === 'true') states.push('押下中');
    if (el.getAttribute('aria-selected') === 'true') states.push('選択中');
    if (el.getAttribute('aria-expanded')) states.push(el.getAttribute('aria-expanded') === 'true' ? '展開' : '折りたたみ');
    if (el.getAttribute('aria-current')) states.push('現在地');
    let value: string | undefined;
    let options: string[] | undefined;
    if (tag === 'select') {
      const s = el as HTMLSelectElement;
      options = Array.from(s.options).map((o) => norm(o.text));
      value = norm(s.selectedOptions[0]?.text);
    } else if ((tag === 'input' && !['checkbox', 'radio', 'submit', 'button'].includes(h.type)) || tag === 'textarea') {
      value = h.type === 'password' ? (h.value ? '●●●' : '') : cut(norm(h.value), 200);
    }
    let range: string | undefined;
    if (role === 'slider') {
      const native = tag === 'input';
      // 自前で描かれたスライダーの値（「30.0」は「30」と読む）
      if (!native) value = cut(norm(el.getAttribute('aria-valuetext')) || (el.hasAttribute('aria-valuenow') ? String(Number(el.getAttribute('aria-valuenow'))) : ''), 200);
      const edge = (a: string, none: number) => Number(el.getAttribute(native ? a : `aria-value${a}`) || none);
      range = `${edge('min', 0)}〜${edge('max', 100)}`;
    }
    const around = aroundOf(el, name);
    const context = cut(around, 70);
    const section = sectionOf(el);
    const href = hrefOf(dest);
    const shown = shownOf(el, name);
    candidates.push({
      id, was: wasIds[k], role, name, tag,
      context,
      around,
      section,
      region: inMenu(el) ? opts.menuRegion : regionOf(el),
      states, value, options,
      inModal: top ? within(top, el) : false,
      // メニューが開いている間は、項目と同じ名前の裏の要素より、項目を選ぶ
      blocked: (top ? !within(top, el) : false) || (menuNames.has(lib.key(name)) && !inMenu(el)),
      order: i,
      qa: el.getAttribute('data-qa') ?? undefined,
      attrId: el.id || undefined,
      attrName: el.getAttribute('name') ?? undefined,
      inputType: tag === 'input' ? h.type : undefined,
      toggle: el.hasAttribute('aria-pressed') || undefined,
      href,
      dest,
      hints: hintsOf(el, name),
      sends: sends(el) || undefined,
      ...(drag ? { drag } : {}),
      ...(range ? { range } : {}),
      item: itemOf(el),
      shown,
      ...(isSoft(el, name) ? { soft: true as const } : {}),
      also: alsoOf(el, name),
      runs: runsOf(el),
      groups: groupsOf(el),
      uncut: uncutOf({ name, context, section, value, shown, href }),
    });
  }

  const headings = deepAll('h1,h2').filter(visible).map(textOf).filter(Boolean).slice(0, 8);
  const seen = (el: Element) => {
    const r = el.getBoundingClientRect();
    return visible(el) && r.width > 1 && r.height > 1;
  };
  const alerts = deepAll('[role=alert],[role=status]').filter(seen).map(textOf).filter(Boolean).slice(0, 5);
  // 本文はダイアログが開いていても裏の画面のぶんを残す（ダイアログの文字は先頭に付ける）
  const mainEl = deepAll('main')[0] ?? document.body ?? document.documentElement;
  const heading = top ? headingOf(top) : '';
  const title = top ? heading || cut(textOf(top), 40) : '';
  const fullText = lib.textOf(document.body ?? document.documentElement).split('\n').map(norm).filter(Boolean).join('\n');
  // 入力欄の値やチェックの状態は innerText に出てこないので、本文の前に並べておく（「数量が2になっている」などを判定できるように）
  const mainText = textOf(mainEl);
  /** 本文。all なら、どこも切り詰めない */
  const textFor = (all: boolean): string => {
    const part = (s: string, n: number) => (all ? whole(s) : s.slice(0, n));
    const modalText = top ? `［ダイアログ「${all ? whole(heading) : heading}」］${part(textOf(top), 300)}\n` : '';
    const values: string[] = [];
    for (const c of candidates) {
      if (c.region === 'ヘッダー' || c.region === 'フッター' || (top && !c.inModal && within(mainEl, top))) continue;
      const name = all ? whole(c.name) : c.name;
      const label = c.context && c.context !== c.name && !c.name.includes(c.context.slice(0, 6)) ? `${name}（${part(c.context, 24)}）` : name;
      if (c.value && c.value !== '●●●' && c.role !== 'combobox') values.push(`${label}=${part(c.value, 30)}`);
      else if (c.role === 'combobox' && c.value && c.options && c.value !== c.options[0]) values.push(`${label}=${c.value}`);
      else if (c.states.includes('チェックあり') || c.states.includes('オン')) values.push(`${label}: ${c.role === 'radio' ? '選択' : 'オン'}`);
    }
    const valueText = values.length ? `［入力値］${part(values.join(' ／ '), 400)}\n` : '';
    return (modalText + valueText + mainText).slice(0, all ? opts.maxText + 1000 : opts.maxText);
  };
  const text = textFor(false);
  const uncutText = textFor(true);
  return {
    url: location.href,
    title: document.title,
    headings,
    alerts,
    modal: top ? { title, role: top.getAttribute('role') ?? 'dialog', uncut: whole(title) === title ? undefined : whole(title), text: norm(lib.textOf(top)), said: lib.saidIn(top) } : undefined,
    candidates,
    text,
    uncutText: uncutText === text ? undefined : uncutText,
    fullText,
    /** iframe ごとの、開いているダイアログの中にあるか（ダイアログがなければ undefined）と、横や上にある見出し */
    frames: Array.from(document.querySelectorAll('iframe,frame')).map((f) => ({ inModal: top && within(top, f), heading: headingBeside(f)?.text ?? '' })),
  };
}

const extract = inPage(extractInPage);

/** 1行で見せる文字から、改行と制御文字を除く。画面の側で細工した題や名前の改行が、画面の説明の別の行に見えないように */
const line = (s: string) => String(s).replace(/[\s\p{Cc}]+/gu, ' ').trim();

/** 枠の中の文字は、1つにつき何文字まで、画面の本文に足すか */
const FRAME_TEXT = 300;

type SnapshotOptions = { maxText?: number; maxCandidates?: number; /** この文字の要素は、ボタンやリンクでなくても候補に入れる（ダブルクリックや右クリックの相手の、行やカード） */ labels?: string[]; /** 画面が答えないとき、待つのをやめるまでの長さ */ ms?: number; /** 開いてよいサイト。ほかのサイトの枠は読まない */ allowOrigins?: string[]; /** labels が環境変数の値のとき、渡してよいサイト。ほかのサイトの枠には、labels を渡さずに読む */ envSites?: readonly string[] };

/** 画面の要約と、操作できる要素を読む。見えている埋め込みの枠（iframe）の中の要素も、後ろに足す */
export async function takeSnapshot(page: Page, opts: SnapshotOptions = {}): Promise<PageSnapshot> {
  const { maxText = 1200, maxCandidates = 3000 } = opts;
  // 手順の途中で、ほかのサイトの画面に移っていることもある
  const read = async (at: Page | Frame, arg: Omit<ExtractOptions, 'labels'>, ms: number | undefined, withheld: () => boolean) => {
    if (!opts.labels || !opts.envSites) return readPage(at, extract, { ...arg, labels: opts.labels }, ms);
    return (await readPage(at, extract, { ...arg, labels: opts.labels }, ms, () => !withheld())) ?? readPage(at, extract, arg, ms);
  };
  const { frames, ...top } = await read(page, { maxText, maxCandidates, prefix: '', menuRegion: MENU_REGION }, opts.ms, () => withheldFrom(page.mainFrame(), opts.envSites));
  const snap = tidy(top);
  const { got } = await readFrames(page, { allowOrigins: opts.allowOrigins }, async (at, ms) => {
    const { frames: _, ...inner } = await read(at.frame, { maxText: FRAME_TEXT, maxCandidates, prefix: `f${at.no}_`, menuRegion: MENU_REGION }, ms, () => withheldAround(page, at.frame, opts.envSites));
    return tidy(inner);
  });
  if (!got.length) return snap;
  const inner = got.map(({ at, value }) => ({ at, value, region: line(`枠: ${frameName(at, value.title)}`) }));
  const textWith = (of: (s: PageSnapshot) => string) => [of(snap), ...inner.filter((f) => of(f.value)).map((f) => `［${f.region}］${of(f.value)}`)].join('\n');
  const text = textWith((s) => s.text);
  const uncut = textWith((s) => s.uncutText ?? s.text);
  return {
    ...snap,
    alerts: [...snap.alerts, ...inner.flatMap((f) => f.value.alerts)].slice(0, 5),
    candidates: [...snap.candidates, ...inner.flatMap(({ at, value, region }) => {
      const { inModal, heading = '' } = frames[at.outer] ?? {};
      // 文章の編集欄（CKEditor など）は、枠の body がそのまま入力欄で、名前は枠の外にある
      const named = (c: Candidate) => (c.tag === 'body' ? { ...c, name: line((at.path.length === 1 && heading) || frameName(at, value.title)), shown: undefined, uncut: undefined } : c);
      return value.candidates.map(named).map((c) => ({ ...c, frame: at.path, region, inModal: inModal ?? c.inModal, blocked: c.blocked || inModal === false }));
    })].slice(0, maxCandidates).map((c, order) => ({ ...c, order })),
    text,
    uncutText: uncut === text ? undefined : uncut,
    fullText: textWith((s) => s.fullText),
  };
}

/**
 * 許可したサイトの画面だけを読む。確かめてから読み終えるまでのあいだに移ることがあるので、読んだ画面の URL で確かめ、
 * 許可していないサイトの画面なら、その理由を投げる（枠も、許可していないサイトのものは読まない）
 */
export async function takeAllowed(page: Page, allowOrigins: string[] | undefined, opts: Omit<SnapshotOptions, 'allowOrigins'> = {}): Promise<PageSnapshot> {
  const snap = await takeSnapshot(page, { ...opts, allowOrigins });
  const refused = refusedOrigin(snap.url, allowOrigins);
  if (refused) throw new Error(refused);
  return snap;
}

const tidy = (snap: PageSnapshot): PageSnapshot => {
  return {
    ...snap,
    title: line(snap.title),
    headings: snap.headings.map(line),
    alerts: snap.alerts.map(line),
    modal: snap.modal && { title: line(snap.modal.title), role: line(snap.modal.role), uncut: snap.modal.uncut === undefined ? undefined : line(snap.modal.uncut), text: snap.modal.text, said: snap.modal.said },
    candidates: snap.candidates.map((c) => ({
      ...c,
      role: line(c.role), name: line(c.name), context: line(c.context), section: line(c.section), region: line(c.region),
      value: c.value === undefined ? undefined : line(c.value),
      options: c.options?.map(line),
      hints: c.hints?.map(line),
      shown: c.shown === undefined ? undefined : line(c.shown),
      also: c.also?.map(line),
      runs: c.runs?.map(line),
      groups: c.groups?.map(line),
      uncut: c.uncut && mapStrings(c.uncut, line),
    })),
  };
};

/**
 * 画面の指紋。クリックの前後で比べて、画面が何か変わったかを見る（モデルは呼ばない）。
 * URL・題名・表示されている文字・開いているダイアログの数・操作できる要素の並び（役割・名前・状態・表示されているか）と、各要素の class・style・画像の src を
 * ページの中で1回で集め、FNV-1a の32ビットのハッシュと長さを「長さ:ハッシュ」で返す。
 * 見せるモードの字幕（jev-show-overlay）の中は入れない。遷移の途中などで読めないときは undefined。
 * 埋め込みの枠は、同じサイトのものと、操作したことのあるサイト（used）のものの中も見る
 */
export async function fingerprint(page: Page, ms?: number, used?: ReadonlySet<string>): Promise<string | undefined> {
  try {
    const top = await answered(page.evaluate(fingerprintIn, undefined), ms);
    const inner = await readFrames(page, { accept: watched(page, used), ms: FRAME_QUICK_MS }, (at) => at.frame.evaluate(fingerprintIn, undefined));
    return [top, ...inner.got.map(({ at, value }) => `${at.no}=${value}`)].join(' ');
  } catch (e) {
    if (e instanceof PageStuckError) throw e;
    return undefined;
  }
}

// ブラウザ内で実行する関数。外部の変数を参照しないこと（共通の部品は lib から使う）。
const fingerprintIn = inPage((lib: InPage) => {
  const HOST = 'jev-show-overlay';
  const { deepAll } = lib;
  const parts: string[] = [location.href, document.title, document.body ? lib.textOf(document.body) : ''];
  const drawn = (el: Element) => el.getClientRects().length > 0;
  parts.push(String(deepAll('dialog[open], [role=dialog], [role=alertdialog]').filter((d) => !d.closest(HOST) && drawn(d)).length));
  const ATTRS = ['role', 'aria-label', 'title', 'aria-expanded', 'aria-selected', 'aria-pressed', 'aria-checked', 'aria-current', 'disabled', 'open'];
  for (const el of deepAll('a[href],button,input,select,textarea,summary,details,[role],[tabindex],[aria-label]')) {
    if (el.closest(HOST)) continue;
    let s = el.tagName + (drawn(el) ? '' : '#');
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v !== null) s += `|${a}=${v}`;
    }
    if (el instanceof HTMLInputElement) s += `|v=${el.value}|c=${el.checked}`;
    else if (el instanceof HTMLTextAreaElement) s += `|v=${el.value}`;
    else if (el instanceof HTMLSelectElement) s += `|i=${el.selectedIndex}`;
    parts.push(s);
  }
  // class と style だけで開閉や選択を見せる画面（アコーディオン、選んだカード、引き出し）と、画像の差し替えも見る
  for (const el of document.body ? deepAll('*', document.body) : []) {
    if (el.localName === HOST) continue;
    const c = el.getAttribute('class');
    const st = el.getAttribute('style');
    const src = el.localName === 'img' ? (el as HTMLImageElement).currentSrc || el.getAttribute('src') : null;
    if (c || st || src) parts.push(`${c ?? ''}|${st ?? ''}|${src ?? ''}`);
  }
  const text = parts.join('\u0001');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${text.length}:${(h >>> 0).toString(16)}`;
});

const shownIn = onElement((el, lib) => (el.matches('select, textarea, input, [role=combobox], [role=listbox], [role=textbox], [role=spinbutton], [role=slider]') ? '' : lib.norm(lib.textOf(el)).slice(0, 40)));

/** 見えている文字（40字まで）。入力欄とプルダウンは、中の文字が名前を付け替えた文字ではないので空にする（候補の shown と同じ） */
export async function shownTextOf(locator: Locator): Promise<string> {
  return locator
    .evaluate(shownIn, undefined, { timeout: 1000 })
    .catch(() => '');
}

/**
 * 要素のアクセシブルネーム。アクセシビリティツリーの1行目（`- button "削除"`）から取り、
 * 取れなければ aria-label・表示テキスト・value・title の順に読む。読めなければ空文字
 */
export async function nameOf(locator: Locator): Promise<string> {
  const aria = await locator.ariaSnapshot({ timeout: 1000 }).catch(() => '');
  const m = aria.split('\n')[0].match(/^- [\w-]+ "((?:[^"\\]|\\.)*)"/);
  if (m) return m[1].replace(/\\(.)/g, '$1');
  return locator
    .evaluate((el) => el.getAttribute('aria-label') || (el as HTMLElement).innerText?.trim() || (el instanceof HTMLInputElement && el.value) || el.getAttribute('title') || '', undefined, { timeout: 1000 })
    .catch(() => '');
}

/** 要素がほかの要素（ポップアップなど）に覆われていないか確かめる */
export async function occlusion(locator: Locator): Promise<{ covered: boolean; inModal?: boolean }> {
  return locator.evaluate(occlusionOf, undefined, { timeout: 2000 });
}

const occlusionOf = onElement((target, { within, closest, intoView, skinOf }): { covered: boolean; inModal?: boolean } => {
  // 本体を見えなくしたチェックボックスは、押す先のラベルが覆われていないかを見る
  let el = target;
  const box0 = el.getBoundingClientRect();
  const label = (el as HTMLInputElement).labels?.[0];
  if (label && (box0.width === 0 || box0.height === 0)) el = label;
  intoView(el);
  const r = el.getBoundingClientRect();
  const x = r.left + Math.min(r.width / 2, r.width - 1);
  const y = r.top + Math.min(r.height / 2, r.height - 1);
  // document からは、Shadow DOM の中の要素は部品（ホスト）に見えるので、中までたどる
  let topEl = document.elementFromPoint(x, y);
  for (let i = 0; topEl?.shadowRoot && i < 10; i++) {
    const inner = topEl.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === topEl) break;
    topEl = inner;
  }
  if (!topEl || topEl === el || within(el, topEl) || within(topEl, el)) return { covered: false };
  // label に包まれた input など、クリックが要素に届く場合は覆われていないとみなす
  // 本体が透明で、見た目を描く要素のほうが手前にある
  const skin = skinOf(target);
  if (skin && within(skin.box, topEl)) return { covered: false };
  const over = topEl.closest('label');
  if (over && (within(over, target) || (over as HTMLLabelElement).control === target)) return { covered: false };
  const box = closest(topEl, 'dialog,[role=dialog],[role=alertdialog],.overlay,[class*=modal],[class*=overlay],[class*=popup]');
  return { covered: true, inModal: Boolean(box) };
});

/**
 * 要素を画面に入れる。スクロールしたら画面が描き直されたとき（見えている行だけを描き、同じ要素を別の行に使い回す一覧など）は true。
 * 要素が別のものに変わっていることがあるので、呼び出し側は、同じものかを確かめ直してから操作する
 */
export async function bringIntoView(locator: Locator): Promise<boolean> {
  return locator.evaluate(bringIn, undefined, { timeout: 2000 }).catch(() => false);
}

const bringIn = onElement(async (target, { intoView }): Promise<boolean> => {
  const box = target.getBoundingClientRect();
  const el = (box.width === 0 || box.height === 0) && (target as HTMLInputElement).labels?.[0] || target;
  let redrawn = false;
  const mo = new MutationObserver(() => { redrawn = true; });
  for (const root of new Set([document, target.getRootNode()])) mo.observe(root, { subtree: true, childList: true, characterData: true });
  if (intoView(el)) {
    // スクロールの知らせが届いて、描き直すまでの数フレームを待つ（描画が止まっている画面では、時間で打ち切る）
    for (let i = 0; i < 3; i++) await new Promise<void>((done) => { setTimeout(done, 100); requestAnimationFrame(() => done()); });
  } else redrawn = false;
  mo.disconnect();
  return redrawn;
});

/**
 * 画面に要素が足されるか取り除かれるまで、最大 maxMs 待つ。変わったら true。
 * 描画の途中で要素が見つからなかったときに、待てば出てくるかどうかを見分けるのに使う
 */
export async function waitForChange(page: Page, maxMs: number): Promise<boolean> {
  const changed = (at: Page | Frame) => at.evaluate(changedIn, maxMs);
  try {
    const top = answered(changed(page), maxMs + PAGE_TIMEOUT_MS);
    if (page.frames().length < 2) return await top;
    // どれかの枠で先に変わったら、それで決める。変わらなければ、外側の答えを待つ。枠が切り替わったのも、変わったと数える
    const inner = readFrames(page, { ms: maxMs + FRAME_QUICK_MS }, (at) => ready(at.frame).then(() => changed(at.frame).catch(() => true))).then(({ got }) => got.some((g) => g.value));
    const first = await Promise.race([top, inner.then((v) => v || top)]);
    return first;
  } catch (e) {
    if (e instanceof PageStuckError) throw e;
    // 待っている間に遷移した
    return true;
  }
}

// ブラウザ内で実行する関数。外部の変数を参照しないこと。
const changedIn = (maxMs: number) => new Promise<boolean>((resolve) => {
  const mo = new MutationObserver((records) => {
    if (records.some((r) => [...r.addedNodes, ...r.removedNodes].some((n) => n.nodeType === 1))) finish(true);
  });
  const cap = setTimeout(() => finish(false), maxMs);
  mo.observe(document, { subtree: true, childList: true });
  function finish(v: boolean) {
    mo.disconnect();
    clearTimeout(cap);
    resolve(v);
  }
});

/** 枠の答えを待つ長さ（ミリ秒）。落ち着いたか・変わったかを、操作のたびに見るので短くする */
export const FRAME_QUICK_MS = 300;
/** 枠が答えるか。長く待つ問い合わせの前に見る */
const ready = (frame: Frame) => answered(frame.evaluate(() => 0), FRAME_QUICK_MS);

/**
 * ページが落ち着くまで待つ。DOM の変化が quietMs 止まったら、1秒以内に終わるアニメーション（質問の切り替えで
 * 前の質問が消えていく、など）も終わるのを待ち、また DOM の変化が止まるのを待つ。全体で maxMs まで。
 * 繰り返し続くアニメーション（読み込み中の回転など）、終わるまで1秒より長いもの（数秒後に消える通知など）、
 * 色や影だけを変えるものは待たない。画面が ms を過ぎても答えなければ、PageStuckError
 */
export async function settle(page: Page, { quietMs = 120, maxMs = 2500, ms = PAGE_TIMEOUT_MS, used }: { quietMs?: number; maxMs?: number; ms?: number; /** 操作したことのある、枠の中のサイト */ used?: ReadonlySet<string> } = {}): Promise<void> {
  await page.waitForLoadState('domcontentloaded', { timeout: ms }).catch(() => {});
  try {
    await Promise.all([
      answered(page.evaluate(settledIn, { quietMs, maxMs }), maxMs + ms),
      readFrames(page, { accept: watched(page, used), ms: maxMs + FRAME_QUICK_MS * 2 }, (at) => ready(at.frame).then(() => at.frame.evaluate(settledIn, { quietMs, maxMs }))),
    ]);
  } catch (e) {
    if (e instanceof PageStuckError) throw e;
    // 待っている間に遷移した
    await page.waitForLoadState('domcontentloaded', { timeout: ms }).catch(() => {});
  }
}

// ブラウザ内で実行する関数。外部の変数を参照しないこと。
const settledIn = ({ quietMs, maxMs }: { quietMs: number; maxMs: number }) => new Promise<void>((resolve) => {
  const end = performance.now() + maxMs;
  const quiet = () => new Promise<void>((done) => {
    let timer = setTimeout(finish, quietMs);
    const cap = setTimeout(finish, Math.max(0, end - performance.now()));
    const mo = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(finish, quietMs);
    });
    mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    function finish() {
      mo.disconnect();
      clearTimeout(timer);
      clearTimeout(cap);
      done();
    }
  });
  // 色・影・枠線の色だけを変えるアニメーション（押したボタンの色が変わる、など）は、
  // 画面に出ている内容も位置も変えないので待たない。透明度・移動・大きさが変わるものは、どの要素でも待つ
  const COSMETIC = /^(color|background-color|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?-color|box-shadow|text-shadow|outline-color|outline-offset|outline-width|text-decoration-color|caret-color|fill|stroke|accent-color)$/;
  const kebab = (p: string) => p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  const cosmetic = (a: Animation) => {
    if ('transitionProperty' in a) return COSMETIC.test(String((a as Animation & { transitionProperty: string }).transitionProperty));
    const props = new Set<string>();
    for (const k of (a.effect as KeyframeEffect | null)?.getKeyframes() ?? []) {
      for (const p of Object.keys(k)) if (!['offset', 'computedOffset', 'easing', 'composite'].includes(p)) props.add(kebab(p));
    }
    return props.size > 0 && [...props].every((p) => COSMETIC.test(p));
  };
  const ending = () => document.getAnimations().filter((a) => {
    if (a.playState !== 'running' || cosmetic(a)) return false;
    const t = a.effect?.getComputedTiming();
    const left = Number(t?.endTime ?? Infinity) - Number(t?.localTime ?? 0);
    return Number.isFinite(left) && left <= 1000;
  });
  (async () => {
    await quiet();
    for (let i = 0; i < 3 && performance.now() < end; i++) {
      // アニメーションが始まるのは次の描画からなので、1フレーム待ってから調べる
      await new Promise((r) => requestAnimationFrame(() => r(undefined)));
      const running = ending();
      if (!running.length) break;
      await Promise.race([Promise.all(running.map((a) => a.finished.catch(() => undefined))), new Promise((r) => setTimeout(r, Math.max(0, end - performance.now())))]);
      await quiet();
    }
    resolve();
  })();
});
