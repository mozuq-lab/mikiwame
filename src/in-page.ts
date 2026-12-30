// 画面の中で動かす関数の、共通の部品
//
// Playwright は関数を文字にして画面に送るので、画面の中で動く関数は、このファイルの外の変数や関数を使えない。
// そのため「見えているか」「文字を読む」のような判断が、読み取りごとに別々に書かれ、Shadow DOM を読むものと読まないものに分かれていた。
// ここでは部品（library）も一緒に送り、どの読み取りも同じ判断を使えるようにする。

import type { Frame, Page } from 'playwright';

type Flow = 'flow' | 'absolute' | 'fixed';

// ブラウザ内で実行する関数。外部の変数を参照しないこと。
function library() {
  /** 続いた空白を1つにして、前後を落とす */
  const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  /** 文字を比べるための形（prune.ts の normalizeShown と同じ） */
  const key = (s: string | null | undefined) => (s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');

  /** 開いた Shadow DOM（Web コンポーネント）がある画面か。ない画面は、document だけを速く探す */
  const hasShadow = Array.from(document.querySelectorAll('*')).some((el) => el.shadowRoot);

  /** 開いた Shadow DOM の中も含めて、画面の順に探す（閉じたものは外から読めない） */
  const deepAll = (sel: string, root: Document | ShadowRoot | Element = document): Element[] => {
    if (!hasShadow) return Array.from(root.querySelectorAll(sel));
    const out: Element[] = [];
    const walk = (r: Document | ShadowRoot | Element) => {
      for (const el of Array.from(r.querySelectorAll('*'))) {
        if (el.matches(sel)) out.push(el);
        if (el.shadowRoot) walk(el.shadowRoot);
      }
    };
    if (root instanceof Element && root.shadowRoot) walk(root.shadowRoot);
    walk(root);
    return out;
  };

  /** 画面に描かれる並びでの親（差し込み（slot）の先と、Shadow DOM の根のホストへ越える） */
  const up = (n: Node): Element | null => (n as Element).assignedSlot ?? (n.parentNode instanceof ShadowRoot ? n.parentNode.host : n.parentElement);

  /** 画面に描かれる並びで、box の中にあるか（box 自身も含む） */
  const within = (box: Element, el: Element): boolean => {
    for (let n: Element | null = el; n; n = up(n)) if (n === box) return true;
    return false;
  };

  /** 画面に描かれる並びで、sel に当たるいちばん近い祖先（自分も含む） */
  const closest = (el: Element, sel: string): Element | null => {
    if (!hasShadow) return el.closest(sel);
    for (let n: Element | null = el; n; n = up(n)) if (n.matches(sel)) return n;
    return null;
  };

  // innerText では読めない要素（部品のホストと slot。selects なら、選択欄も）と、その祖先
  const descend = new Map<boolean, Set<Element>>();
  const mustDescend = (el: Element, selects: boolean) => {
    if (!hasShadow && !selects) return false;
    let set = descend.get(selects);
    if (!set) {
      set = new Set();
      const hosts = hasShadow ? deepAll('*').filter((h) => h.shadowRoot || (h.localName === 'slot' && h.getRootNode() !== document)) : [];
      for (const h of [...hosts, ...(selects ? deepAll('select') : [])]) for (let e: Element | null = h; e && !set.has(e); e = up(e)) set.add(e);
      descend.set(selects, set);
    }
    return set.has(el);
  };
  /**
   * 見えている文字。innerText と同じ読み方で、開いた Shadow DOM の中と、差し込まれた文字も、描かれる所で読む。
   * innerText は、プルダウンの選んでいない選択肢まで返すので、readSelect を渡すと、選択欄の文字はその答えにする
   */
  const textOf = (el: Element, readSelect?: (s: HTMLSelectElement) => string): string => {
    const selects = readSelect !== undefined;
    if (!mustDescend(el, selects)) return (el as HTMLElement).innerText ?? el.textContent ?? '';
    const read = (n: Node, visible: boolean): string => {
      // 1: 要素、3: 文字（Node.TEXT_NODE などの定数は、画面が Node という名前を別のものに使っていることがある）
      if (n.nodeType === 3) return visible ? (n.textContent ?? '').replace(/\s+/g, ' ') : '';
      if (n.nodeType !== 1) return '';
      const e = n as Element;
      if (['script', 'style', 'template', 'noscript', 'title', 'desc', 'metadata'].includes(e.localName)) return '';
      if (e.localName === 'br') return '\n';
      const cs = getComputedStyle(e);
      // 描かれていない要素（閉じた details の中など）の innerText は、隠れた文字まで返す
      if (cs.display === 'none' || (cs.display !== 'contents' && !e.checkVisibility())) return '';
      const block = !/^(inline|ruby|contents|table-cell)/.test(cs.display) || e.localName === 'text';
      // 図（SVG）の要素には、innerText がない
      const inner = readSelect && e.localName === 'select' ? (cs.visibility === 'visible' ? readSelect(e as HTMLSelectElement) : '') : mustDescend(e, selects) || !('innerText' in e) ? kidsOf(e).map((k) => read(k, cs.visibility === 'visible')).join('') : (e as HTMLElement).innerText ?? '';
      return block ? `\n${inner}\n` : cs.display === 'table-cell' ? `${inner}\t` : inner;
    };
    return read(el, true).replace(/[ \t]*\n\s*/g, '\n').replace(/^\n+|\n+$/g, '');
  };
  /** 箱の中の文のうち、押すものの名前を除いたもの。リンクは、文の途中にあるもの（「<a>利用規約</a>をご覧ください」）なら文に入れ、それだけで置いてあるものは除く */
  const saidIn = (box: Element): string => {
    const BUTTONS = 'button,input,select,textarea,[role=button],script,style,template,noscript';
    const alone = (a: Element) => kidsOf(up(a) ?? a).every((k) => k === a || (k.nodeType === 3 ? !/\S/.test(k.textContent ?? '') : k.nodeType !== 1 || (k as Element).matches(`a,${BUTTONS}`)));
    const read = (n: Node): string => {
      if (n.nodeType === 3) return n.textContent ?? '';
      if (n.nodeType !== 1 || !(n as Element).checkVisibility({ visibilityProperty: true }) && getComputedStyle(n as Element).display !== 'contents') return '';
      const e = n as Element;
      if (e.matches(BUTTONS) || (e.localName === 'a' && alone(e))) return ' ';
      const inner = kidsOf(e).map(read).join('');
      return /^(?:inline|contents)/.test(getComputedStyle(e).display) && e.localName !== 'br' ? inner : ` ${inner} `;
    };
    return norm(kidsOf(box).map(read).join(''));
  };

  /** 画面に描かれる並びでの子（ホストなら Shadow DOM の中、slot なら差し込まれたもの） */
  const kidsOf = (e: Element): Node[] => {
    if (e.shadowRoot) return Array.from(e.shadowRoot.childNodes);
    // 閉じた details は、見出し（最初の summary）だけが描かれる。中の直の文字には、描かれているかを聞ける要素がない
    if (e.localName === 'details' && !(e as HTMLDetailsElement).open) return Array.from(e.children).filter((c) => c.localName === 'summary').slice(0, 1);
    const assigned = e.localName === 'slot' ? (e as HTMLSlotElement).assignedNodes({ flatten: true }) : [];
    return assigned.length ? assigned : Array.from(e.childNodes);
  };

  // 閉じた欄（高さか幅が1px未満で、その向きのはみ出しを隠す祖先。閉じたアコーディオンなど）の中にあるか。checkVisibility は真を返すが、画面には見えない。
  // 大きさのある overflow:hidden（カルーセル）はスクロールで見せられるので数えない。
  // はみ出しを隠すのは、包含ブロックの連なりにある祖先だけ: 絶対配置の要素は位置の決まった（position が static でない）祖先まで、
  // 固定配置の要素は transform などのある祖先まで、間の祖先に切られない。html と body のはみ出しは画面全体に移るので数えない
  const flowOf = (position: string): Flow => (position === 'absolute' ? 'absolute' : position === 'fixed' ? 'fixed' : 'flow');
  const clipMemo: Record<Flow, Map<Element, boolean>> = { flow: new Map(), absolute: new Map(), fixed: new Map() };
  /** 高さか幅がなく、はみ出しを隠している箱か（display:contents とインラインの要素は、はみ出しを隠す箱を作らない） */
  const shut = (e: Element, cs: CSSStyleDeclaration = getComputedStyle(e)): boolean => {
    if (cs.display === 'contents' || cs.display === 'inline') return false;
    const r = e.getBoundingClientRect();
    return (r.height < 1 && cs.overflowY !== 'visible') || (r.width < 1 && cs.overflowX !== 'visible');
  };
  // 位置の決まり方が flow の子孫が、e かその祖先の閉じた欄に隠れるか（1回の読み取りの中で覚えておく）
  const clipsBelow = (e: Element | null, flow: Flow): boolean => {
    if (!e || e === document.body || e === document.documentElement) return false;
    const known = clipMemo[flow].get(e);
    if (known !== undefined) return known;
    const cs = getComputedStyle(e);
    const contained = cs.transform !== 'none' || cs.filter !== 'none' || cs.perspective !== 'none' || /paint|layout|strict|content/.test(cs.contain);
    const holds = flow === 'flow' || (flow === 'absolute' ? cs.position !== 'static' || contained : contained);
    const v = holds ? shut(e, cs) || clipsBelow(up(e), flowOf(cs.position)) : clipsBelow(up(e), flow);
    clipMemo[flow].set(e, v);
    return v;
  };
  const inCollapsed = (el: Element): boolean => clipsBelow(up(el), flowOf(getComputedStyle(el).position));

  /**
   * 描かれていて、透明でも、閉じた欄の中でもない。大きさがなくてもよい。
   * hidden の印があるだけでは、隠れているとみなさない。CSS で display を付けた要素は、印があっても画面に出ていて、人は操作できる。
   * hidden="until-found" は display ではなく content-visibility で中身を隠すので、その要素自身を checkVisibility は隠れていると言わない
   */
  const rendered = (el: Element): boolean =>
    el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !(el.hasAttribute('hidden') && getComputedStyle(el).contentVisibility === 'hidden') && !inCollapsed(el);
  /** 画面に見えていて、操作できる */
  const visible = (el: Element): boolean => {
    if (closest(el, '[inert]')) return false;
    const r = el.getBoundingClientRect();
    return !(r.width === 0 && r.height === 0) && rendered(el);
  };

  /**
   * 本体を透明にして、見た目を別の要素に描かせているチェックボックス・ラジオボタン（MUI の表の行、iCheck など）の、見えている箱と、そこまでの段の数。
   * 箱とみなすのは、文字も、ほかの操作する要素も入っていない、ボタンほどの大きさのもの。人が使えないように隠しただけの本体を拾わないため
   */
  const skinOf = (el: Element): { box: Element; depth: number } | undefined => {
    if (el.localName !== 'input' || !/^(checkbox|radio)$/.test((el as HTMLInputElement).type) || getComputedStyle(el).opacity !== '0') return undefined;
    if (closest(el, '[inert]') || !el.checkVisibility({ checkVisibilityCSS: true }) || inCollapsed(el)) return undefined;
    let box = up(el);
    for (let depth = 1; box && depth <= 3; depth++, box = up(box)) {
      const r = box.getBoundingClientRect();
      if (norm(box.textContent) || r.width > 80 || r.height > 80 || box.querySelectorAll('input,button,a[href],select,textarea').length > 1) return undefined;
      if (r.width >= 8 && r.height >= 8 && visible(box)) return { box, depth };
    }
    return undefined;
  };

  /** 画面（と、はみ出しを隠す祖先）の中に見えていなければ、スクロールして入れる。スクロールしたら true */
  const intoView = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    // 枠より大きい要素は、真ん中が枠に入っていればよい
    const fits = (from: number, to: number, start: number, end: number) => (to - from > end - start ? (from + to) / 2 >= start && (from + to) / 2 <= end : from >= start - 1 && to <= end + 1);
    const inside = (b: { left: number; right: number; top: number; bottom: number }) => fits(r.top, r.bottom, b.top, b.bottom) && fits(r.left, r.right, b.left, b.right);
    let ok = inside({ left: 0, top: 0, right: innerWidth, bottom: innerHeight });
    for (let a = up(el); ok && a && a !== document.body && a !== document.documentElement; a = up(a)) {
      const cs = getComputedStyle(a);
      if (!/^(inline|contents)$/.test(cs.display) && /auto|scroll|hidden/.test(cs.overflowX + cs.overflowY)) ok = inside(a.getBoundingClientRect());
    }
    if (!ok) el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    return !ok;
  };

  /** リンクの行き先（URL の全体）。行き先のないもの（# や javascript:）は undefined */
  const destOf = (el: Element): string | undefined => {
    const a = el.closest('a[href]') as HTMLAnchorElement | null;
    const raw = a?.getAttribute('href') ?? '';
    if (!a || raw.startsWith('javascript:') || raw === '#') return undefined;
    try {
      return new URL(a.href, location.href).href;
    } catch {
      return undefined;
    }
  };

  /** 要素の文字が、text を語として含むか。空白で区切った語で比べる（「商品1」を「商品10」に当てない） */
  const hasWords = (el: Element, text: string): boolean => ` ${norm(textOf(el)).toLowerCase()} `.includes(` ${norm(text).toLowerCase()} `);
  /** 番号（aria-labelledby などの値）が指す要素の文字 */
  const byIds = (el: Element, ids: string): string => ids.split(/\s+/).map((id) => (el.getRootNode() as Document | ShadowRoot).getElementById(id)).filter(Boolean).map((n) => norm(textOf(n!))).join(' ');
  /** 区画やダイアログに付けた題（aria-labelledby、aria-label、fieldset の legend の順）。なければ undefined */
  const labelOf = (box: Element): string | undefined => {
    const label = byIds(box, box.getAttribute('aria-labelledby') ?? '') || norm(box.getAttribute('aria-label'));
    if (label) return label;
    const legend = box.tagName === 'FIELDSET' ? box.querySelector(':scope > legend') : null;
    return legend ? norm(textOf(legend)) : undefined;
  };
  /** 区画やダイアログの中の見出し */
  const headingsOf = (box: Element): Element[] => Array.from(box.querySelectorAll('h1,h2,h3,h4,h5,h6,caption'));
  /** ダイアログの題（付けた題、中の最初の見出し、中の文の順） */
  const modalTitle = (box: Element): string => {
    const heading = headingsOf(box)[0];
    return (labelOf(box) ?? (heading && norm(textOf(heading)))) || norm(textOf(box));
  };
  /** 開いている、裏の操作をさえぎるダイアログ（最後のものを、いちばん手前とみなす） */
  const openModals = (): Element[] => deepAll('dialog[open],[role=dialog][aria-modal=true],[role=alertdialog][aria-modal=true]').filter(visible);

  // 名前のないアイコンボタンは、アイコンのクラス名などから何の絵かを読む（bi-trash → trash-icon）。
  // アイコン用の部品の書き方（bi-・fa-・icon- などの接頭辞、data-icon、<use href="#icon-...">）だけを見る
  const ICON = /^(trash|delete|remove|edit|pencil|plus|add|minus|search|close|times|xmark|x|eye|cart|basket|heart|star|user|person|bars|hamburger|gear|cog|settings|download|upload|arrow-right|arrow-left|arrow-up|arrow-down|chevron-right|chevron-left|chevron-down|chevron-up|caret-down|filter|sort|copy|share|print|calendar|check|info|help|question|home|bell|mail|envelope|logout|sign-out|login|sign-in|refresh|sync|save|lock|unlock|play|pause|camera|image|photo|attach|paperclip|link|external)(?=$|[-_\d])/i;
  const ICON_PREFIX = /^(?:bi|fas?|far|fal|fab|fad|fa-solid|fa-regular|icon|icons|glyphicon|mdi|ti|feather|lucide|oi|ion|ri|bx|bxs|la|las|lar|lab|codicon|octicon|pi)-/i;
  /** 消す絵の、ほかの呼び方。どれも trash-icon にする */
  const TRASH = /^(?:trash-?can|garbage|dustbin|bin|del|削除|ゴミ箱|ごみ箱)(?=$|[-_\d])/i;
  /** 画像のファイルの名前を、部品の名前の書き方にする（btn_trash.3f2a.png → trash、deleteBtn.png → delete-Btn、/_next/image?url=%2Ftrash.png → trash） */
  const fileWord = (src: string): string => {
    let url = src;
    try {
      url = decodeURIComponent(src);
    } catch {
      // % の形が UTF-8 でなければ、そのまま見る
    }
    const file = url.match(/[^/?#=&]+(?=\.(?:png|svg|gif|jpe?g|webp|avif|ico)(?![a-z]))/i)?.[0] ?? url.replace(/[?#].*$/, '').replace(/^.*\//, '');
    return file.replace(/[.@].*$/, '').replace(/([a-z\d])(?=[A-Z])/g, '$1-').replace(/[_\s]+/g, '-').replace(/^(?:btn|button|ico?|img)-/i, '');
  };
  const iconWords = (el: Element): string[] => {
    const out: string[] = [];
    const add = (w: string | undefined) => {
      const part = w?.replace(ICON_PREFIX, '') ?? '';
      const m = TRASH.test(part) ? 'trash' : part.match(ICON)?.[1].toLowerCase();
      if (m && !out.includes(`${m}-icon`)) out.push(`${m}-icon`);
    };
    const nodes = [el, ...Array.from(el.querySelectorAll('i,svg,span,use,img,em'))].slice(0, 8);
    for (const n of nodes) {
      for (const c of Array.from(n.classList ?? [])) if (ICON_PREFIX.test(c)) add(c);
      add(n.getAttribute('data-icon') ?? undefined);
      const ref = n.getAttribute('href') ?? n.getAttribute('xlink:href');
      if (n.tagName.toLowerCase() === 'use' && ref) add(ref.replace(/^.*#/, ''));
      const src = n.matches('img,input[type=image]') ? n.getAttribute('src') : null;
      if (src && !src.startsWith('data:')) add(fileWord(src));
      // Material Icons などは文字（ligature）でアイコンを指定する
      if (/material-(icons|symbols)/.test(n.getAttribute('class') ?? '')) add(n.textContent?.trim().replace(/_/g, '-'));
    }
    return out.slice(0, 2);
  };

  /** 画面を canvas に描く Flutter の、読み上げのための要素の中か。どれも透明だが、同じ文字が canvas に描いてある */
  const inFlutter = (e: Element): boolean => closest(e, 'flt-semantics-host') !== null;
  /** 透明な文字を、同じ文字を描いた canvas に重ねた作りか（PDF.js の文字の層、Flutter） */
  const pictured = (e: Element): boolean => {
    if (inFlutter(e)) return true;
    const r = e.getBoundingClientRect();
    return deepAll('canvas').some((c) => {
      const b = c.getBoundingClientRect();
      return rendered(c) && b.left <= r.left + 1 && b.right >= r.right - 1 && b.top <= r.top + 1 && b.bottom >= r.bottom - 1;
    });
  };

  const contents = (e: Element) => getComputedStyle(e).display === 'contents';
  /** 透き通った色か */
  const clear = /^(?:transparent|rgba\(.*, 0\)|.*\/ 0\))$/;
  /** 画面で見えるか。透明、閉じた欄の中、スクロールしても届かない所（左と上の外、画面の外に置いた fixed）なら false */
  const onScreen = (el: Element): boolean => {
    let e = el;
    while (contents(e) && up(e)) e = up(e)!;
    if (!rendered(e)) return false;
    const r = e.getBoundingClientRect();
    // 中だけがスクロールする欄で上に流れたものも、戻せば見える
    let [x, y] = [Math.max(0, scrollX), Math.max(0, scrollY)];
    // 絶対配置の要素は、位置の決まった（position が static でない）祖先までの、間の欄とは一緒に動かない
    let free = getComputedStyle(e).position === 'absolute';
    for (let a = up(e); a; a = up(a)) {
      const { position } = getComputedStyle(a);
      if (free && position === 'static') continue;
      free = position === 'absolute';
      if (a === document.documentElement || a === document.scrollingElement) continue;
      x += Math.max(0, a.scrollLeft);
      y += Math.max(0, a.scrollTop);
    }
    if (r.width && r.height && (r.right + x <= 0 || r.bottom + y <= 0)) return false;
    for (let a: Element | null = e; a; a = up(a)) {
      if (getComputedStyle(a).position !== 'fixed') continue;
      const f = a.getBoundingClientRect();
      if (f.width && f.height && (f.right <= 0 || f.bottom <= 0 || f.left >= innerWidth || f.top >= innerHeight)) return false;
    }
    return true;
  };
  /**
   * own の中の rects が、画面に描かれているか。要素に大きさがあっても、見えないことがある（読み上げのための1ドットの箱、字下げで外へ出した文字）。
   * 中だけがスクロールする欄は、動かせば見える。長くて途中から「…」になる文字は、出ている所があれば見える。
   * 透明な文字と、大きさのある枠で切れた文字は、見えているか決められないので undefined（枠の外で待つお知らせは見えないが、画面の部品が枠の中を動かして見せる作りと、区別が付かない）
   */
  const drawnIn = (own: Element, boxes: DOMRectList, isText: boolean): boolean | undefined => {
    let rects = Array.from(boxes).map((r) => ({ l: r.left, t: r.top, r: r.right, b: r.bottom }));
    const style = getComputedStyle(own);
    let painted = !isText || Boolean(own.namespaceURI?.endsWith('svg')) || !clear.test(style.webkitTextFillColor) || style.textShadow !== 'none' || (parseFloat(style.webkitTextStrokeWidth) > 0 && !clear.test(style.webkitTextStrokeColor));
    let faint = false;
    let flow = 'static';
    for (let a: Element | null = own; a; a = up(a)) {
      const cs = getComputedStyle(a);
      painted ||= /text/.test(cs.webkitBackgroundClip);
      faint ||= /opacity\(0%?\)/.test(cs.filter) && !inFlutter(a);
      if (/^(?:inset\((?:[5-9]\d|100)(?:\.\d+)?%\)|circle\(0)/.test(cs.clipPath) || (/absolute|fixed/.test(cs.position) && /^rect\((\S+), (\S+), \1, \2\)$/.test(cs.clip))) return false;
      const moved = cs.transform !== 'none' || cs.filter !== 'none' || cs.perspective !== 'none' || /paint|layout|strict|content/.test(cs.contain);
      // はみ出しを隠すのは、位置の決め方の基準になる祖先だけ。html と body のはみ出しは、画面全体に移る
      const holds = moved || (flow !== 'fixed' && (flow !== 'absolute' || cs.position !== 'static'));
      if (!holds || cs.display === 'contents') continue;
      if (a === document.body || a === document.documentElement) {
        // 本文だけがスクロールする画面で、上に流れたものも、戻せば見える
        if (a !== document.scrollingElement) rects = rects.map((r) => ({ l: r.l + a.scrollLeft, r: r.r + a.scrollLeft, t: r.t + a.scrollTop, b: r.b + a.scrollTop }));
      } else if (!cs.display.startsWith('inline') || cs.display === 'inline-block') {
        const box = a.getBoundingClientRect();
        const [x, y] = [cs.overflowX, cs.overflowY];
        // 動かせる欄の中の文字は、欄のある所に出せる
        const [moveX, moveY] = [/auto|scroll/.test(x) || (x === 'hidden' && besideScroller(a)), /auto|scroll/.test(y)];
        const cut = rects.map((r) => ({
          l: x === 'visible' ? r.l : moveX ? box.left : Math.max(r.l, box.left), r: x === 'visible' ? r.r : moveX ? box.right : Math.min(r.r, box.right),
          t: y === 'visible' ? r.t : moveY ? box.top : Math.max(r.t, box.top), b: y === 'visible' ? r.b : moveY ? box.bottom : Math.min(r.b, box.bottom),
        })).filter((r) => r.r - r.l >= 2 && r.b - r.t >= 2);
        if (rects.length && !cut.length && box.width >= 2 && box.height >= 2) return undefined;
        rects = cut;
      }
      flow = cs.position;
    }
    if (!rects.some((r) => r.r - r.l >= 1 && r.b - r.t >= 1 && r.r + Math.max(0, scrollX) > 0 && r.b + Math.max(0, scrollY) > 0)) return false;
    return (!faint && (painted || pictured(own))) || undefined;
  };
  /** 文字の1つ（n）が、画面に描かれているか */
  const drawnText = (n: Node): boolean | undefined => {
    const own = n.parentElement ?? (n.getRootNode() as ShadowRoot).host;
    if (!own) return true;
    const range = document.createRange();
    range.selectNodeContents(n);
    return drawnIn(own, range.getClientRects(), true);
  };
  /** 要素の箱が、画面に描かれているか（色は見ない） */
  const drawnBox = (el: Element): boolean | undefined => drawnIn(el, el.getClientRects(), false);
  /** 横に動かせる表の、見出しだけを分けて書いた箱か。本体を動かすと、見出しも一緒に動く（DataTables、Ant Design、Element Plus など） */
  const kidEls = (e: Element) => kidsOf(e).filter((n): n is Element => n.nodeType === 1);
  const besideScroller = (a: Element): boolean =>
    a.scrollWidth > a.clientWidth + 1 && kidEls(up(a) ?? a).some((k) => k !== a && [k, ...kidEls(k), ...kidEls(k).flatMap(kidEls)].some((e) => /auto|scroll/.test(getComputedStyle(e).overflowX) && Math.abs(e.scrollWidth - a.scrollWidth) <= 20));

  return { onScreen, drawnText, drawnBox, clear, iconWords, hasWords, norm, key, hasShadow, deepAll, up, within, closest, textOf, saidIn, kidsOf, shut, inCollapsed, rendered, visible, inFlutter, pictured, skinOf, intoView, destOf, byIds, labelOf, headingsOf, modalTitle, openModals };
}

export type InPage = ReturnType<typeof library>;

/** 部品を使う関数を、画面に送れる1つの関数にする（書き出したテストにも、このまま載せられる）。parts は、fn が使う、ほかのファイルの関数 */
export function inPage<A, R, P extends Record<string, (...args: never[]) => unknown> = Record<never, never>>(fn: (lib: InPage, arg: A, parts: P) => R, parts?: P): (arg: A) => R {
  const sources = Object.entries(parts ?? {}).map(([name, part]) => `${name}: ${part.toString()}`).join(',\n');
  return new Function('arg', `return (${fn.toString()})((${library.toString()})(), arg, {${sources}});`) as (arg: A) => R;
}

/** 要素を受け取る関数の版（locator.evaluate に渡す） */
export function onElement<A, R>(fn: (el: Element, lib: InPage, arg: A) => R): (el: Element, arg: A) => R {
  return new Function('el', 'arg', `return (${fn.toString()})(el, (${library.toString()})(), arg);`) as (el: Element, arg: A) => R;
}

/** 要素の並びを受け取る関数の版（locator.evaluateAll に渡す。書き出したテストにも、このまま載せられる） */
export function onElements<A, R>(fn: (els: Element[], lib: InPage, arg: A) => R): (els: Element[], arg: A) => R {
  return new Function('els', 'arg', `return (${fn.toString()})(els, (${library.toString()})(), arg);`) as (els: Element[], arg: A) => R;
}

/** 画面の答えを待つ長さの上限（ミリ秒） */
export const PAGE_TIMEOUT_MS = 10_000;

/** 画面が答えない（スクリプトが止まらない、移動先の応答がない） */
export class PageStuckError extends Error {}

/** 画面への問い合わせを、時間を限って待つ。Playwright の evaluate には時間切れがないので、止まった画面ではいつまでも返らない */
export async function answered<T>(what: Promise<T>, ms: number = PAGE_TIMEOUT_MS): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  // 時間切れのあとで失敗しても、処理ごと落ちないように受け止めておく
  what.catch(() => {});
  try {
    return await Promise.race([
      what,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new PageStuckError(`画面が${Number((ms / 1000).toFixed(1))}秒待っても応答しない（スクリプトが止まらないか、移動先の応答がない）`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 画面の中で関数を動かす。may があれば、渡してよい画面（may が true）のときだけ arg を渡し、だめなら undefined を返す。
 * 確かめたあとで画面が移ると、evaluate は、移った先の画面ができるのを待って、そこに arg を渡す。確かめた画面のもの（here）を一緒に渡すと、
 * 画面が変わっていれば、Playwright が、渡す前に止める
 */
export async function evaluateIf<A, R>(page: Page | Frame, fn: (arg: A) => R, arg: A, may?: () => boolean): Promise<Awaited<R> | undefined> {
  const run = (a: unknown) => page.evaluate(fn as (arg: unknown) => R, a) as Promise<Awaited<R>>;
  if (!may) return run(arg);
  const here = await page.evaluateHandle(() => document);
  try {
    return may() ? await run({ ...(arg as object), here }) : undefined;
  } finally {
    void here.dispose().catch(() => {});
  }
}

/** 画面の中で関数を動かす。画面の切り替わりで読めなくなったら、読み込みを待って取り直す。may は evaluateIf と同じ */
export async function readPage<A, R>(page: Page | Frame, fn: (arg: A) => R, arg: A, ms?: number): Promise<Awaited<R>>;
export async function readPage<A extends object, R>(page: Page | Frame, fn: (arg: A) => R, arg: A, ms: number | undefined, may: () => boolean): Promise<Awaited<R> | undefined>;
export async function readPage<A, R>(page: Page | Frame, fn: (arg: A) => R, arg: A, ms: number = PAGE_TIMEOUT_MS, may?: () => boolean): Promise<Awaited<R> | undefined> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await answered(evaluateIf(page, fn, arg, may), ms);
    } catch (e) {
      if (attempt >= 3 || e instanceof PageStuckError || !/context was destroyed|context they were created|navigat/i.test(String(e))) throw e;
      await page.waitForLoadState('domcontentloaded', { timeout: ms }).catch(() => {});
    }
  }
}
