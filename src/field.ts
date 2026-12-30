// 欄の値の所を決める（「「状態」の欄に「完了」と表示されている」「「数量」が「2」になっている」）
//
// 決まりは1つ: 値は、名前のあとから、次の名前の前まで。
// - 次の名前は、名前と同じ作り（同じ種類・同じ class）の要素。
// - 名前を包む箱に、ほかの中身がなければ、外の箱へ広げて同じように探す。
//   ただし、となりの同じ作りの箱には中身があるなら、この欄は空で、そこで止める（広げると、ほかの欄の値が入る）。
//   作りを比べるときは、何番目かを表すだけの class（odd・even、位置と同じ番号）は見ない。
// - ボタンの文字も、値のことがある（「並び順 [新しい順]」「状態 [完了]」）。記号だけのボタン（「?」）と、
//   あとに値が続く、操作の名前のボタン（「会社名 [詳しく] 青空」）は、値ではない。
// - 見出しの区画は、次の同じ作りの見出しの前まで。見出しのすぐあとに続く見出しは、値（<h6>売上</h6><h3>980円</h3>）。
// - どこからが次の名前か決められないとき（同じ作りの要素だけが並ぶ行など）は、箱の全体。
// - 決まった結び付きがあれば、それを使う: label の入力欄、dt の dd、見出しが上にある表の、その列。
//
// 画面の作りごとに条件を足すと、別の作りが壊れる。変えるときは、作りの組み合わせのテスト（test/field-rule.test.ts）を見ること。

import type { InPage } from './in-page.ts';

/** 値の所: box の子のうち、並んだいくつか */
export type Place = { box: Element; nodes: Node[]; /** 見出しの付いた区画（いろいろな項目が入る） */ region?: boolean; /** 項目名の要素 */ name?: Element };
/**
 * found: その名前の区画・欄が画面にある（値が空でも true） ／ labels: 項目名の要素 ／
 * loose: 値の所を、並び方から決めた項目名と見出し（label の入力欄や dt の dd のような、決まった結び付きのないもの）。値の所を読み違えていることがある
 */
export type Field = { places: Place[]; labels: Element[]; loose: Element[]; found: boolean };

// ブラウザ内で実行する関数。外部の変数を参照しないこと（text.ts の inPage で、部品として一緒に送る）。
/** 画面の文字と、入力欄の値の読み方。whole は、値の確かめ */
export function fieldReaders(lib: InPage, whole: boolean) {
  const { deepAll } = lib;
  /** 選択欄は、選んでいるものだけを読む。開いたまま並ぶ欄（multiple・size）は、値の確かめのほかは、並んでいるものを全部読む */
  const chosen = (s: HTMLSelectElement) => Array.from((s.multiple || s.size > 1) && !whole ? s.options : s.selectedOptions).map((o) => o.text).join('\n');
  const textOf = (e: Element) => lib.textOf(e, chosen);
  // display:contents の要素は、自分の箱を持たないだけで、中身は描かれる
  const contents = (e: Element) => getComputedStyle(e).display === 'contents';
  const shown = (e: Element) => e.getClientRects().length > 0 || contents(e);
  /** 画面に描かれる並びでの子の要素 */
  const kidsOf = (e: Element) => lib.kidsOf(e).filter((n): n is Element => n.nodeType === 1);
  /** 自前で描かれたスライダーの値（読み上げの言い方と、数。「30.0」は「30」と読む） */
  const slidersIn = (e: Element): string[] => [e, ...deepAll('[role=slider]', e)].filter((x) => x.matches('[role=slider]:not(input)') && x.hasAttribute('aria-valuenow'))
    .flatMap((x) => [...new Set([x.getAttribute('aria-valuetext') ?? '', String(Number(x.getAttribute('aria-valuenow')))])]).filter(Boolean);
  const valuesIn = (e: Element, sel = 'input,textarea,select'): string[] =>
    [...[e, ...deepAll(sel, e)]
      .filter((x) => x.matches(sel))
      // 画面に出ない値（隠した欄、チェックボックスとラジオの value、パスワード）は読まない
      .map((x) => (x instanceof HTMLSelectElement ? (x.selectedOptions[0]?.text ?? '') : /^(?:password|hidden|checkbox|radio)$/.test((x as HTMLInputElement).type) ? '' : (x as HTMLInputElement).value))
      .filter(Boolean), ...slidersIn(e)];
  const MARK = 'input[type=checkbox],input[type=radio],input[type=button],input[type=submit],input[type=reset],input[type=image]';
  const ENTRY = 'input:not([type=hidden]),textarea,select,[role=slider],[role=textbox],[role=combobox],[role=spinbutton],[contenteditable]:not([contenteditable=false])';
  /** 値を書き込む欄（空のものも）。チェックボックスやボタンは、名前の横に付くもので、その項目の値の欄ではない */
  const entriesIn = (e: Element) => [e, ...deepAll(ENTRY, e)].filter((x) => x.matches(ENTRY) && !x.matches(MARK) && shown(x));
  const UNIT = '(?:[万億千兆]?(?:円|件|名|人|個|点|枚|台|本|冊|回|通|社|店|席|票|曲|問|文字|泊|日間|日|時間|分|秒|週間|[かカヶケ]月|年間|歳|才|倍|割|度|ポイント)|[万億兆%‰]|°C?|[KMGT]?B|[kmcμ]?m[2²]?|[km]?g|[KM]?Wh?|m?l|pt|px|k?cal|k?Hz|[SL]?D?K|JPY|USD|EUR|users?|items?|points?|pts)';
  /** 押すと何が起きるかを書いたボタンか。「新しい順」「未処理」「オン」のようなボタンは、値を書いたもので、あとに何が続いても案内ではない（「会社名 [編集] ／ 青空」と「並び順 [新しい順] ／ 品物A」は、同じ作り） */
  const isGuide = (b: Element) => /^(?:地図|印刷|発信|ダウンロード|プレビュー|拡大|編集|変更|修正|更新|詳細|詳しく|くわしく|説明|ヘルプ|使い方|コピー|追加|登録|設定|選択|選ぶ|検索|参照|削除|解除|取消|隠す|表示|開く|閉じる|もっと見る|map|print|call|download|preview|edit|change|copy|details?|help|info|more|show|hide|add|view)(?:する|を?見る|を?(?:開く|表示)|はこちら)?$/.test(lib.key(textOf(b)));
  /** 名前に付く印（必須・任意など）だけの要素か */
  const isBadge = (e: Element) => /^(?:[*※]|[([（【]?(?:必須|任意|required|optional)[)\]）】]?)+$/i.test(lib.key(textOf(e)));
  return { textOf, contents, shown, kidsOf, valuesIn, entriesIn, MARK, ENTRY, UNIT, isGuide, isBadge };
}
export type Readers = ReturnType<typeof fieldReaders>;

/** 名前（scope）の区画と欄の、値の所。whole は、値の確かめ */
export function findField(lib: InPage, read: Readers, scope: string, whole: boolean): Field {
  const { key: N, deepAll, up, closest, within } = lib;
  const { shown, kidsOf, valuesIn, MARK, ENTRY, UNIT, isGuide, isBadge } = read;
  const want = N(scope);
  const memo = <K extends object, V>(f: (k: K) => V) => {
    const known = new Map<K, V>();
    return (k: K): V => {
      if (!known.has(k)) known.set(k, f(k));
      return known.get(k)!;
    };
  };
  // 同じ名前が何千も並ぶ画面で、外の箱を名前ごとに読み直さない
  const [textOf, entriesIn] = [memo(read.textOf), memo(read.entriesIn)];
  const field: Field = { places: [], labels: [], loose: [], found: false };
  const taken = new Set<Node>();
  /** 値の所に入れる。name は、値の所が空のとき（欄はある）に、見えているかを見る項目名 */
  const put = (box: Element, nodes: Node[], name?: Element, region = false) => {
    const visible = nodes.filter((n) => shown(n.nodeType === 1 ? (n as Element) : box));
    if (visible.length || (name && shown(name))) field.found = true;
    const fresh = visible.filter((n) => !taken.has(n));
    fresh.forEach((n) => taken.add(n));
    if (fresh.length) field.places.push({ box, nodes: fresh, region, name });
  };
  const putAll = (e: Element, name?: Element, region = false) => put(up(e) ?? e, [e], name, region);

  // ---- 区画: 見出しがその名前の区画と、画面の決まった場所 ----
  const BOX = 'fieldset,section,article,[role=region],form,nav,aside,dialog,[role=dialog],[role=alertdialog],[role=tabpanel],table';
  const HEADING = 'h1,h2,h3,h4,h5,h6,[role=heading]';
  const REGIONS: Record<string, string> = {
    [N('ヘッダー')]: 'header,[role=banner]',
    [N('フッター')]: 'footer,[role=contentinfo]',
    [N('ダイアログ')]: 'dialog,[role=dialog],[role=alertdialog]',
    [N('メイン')]: 'main,[role=main]',
    [N('ナビゲーション')]: 'nav,[role=navigation]',
  };
  if (REGIONS[want]) deepAll(REGIONS[want]).forEach((e) => putAll(e, undefined, true));
  const byId = (e: Element, attr: string): Element[] => (e.getAttribute(attr) ?? '').split(/\s+/).flatMap((id) => (e.getRootNode() as Document | ShadowRoot).getElementById(id) ?? []);
  /** 区画の名前と、それが見出しから付いたものなら、その見出し */
  const labelOfBox = (box: Element): string | Element => {
    const al = box.getAttribute('aria-label');
    if (al) return al;
    if (box.getAttribute('aria-labelledby')) return byId(box, 'aria-labelledby').map((e) => e.textContent ?? '').join(' ');
    const own = box.querySelector(':scope > legend, :scope > caption');
    if (own) return textOf(own);
    return deepAll(HEADING, box)[0] ?? '';
  };
  const levelOf = (h: Element) => Number(h.getAttribute('aria-level')) || Number(h.localName.match(/^h(\d)$/)?.[1]) || 2;
  /** 箱の中の見出しを、深さごとにまとめたもの。[深さ].get(要素) は、その要素のちょうどその深さにある見出しの、いちばん上の段 */
  const headingsAt = memo((box: Element) => {
    const at: Map<Element, number>[] = [];
    for (const h of deepAll(HEADING, box)) for (let [a, k] = [h as Element | null, 0]; a && a !== box; a = up(a), k++) {
      const known = (at[k] ??= new Map()).get(a);
      if (known === undefined || levelOf(h) < known) at[k].set(a, levelOf(h));
    }
    return at;
  });
  /** 1つの量（「1,234件」「1時間30分」「12.5km/h」の「12.5km」） */
  const ONE = `\\d[\\d,]*(?:\\.\\d+)?(?:\\s*${UNIT})?(?:\\s*\\d[\\d,]*\\s*${UNIT})*`;
  /** 見出し h の区画。box の中に、同じ形で並ぶ、同じか上の段の見出しがほかにもあれば、次のその見出しの前まで */
  const putSection = (h: Element, box: Element) => {
    for (let [a, depth] = [h, 0]; a !== box && up(a); a = up(a)!, depth++) {
      const list = lib.kidsOf(up(a)!);
      /** 並びの中の n に、a と同じ深さで入っている見出しの段（なければ undefined） */
      const level = (n?: Node) => (n && n !== a && (depth === 0 || (n as Element).localName === a.localName) ? headingsAt(box)[depth]?.get(n as Element) : undefined);
      const heads = (n: Node) => (level(n) ?? Infinity) <= levelOf(h);
      if (!list.some(heads)) continue;
      const rest = list.slice(list.indexOf(a));
      const next = (from: number) => { const n = rest.findIndex((x, i) => i > from && heads(x)); return n < 0 ? rest.length : n; };
      /** from の見出しから to の前までに、その見出しのほかの中身がないか */
      const bare = (from: number, to: number) => rest.slice(from, to).every((n, i) => (n.nodeType === 3 ? !/\S/.test(n.textContent ?? '') : !entriesIn(n as Element).length && (!N(textOf(n as Element)) || (i === 0 && [n as Element, ...deepAll(HEADING, n as Element)].some((x) => x.matches(HEADING) && N(textOf(x)) === N(textOf(n as Element)))))));
      let end = next(0);
      // 見出しのすぐあとに続く見出しは、値を見出しで書いたもの（<h6>売上</h6><h3>980円</h3>）。同じ段なら、そのあとに中身のないときだけ
      // 間に副題やボタンがあっても（<h5>売上</h5><p>今月</p><h3>980円</h3>）、名前より上の段の見出しは値。上の段の見出しが先に出ている並びでは、次の区画の題
      const first = list.find((n) => n === a || level(n) !== undefined);
      const above = end < rest.length && level(rest[end])! < levelOf(h) && (first === a || level(first) === levelOf(h));
      // 上の段の見出しは、次の区画の題のこともある（<h3>会社名</h3><p>青空</p><h3>備考</h3><h2>履歴</h2>）。並びだけでは値（<h5>担当</h5><p>山田</p><h5>売上</h5><h3>980円</h3>）と
      // 同じ形になるので、値の所が空の段落なら題、数と単位だけのものは値、ほかは、前の項目が段落などで値を書いているか、値の所が空なら、題とみなす。題を値と読むと、違う値で通るため
      const holds = (n: Node) => (n.nodeType === 3 ? /\S/.test(n.textContent ?? '') : N(textOf(n as Element)) !== '' || entriesIn(n as Element).length > 0);
      /** 量（「980円」「約1.2万人」「3 / 5」「残り3日」「1,280円（税込）」「12」）か。日付・時刻と、順番や場所（「2日目」「3号館」「2階」）は、区画の題のことが多い */
      const isAmount = (n: Node) => {
        const t = textOf(n as Element).normalize('NFKC').replace(/\s*\([^()]*\)$/, '').trim();
        return /^\d+\s+\/\s+\d+$/.test(t) || new RegExp(`^[約~★☆]?(?:残り|あと|合計|計|全|[月年日]額|週|月|平均|最大|最低)?\\s*(?:(?:[¥$€£]|JPY|USD|EUR)\\s*)?[+\\-−±▲△]?${ONE}(?:\\s*[〜~–-]\\s*(?:[¥$€£]\\s*)?${ONE})?(?:\\s*/\\s*[^\\s\\d]{1,6})?\\s*(?:以上|以下|未満|OFF|引き?)?$`, 'i').test(t);
      };
      const isItem = (n?: Node) => level(n) === levelOf(h);
      /** 空の値の要素。段落や一覧なら、値の所と決まる。div や span は、値の見出しの前の絵や飾りのこともある */
      const place = (tags: string) => rest.slice(1, end).some((n) => n.nodeType === 1 && (n as Element).matches(tags) && !holds(n));
      /** a より前の見出しと中身のうち、上の段の見出しよりあとのもの。後ろから順に */
      const back = list.slice(0, list.indexOf(a)).filter((n) => level(n) !== undefined || holds(n)).reverse();
      const items = back.slice(0, (back.findIndex((n) => heads(n) && !isItem(n)) + 1 || back.length + 1) - 1);
      const valued = items.some(isItem) && (!bare(0, end) || items.length > 1);
      const titled = end < rest.length && level(rest[end])! < levelOf(h) && (place('p,ul,ol,dl,table,pre') || (!isAmount(rest[end]) && (valued || place('div,span,section,article,hr'))));
      if (end < rest.length && !titled && (above || bare(0, end)) && (level(rest[end]) !== levelOf(h) || bare(end, next(end)))) end = next(end);
      return put(up(a)!, rest.slice(0, end).filter((n) => n.nodeType === 1 || /\S/.test(n.textContent ?? '')), h, true);
    }
    putAll(box, undefined, true);
  };
  for (const box of deepAll(BOX)) {
    const label = labelOfBox(box);
    if (N(typeof label === 'string' ? label : textOf(label)) !== want) continue;
    if (typeof label === 'string') putAll(box, undefined, !box.matches('fieldset'));
    else {
      field.loose.push(label);
      putSection(label, box);
    }
  }
  /** ボタンだけの要素か */
  const isTools = (e: Element) => e.localName === 'button' || (deepAll('button', e).length > 0 && !N(deepAll('button', e).reduce((t, b) => t.replace(textOf(b), ''), textOf(e))));
  /**
   * 見出し h の入っている箱。区画の要素がなければ、近い箱。それが見出しとボタンとアイコンだけの箱（<div class=hd><h3>会社名</h3><button>編集</button></div>）なら、中身は外にある。
   * 空の要素があれば、そこが値の所。すぐあとがボタンだけなら、値のない項目のあとの「保存する」
   */
  const boxOf = (h: Element): Element => {
    // 見出しの中に、名前と、空の値の要素がある（開閉できる項目の題に、値も書く作り）
    if (deepAll('p,div,span', h).some((x) => !x.childNodes.length)) return up(h) ?? h;
    for (let [box, kid] = [up(h) ?? h, h]; ; [box, kid] = [up(box)!, box]) {
      const next = kidsOf(box).slice(kidsOf(box).indexOf(kid) + 1).find((k) => shown(k) && (N(textOf(k)) || entriesIn(k).length));
      if (kid !== h && next && isTools(next)) return kid;
      if (!up(box) || box === document.body || !kidsOf(box).every((k) => k === kid || isTools(k) || k.matches('i,svg,img')) || lib.kidsOf(box).some((n) => n.nodeType === 3 && /\S/.test(n.textContent ?? ''))) return box;
    }
  };
  for (const h of deepAll(HEADING)) if (N(textOf(h)) === want) {
    field.loose.push(h);
    putSection(h, closest(h, BOX) ?? boxOf(h));
  }
  for (const h of deepAll('legend,caption,summary')) if (N(textOf(h)) === want) putAll(closest(h, BOX) ?? up(h) ?? h);
  // スライダーの名前は、画面に見えていないことが多い
  for (const s of deepAll('input[type=range],[role=slider]')) if (N(String(s.getAttribute('aria-label') ?? byId(s, 'aria-labelledby').map((e) => e.textContent ?? '').join(' '))) === want) putAll(s);

  // ---- 作りの見分け方 ----
  const kids = memo(kidsOf);
  const word = /[\p{L}\p{N}]/u;
  /** 中身があるか（文字か数、入力欄）。記号だけのもの（「?」のボタン、「-」など）は、中身ではない */
  const filled = memo((n: Node): boolean => (n.nodeType === 3 ? word.test(n.textContent ?? '') : entriesIn(n as Element).length > 0 || valuesIn(n as Element).length > 0 || word.test(textOf(n as Element))));
  /** ボタンの文字を除いた文字。drop は、除くボタン（省略すると、記号だけのもの） */
  const plainText = (e: Element, drop = (b: Element) => !word.test(textOf(b))) => deepAll('button', e).filter((b) => b !== e && drop(b)).reduce((t, b) => t.replace(textOf(b), ''), textOf(e));
  /** 中身が、文字の書かれたボタンだけか */
  const onlyButtons = (nodes: Node[]) => nodes.some(filled) && nodes.filter(filled).every((n) => n.nodeType === 1 && !entriesIn(n as Element).length && ((n as Element).localName === 'button' || !word.test(plainText(n as Element, () => true))));
  /** 作りを比べるときに見る子（記号だけのボタン（鉛筆など）は、値のある欄にもない欄にもあるので、数えない） */
  const made = memo((e: Element) => kids(e).filter((k) => k.localName !== 'button' || filled(k)));
  const tags = memo((e: Element) => made(e).map((k) => k.localName).join());
  /** 子の要素に包まれていない、自分の文字があるか */
  const bare = (x: Element) => lib.kidsOf(x).some((n) => n.nodeType === 3 && word.test(n.textContent ?? ''));
  /** 画面に出ている子（空の要素も。空白だけの文字は除く） */
  const items = memo((box: Element) => lib.kidsOf(box).filter((n) => (n.nodeType === 3 ? /\S/.test(n.textContent ?? '') : n.nodeType === 1 && shown(n as Element))));
  /** 名前を書くための要素で始まる箱か（<p><strong>お届け先</strong></p>） */
  const headed = memo((e: Element) => Boolean(kids(e)[0]?.matches('b,strong,label') && !bareBefore(e)));
  const bareBefore = (e: Element) => lib.kidsOf(e).find((n) => n.nodeType === 1 || word.test(n.textContent ?? ''))?.nodeType === 3;
  /** 並びの中の位置（何千もの同じ名前が並ぶ画面で、1つずつ数え直さないように覚えておく） */
  const kidPlaces = memo((box: Element) => new Map(kids(box).map((n, i) => [n, i])));
  const itemPlaces = memo((box: Element) => new Map<Node, number>(items(box).map((n, i) => [n, i])));
  const placeOf = (e: Element): number => (up(e) ? (kidPlaces(up(e)!).get(e) ?? -1) : 0);
  /** 子の要素に付いた class の、数 */
  const classCounts = memo((box: Element) => {
    const counts = new Map<string, number>();
    for (const k of kids(box)) for (const c of k.classList) counts.set(c, (counts.get(c) ?? 0) + 1);
    return counts;
  });
  /**
   * 名前の要素の class のうち、名前だけに付くもの。欄ごとの class（k-status）や必須の印が混ざっていても、これが同じなら、同じ作り。
   * すぐ横の要素（値）にも付いていて、その要素に、ほかの名前と同じ class がなければ、名前だけのものではない
   */
  const ownClasses = memo((name: Element): string[] => {
    const all = up(name) ? kids(up(name)!) : [];
    const at = placeOf(name);
    const beside = [all[at - 1], all[at + 1]].filter(Boolean);
    const mine = Array.from(name.classList);
    return mine.filter((c) => !beside.some((x) => x.classList.contains(c) && mine.some((d) => !x.classList.contains(d) && classCounts(up(name)!).get(d)! > 1)));
  });
  /** 名前と同じ作りか */
  const like = (n: Node, name: Element): boolean => {
    const x = n as Element;
    return n.nodeType === 1 && x.localName === name.localName && (x.className === name.className || ownClasses(name).some((c) => x.classList.contains(c))) && (!headed(name) || headed(x));
  };
  /** 並びの番号（row-3）と、交互の色（odd・even）の違いを除いた class。並びの順と違う数（列の幅の col-2 など）は、番号ではない */
  const classesOf = memo((e: Element): string[] => {
    const at = placeOf(e);
    return Array.from(e.classList).map((c) => c.replace(/\d+$/, (n) => (Number(n) === at || Number(n) === at + 1 ? '#' : n)).replace(/(?:odd|even)$/i, 'odd'));
  });
  const kindOf = (n: Node) => (n.nodeType === 1 ? `${(n as Element).localName}.${(n as Element).className}` : '');
  /** 行の class が欄ごとに別でも（company・tel）、中の並びが同じで、class の付いた名前の要素も同じなら、同じ作り */
  const sameInside = (e: Element, x: Element) => made(e).length > 1 && Boolean(made(e)[0].className) && tags(e) === tags(x) && kindOf(made(e)[0]) === kindOf(made(x)[0]);
  /** 箱の子のうち、種類（div など）ごとに、中身のいちばん多いもの */
  const richest = memo((box: Element) => {
    const best = new Map<string, { e: Element; n: number }>();
    for (const e of kids(box)) {
      const n = kids(e).filter(filled).length + (bare(e) ? 1 : 0);
      if (n > (best.get(e.localName)?.n ?? 0)) best.set(e.localName, { e, n });
    }
    return best;
  });
  /** 同じ種類の、となりの要素（近いものから40までと、中身のいちばん多いもの。空の項目ばかりが続く一覧でも、値のある項目と比べられるように）。行の class は、一部だけ違うことがある。li と tr は、class に依らず項目の1つ */
  const near = memo((e: Element): Element[] => {
    const all = up(e) ? kids(up(e)!) : [];
    const at = placeOf(e);
    const close = all.slice(Math.max(0, at - 20), at + 21);
    const rich = up(e) ? richest(up(e)!).get(e.localName)?.e : undefined;
    return (rich && !close.includes(rich) ? [...close, rich] : close).filter((x) => x !== e && x.localName === e.localName && (e.matches('li,tr') || x.className === e.className || sameInside(e, x) || classesOf(x).some((c) => classesOf(e).includes(c))));
  });
  /** 同じ作りの箱の中の、同じ所にある要素。となりになければ、外の箱（at）のとなりから探す */
  const twins = memo((e: Element): { at: Element; found: Element[] } => {
    const path: { tag: string; cls: string; n: number }[] = [];
    for (let [a, depth] = [e as Element | null, 0]; a && a !== document.body && depth < 4; a = up(a), depth++) {
      const found = near(a).flatMap((x) => path.reduceRight<Element | undefined>((box, p) => box && kids(box).filter((k) => k.localName === p.tag && k.className === p.cls)[p.n], x) ?? []);
      if (found.length) return { at: a, found };
      const own = a;
      path.push({ tag: a.localName, cls: a.className, n: up(a) ? kids(up(a)!).filter((k) => k.localName === own.localName && k.className === own.className).indexOf(a) : 0 });
    }
    return { at: e, found: [] };
  });
  /** 同じ種類のセルが、名前・値・名前・値と並ぶ行か */
  const isCellRow = memo((row: Element) => !row.matches('ul,ol') && kids(row).length % 2 === 0 && new Set(kids(row).map(kindOf)).size === 1);
  const sharesClass = (a: Element, b: Element) => Array.from(a.classList).some((c) => b.classList.contains(c));
  /** どちらも、名前を書くための同じ要素か（class のない div や span は、何の要素か分からないので除く） */
  const sameName = (a?: Element, b?: Element) => Boolean(a && b && a.localName === b.localName && (sharesClass(a, b) || (a.className === b.className && a.matches('b,strong,label'))));
  /** 名前のセルと値のセルが並ぶ行の、同じ行のセルどうしか */
  const sameRow = (e: Element, x: Element): 'table' | boolean => {
    const [a, b] = [up(e), up(x)];
    if (a !== b) return Boolean(a && b) && sameRow(a!, b!);
    if (e.matches('td,th,[role=cell],[role=gridcell]')) return 'table';
    return (a !== null && [a, ...near(a)].filter(isCellRow).length > 1);
  };
  /** 名前しか書かれていない e の、値の所が空なのか。同じ作りの x の、名前のほかの所に中身があれば、そこが値の所。x でも空なら、アイコンなど */
  const blank = (e: Element, x: Element, cells = sameRow(e, x)): boolean => {
    const [p, q] = [made(e), made(x)];
    const at = p.findIndex(filled);
    // 表の同じ行のセルは、名前のセルと値のセル。どちらも名前の要素から始まっていれば、項目が横に並ぶ表
    if (cells === 'table' && !(p[at]?.className && q[at] && kindOf(p[at]) === kindOf(q[at]))) return false;
    // 値がないときは、値の要素ごと書かれない作り（となりのセルに要素が多いのは、それが値だから）
    if (p.length && q.length > p.length && tags(x).startsWith(`${tags(e)},`)) return !cells && q.slice(p.length).some((k) => filled(k) && !isBadge(k));
    if (tags(e) !== tags(x)) return false;
    const colon = N(textOf(e)).endsWith(':');
    if (at < 0) return colon && /:./.test(N(textOf(x)));
    if (!bare(e) && bare(x) && (colon || e.matches('p,li') || sameName(p[at], q[0]))) return true;
    return q.some((k, n) => filled(k) && !filled(p[n])) || ((kindOf(p[at]) === kindOf(q[at]) || sharesClass(p[at], q[at])) && blank(p[at], q[at], cells));
  };
  /** e のあと、次の同じ作りの要素の前にあるもの。last は、あとに同じ作りの要素がないか */
  const following = (e: Element): { nodes: Node[]; last: boolean } => {
    const all = up(e) ? items(up(e)!) : [];
    const from = (up(e) ? (itemPlaces(up(e)!).get(e) ?? -1) : -1) + 1;
    let end = from;
    while (end < all.length && !like(all[end], e)) end++;
    return { nodes: all.slice(from, end), last: end === all.length };
  };
  /** x が、名前だけの箱 e と同じ種類の、次の項目か（しま模様の行のように、class だけが違うもの） */
  const isItemLike = (e: Element, x: Element) => near(e).includes(x)
    && ((tags(x) === tags(e) && kids(x).length > 1) || (headed(e) && headed(x) && bare(x)) || (e.localName !== 'p' && kids(e).length > 0 && tags(x).startsWith(`${tags(e)},`)) || ((kids(e).length > 1 ? kids(x).length > 1 : bare(x) && !bare(e)) && sameName(kids(e)[0], kids(x)[0])));
  /**
   * 名前だけの箱の、あとに値が続くか。ほかの箱のあとにも同じ種類のものが続くかで、値と、間に書かれた注意書きを見分ける（段落の見出しのあとの段落は、値）。
   * 外の箱の中で、ほかの箱（となりのセルなど）に中身があるときも、そこが値の所かもしれない
   */
  const continues = (e: Element): boolean => {
    const { at } = twins(e);
    for (let a = e; a !== at && up(a); a = up(a)!) if (items(up(a)!).slice(items(up(a)!).indexOf(a) + 1).some(filled)) return true;
    const { nodes, last } = following(at);
    const value = nodes.find(filled);
    if (!value || (value.nodeType === 1 && isItemLike(at, value as Element))) return false;
    // 名前のすぐあとの入力欄は、その欄の値の所
    if (value.nodeType === 1 && value === nodes[0] && (value as Element).matches(ENTRY)) return true;
    // 名前だけの行のすぐあとの一覧や表（<p><b>添付:</b></p><ul>…</ul>）。名前の横に空の要素があれば、そこが値の所
    let alone = kids(e).length < 2;
    for (let a = e; a !== at && up(a); a = up(a)!) alone &&= kids(up(a)!).length === 1;
    if (value === nodes[0] && alone && value.nodeType === 1 && (value as Element).matches('ul,ol,table,pre')) return true;
    // 次の名前の前に書かれた、段落の見出しのあとの中身
    if (!last && headed(at) && (at.localName === 'p' || (value as Element).localName === at.localName)) return true;
    // ほかの行のあとは、次の行の前まで（class が一部だけ違う行を通り越して、一覧のあとのボタンまで数えない）
    const rows = new Set<Node>([at, ...near(at)]);
    return near(at).some((t) => {
      const after = following(t).nodes;
      const stop = after.findIndex((n) => rows.has(n));
      return after.slice(0, stop < 0 ? undefined : stop).some((n) => kindOf(n) === kindOf(value));
    });
  };
  /** 名前しか書かれていない箱が、値の空いた1つの項目か（そこまでが、その欄） */
  const isEmptyItem = memo((e: Element): boolean => (e.localName === 'tr' ? kids(e).length > 1 : !(e.matches('td,th,[role=cell]') && kids(e).length > 1) && twins(e).found.some((x) => blank(e, x)) && !continues(e)));

  // ---- 名前の要素 ----
  /** 項目名だけの要素か（label に付いた「必須」「任意」「*」の印は、名前に数えない） */
  const named = (t: string) => N(t) === want || N(t).replace(/(?:[*※:]|[([]?(?:必須|任意|required|optional)[)\]]?)+$/, '') === want;
  // 選択欄を包んだラベル（<label>色 <select>…</label>）は、選択欄を除いた文字が名前
  const nameIn = (el: Element) => (el instanceof HTMLLabelElement ? lib.textOf(el, () => '') : textOf(el));
  const all = deepAll('dt,th,label,span,div,p,td,strong,b,em,small').filter((el) => !el.querySelector('div,p,section,ul,ol,table,dl') && named(nameIn(el)));
  // 書いたとおりの名前の欄があれば、印の付いた似た名前（「電話 任意」）は使わない。
  // メニューや手順の案内に同じ文字があるだけなら、印の付いた欄も見る。印だけを除いた同じ項目（<label><b>電話</b> 任意</label>）は、中の要素のほうが当たる
  const exact = all.filter((el) => N(nameIn(el)) === want);
  // 同じ一覧や表の中に並んでいれば、印の付いた名前は、別の項目
  const entries = memo((box: Element) => entriesIn(box).length);
  const listOf = memo((el: Element) => closest(el, 'dl,table'));
  const lists = new Set(exact.map(listOf).filter(Boolean));
  const names = exact.some((el) => (el instanceof HTMLLabelElement && el.control) || (up(el) && entries(up(el)!) === 1)) ? exact : all.filter((el) => N(nameIn(el)) === want || !lists.has(listOf(el)) || exact.some((x) => within(el, x)));
  field.labels.push(...names);
  /** 名前の要素を中に持つ要素 */
  const holders = new Set<Element>();
  for (const el of names) for (let a: Element | null = el; a && !holders.has(a); a = up(a)) holders.add(a);

  // ---- 表 ----
  /** 見出しの行か（見出しだけの行。左上の角や、全部を選ぶ欄だけは、見出しでないことがある） */
  const isHeadRow = (cells: Element[]) => cells.length > 0 && cells.slice(1).every((c) => c.localName === 'th') && (cells[0].localName === 'th' || cells.length > 1);
  /** 表のセルと、その列。結合したセルがあると、行の中の順番と列がずれるので、埋まった所を数える */
  const gridOf = memo((table: HTMLTableElement): { cell: HTMLTableCellElement; from: number; to: number; row: number; head: boolean }[] => {
    const rows = Array.from(table.rows);
    const busy = rows.map(() => new Set<number>());
    return rows.flatMap((tr, y) => {
      let x = 0;
      const head = isHeadRow(Array.from(tr.cells)) || tr.parentElement?.localName === 'thead';
      return Array.from(tr.cells).map((cell) => {
        while (busy[y].has(x)) x++;
        const [from, to] = [x, x + cell.colSpan];
        for (let v = y; v < Math.min(rows.length, y + cell.rowSpan); v++) for (let h = from; h < to; h++) busy[v].add(h);
        x = to;
        return { cell, from, to, row: y, head };
      });
    });
  });
  /** 見出しが上にある表の、その列のセル。次の見出しの行で終わる */
  const columnOf = (th: HTMLTableCellElement): Element[] => {
    const table = th.closest('table');
    if (!table) return [];
    const grid = gridOf(table);
    const own = grid.find((c) => c.cell === th)!;
    const under = (cells: typeof grid) => {
      const out: Element[] = [];
      for (const c of cells) {
        if (c.from >= own.to || c.to <= own.from) continue;
        if (!c.head) out.push(c.cell);
        // まとまりの題（表の幅いっぱいの見出し）では終わらない
        else if (out.length && c.from === own.from && c.to === own.to) break;
      }
      return out;
    };
    if (grid.some((c) => !c.head)) return under(grid.filter((c) => c.row > own.row));
    // 本体に行がない（0件の）表
    if (Array.from(table.tBodies).some((b) => !b.rows.length)) return [];
    // 見出しと本体が別の表（本体だけがスクロールする作り）。見出しのない、同じ列の数の表が、すぐあとにあれば、それが本体
    const width = (cells: typeof grid) => Math.max(0, ...cells.map((c) => c.to));
    for (let [a, depth] = [up(table), 0]; a && depth < 4; a = up(a), depth++) {
      const body = (deepAll('table', a) as HTMLTableElement[]).find((t) => t !== table && (table.compareDocumentPosition(t) & 4) > 0 && !gridOf(t).some((c) => c.head) && Math.abs(width(gridOf(t)) - width(grid)) <= 1);
      if (body) return under(gridOf(body));
    }
    return [];
  };
  /** role で書かれた表（div の表）の、その列のセル。列を決められなければ undefined */
  const roleColumnOf = (head: Element): Element[] | undefined => {
    const [grid, row] = [closest(head, '[role=grid],[role=table],[role=treegrid]'), closest(head, '[role=row]')];
    if (!grid || !row) return undefined;
    const cellsOf = (r: Element) => deepAll('[role=cell],[role=gridcell],[role=rowheader],[role=columnheader]', r).filter((c) => closest(c, '[role=row]') === r);
    // 見えている列だけを置く表では、何番目の列かが aria-colindex に書いてある
    const column = (c: Element, i: number) => Number(c.getAttribute('aria-colindex')) || i + 1;
    const n = column(head, cellsOf(row).indexOf(head));
    const rows = deepAll('[role=row]', grid).filter((r) => r !== row && !cellsOf(r).some((c) => c.matches('[role=columnheader]')));
    const out = rows.flatMap((r) => cellsOf(r).filter((c, i) => column(c, i) === n));
    return out.length || !rows.some(filled) ? out : undefined;
  };

  // ---- 名前のあとから、次の名前の前まで ----
  const marksIn = memo((_: Element) => new Map<string, { marks: number[]; values: boolean[] }>());
  /** 箱の中での、名前（name を含む、box のすぐ下の子）の値の所 */
  const valueIn = (name: Element, box: Element): Place => {
    const everything: Place = { box: up(box) ?? box, nodes: [box] };
    const list = items(box);
    let inner = name;
    while (up(inner) && up(inner) !== box) inner = up(inner)!;
    const at = itemPlaces(box).get(inner) ?? -1;
    if (at < 0) return everything;
    const own = list[at] as Element;
    // 見出しのある表の行は、列が並んでいるだけなので分けない（表の幅いっぱいの題は、列の見出しではない）
    const table = own.localName === 'td' ? own.closest('table') : null;
    if (table && gridOf(table).some((c) => c.head && !(c.from === 0 && gridOf(table).every((d) => d.to <= c.to)))) return everything;
    /** 文字の間に書かれた要素が、名前の始まりか（文の途中の強調ではないか） */
    const opens = (i: number): boolean => {
      const before = list[i - 1];
      return !before || before.nodeType === 1 || /[\s|｜/／、,;・]$/.test(before.textContent ?? '') || /[:：]\s*$/.test(textOf(list[i] as Element));
    };
    const inText = list.some((n) => n.nodeType === 3);
    const colon = (e: Element) => N(textOf(e)).endsWith(':');
    // 自分に「：」があれば、次の名前にもある（ない要素は、名前と同じ種類で書かれた値）
    const isMark = (n: Node, i: number) => like(n, own) && (!inText || own.localName === 'label' || opens(i)) && (!colon(own) || colon(n as Element));
    /** 名前の位置と、それぞれのあとに値があるか。同じ作りの名前では同じなので、覚えておく */
    const known = marksIn(box);
    const key = [own.localName, own.className, ownClasses(own), headed(own), colon(own)].join(' ');
    let group = known.get(key);
    if (!group || !group.marks.includes(at)) {
      const marks = list.flatMap((n, i) => (i === at || isMark(n, i) ? [i] : []));
      const parts = marks.map((m, k) => list.slice(m + 1, marks[k + 1]));
      // 端にだけある、ボタンだけの列（編集・削除）は、値ではない
      const extra = parts.length > 1 && onlyButtons(parts[parts.length - 1]) && !parts.slice(0, -1).some(onlyButtons);
      group = { marks, values: parts.map((part, k) => part.some(filled) && !(extra && k === parts.length - 1)) };
      if (isMark(own, at)) known.set(key, group);
    }
    const { marks, values } = group;
    const turn = marks.indexOf(at);
    const next = (k: number) => marks[k + 1] ?? list.length;
    const cut = (from: number, to: number): Place => ({ box, nodes: list.slice(from, to) });
    const kind = (i: number) => kindOf(list[i]);
    // 値が名前の前にある並び（12 未読 3 下書き）。名前で終わり、最初の名前の前にも、間と同じ種類の中身がある
    const [first, last] = [marks[0], marks[marks.length - 1]];
    const tail = marks.length > 1 && first > 0 ? list.slice(last + 1).filter(filled) : [];
    if (marks.length > 1 && first > 0 && tail.every((n) => (n as Element).localName === 'a') && filled(list[first - 1]) && kind(first - 1) === kind(last - 1)) {
      const number = /\d/.test(textOf(list[first - 1] as Element));
      if (number) return cut((marks[turn - 1] ?? -1) + 1, at);
      // 数でなければ、前に書かれた説明と、値のない最後の名前かもしれない
      if (!tail.length) return everything;
    }

    /** 左に、名前と値の組がもうあるか */
    const firstValue = values.indexOf(true);
    const paired = firstValue >= 0 && firstValue < turn;
    /** 名前だと分かっている要素か */
    const sure = own.matches('label,dt,th') || headed(own) || colon(own);
    /** まとめた縦の見出しか（すぐ右も見出しで、値は行の全体） */
    const spans = (own as HTMLTableCellElement).rowSpan > 1;
    const end = next(turn);
    if (values[turn]) {
      if (end === list.length) return cut(at + 1, end);
      // 同じ種類の要素が最後に1つ残るだけなら、次の項目名ではなく、補足のあとに書かれた値（名前のほかの中身もあれば、次の項目）
      const more = kids(list[end] as Element).length > Math.max(1, kids(own).length) || list.slice(end + 1).some((n) => filled(n) || (n.nodeType === 1 && !(n as Element).matches('button') && !(n as Element).querySelector('button')));
      return more || paired || sure ? cut(at + 1, end) : everything;
    }
    // 名前と同じ種類の値と、その補足が続く並び（名前・値・補足・名前・値・補足）
    if (end === at + 1 && values.length >= 4 && values.length % 2 === 0 && turn % 2 === 0 && values.every((v, i) => v === (i % 2 === 1))) return cut(at + 1, next(turn + 1));
    if (paired) return cut(at + 1, end);
    if (end < list.length) {
      // 値の空いた組（名前・空・名前・値）と、値の要素がない組（名前・名前・値・名前・値）
      const place = list.slice(at + 1, end).some((n) => n.nodeType === 1 && list.slice(end).some((m, i) => !marks.includes(end + i) && kindOf(m) === kindOf(n) && filled(m)));
      const pairs = values.filter((v, k) => v && k !== turn).length;
      if (place || (!spans && (pairs >= 2 || (sure && pairs)))) return cut(at + 1, end);
    }
    // 同じ種類の要素だけが並ぶとき（名前・値・名前・値）は、値の確かめか、すぐ次が空なら、すぐ次が値
    const alternating = (whole || (at + 1 < list.length && !filled(list[at + 1]))) && marks.length >= 4 && marks.length % 2 === 0 && turn % 2 === 0 && last - first + 1 === marks.length && !box.closest('table')?.querySelector('th');
    return alternating ? cut(at + 1, at + 2) : everything;
  };

  /** 表の行やリストの1つか、同じ作りの要素の並びの1つ */
  const isRow = (e: Element): boolean => e.matches('tr,li,[role=row],[role=listitem]') || near(e).some((x) => tags(x) === tags(e));
  /**
   * 欄と同じ枠にある名前（カートの行の「帆布トート [2]」）が、行の名前か。それなら、欄の値は行の全体（小計など）。
   * ほかの行にも同じ名前があるか（「数量 [2]」）、行の中で、前にほかの文字があれば（「帆布トート」のカードの「数量」）、欄の名前なので、行までは広げない
   */
  const isRowName = (el: Element, row: Element | null): row is Element => {
    if (!row || !isRow(row) || near(row).some((x) => holders.has(x)) || (whole && !near(row).length)) return false;
    for (let a = el; a !== row; a = up(a)!) if (items(up(a)!).slice(0, items(up(a)!).indexOf(a)).some((n) => /\p{L}/u.test(n.nodeType === 3 ? (n.textContent ?? '') : textOf(n as Element)))) return false;
    return true;
  };

  /** 名前と、文字の書かれたボタンだけの箱 e の、すぐあとに値があるか。あれば、ボタンは名前の横の案内（「詳しく」）、なければ値か、値を入れるもの（「登録」） */
  const valueFollows = (e: Element): boolean => {
    const next = up(e) ? items(up(e)!)[(itemPlaces(up(e)!).get(e) ?? -1) + 1] : undefined;
    if (e.localName === 'tr') return false;
    if (!next) return continues(e);
    const [own, other] = [kids(e)[0], next.nodeType === 1 ? kids(next as Element) : []];
    // 名前のセルと値のセルが並ぶ行では、すぐ次のセルが値
    if (next.nodeType === 1 && placeOf(e) % 2 === 0 && !sameName(own, other[0]) && (sameRow(e, next as Element) === true || (placeOf(e) === 0 && e.matches('td,th,[role=cell]')))) return filled(next);
    if (continues(e)) return true;
    // ほかに同じ作りのものがなければ、2つだけが組になっているとき（一覧や、次の項目の行、「保存する」のようなボタンだけのものを除く）
    return !twins(e).found.length && items(up(e)!).length === 2 && filled(next) && !onlyButtons([next]) && !(next.nodeType === 1 && (next as Element).matches('ul,ol,table,dl')) && !(own && other.length > 1 && other[0].localName === own.localName);
  };
  /** 文字の書かれたボタン */
  const labeled = memo((box: Element) => deepAll('button', box).filter((b) => word.test(textOf(b))));
  /**
   * 名前の横のボタンは、案内（guide）か、値（value）か。「住所 [地図] ／ 港区芝公園」と「状態 [完了] ／ 本文」は同じ作りなので、知っている案内の言葉でなければ、
   * となりの同じ作りの箱と比べる。同じ名前の横に違うボタンがあれば値。どちらとも決められなければ either（別の名前の横にある同じボタンは、
   * 「住所 [地図]」「電話 [地図]」のことも、「メール通知 [オン]」「SMS通知 [オン]」のこともある）
   */
  const buttonsBeside = memo((box: Element): 'guide' | 'value' | 'either' => {
    const words = (x: Element) => labeled(x).map((b) => N(textOf(b))).join();
    // セルは、ほかの行の同じ列と比べる
    const cells = box.matches('td,th,[role=cell]') ? near(up(box)!).map((r) => kids(r)[kids(up(box)!).indexOf(box)]).filter((x) => x && tags(x) === tags(box)) : [];
    const others = [...twins(box).found, ...cells].filter((x) => labeled(x).length);
    const same = others.filter((x) => named(plainText(x, () => true)));
    if (same.some((x) => words(x) !== words(box))) return 'value';
    return labeled(box).every(isGuide) ? 'guide' : 'either';
  });
  /** 名前とボタンだけの箱で、すぐあとに中身があるか */
  const namedByButtons = memo((box: Element) => box.localName !== 'button' && !entriesIn(box).length && labeled(box).length > 0 && named(plainText(box, () => true)) && valueFollows(box));
  /** 名前のほかに、文字も入力欄もない箱か（名前の横の「?」や「詳しく」のボタンは除いて見る） */
  const onlyName = memo((box: Element) => !entriesIn(box).length && (named(textOf(box)) || named(plainText(box)) || (namedByButtons(box) && buttonsBeside(box) === 'guide')));
  /** 名前と説明だけの箱（box）の右に、値の列があるか。同じ作りの行が並んでいて、その名前の行がほかになければ、値は行の全体 */
  const valueColumn = (el: Element, box: Element, row: Element | null): boolean => {
    if (!row || !near(row).some((x) => tags(x) === tags(row)) || !isRowName(el, row)) return false;
    // 名前の横のボタンに値が書いてあれば、値はそこ（<div><span>状態</span><button>完了</button></div><div>本文</div>）
    if (labeled(box).length && buttonsBeside(box) !== 'guide') return false;
    const rest = kids(row).slice(kids(row).indexOf(box) + 1).filter((x) => shown(x) && (filled(x) || deepAll(MARK, x).length));
    return rest.length > 0 && rest.every((x) => !(x.localName === box.localName && tags(x) === tags(box)) && !x.querySelector('b,strong,label,dt,th'));
  };

  for (const el of names) {
    if (el.localName === 'dt') {
      // 説明が2つ以上あることもある
      const dds: Element[] = [];
      for (let d = el.nextElementSibling; d && !(dds.length && d.localName !== 'dd'); d = d.nextElementSibling) if (d.localName === 'dd') dds.push(d);
      put(up(el) ?? el, dds, el);
      continue;
    }
    // 見出しを td で書いた thead もある（下に行があるとき）
    const top = closest(el, 'thead td') as HTMLTableCellElement | null;
    const th = closest(el, 'th,[role=columnheader]') ?? (top && gridOf(top.closest('table')!).some((c) => !c.head) ? top : null);
    if (th?.matches('th,td')) {
      const cells = up(th) ? kids(up(th)!) : [];
      if (closest(th, 'thead') || (th as HTMLTableCellElement).scope === 'col' || isHeadRow(cells)) {
        const column = columnOf(th as HTMLTableCellElement);
        const grid = gridOf(th.closest('table')!);
        const row = grid.find((c) => c.cell === th)?.row ?? 0;
        if (column.length) column.forEach((c) => putAll(c, el));
        // 値の行の下にある、見出しのセルだけの行（合計）は、右のセルが値
        else put(up(th) ?? th, !closest(th, 'thead') && grid.some((c) => !c.head && c.row < row) ? cells.slice(cells.indexOf(th) + 1) : [], el);
        continue;
      }
    } else if (th) {
      const column = roleColumnOf(th);
      column?.forEach((c) => putAll(c, el));
      if (column && !column.length) put(th, [], el);
      continue;
    }
    const control = el instanceof HTMLLabelElement ? el.control : null;
    if (control && !control.matches(MARK) && shown(control)) {
      let entry: Element = control;
      // 作り込んだ選択欄は、label が中の検索欄（いつも空）を指していて、選んだものは、その横に書かれている
      if (control.matches('input[role=combobox],input[aria-autocomplete]') && !(control as HTMLInputElement).value) {
        for (let a = up(control); a && !within(a, el) && !a.matches('td,tr,li,form,fieldset,section,main,body') && entriesIn(a).every((x) => within(x, control)); a = up(a)) entry = a;
      }
      putAll(entry, el);
      // 欄に結び付いた説明とエラーの文
      if (!whole) for (const e of ['aria-describedby', 'aria-errormessage'].flatMap((a) => byId(control, a))) if (shown(e)) putAll(e);
      continue;
    }
    // 項目名と入力欄だけを包んだ要素（<p><label>会社名</label><input></p>）は、入力欄の値が文字に出ないので、項目名と同じ文字に見える
    const inside = entriesIn(el).length;
    if (inside) {
      const row = up(el);
      putAll(isRowName(el, row) && entriesIn(row).length === inside ? row : el, el);
      continue;
    }
    field.loose.push(el);
    // 名前のほかに文字か入力欄が出てくる所まで広げる
    let [box, kid]: [Element | null, Element] = [el, el];
    const widen = () => { while (box && box !== document.body && onlyName(box) && !isEmptyItem(box)) [box, kid] = [up(box), box]; };
    widen();
    // 横のボタンが値かもしれなければ、ボタンと、すぐあとの中身の両方を見る（「並び順 [新しい順]」のあとに品物が並ぶ、組になっていないものは、ボタンだけ）
    // すぐあとが、名前も書いた別の項目（「担当: 山田」）でも、ボタンだけ
    const list = (n: Element) => kids(n).some((k, i, all) => i > 0 && tags(k) === tags(all[0]));
    const another = (n: Element) => /^\p{L}[^:：\d]{0,14}[:：](?!\/\/)/u.test(N(textOf(n))) || Boolean(n.querySelector('b,strong,label,dt,th'));
    const nextOf = (e: Element) => items(up(e)!)[(itemPlaces(up(e)!).get(e) ?? -1) + 1];
    const plainNext = (e: Element) => { const n = nextOf(e); return !n || n.nodeType !== 1 || (!another(n as Element) && (twins(e).found.length > 0 || (items(up(e)!).length === 2 && !list(n as Element)))); };
    if (box && box !== document.body && namedByButtons(box) && buttonsBeside(box) === 'either' && plainNext(box)) {
      labeled(box).forEach((b) => putAll(b, el));
      [box, kid] = [up(box), box];
      widen();
    }
    if (!box || box === document.body) continue;
    if (onlyName(box)) {
      put(box, [], el);
      continue;
    }
    // チェックボックスなどの付いた名前（「規約に同意する」）が、ほかの項目と並んでいるだけなら、その項目の中だけ
    const after = kids(box).slice(kids(box).indexOf(kid) + 1).find(shown);
    const value = after && !near(kid).includes(after) && filled(after) && !entriesIn(after).length && !deepAll(MARK, after).length;
    const alone = !value && !isRow(box) && deepAll(MARK, kid).length > 0 && kids(box).some((k) => k !== kid && !k.matches(ENTRY) && (entriesIn(k).length || deepAll(MARK, k).length));
    const row = up(box);
    if (entriesIn(box).length && !isRow(box) && isRowName(el, row) && entriesIn(row).length === entriesIn(box).length) putAll(row, el);
    else if (alone) putAll(kid, el);
    else if (!entriesIn(box).length && valueColumn(el, box, row)) putAll(row!, el);
    else {
      const place = valueIn(el, box);
      put(place.box, place.nodes, el);
    }
  }
  // 名前が画面に見えていない欄と、選ぶための並び（aria-label だけの選択欄、タブやボタンの並び）
  if (!field.found) {
    const named = deepAll(`${ENTRY},[aria-haspopup],[role=listbox],[role=tablist],[role=radiogroup],[role=group],[role=toolbar]`).filter((e) => !e.matches(MARK) && N(String(labelOfBox(e))) === want);
    const boxes = named.filter((e) => e.matches(`${ENTRY},[aria-haspopup]`));
    /** 値がいくつもあるまとまり（「1,000 〜 5,000」）と、どれを選んだかの印のない並びは、値を決められない。打って絞る一覧の印は、いま指しているもの */
    const unclear = (e: Element): boolean => {
      if (entriesIn(e).some((x) => valuesIn(x).length)) return entriesIn(e).length > 1 || /[\p{L}\p{N}]/u.test(textOf(e));
      if (!deepAll('[aria-pressed],[aria-checked],[aria-selected],[aria-current],input[type=radio],input[type=checkbox]', e).length) return true;
      return e.id !== '' && deepAll('[role=combobox]').some((x) => [x.getAttribute('aria-controls'), x.getAttribute('aria-owns')].includes(e.id));
    };
    for (const e of boxes.length ? boxes : named) if (!whole || boxes.length || !unclear(e)) putAll(e);
  }
  // エラー欄と状況欄は、名前（aria-label）を付けたものだけ（中の見出しは、お知らせの文のことが多い）。その名前の欄があれば、お知らせの文は、欄の値ではない
  const hinted = () => deepAll(ENTRY).some((e) => shown(e) && [e.getAttribute('placeholder'), e.getAttribute('title')].some((s) => N(String(s)) === want));
  if (!field.found && !hinted()) for (const box of deepAll('[role=alert],[role=status]')) if (N(String(labelOfBox(box))) === want) putAll(box, undefined, true);
  return field;
}
