// 画面の文字を読む（文字の確かめ用）
//
// - 区画・欄の指定（「［審査の結果］に「…」と表示されている」「「状態」の欄に「…」と表示されている」）があれば、その中だけを読む。
//   区画は、見出し（aria-label・legend・最初の見出し）がその名前の区画（section・form・fieldset・表など）と、ヘッダー・フッターなどの位置。
//   欄は、その名前の項目名（dt・th・label・短い文字だけの要素）と、その値（dd、同じ行、結び付いた入力欄、項目名と値をまとめた親要素）。
//   区画・欄の中の入力欄の値も、文字として読む（画面の innerText には出てこないため）。パスワード欄は読まない。
// - 確かめた文字が、画面のどこに当たったかも返す。短い文字（「完了」）が、ほかの語（「完了条件」「完了は…という状態です」）の
//   一部にしか当たっていないと、状態が変わる前に確かめが通ってしまう（実際のアプリの動作確認で起きた）。それを知らせるのに使う。
// - 透明な要素や閉じた欄の中など、人に見えない所の文字と、数の一部（「11,280円」の「1,280円」）は、当たったとは数えない。

import type { Page } from 'playwright';
import { fieldReaders, findField } from './field.ts';
import { frameName, readFrames, withheldAround } from './frames.ts';
import { PageStuckError, answered, evaluateIf, inPage } from './in-page.ts';
import type { InPage } from './in-page.ts';
import { refusedEnv } from './origins.ts';
import { normalizeShown } from './prune.ts';
import { clipMarked } from './redact.ts';
import type { Hide } from './redact.ts';
import { silentChoice } from './silent.ts';

/** bounded: ほかの語や数、日付の一部ではなく、それだけで書かれている。値の確かめでは、欄の値の全体でもある */
export type Hit = { text: string; bounded: boolean };
/**
 * 確かめの答えを決められない理由。part: 値の一部として書かれている（text は値の全体） ／ near: 読んだ所にはないが、すぐ近くにあり、その欄のものかもしれない（text はその文字） ／
 * faint: 画面の中にあるが、透明か、枠で切れていて、人に見えているか分からない（枠の中は、画面の部品が動かして見せることがある）
 */
export type Unsure = { why: 'part' | 'near' | 'faint' | 'silent'; text: string };
/**
 * found: 区画・欄が画面にある（指定がなければ true） ／ text: 読んだ文字 ／
 * hits: value を指定したとき、当たった場所（短い順） ／ missed: 当たったとは数えなかった場所（見えない所、数の一部）
 */
export type TextRead = { url: string; found: boolean; text: string; loading: boolean; hits?: Hit[]; missed?: { text: string; why: 'hidden' | 'cut' }[]; unsure?: Unsure; /** 読んだ区画の中にある、埋め込みの枠の番号（文書の中で何番目か） */ embeds?: number[]; /** 見えているのに、中を見ていない埋め込みの枠の数 */ unread?: number };

/** 当たった場所を、何文字まで文に出すか */
const HIT_CHARS = 24;
/** 画面の中から、何文字まで持ってくるか（伏せる文字は、切り詰める前に印に替えるので、長めに） */
const HIT_CLIP = 1000;

/** 欄の値の所の決め方（画面の中で使う） */
const PARTS = { fieldReaders, findField, silentChoice };

// ブラウザ内で実行する関数。外部の変数を参照しないこと（共通の部品は lib から、欄の決め方は parts から使う）。
function scopedText(lib: InPage, arg: { scope?: string; value?: string; whole?: boolean; clip: number }, parts: typeof PARTS): TextRead | null {
  if (!document.body) return null;
  const { key: N, deepAll, up, closest, onScreen: seen, drawnText: drawn } = lib;
  const read = parts.fieldReaders(lib, Boolean(arg.whole));
  const { textOf, shown, kidsOf, valuesIn, entriesIn, MARK, UNIT, isGuide, isBadge } = read;
  const loading = document.readyState === 'loading';
  const isElement = (n: Node): n is Element => n.nodeType === 1;
  /** 要素の中の、文字のある所（文字そのものと、選択欄・入力欄）。skip は、中を見ない要素 */
  const pieces = (n: Node, skip: (e: Element) => boolean = () => false): Node[] => {
    if (n.nodeType === 3) return /\S/.test(n.textContent ?? '') ? [n] : [];
    if (!isElement(n) || !shown(n) || skip(n) || /^(?:script|style|template|noscript)$/.test(n.localName)) return [];
    return n.matches('input,textarea,select') ? [n] : lib.kidsOf(n).flatMap((k) => pieces(k, skip));
  };
  /** 並んだ文字と要素を、画面に出る形につなぐ。値を含む子の要素（skip）の文字は、\u0000 で挟む（その中の値は、子のほうで数える） */
  const join = (nodes: Node[], skip: Element[] = []): string => nodes.map((n) => {
    if (n.nodeType === 3) return n.textContent ?? '';
    if (n.nodeType === 1 && (n as Element).localName === 'br') return ' ';
    if (n.nodeType !== 1 || !shown(n as Element)) return '';
    const inner = skip.includes(n as Element) ? `\u0000${textOf(n as Element)}\u0000` : textOf(n as Element);
    return getComputedStyle(n as Element).display.startsWith('inline') ? inner : ` ${inner} `;
  }).join('');
  const field = arg.scope ? parts.findField(lib, read, arg.scope, Boolean(arg.whole)) : { places: [{ box: document.body, nodes: [document.body] }], labels: [], loose: [], found: true };
  /** 要素の中の、人に見える文字。読み上げのためだけの文字（1ドットの箱に入れたもの）は、見えない */
  const visible = (n: Node, skip?: (e: Element) => boolean) => pieces(n, skip).filter((p) => p.nodeType === 3 && drawn(p)).map((p) => p.textContent).join(' ');
  const silent = arg.whole && arg.scope && arg.value !== undefined ? parts.silentChoice(lib, read, field, visible, arg.scope, arg.value) : undefined;
  if (!field.found && !silent) return { url: location.href, found: false, text: '', loading };
  /** 読む所の要素 */
  const roots = field.places.flatMap((p) => p.nodes.filter(isElement));
  const text = arg.scope ? field.places.map((p) => [p.nodes.length === 1 && isElement(p.nodes[0]) ? textOf(p.nodes[0]) : join(p.nodes), ...p.nodes.filter(isElement).flatMap((e) => valuesIn(e, 'input,textarea'))].join('\n')).join('\n') : textOf(document.body);
  if (arg.value === undefined) return { url: location.href, found: true, text, loading };

  // 当たった場所：値を含む要素のうち、子に値を含む要素がないもの。子のほかに自分の文字にも値があれば、自分も入れる
  // （「残り 5個（全15個）」の、括弧の中だけが子の要素のとき）
  const w = N(arg.value);
  const leaves: { el: Element; text: string; values: string[] }[] = [];
  const holds = (e: Element) => N(textOf(e)).includes(w);
  const visit = (e: Element) => {
    // 開いたまま並ぶ選択欄の、選択肢の1つずつには分けない
    const kids = e.localName === 'select' ? [] : kidsOf(e).filter((k) => shown(k) && holds(k));
    if (!kids.length) {
      // 値のすぐ横に、空白なしで書かれたボタン（<td>青空商事<button>編集</button></td>）の前で、値は切れている
      const buttons = arg.whole ? kidsOf(e).filter((k) => shown(k) && k.matches('button,[role=button]')) : [];
      if (holds(e) || valuesIn(e).some((v) => N(v).includes(w))) leaves.push({ el: e, text: buttons.length ? join(lib.kidsOf(e), buttons) : textOf(e), values: valuesIn(e) });
      return;
    }
    // 値の入った欄が、同じ文字を書いた（見えない）要素の横にある（スライダーの、浮かんで出る数）
    for (const x of [e, ...deepAll('input,textarea,[role=slider]', e)]) if (x.matches('input,textarea,[role=slider]') && valuesIn(x).some((v) => N(v).includes(w))) leaves.push({ el: x, text: valuesIn(x).join(' '), values: valuesIn(x) });
    visitRun(e, lib.kidsOf(e), kids);
  };
  /** 並んだ文字と要素。kids は、そのうちの、値を含む要素 */
  const visitRun = (box: Element, nodes: Node[], kids: Element[]) => {
    const own = join(nodes, kids);
    if (N(own.replace(/\0[^\0]*\0/g, '\u0000')).includes(w)) leaves.push({ el: box, text: own, values: nodes[0] === undefined || nodes.length < lib.kidsOf(box).length ? [] : valuesIn(box) });
    kids.forEach(visit);
  };
  /** 重なっているか */
  const overlap = (a: Element, b: Element): boolean => {
    const [p, q] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
    return p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom;
  };
  const TICKS = '[role=radio],[role=checkbox],[role=switch]';
  /** aria-labelledby で名前にしている要素と、そのラジオ・チェック。表の行ごとに探し直さないように、1回だけ集める */
  let ticks: Map<Element, Element> | undefined;
  const tickedBy = (e: Element): [Element, Element] | undefined => {
    ticks ??= new Map(deepAll(TICKS).flatMap((x) => (x.getAttribute('aria-labelledby') ?? '').split(/\s+/).flatMap((id) => { const n = id && (x.getRootNode() as Document | ShadowRoot).getElementById(id); return n ? [[n, x] as const] : []; })));
    for (let a: Element | null = ticks.size ? e : null; a; a = up(a)) if (ticks.has(a)) return [ticks.get(a)!, a];
    return undefined;
  };
  /** 並んだ選択肢（ラジオボタン、タブなど）の1つか。選んでいるかどうかも返す */
  const optionOf = (e: Element): { el: Element; on: boolean } | undefined => {
    const label = closest(e, 'label') as HTMLLabelElement | null;
    const c = label?.control;
    if (label && c instanceof HTMLInputElement && /^(radio|checkbox)$/.test(c.type)) return { el: label, on: c.checked };
    // button で作ったラジオとチェック。名前は、横の label か、aria-labelledby で指した文字
    const [box, name] = label && c?.matches(TICKS) ? [c, label] : tickedBy(e) ?? [];
    if (box && name) return { el: name, on: box.getAttribute('aria-checked') === 'true' };
    const o = closest(e, '[role=radio],[role=option],[role=tab],[aria-pressed]');
    if (!o) return undefined;
    const mark = (x: Element) => x.getAttribute('aria-checked') ?? x.getAttribute('aria-selected') ?? x.getAttribute('aria-pressed') ?? x.getAttribute('data-state');
    // 印のないものは、並びのほかのものに、選んだ印があれば、選んでいない
    const others = mark(o) === null && up(o) ? kidsOf(up(o)!).filter((x) => x !== o && x.getAttribute('role') === o.getAttribute('role')) : [];
    return { el: o, on: !/^(?:false|unchecked|inactive|off)$/.test(mark(o) ?? '') && !others.some((x) => /^(?:true|checked|active|on)$/.test(mark(x) ?? '')) };
  };
  /** 値の確かめで、選んでいない選択肢の名前か。項目名も同じ選択肢の中にある（プランのカード、件数の付いたタブ）か、入っていないことを書いたもの（スイッチの「オフ」）なら、値として読む */
  const unchosen = (e: Element): boolean => {
    const o = optionOf(e);
    if (!o || o.on || field.labels.some((l) => lib.within(o.el, l))) return false;
    if (!/^(?:オフ|off)$/.test(N(textOf(o.el)))) return true;
    const several = new Set(roots.flatMap((r) => deepAll('label,[role=radio],[role=option],[role=tab],[aria-pressed]', r)).map((x) => optionOf(x)?.el));
    several.delete(undefined);
    return several.size > 1;
  };
  if (w && N(text).includes(w)) {
    for (const p of field.places) {
      // 値が、並んだいくつかの要素にまたがることもある（<b>山田</b><small>営業部</small> の「山田営業部」）
      if (p.nodes.every(isElement) && (p.nodes.some(holds) || !N(join(p.nodes)).includes(w))) p.nodes.forEach(visit);
      else {
        const inner = p.nodes.filter(isElement);
        visitRun(p.box, p.nodes, inner.filter((e) => shown(e) && holds(e)));
        inner.filter((e) => !holds(e)).forEach(visit);
      }
    }
  }
  const chars = [...w].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(chars.join('\\s*'), 'g');
  const word = /[\p{L}\p{N}]/u;
  const digit = (c: string) => /\d/.test(c);
  const [headDigit, tailDigit] = [digit(w.slice(0, 1)), digit(w.slice(-1))];
  /** 値の隣の2文字（絵文字も1文字）。子の要素との境目（\0）では切れているとみなす。ただし、両側とも数の字なら、つながっている（「1<small>,180円</small>」の「1」） */
  const beside = (rest: string[], edge: string): [string, string] => {
    const [a = '\n', b = '\n'] = rest.filter((c) => c !== '\0');
    return rest[0] === '\0' && !(/[\d.,]/.test(a) && /[\d.,]/.test(edge)) ? ['\n', '\n'] : [a, b];
  };
  // 値の確かめでは、欄に値の入った入力欄があれば、その値だけと比べる（「数量 [1] 在庫 5 点」の「5」は、数量ではない）。表の行では、同じセルの中だけ
  const cellOf = (e: Element) => closest(e, 'td,th,[role=cell],[role=gridcell]');
  // 同じ名前の欄がほかの所にもあるとき（検索の欄と、一覧の表示）は、それぞれの所で決める。見出しの付いた区画には、いろいろな項目が入るので、文字も値とみなす
  const typed = arg.whole ? field.places.filter((p) => !p.region).map((p) => ({ p, entries: p.nodes.filter(isElement).flatMap((r) => entriesIn(r)).filter((x) => x.matches('input:not([type=range],[type=color]),textarea') && (x as HTMLInputElement).value && lib.rendered(x)) })).filter((t) => t.entries.length) : [];
  const typedBeside = (leaf: Element) => typed.some(({ p, entries }) => (p.box === leaf || p.nodes.some((n) => isElement(n) && lib.within(n, leaf))) && entries.some((x) => cellOf(x) === cellOf(leaf)));
  /** 数の桁を変えない単位（「1,280千円」「$1,280 K」の「1,280」は、値の全体ではない） */
  const ONLY_UNIT = `(?![万億千兆]|K(?![a-z]))${UNIT}`;
  // 何千行もある表の列を、行ごとに全部見直さないように、値の所を先に引けるようにしておく
  const placeAt = new Map<Element, (typeof field.places)[number]>();
  for (const p of field.places) for (const n of p.nodes) if (isElement(n) && !placeAt.has(n)) placeAt.set(n, p);
  /**
   * 値の横に置く、操作のリンクか。かっこの中のもの（「完了（2件失敗）」）と、数や、うまくいかなかったことを言うものは、値の続きとみなす。
   * リンクそのものが値のとき（leaf がリンクの中）は、ほかのリンクも値の1つかもしれないので、動きの言葉（「変更」「…を見る」）のものだけ
   */
  const isAction = (e: Element, leaf: Element): boolean => {
    if (e.localName !== 'a') return false;
    const own = closest(leaf, 'a');
    const uneasy = /\d|エラー|失敗|不可|中止|未|遅れ|一部|保留|中$|待ち$|切れ$|error|fail|pending|\bnot\b|dispute|warning/i.test(textOf(e));
    if (acts(e) && (isGuide(e) || !uneasy)) return !own || !acts(own);
    return !own && !uneasy && !/[(（\[［「]\s*$/.test((e.previousSibling ?? e).textContent ?? '');
  };
  /** 動きの言葉（「変更」「履歴を見る」）で書いたものか */
  const acts = (e: Element) => isGuide(e) || /(?:[うくすつぬぶむるぐ]|ない)$|^(?:view|see|edit|change|show) [a-z]/.test(textOf(e).trim().toLowerCase());
  /** 打ち消し線で消した、前の値か */
  const struck = (e: Element) => e.matches('del,s,strike') || /line-through/.test(getComputedStyle(e).textDecorationLine);
  /**
   * 値の確かめで、欄の値の全体（同じ行に書かれた文字）。項目名・ボタン・案内のリンク・必須などの印・見えない文字・消した前の値は除く。
   * 見出しの付いた区画には、いろいろな項目が入るので、値の入った段落だけを見る
   */
  const placeOf = (leaf: Element) => {
    for (let a: Element | null = leaf; a; a = up(a)) if (placeAt.has(a)) return placeAt.get(a);
    return field.places.find((p) => p.box === leaf);
  };
  const unit = new RegExp(`^${ONLY_UNIT}$`, 'iu');
  const chosen = '[aria-pressed=true],[aria-selected=true],[aria-checked=true],[data-state=on],[data-state=active],[data-state=checked],[aria-current]:not([aria-current=false])';
  const lineOf = (leaf: Element): string => {
    const place = placeOf(leaf);
    if (!place) return '';
    let block = leaf;
    while (up(block) && /^(?:inline|contents)/.test(getComputedStyle(block).display)) block = up(block)!;
    // 選んである印の付いたリンクを読むとき、並んだほかのリンクは、選んでいないもの
    const picked = closest(leaf, 'a')?.matches(chosen);
    const aside = (e: Element) => (picked && e.matches('a:not([aria-current]),a[aria-current=false]') && !lib.within(e, leaf)) || (e !== leaf && !lib.within(e, leaf) && struck(e)) || (!lib.within(e, leaf) && (field.labels.some((l) => lib.within(e, l) && !entriesIn(l).length) || isBadge(e) || (unit.test(N(textOf(e))) && !w.includes(N(textOf(e)))) || isAction(e, leaf) || /icon|symbols/i.test(`${getComputedStyle(e).fontFamily} ${/material-(?:icons|symbols)/.exec(e.getAttribute('class') ?? '')?.[0] ?? ''}`) || optionOf(e)?.on === false)) || e.matches('button,[role=button],input[type=button],input[type=submit]');
    const rectOf = (n: Node) => {
      if (isElement(n)) return n.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(n);
      return range.getBoundingClientRect();
    };
    const valueOf = (n: Node) => (isElement(n) ? valuesIn(n).join(' ') : (n.textContent ?? ''));
    // 同じ行の文字は、同じセルの中だけを見る
    const cell = cellOf(leaf);
    const inCell = cell && place.nodes.some((n) => isElement(n) && lib.within(n, cell));
    const list = (place.region ? [block] : inCell ? [cell] : place.nodes).flatMap((n) => pieces(n, aside)).filter((n) => N(valueOf(n)) && (isElement(n) ? n === leaf || lib.rendered(n) : drawn(n) && lib.rendered(n.parentElement ?? leaf))).map((n) => ({ n, text: valueOf(n), at: rectOf(n), cell: cellOf(isElement(n) ? n : n.parentElement ?? leaf) }));
    const own = list.filter(({ n, text }) => (leaf === n || leaf.contains(n) || place.box === leaf) && (N(text).includes(w) || w.includes(N(text))));
    const line = list.filter((x) => own.some((o) => o === x || (o.cell === x.cell && !isElement(o.n) && Math.min(o.at.bottom, x.at.bottom) - Math.max(o.at.top, x.at.top) > Math.min(o.at.height, x.at.height) / 2)));
    return line.map((x, i) => (i && x.at.left - line[i - 1].at.right < 1 && x.at.left >= line[i - 1].at.left ? '' : ' ') + x.text).join('').replace(/[ⓘℹ]\ufe0f?/g, ' ').normalize('NFKC').replace(/\s+/g, ' ').trim();
  };
  /** line の中に、値のほかに、まわりにあってよいもの（単位・通貨・税の注記・記号）しかないか */
  const isWhole = (line: string): boolean => {
    const amount = /^[¥$€£]?\d/.test(w);
    const sign = /[+\-−–—±▲△▼▽〜~<>≦≧≤≥≠≒\u2190-\u21ff⬆⬇]/;
    return [...line.toLowerCase().matchAll(re)].some((m) => {
      let [head, tail] = [line.slice(0, m.index).trim(), line.slice(m.index + m[0].length).trim()];
      if (arg.scope && N(head).replace(/:$/, '') === N(arg.scope)) head = '';
      head = head.replace(/^[*※(【[]*(?:必須|任意)[)】\]]*/, '');
      // 前の値を消して書いた、値引きの印（「8,000円（消した値） → 5,600円」「30%OFF 5,600円」）
      if (amount) head = head.replace(/^(?:→|⇒|\d+ ?% ?(?:off|オフ|引き?))$/i, '').replace(/(?:jpy|usd|eur)$/i, '').replace(/^税(?:込み?|抜き?|別)/, '').trim();
      // 「(1,280)」は、負の数。「✗ 有効」「有効?」は、有効と書いたものではない
      if ((amount && head.endsWith('(') && tail.startsWith(')')) || /[✗✘❌×🚫⚠¬!≒]\uFE0F?$/u.test(head) || /^(?:[✗✘❌🚫⚠?]|\.\.\.)/u.test(tail)) return false;
      // 頭文字を書いた丸（「山 山田 太郎」）と、内訳の注記
      if (head && [...head].length <= 2 && !/\d/.test(head) && w.startsWith(N(head))) head = '';
      tail = tail.replace(/^\(うち[^()]*\)$/, '');
      if (/\d$/.test(w)) tail = tail.replace(new RegExp(`^${ONLY_UNIT}(?![\\p{L}\\p{N}])`, 'iu'), '').trim();
      // 「3 / 10」の「10」は、全体の数
      tail = tail.replace(/^\/ \d+$/, '').replace(/^\(?(?:税込み?|税抜き?|税別|tax (?:included|excluded)|incl\. tax|excl\. tax)\)?/i, '');
      return !word.test(head) && !word.test(tail) && !(amount && sign.test(head)) && !/^[〜~]/.test(tail) && !(amount && /^[+\-−%]/.test(tail));
    });
  };
  /**
   * 値の確かめで、leaf が、並んだもののうちの1つで、どれを選んでいるかの印がないとき、並びの全部。打ち消し線で消した文字のときは、値の所の全部。
   * 選んだものを class の色だけで見せるボタンの並び（日・週・月）は、どれが選ばれているか読めない
   */
  const amongPeers = (leaf: Element): string | undefined => {
    if (/line-through/.test(getComputedStyle(leaf).textDecorationLine) || closest(leaf, 'del,s,strike')) return N(text) === w ? `（打ち消し線で消してある）${arg.value}` : text;
    const one = closest(leaf, 'button,[role=button],[role=menuitem],li');
    // 印は、包んだ箱（li）ではなく、中のリンクに付いていることがある
    if (!one || !roots.some((r) => lib.within(r, one)) || one.matches(chosen) || deepAll(chosen, one).length) return undefined;
    const all = kidsOf(up(one) ?? one).filter(shown);
    // 項目名やほかのものと一緒に並ぶボタンは、選ぶための並びとは限らない
    if (all.some((x) => x.localName !== one.localName)) return undefined;
    const row = all.filter((x) => word.test(says(x)) && !isGuide(x));
    // 選択欄のボタンと、いくつも選べる欄に並ぶ、選んだ札は、どれも選んだもの
    if (one.matches('[role=combobox],[aria-haspopup]') || entriesIn(up(one) ?? one).length) return undefined;
    // 「地域 東京」「部署 営業」のように、項目名も入った箱の並びは、選ぶためのものではない
    if (field.labels.some((l) => lib.within(one, l)) || (says(one) !== w && lib.hasWords(one, arg.scope ?? ''))) return undefined;
    return row.length > 1 ? row.map((x) => textOf(x).trim()).join(' ') : undefined;
  };
  const said = new Map<Element, string>();
  const says = (e: Element) => said.get(e) ?? said.set(e, N(textOf(e))).get(e)!;
  /** 並び方から値の所を決めた項目名と見出し。同じ文字を包む箱は除いて、いちばん内側のもの */
  const wrappers = new Set<Element>();
  for (const l of field.loose) for (let a = up(l); a && !wrappers.has(a); a = up(a)) wrappers.add(a);
  const loose = new Set(field.loose.filter((l) => !wrappers.has(l)));
  /** 同じ作りの箱か */
  const alike = (a: Element, b: Element) => a.localName === b.localName && (a.className === b.className || kidsOf(a).map((k) => k.localName).join() === kidsOf(b).map((k) => k.localName).join());
  /** box の中の、from の中の name と同じ所にある要素 */
  const twin = (from: Element, name: Element, box: Element): Element | undefined => {
    const path: number[] = [];
    for (let a = name; a !== from; a = up(a)!) path.unshift(kidsOf(up(a)!).indexOf(a));
    return path.reduce<Element | undefined>((e, i) => e && kidsOf(e)[i], box);
  };
  /** name と el を両方含む、いちばん内側の箱での、並び。mine は name のほう、theirs は el のほう */
  const between = (name: Element, el: Element) => {
    let mine = name;
    while (up(mine) && !lib.within(up(mine)!, el)) mine = up(mine)!;
    const list = up(mine) && !lib.within(name, el) ? kidsOf(up(mine)!) : [];
    const theirs = list.find((k) => lib.within(k, el));
    return theirs && theirs !== mine ? { mine, theirs, list } : undefined;
  };
  /**
   * 読んだ所が広すぎて、ほかの項目の値まで入っているか（値の空いた項目では、行の全体を読むことがある）。
   * sure: 名前と値の class が分けてあり、となりの箱の同じ所が、別の項目の名前だと分かる ／ maybe: 作りが同じだけで、値が2つの要素に分かれているのかもしれない
   */
  const elsewhere = (el: Element): 'sure' | 'maybe' | undefined => {
    const named = placeOf(el)?.name;
    const name = named && (loose.has(named) ? named : [...loose].find((l) => lib.within(named, l)));
    const at = name && between(name, el);
    if (!at) return undefined;
    // 名前だけの箱（表の、名前のセル）なら、となりの箱は値のことがある
    let alone = true;
    for (let a = name; a !== at.mine; a = up(a)!) alone &&= kidsOf(up(a)!).every((k) => k === a || k.localName === 'svg' || isBadge(k));
    if (alone) return undefined;
    const t = alike(at.mine, at.theirs) ? twin(at.mine, name, at.theirs) : undefined;
    // 項目の中では、名前が先で、値があと
    if (!t || !says(t) || t.localName !== name.localName || t.className !== name.className || lib.within(t, el) || !(t.compareDocumentPosition(el) & 4)) return undefined;
    return name.className !== '' && kidsOf(up(t)!).every((k) => k === t || k.className !== t.className) ? 'sure' : 'maybe';
  };
  /**
   * 読んだ所にはなかった値が、項目名や見出しのすぐ近くにあって、その欄のものかもしれないか。あれば、その文字。
   * 値の所は、並び方から決めている。名前に付いた印（「必須」「3件」「すべて見る」）を値と読むと、本当の値は、読んだ所のすぐ外にある
   */
  const nearby = (): string | undefined => {
    /** その欄のものかもしれないか。ボタン・フッター・メニューの文字は違う。値の確かめでは、文の途中の言葉や、リンクの文字、開いた一覧の選択肢も違う */
    const couldBe = (el: Element, own: string) => !closest(el, 'button,[role=button],footer,nav') && (!arg.whole || (N(own.replace(/[\0×✕]/g, '')) === w && !closest(el, 'a,[role=option]')));
    const entries = roots.filter((r) => entriesIn(r).length && ![...loose].some((l) => lib.within(r, l)));
    // 値の確かめで、欄に値が入っていれば、それが答え。横の文字（候補・前の値）は、その欄の値ではない
    if (arg.whole && entries.some((r) => entriesIn(r).some((x) => x.matches('input,textarea,select') && lib.rendered(x) && valuesIn(x).length))) return undefined;
    const names = entries.length ? [] : [...loose].slice(0, 100);
    if (!names.length && !entries.length) return undefined;
    leaves.length = 0;
    if (says(document.body).includes(w)) visit(document.body);
    for (const e of deepAll('input,textarea')) if (valuesIn(e).some((v) => N(v).includes(w)) && shown(e)) leaves.push({ el: e, text: valuesIn(e).join(' '), values: [] });
    const outside = leaves.filter(({ el, text: own }) => !roots.some((r) => lib.within(r, el)) && seen(el) && couldBe(el, own)).slice(0, 200);
    // 入力欄のすぐあとや、同じ枠の中の文字（結び付いていないエラーの文、選んだ札、選んだファイルの名前）
    for (const r of entries.slice(0, 20)) {
      const fits = (a: Element) => !a.matches('form,section,article,main,body,html,fieldset,table,tbody,tr,ul,ol,dl') && entriesIn(a).every((x) => lib.within(r, x)) && !deepAll('h1,h2,h3,h4,h5,h6', a).length;
      let box = r;
      for (let a = up(r); a && fits(a); a = up(a)) box = a;
      const list = up(box) ? kidsOf(up(box)!) : [];
      const next = box === r || box.localName === 'label' ? list[list.indexOf(box) + 1] : undefined;
      const parts = [box, ...(next && !next.matches('label,button,form,section,table,ul,ol,dl,h1,h2,h3,h4,h5,h6') && !entriesIn(next).length ? [next] : [])];
      const hit = outside.find(({ el, text: own }) => parts.some((p) => lib.within(p, el)) && !field.labels.some((l) => lib.within(l, el)) && (!arg.whole || N(own.replace(/[×✕]/g, '')) === w || kidsOf(el).length));
      if (hit) return hit.text;
    }
    const rank = (e: Element) => Number(e.localName.match(/^h(\d)$/)?.[1] ?? 9);
    for (const { el, text: own } of outside) for (const name of names) {
      const place = between(name, el);
      if (!place) continue;
      const { mine, theirs, list } = place;
      const [from, to] = [list.indexOf(mine), list.indexOf(theirs)];
      // 見出しの行のある表の、同じ列（2列の表の1列目は、項目名が並ぶ）
      const cells = kidsOf(mine);
      const at = cells.findIndex((k) => lib.within(k, name));
      if (from === 0 && at >= 0 && cells.length >= 2 && (cells.length > 2 || at > 0) && alike(mine, theirs) && kidsOf(theirs).length === cells.length && lib.within(kidsOf(theirs)[at], el) && cells.every((k) => says(k))) return own;
      if (from > to) continue;
      // 名前のほかに中身のある箱は、そこまでで1つの項目。チェックボックスの名前（「規約に同意する」）には、値の所がない
      if (deepAll(MARK, mine).length || says(mine).length - says(name).length > 20) continue;
      // 名前と値の入った箱どうしなら、同じ所にあるものは、別の項目の名前（名前だけの箱なら、となりは値のことがある）
      const full = !mine.matches('td,th,dt,[role=cell]') && cells.some((x) => !lib.within(x, name) && word.test(textOf(x)) && !isBadge(x));
      /** 名前と同じ作りの、別の項目か */
      const another = (k: Element) => {
        const t = alike(mine, k) ? twin(mine, name, k) : undefined;
        // 見出しではない項目名（表や dl の項目）の値は、次の見出しより先にはない
        const heading = [k, ...deepAll('h1,h2,h3,h4,h5,h6', k)].some((h) => rank(h) < 9 && rank(h) <= rank(name));
        return heading || Boolean(t && says(t) && t.localName === name.localName && t.className === name.className && (full || !lib.within(t, el) || (says(name).endsWith(':') && /^[^:]+:./.test(says(t)))));
      };
      if (!list.slice(from + 1, to + 1).some(another)) return own;
    }
    return undefined;
  };
  const all = leaves.map(({ el: leaf, text: own, values }) => {
    const raw = [...(typedBeside(leaf) && !optionOf(leaf)?.on ? [] : [own]), ...values].join(' ').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
    let bounded = false;
    let counted = false;
    let cut = true;
    for (const m of raw.matchAll(re)) {
      const [i, k] = [m.index, m.index + m[0].length];
      if (((raw.slice(0, i).match(/\0/g)?.length ?? 0) % 2)) continue;
      const [before, before2] = beside([...raw.slice(0, i)].reverse(), w.slice(0, 1));
      const [after, after2] = beside([...raw.slice(k)], w.slice(-1));
      // 数の途中から、または途中まで（「11,280」の「1,280」、「1.25」の「1.2」）
      if ((headDigit && (digit(before) || (/[.,]/.test(before) && digit(before2)))) || (tailDigit && (digit(after) || (/[.,]/.test(after) && digit(after2))))) continue;
      cut = false;
      // 値の確かめでは、日付・符号・番号の一部（「2026/12/23」の「12」、「-5」の「5」、「ORD-100」の「100」）も、違う値
      // 「3 / 10」の「10」は、全体の数
      const joined = (headDigit && (/[-−▲△]/.test(before) || (/[/:]/.test(before) && digit(before2)) || /\d\s*\/\s*$/.test(raw.slice(0, i)))) || (tailDigit && /[-−/:]/.test(after) && digit(after2));
      if (!joined && !word.test(before) && !word.test(after)) bounded = true;
      // 空白なしで単位の付いた数（「0件」の「0」）
      else if (arg.whole && !joined && tailDigit && !word.test(before) && new RegExp(`^${UNIT}(?![\\p{L}\\p{N}])`, 'iu').test(raw.slice(k))) counted = true;
    }
    // となりの項目の値かもしれないものは、あるとも、ないとも決めない
    const other = cut ? undefined : elsewhere(leaf);
    const doubt = other === 'maybe';
    if (other || (arg.whole && unchosen(leaf))) cut = true;
    let part: string | undefined;
    // いくつも選べる欄の、選んであるものの1つ（「興味のある分野」に☑が2つ）
    const mark = optionOf(leaf);
    const ticked = mark !== undefined && says(mark.el) === w && (closest(leaf, 'label')?.querySelector('input:checked') || mark.el.matches('[aria-checked=true],[aria-selected=true]'));
    if (arg.whole && bounded && !cut && !ticked) {
      const line = lineOf(leaf);
      const peers = amongPeers(leaf);
      if (peers !== undefined) [part, bounded] = [peers, false];
      else if (line && !isWhole(line)) [part, bounded] = [line, false];
    } else if (counted && !cut) part = raw.replace(/\0/g, '');
    const shownText = own.replace(/\0/g, '').replace(/\s+/g, ' ').trim() || raw;
    // 見た目を作り込むために、透明にして重ねた選択欄は、選んだ値が画面に出ている
    const texts = pieces(leaf).filter((n) => n.nodeType === 3).slice(0, 50);
    const over = leaf.localName === 'select' && up(leaf) && seen(up(leaf)!) && overlap(leaf, up(leaf)!);
    // 値の入った欄は、横に見えない文字（読み上げ用のラベル、枠の飾り）があっても、欄そのものが見えていれば見える
    const typedHit = values.some((v) => N(v).includes(w));
    const drew = over || typedHit || !texts.length ? [true] : texts.map(drawn);
    const hidden = (!seen(leaf) && !over) || !drew.includes(true);
    const faint = hidden && seen(leaf) && (drew.includes(undefined) || Boolean(arg.whole)) && !cut;
    return { text: shownText.length > arg.clip ? `${shownText.slice(0, arg.clip - 1)}…` : shownText, bounded, cut, hidden, faint, doubt, part, len: N(shownText).length };
  });
  all.sort((a, b) => a.len - b.len);
  const hits = all.filter((h) => !h.cut && !h.hidden).map(({ text: t, bounded }) => ({ text: t, bounded }));
  if (silent?.own && (field.labels.length < 2 || !hits.some((h) => h.bounded))) hits.length = 0;
  if (silent?.verdict === 'on' && !hits.some((h) => h.bounded)) hits.push({ text: arg.value, bounded: true });
  const missed = all.filter((h) => h.cut || h.hidden).map((h) => ({ text: h.text, why: h.hidden ? ('hidden' as const) : ('cut' as const) }));
  const part = hits.some((h) => h.bounded) ? undefined : all.find((h) => h.part !== undefined && !h.hidden);
  const faint = hits.length ? undefined : all.find((h) => h.faint);
  const near = hits.length ? undefined : all.find((h) => h.doubt && !h.hidden)?.text ?? (arg.scope && w ? nearby() : undefined);
  const unsure: Unsure | undefined = silent?.own || (silent && silent.verdict !== 'lost') ? (silent.verdict === 'lost' && !hits.length ? { why: 'silent', text: '' } : undefined) : part ? { why: 'part', text: part.part!.slice(0, arg.clip) } : near !== undefined ? { why: 'near', text: near.slice(0, arg.clip) } : faint ? { why: 'faint', text: faint.text } : !hits.some((h) => h.bounded) && silent ? { why: 'silent', text: '' } : undefined;
  const frames = Array.from(document.querySelectorAll('iframe,frame'));
  const embeds = arg.scope && !hits.length ? frames.flatMap((e, i) => (shown(e) && roots.some((r) => lib.within(r, e)) ? [i] : [])) : [];
  return { url: location.href, found: true, text: silent?.names ? silent.names.join(' ') : text, loading, hits, missed, ...(unsure ? { unsure } : {}), ...(embeds.length ? { embeds } : {}) };
}

/** 書き出したテストに添える、同じ読み方の関数（型を取り除いた JavaScript） */
const readInPage = inPage(scopedText, PARTS);
export const SCOPED_TEXT_SOURCE = readInPage.toString();

/** 文字の確かめで、1つの枠の答えを待つ長さ（ミリ秒）。答えなければ、時間切れまで繰り返し見る */
const FRAME_POLL_MS = 500;

/** ms: 画面の答えを待つ長さ ／ value: 当たった場所も返す文字 ／ whole: 値の確かめ ／ allowOrigins: 開いてよいサイト（ほかのサイトの枠は見ない） ／ envSites: 探す文字が環境変数の値のとき、渡してよいサイト（同じく） */
export type ReadOptions = { ms?: number; value?: string; whole?: boolean; allowOrigins?: string[]; envSites?: readonly string[] };

/** 画面（区画・欄を指定したときは、その中）の文字を、埋め込みの枠の中も合わせて読む。読めない瞬間（画面の切り替わりの途中）は null */
export async function readText(page: Page, scope?: string, { ms, value, whole, allowOrigins, envSites }: ReadOptions = {}): Promise<TextRead | null> {
  const ask = (scope?: string) => ({ scope, value, whole, clip: HIT_CLIP });
  // 確かめてから読むまでに画面が移っても、渡してはいけないサイトには渡さない（読めない瞬間とみなす）
  const top = await answered(evaluateIf(page, readInPage, ask(scope), envSites && (() => !refusedEnv(page.url(), envSites))), ms).catch((e) => {
    if (e instanceof PageStuckError) throw e;
    return null;
  });
  if (!top) return null;
  // 外側にあると分かったら、枠は見ない（いつまでも読み込みが終わらない枠があると、その答えを待つことになる）
  if (value !== undefined && top.hits?.some((h) => h.bounded || !whole)) return top;
  const inner = await readFrames(page, { allowOrigins, envSites, ms: value === undefined ? undefined : FRAME_POLL_MS }, async (at) => {
    const readIn = async (scope?: string) => {
      const read = await evaluateIf(at.frame, readInPage, ask(scope), envSites && (() => !withheldAround(page, at.frame, envSites)));
      if (read === undefined) throw new Error('読む前に、枠がほかのサイトに移った');
      return read;
    };
    const read = await readIn(scope);
    if (!scope || read?.found) return read;
    // 枠の題も、区画の名前として使える（「「お支払い」の区画に…」）
    const name = normalizeShown(frameName(at, await at.frame.title()));
    if ([name, `枠「${name}」`, `埋め込みの枠「${name}」`].includes(normalizeShown(scope))) return readIn();
    // 読んだ区画の中に枠があって、枠のどこかにその文字があれば、その区画にないとは言わない
    if (!top.embeds?.includes(at.outer)) return read;
    const near = (await readIn())?.hits?.[0];
    return near ? { ...top, text: '', hits: [], missed: [], unsure: { why: 'near' as const, text: near.text } } : read;
  });
  const reads = [top, ...inner.got.map((g) => g.value)].filter((r) => r?.found) as TextRead[];
  const unread = inner.skipped + inner.failed;
  const unsure = reads.find((r) => r.unsure)?.unsure;
  return {
    url: top.url,
    found: reads.length > 0,
    text: reads.map((r) => r.text).join('\n'),
    // 切り替わりの途中の枠があるうちは、「ない」と決めない
    loading: top.loading || inner.failed > 0 || reads.some((r) => r.loading),
    ...(value === undefined ? {} : { hits: reads.flatMap((r) => r.hits ?? []), missed: reads.flatMap((r) => r.missed ?? []) }),
    ...(unread ? { unread } : {}),
    ...(unsure ? { unsure } : {}),
  };
}

/** 当たった場所を、注意やエラーの文に並べる（3つまで）。hide は、切り詰める前に、伏せる文字を印に替える処理 */
export function quoteHits(hits: { text: string }[], hide: Hide): string {
  return hits.slice(0, 3).map((h) => `「${clipMarked(hide(h.text), HIT_CHARS)}」`).join('');
}

/** 短い文字（正規化して4文字まで）は、ほかの語の一部に当たりやすいので、当たった場所を確かめる */
export const SHORT_TEXT = 4;

/** 「欄」か「区画」か。名前に「欄」の語がなければ、書いた言い方に合わせる */
export function scopePhrase(scope: string, text: string): string {
  return /［/.test(text) ? `［${scope}］` : `「${scope}」の${/の(区画|中|部分|ところ)に/.test(text) ? '区画' : '欄'}`;
}
