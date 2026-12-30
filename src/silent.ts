// 名前が画面に文字で出ていない選択肢（色見本、星、絵だけのラジオ）を、名前と、選んである印で読む。画面の中で使う（text.ts の PARTS）
//
// 見える文字だけで読むと、選んであっても「その値ではない」と言い切ってしまう。
// 読むのは、その欄のものと分かる所だけにする。文字のない所は、欄の範囲を決める手がかりがなく（field.ts は、文字が出てくるまで外の箱へ広げる）、
// 広げた先まで集めると、となりの欄の選択を読んでしまう。

import type { InPage } from './in-page.ts';
import type { Field, Readers } from './field.ts';

/**
 * on: その値が選んである ／ off: その値は選んでいない ／ lost: どちらとも言えない。
 * own: 項目名のすぐあとの、文字のない所から読んだ（欄の値は、ここだけ） ／ names: 選んであるものの名前（文字の値が横になければ）
 */
export type Silent = { verdict: 'on' | 'off' | 'lost'; own: boolean; names?: string[] };

/** visible: 要素の中の、人に見える文字（skip の中は除く）。関数の外のものは参照しないこと */
export function silentChoice(lib: InPage, read: Readers, field: Field, visible: (n: Node, skip?: (e: Element) => boolean) => string, scope: string, value: string): Silent | undefined {
  const { key: N, deepAll, up, closest } = lib;
  const { textOf, shown, entriesIn } = read;
  const word = /[\p{L}\p{N}]/u;
  const CHOICE = 'input[type=radio],input[type=checkbox],[role=radio],[role=checkbox],[role=option],[role=tab],[aria-pressed]';
  const GROUP = '[role=radiogroup],[role=listbox],[role=tablist],[role=group],[role=toolbar],fieldset';
  const PRESSED = 'button,a,[role=button],[role=tab],[role=option],[role=menuitem],summary';
  const isElement = (n: Node): n is Element => n.nodeType === 1;
  const all = (selector: string, e: Element) => [...(e.matches(selector) ? [e] : []), ...deepAll(selector, e)];
  const said = (e: Element) => (e.localName === 'title' ? e.textContent : e.getAttribute('aria-label') || e.getAttribute('alt') || e.getAttribute('title')) ?? '';
  const nameIn = (e: Element) => [e, ...deepAll('img[alt],[role=img],[aria-label],[title],svg title', e)].map(said).find((n) => word.test(n)) ?? '';

  /** 選んである印。読めなければ undefined（class だけで色を変える部品） */
  const stateOf = (e: Element): boolean | undefined => {
    if (e instanceof HTMLInputElement) return e.checked;
    const mark = ['aria-checked', 'aria-selected', 'aria-pressed'].map((a) => e.getAttribute(a)).find((v) => v !== null);
    if (mark === 'true' || mark === 'false') return mark === 'true';
    const current = e.getAttribute('aria-current');
    return current !== null && current !== 'false' ? true : undefined;
  };
  const optionsIn = (places: Element[]) => [...new Set(places.flatMap((p) => all(CHOICE, p)))].map((e) => {
    const box = (e instanceof HTMLInputElement && e.labels?.[0]) || (e as Element);
    const by = (e.getAttribute('aria-labelledby') ?? '').split(/\s+/).flatMap((id) => (id && (e.getRootNode() as Document | ShadowRoot).getElementById(id)) || []);
    return {
      box, by, on: stateOf(e), seen: [box, ...by].map((b) => visible(b)).join(' '),
      name: by.map((b) => textOf(b)).join(' ').trim() || nameIn(e) || nameIn(box) || textOf(box),
      /** 1つずつ入り切りするもの。値の横に付ける「お気に入り」や、行を選ぶチェックのこともある */
      toggle: e.matches('input[type=checkbox],[role=checkbox],[aria-pressed]:not([role=radio],[role=tab],[role=option])'),
      group: e instanceof HTMLInputElement ? `name=${e.name}` : closest(e, GROUP),
    };
  }).filter((o) => shown(o.box));

  /** places の中の、見えない名前の選択肢から分かること。そういう選択肢がなければ undefined */
  const judge = (places: Element[]): { verdict?: Silent['verdict']; names?: string[] } | undefined => {
    const every = optionsIn(places);
    const pictures = places.flatMap((p) => all('img[alt],[role=img],svg title,i,span', p)).filter((e) => word.test(said(e)) && !closest(e, PRESSED) && (e.localName !== 'span' || !textOf(e).trim()));
    if (!every.length && !pictures.length) return undefined;
    const known = (e: Element) => e.localName === 'legend' || field.labels.includes(e) || every.some((o) => o.box === e || o.by.some((b) => b === e)) || N(textOf(e)) === N(scope);
    const beside = places.map((p) => visible(p, known)).join(' ');
    const written = word.test(beside) || places.some((p) => entriesIn(p).length > 0);
    // 文字で見える値や、1つを選ぶ並びの横にある、入り切りするものは、値ではない
    const options = written || every.some((o) => !o.toggle) ? every.filter((o) => !o.toggle) : every;
    const silent = options.filter((o) => !word.test(o.seen) && word.test(o.name) && N(o.name) !== N(scope));
    // 値が絵だけの欄（<img alt="承認済み">）。読めるのは絵の説明だけなので、人に見えている値とは言い切れない
    if (!silent.length) return !every.length && pictures.length && !written && !/\S/.test(beside) ? { verdict: 'lost' } : undefined;
    const chosen = options.filter((o) => o.on);
    const single = options.some((o) => !o.toggle);
    const names = written || options.some((o) => word.test(o.seen)) ? undefined : chosen.map((o) => o.name);
    // 選ぶ所が2つあるか、1つを選ぶ並びなのに、選んである印が2つある
    if (single && (new Set(options.map((o) => o.group)).size > 1 || chosen.length > 1)) return { verdict: 'lost' };
    const named = silent.filter((o) => N(o.name) === N(value));
    // 塗った星のすべてに印の付く評価では、どれが値か決められない
    if (named.some((o) => o.on)) return { verdict: chosen.length > 1 ? 'lost' : 'on', names };
    if (named.length) return { verdict: chosen.length || named.every((o) => o.on === false) ? 'off' : 'lost', names };
    if (options.some((o) => word.test(o.seen) && N(o.seen).includes(N(value)))) return { names };
    // 選んであるものは絵で、書いた値と名前が違う。名前を書き違えただけかもしれないので、「その値ではない」とは言い切れない
    return silent.some((o) => o.on || (o.on === undefined && !chosen.length)) ? { verdict: 'lost', names } : { names };
  };

  /** 項目名のすぐあとの、文字のない所（次の文字が出てくるまで） */
  const after = (name: Element): Element[] => {
    for (let at: Element | null = name; at && at !== document.body; at = up(at)) {
      const box: Element | null = up(at);
      if (!box) return [];
      const nodes = lib.kidsOf(box);
      const run: Element[] = [];
      let ended = false;
      for (const n of nodes.slice(nodes.indexOf(at) + 1)) {
        if (isElement(n) ? !shown(n) : !/\S/.test(n.textContent ?? '')) continue;
        if (!isElement(n) || word.test(visible(n))) { ended = true; break; }
        run.push(n);
        if (at.matches('th,td,[role=rowheader],[role=cell]')) break;
      }
      if (run.length || ended) return run;
      // 名前だけを包んだ箱なら、その外のとなりも見る
      if (N(textOf(box)) !== N(textOf(name))) return [];
    }
    return [];
  };
  const names = [...new Set([...field.labels, ...deepAll('h1,h2,h3,h4,h5,h6,legend,[role=heading]').filter((e) => shown(e) && N(textOf(e)) === N(scope))])].filter((e) => !closest(e, `${PRESSED},nav`));
  // 入力欄があれば、値はその中にある（横の「伏せ字を見せる」などの切り替えは、値ではない）
  const runs = names.map(after).filter((r) => !r.some((e) => entriesIn(e).length) && optionsIn(r).length).flatMap((r) => judge(r) ?? []);
  if (runs.length) return { ...runs[0], verdict: runs.every((r) => r.verdict === runs[0].verdict) ? runs[0].verdict ?? 'off' : 'lost', own: true };
  const CELL = 'td,dd,[role=cell],[role=gridcell]';
  const places = field.places.filter((p) => p.region || p.box.matches(`${CELL},${GROUP}`) || p.nodes.some((n) => isElement(n) && n.matches(`${CELL},${GROUP}`))).flatMap((p) => p.nodes.filter(isElement));
  // 値の所が空の欄は、値の所として渡ってこない
  const found = judge(places.length ? places : field.places.length ? [] : names.flatMap(after));
  return found?.verdict && { ...found, verdict: found.verdict, own: false };
}
