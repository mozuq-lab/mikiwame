// 選んだ要素が、手順に書いた名前と合っているかを照らす。
//
// モデルは、頼んだ名前の要素が画面にないとき、「該当なし」と答えずに、意味の近い要素を高い確率で選ぶことがある
// （「共有しない」と書いて「共有する」、「入門」と書いて「初級」）。押したあとでは気づけないので、押す前に、決まった規則で照らす。
// 「」は、画面の表記を書くもの。「」を付けない手順は、言い換えのことがあるので照らさない

import { labelsOf, trailingQuotedLabel } from './ground.ts';
import { onElement } from './in-page.ts';
import { normalizeShown, twinsOf } from './prune.ts';
import type { Locator } from 'playwright';
import type { Candidate, PageSnapshot } from './snapshot.ts';
import type { Step, TargetStep } from './steps.ts';
import { LEFT_AS } from './wording.ts';
import { needsTarget, outsideQuotes } from './steps.ts';

/** 選ぶ値が、そのまま名前になっている要素。ボタンは、押すと一覧が開く欄（名前は、いまの値）のこともある */
const CHOICES = ['radio', 'option', 'menuitemradio', 'tab', 'checkbox', 'switch'];
/** 名前の、頼んでいない所にあると、反対の意味になる言葉 */
const OPPOSITE = /ない|せず|ずに|しません|なし$|^[非未不]|不要|解除|解約|退会|除外|外[すし]|対象外|適用外|期限切れ|取り?消|取り?下げ|戻す|撤回|見送|除く|^外|切る|切っ|終え|止め|^中$|却下|辞退|切断|終了|返却|断る|拒[否む]|キャンセル|中止|停止|やめ|ミュート|無効|オフ|\boff\b|^end\b|^un|^dis|^de(?=activat|select|regist|authori)|don['’]?t|\bnot?\b|without|cancel|remove|stop|refuse|reject|decline/i;

/** 同じことをもう一度入れる欄に付く注 */
const AGAIN = /[（(]\s*(?:確認(?:用|のため)?|再入力|再度|もう一度|confirm(?:ation)?)\s*[）)]/i;
const NOTES = /（[^（）]*）|\([^()]*\)/g;
/** 記号と空白を外した表記。ハイフンの字形、「&」と「and」、語の終わりの長音（「ユーザ」と「ユーザー」）の違いは、見ない */
const plain = (s: string) => normalizeShown(s.replace(/[‐-―]/g, '-').replace(/(?<=[ァ-ヶー]{2})ー(?![ァ-ヶー])/g, '').replace(/&/g, ' and ')).replace(/[^\p{L}\p{N}+\-−#%]/gu, '');
const LATIN = /^[a-z0-9]+$/;
/** 英字の表記（label は plain したもの）が、語の切れ目にあるもの。「Pay」は「Skip payment」の中の語ではない。複数の s は、付いていてもよい */
const latinWord = (label: string) => new RegExp(`(?<![a-z0-9])${[...label].join('[^a-z0-9]*')}(?:e?s)?(?![a-z0-9])`, 'gi');

/** 数で始まるか終わる表記（label は plain したもの）が、名前の中の、数の途中に当たるだけのもの。「3人」は「13人」や「1,300人」の一部ではない */
function cutsNumber(raw: string, label: string): boolean {
  if (!/^[0-9]|[0-9]$/.test(label)) return false;
  const s = raw.normalize('NFKC');
  const found = [...s.matchAll(new RegExp([...label].map((c) => c.replace(/[+\-%#]/, '\\$&')).join('[^\\p{L}\\p{N}]*'), 'giu'))];
  return found.length > 0 && found.every((m) => (/^[0-9]/.test(label) && /[0-9][,.]?$/.test(s.slice(0, m.index))) || (/[0-9]$/.test(label) && /^[,.]?[0-9]/.test(s.slice(m.index + m[0].length))));
}

/** 送りがなのゆれだけの違いか（「お問い合わせ」と「お問合せ」）。頭のひらがな（「あとで送信」）と、意味の変わるもの（「依頼した」と「依頼されている」「預ける」と「預かる」）は、違う */
function sameKanji(a: string, b: string): boolean {
  const kanji = (s: string) => s.replace(/[ぁ-ん]+/g, '');
  /** 頭のひらがなと、漢字1字ごとの、うしろの送りがな */
  const kana = (s: string) => s.split(/[^ぁ-ん]/);
  if (kanji(a).length < 2 || !/[一-龠]/.test(a) || kanji(a) !== kanji(b)) return false;
  const [x, y] = [kana(a), kana(b)];
  // 送りがなは、語の途中のものを省くか（「問い合わせ」の「い」）、頭を省く（「合わせ」と「合せ」）。残りが違えば、別の語
  return x.every((p, i) => {
    // 「お問合せの内容」の「せの」は、送りがなと助詞
    const ends = /.[のをにがは]$/.test(p) && p.at(-1) === y[i].at(-1) ? -1 : undefined;
    const [short, long] = [p, y[i]].map((k) => k.slice(0, ends)).sort((m, n) => m.length - n.length);
    if (short === long) return true;
    if (i === 0 || long.length > 2 || !long.endsWith(short)) return false;
    // 「見る」と「見せる」のように、動きの言葉の終わりが同じだけのもの。「した」「ない」「まで」は、省けない
    return !/[うくぐすつぬぶむる]$/.test(short) && !/^(?:する|した|ない|せず|なし|まで|から|だけ|にも)$/.test(long);
  });
}

/** 名前が、頼んだ表記のことか。opposite は、名前に反対の意味の言葉が足されていれば、違うとみなす */
function named(name: string, label: string, opposite: boolean): boolean {
  const l = plain(label);
  // 記号だけの表記（「＋」「×」）
  if (!l) return normalizeShown(name).includes(normalizeShown(label));
  // 「パスワード（確認）」は、「パスワード」とは別の欄
  if (AGAIN.test(name) && !AGAIN.test(label)) return plain(name) === l;
  // 名前の注（「氏名（全角）」）は、頼んだ表記になくてもよい。頼んだ表記の注（「パスワード（確認）」）は、名前にもなければならない
  return [name, name.replace(NOTES, ' ')].some((raw) => {
    const n = plain(raw);
    if (n === l || (/する$/.test(l) && n === l.replace(/を?する$/, ''))) return true;
    if (n.includes(l)) {
      if (cutsNumber(raw, l)) return false;
      const word = LATIN.test(l) ? latinWord(l) : undefined;
      if (word && !word.test(raw.normalize('NFKC'))) return false;
      return !opposite || ![...n.split(l), ...(word ? raw.normalize('NFKC').split(word) : [])].some((rest) => OPPOSITE.test(rest.trim()));
    }
    return sameKanji(plain(label), n);
  });
}

/** 記号で書いた名前と、その記号の絵のボタンに付く名前 */
const SIGNS: [RegExp, RegExp][] = [
  [/^[×✕✖✗⨯x]$/i, /[×✕✖✗⨯]|閉じる|とじる|close|dismiss|clear|クリア|消去|削除|remove/i],
  [/^[+＋➕]$/, /[+＋➕]|増や|追加|新規|\badd\b|plus|increase|increment/i],
  [/^[-−－–ー➖]$/, /[-−－–➖]|減ら|minus|decrease|decrement/i],
  [/^(?:[…⋯⋮︙]|\.{3})$/, /[…⋯⋮︙]|\.{3}|その他|メニュー|操作|\bmore\b|menu|options|actions/i],
  [/^[≡☰]$/, /[≡☰]|メニュー|menu/i],
  [/^[>＞›»→▶❯]$/, /[>＞›»→▶❯]|次|進む|右|next|forward|right/i],
  [/^[<＜‹«←◀❮]$/, /[<＜‹«←◀❮]|前|戻る|左|prev|back|left/i],
];
const signed = (name: string, label: string) => SIGNS.some(([sign, means]) => sign.test(label.trim()) && means.test(name));

/** ファイルを選ぶボタンや、落とす枠の名前。どの欄のものかは、名前からは分からない */
const PICKER = /ファイル|選択|ドロップ|アップロード|参照|添付|file|drop|choose|browse|upload/i;

const around = (c: Candidate) => [c.around, c.uncut?.context ?? c.context, c.section, ...(c.groups ?? [])].filter(Boolean).join(' ');
/** 行の名前が、まわりの文字にあるか。2: 切れ目で区切られた1つの言葉として、1: 長い言葉の一部として（「田中丸」の「田中」）、0: ない */
function rowFit(c: Candidate, row: string): number {
  const [text, want] = [`${c.name} ${around(c)}`, row].map((s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim());
  if (` ${text} `.includes(` ${want} `)) return 2;
  return normalizeShown(text).includes(normalizeShown(want)) ? 1 : 0;
}

/** 画面の中の場所の言葉。画面の文字ではないことが多い */
const PLACE = /^(?:ヘッダー|フッター|サイド(?:バー|メニュー)|ナビ(?:ゲーション)?(?:バー|メニュー)?|メニュー(?:バー)?|画面|ページ|本文|header|footer|side ?bar|nav(?:igation|bar)?|menu|page|screen|main)$/i;
/** 「」の外に書いた場所（where）に、c のほうがあって、o はないか（「画面の下の「保存」」「ヘッダーの「お知らせ」」） */
function placed(where: string, c: Candidate, o: Candidate): boolean {
  if (/画面の?下|下(?:部|側|のほう)|\bbottom\b/i.test(where)) return c.order > o.order;
  if (/画面の?上|上(?:部|側|のほう)|\btop\b/i.test(where)) return c.order < o.order;
  const region = ([[/ヘッダー|header/i, 'ヘッダー'], [/フッター|footer/i, 'フッター'], [/ナビ|メニュー|サイド|\bnav|\bmenu|side ?bar/i, 'ナビゲーション']] as const).find(([word]) => word.test(where))?.[1];
  return region !== undefined && c.region === region && o.region !== region;
}
/** 英語では、行の名前をあとに書く（Click "Edit" for "Bob"） */
const EN_PLACE = '(?:for|of|in|on|under|beside|next to|from|within|inside)\\s+(?:the\\s+)?(?:(?:row|card|item|line)\\s+(?:(?:of|for|named|with|containing|(?:that|which)\\s+(?:has|contains|says)|where\\s+(?:the\\s+)?[\\w ]{1,20}?\\s+is)\\s+)?(?:the\\s+)?)?["“”]([^"“”]+)["“”][^"“”]*?';
const EN_ROW = new RegExp(`^(?:the\\s+)?["“”]([^"“”]+)["“”]\\s+(?:(?:button|link|icon|checkbox|field|tab|menu|radio|option|item|switch|toggle)\\s+)?${EN_PLACE}(?:\\s+${EN_PLACE})?$`, 'i');
/** 手順の「」のうち、押すものの名前（label）と、行や区画の名前（rows）。「「田中」の「編集」をクリック」の「田中」が、行の名前 */
function quotedIn(step: TargetStep): { label?: string; rows: string[] } {
  const en = step.target.trim().match(EN_ROW);
  if (en) return { label: en[1], rows: [en[2], ...(en[3] ? [en[3]] : [])] };
  const label = step.kind === 'select' && !step.target.trim() ? undefined : trailingQuotedLabel(step);
  const quoted = step.target.match(/^([「『"“][^「」『』"“”]*[」』"”])([^「『"“]*)(?=[「『"“])/);
  const target = quoted && LEFT_AS.test(quoted[2]) ? step.target.slice(quoted[0].length) : step.target;
  return { label, rows: labelsOf(target).filter((r) => r !== step.target).slice(0, label === undefined ? undefined : -1) };
}

/**
 * 並んだ行のうち、label と書いてあるのが、この要素の行（own）か、ほかの行（other）か。どちらでもなければ undefined。
 * 行の名前がボタンから離れていて、まわりの文字（Candidate の around）に入っていない一覧がある。
 * 内側から順に広げて、先に見つかったほうで決める。li や tr でないものは、同じ名前のボタンが中にあるときか、同じ形の見出しがあるときだけ、並んだ行とみなす（名前の欄と値の欄の div を、行と取り違えないように）。
 * 見出しだけの行（「営業部」の下に、その人たちの行が続く表）は、次の見出しまでの行の名前とみなす。
 * ahead は、名前より前にあるボタンを頼んだ手順か（「「合計」の上の「適用」」）
 */
const whoseRow = onElement((el, { hasWords, deepAll, up, within, key, textOf }, { label, ahead = false }: { label: string; ahead?: boolean }): 'own' | 'other' | undefined => {
  const nameOf = (e: Element) => key(e.getAttribute('aria-label') ?? (Array.from((e as HTMLInputElement).labels ?? []).map((l) => textOf(l)).join(' ') || textOf(e) || (e.matches('input:is([type=button],[type=submit],[type=reset])') ? (e as HTMLInputElement).value : '')));
  const want = key(label);
  // 「りんご」「在庫」が、すき間なく並んだ span のこともあるので、中の要素1つずつとも比べる
  const exact = (box: Element) => key(textOf(box)) === want || deepAll('*', box).some((e) => key(textOf(e)) === want);
  const says = (box: Element) => hasWords(box, label) || exact(box);
  const twinsIn = (box: Element) => deepAll(el.localName, box).filter((e) => nameOf(e) === nameOf(el));
  const kin = (a: Element, b: Element) => a !== b && a.localName === b.localName;
  const kids = (e: Element | null) => Array.from(e?.children ?? []);
  const headOf = (box: Element) => deepAll('h1,h2,h3,h4,h5,h6', box)[0];
  const span = (cell: Element) => (cell as HTMLTableCellElement).colSpan ?? 1;
  /** 表の行の中で、cell が何列目か（列をまたぐセルも数える） */
  const column = (row: Element, cell: Element) => kids(row).slice(0, kids(row).indexOf(cell)).reduce((n, c) => n + span(c), 0);
  const cellIn = (row: Element) => kids(row).find((c) => within(c, el));
  /** 見出しだけの行か */
  const isHead = (x: Element) => !deepAll('button,a[href],input,select,textarea,[role=button]', x).length
    && (x.localName === 'tr' ? kids(x).length === 1 : key(textOf(x)) === want && (headOf(x) !== undefined || /(?:^|[\s_-])h(?:$|\s)|head|title|label|date|group|section|divider|caption|category/i.test(x.className)));
  /** box の中で、label と書いた見出しから、次の同じ形の見出しまでに、この要素があるか。同じ名前のボタンがあるのが、ほかの所だけなら other */
  const under = (box: Element): 'own' | 'other' | undefined => {
    const all = deepAll('*', box);
    const twins = new Set(twinsIn(box));
    const heads = all.filter((e) => key(textOf(e)) === want && !kids(e).some((k) => key(textOf(k)) === want) && !within(el, e) && !twins.has(e));
    let found: 'other' | undefined;
    for (const head of heads) {
      // 見出しを包む箱（<div class=head><h2>）は、同じ形のものが、ほかにもあるところまで広げない
      const peer = (e: Element) => kin(e, head) && e.className === head.className && span(e) === span(head) && !within(e, head);
      const rest = all.slice(all.indexOf(head) + 1);
      const end = rest.findIndex(peer);
      const section = rest.slice(0, end < 0 ? undefined : end);
      if (section.includes(el)) return 'own';
      if (section.some((e) => twins.has(e))) found = 'other';
    }
    return found;
  };
  /**
   * box に平らに並んだ中身で、この要素が、別の名前のものか（「<dt>北川</dt><dd>[削除]</dd><dt>南波</dt><dd>削除できません</dd>」で、南波と書いて北川の［削除］）。この要素のすぐ前の名前で決める。
   * 名前と分かるもの（dt、見出し、一覧の名前だけの項目、「名前・中身」の繰り返し）が、この要素の前にも、同じ形であるときだけ。1つのカードの中の名前と説明は、これだけでは分けられない
   */
  const before = (box: Element): boolean => {
    const all = kids(box);
    const mine = all.findIndex((k) => within(k, el));
    const asks = (k: Element) => key(textOf(k)) === want;
    const later = all.findIndex((k, i) => i > mine && asks(k));
    const named = later < 0 ? all.findIndex(asks) : later;
    if (ahead || mine < 0 || named < 0) return false;
    const [it, asked] = [all[mine], all[named]];
    const alike = (a: Element | undefined, b: Element) => a !== undefined && a.localName === b.localName && a.className === b.className;
    // 見出しと中身を1つに包んだ区画（<section><h3>北川</h3>…</section>）は、そこで終わっていて、この要素の名前ではない
    const isName = (k: Element) => alike(k, asked) && (k.localName !== 'tr' || kids(k).length === kids(asked).length) && key(textOf(k)) !== '' && headOf(k)?.localName === headOf(asked)?.localName && key(textOf(headOf(k) ?? k)) === key(textOf(k));
    const last = all.slice(0, mine).filter(isName).at(-1);
    if (!last || key(textOf(last)) === want) return false;
    if (asked.localName === 'dt') return true;
    const paired = named + 1 < all.length && alike(all[named + 1], it) && !alike(it, asked);
    // 頼んだ名前が前にだけあるときは、名前と中身の作りが違う並びだけで決める。「カート」の「レジに進む」が「合計」の見出しの下にあることや、名前・部署・ボタンが、同じ作りの段で続くカードがある
    if (later < 0) return paired || (it.localName === 'tr' && kids(asked).length === 1 && kids(it).length > 1);
    // 見出しの右端に置いたボタンは、書いた順が前でも、その見出しのもの
    const [p, q] = [el.getBoundingClientRect(), asked.getBoundingClientRect()];
    if (headOf(asked) || /^h[1-6]$/.test(asked.localName)) return p.bottom <= q.top;
    return (asked.localName === 'li' && key(textOf(it)) === nameOf(el)) || paired || (it.localName === 'tr' && kids(it).length === 1 && named + 1 < all.length);
  };
  for (let at: Element | null = el; at && at !== document.documentElement; at = up(at)) {
    const row = at;
    const rows = kids(row.parentElement);
    // 列の見出しの行は、並んだ行の1つではない
    const beside = () => rows.filter((x) => kin(x, row) && !(kids(x).length && kids(x).every((c) => c.matches('th,[role=columnheader]'))) && (row.matches('li,tr,[role=row],[role=listitem]') || twinsIn(x).length > 0
      || (x.className === row.className && headOf(x) !== undefined && headOf(x).localName === headOf(row)?.localName)));
    if (says(at)) {
      // 文の中にその言葉があるだけ（備考の「1002 と同梱」）で、ちょうどその名前の行（「1002」）が、並びの中に別にある
      if (!exact(at) && beside().some((x) => exact(x) && twinsIn(x).length)) return 'other';
      return twinsIn(at).length > 1 ? under(at) : before(at) ? 'other' : 'own';
    }
    if (row.localName === 'tr') {
      const [mine, cells] = [rows.indexOf(row), kids(row)];
      // 上の行から、下にまたがっているセル（rowspan）
      if (rows.slice(0, mine).some((x, i) => kids(x).some((c) => i + (c as HTMLTableCellElement).rowSpan > mine && says(c)))) return 'own';
      // セル1つの行（開いた明細、操作だけの段）は、そのすぐ上の行のもの
      const above = rows.slice(0, mine).reverse().find((x) => kids(x).length > 1);
      if (cells.length === 1 && span(cells[0]) > 1 && above && says(above)) return 'own';
      // 列の見出しの行
      const cell = cellIn(row);
      const top = rows.slice(0, mine).find((x) => kids(x).length > 1 && kids(x).every((c) => c.localName === 'th'));
      const head = top && kids(top).find((c) => key(textOf(c)) === want);
      if (top && head && cell) {
        if (column(top, head) === column(row, cell)) return 'own';
        continue;
      }
    }
    // 操作だけの項目（<ul><li>軍手</li><li>[出す]</li></ul>）は、並んだ行の1つではなく、となりの項目の続き
    const acts = deepAll('button,a[href],[role=button]', row);
    if (row.localName === 'li' && key(acts.map((e) => textOf(e)).join('')) === key(textOf(row)) && !rows.some((x) => x !== row && twinsIn(x).length)) continue;
    if (beside().some((x) => says(x) && !isHead(x))) return 'other';
  }
  return undefined;
});

/** 「「担当」が「林」の行」の、列の名前と値 */
const BY_COLUMN = /[「『"“]([^「」『』"“”]+)[」』"”]\s*(?:の?\s*(?:列|欄|項目))?\s*が\s*[「『"“]([^「」『』"“”]+)[」』"”]\s*(?:の|である|になっている)\s*(?:行|商品|項目|予約|注文|人|もの)/;
/** 表の中で、列の名前（name）の列の値が value なのが、この要素の行（own）か、ほかの行（other）か。同じ値が別の列にもあり、列の名前がほかの行の値の中にもあるので、行の中の文字だけでは決まらない。どの行の、その列にもなければ none、列が読み取れなければ undefined */
const whoseCell = onElement((el, { deepAll, key, textOf, hasWords }, { name, value }: { name: string; value: string }): 'own' | 'other' | 'none' | undefined => {
  const TABLE = 'table,[role=table],[role=grid],[role=treegrid]';
  const row = el.closest('tr,[role=row]');
  const table = row?.closest(TABLE);
  if (!row || !table) return undefined;
  const all = deepAll('tr,[role=row]', table).filter((r) => r.closest(TABLE) === table);
  const span = (c: Element) => (c as HTMLTableCellElement).colSpan ?? 1;
  const cellAt = (r: Element, at: number) => { let n = 0; return Array.from(r.children).find((c) => (n += span(c)) > at); };
  const heads = all.slice(0, all.indexOf(row)).flatMap((r) => Array.from(r.children)).filter((c) => c.matches('th,[role=columnheader]') && key(textOf(c)) === key(name));
  // 下の行にまたがるセルがあると、何列目かが分からない
  if (!heads.length || all.some((r) => Array.from(r.children).some((c) => (c as HTMLTableCellElement).rowSpan > 1))) return undefined;
  const from = (c: Element) => { const cells = Array.from(c.parentElement!.children); return cells.slice(0, cells.indexOf(c)).reduce((n, x) => n + span(x), 0); };
  /** その名前の列。2つの列にまたがる見出し（「担当」の下に、正と副）は、どちらの列も、左から見る。同じ名前の列が、いくつもあることもある（依頼者と承認者の「氏名」） */
  const columns = heads.flatMap((h) => Array.from({ length: span(h) }, (_, i) => [from(h) + i]).concat(span(h) > 1 ? [Array.from({ length: span(h) }, (_, i) => from(h) + i)] : []));
  const cellsIn = (r: Element, at: number[]) => [...new Set(at.map((n) => cellAt(r, n)))].filter((c) => c !== undefined);
  // 2列に分けた値（「森」「太郎」）は、つないで比べる
  const is = (r: Element, at: number[]) => key(cellsIn(r, at).map((c) => textOf(c)).join('')) === key(value);
  const at = columns.find((c) => all.some((r) => is(r, c)));
  if (at) return is(row, at) ? 'own' : 'other';
  const mine = cellsIn(row, columns.flat());
  if (mine.some((c) => hasWords(c, value))) return 'own';
  // 文字で読める値だけなら、その列にはない。同じ値が、別の列にあることがある（「担当」に「森」はなく、「副担当」にある）
  return mine.length && mine.every((c) => key(textOf(c)) !== '' && !key(textOf(c)).includes(key(value)) && !deepAll('input,select,textarea,img,svg,[aria-label],[title]', c).length) ? 'none' : undefined;
});

/**
 * 欄（el）のすぐ前に書いてあるのが、label か。ほかの欄のすぐ前にだけ書いてあれば other（「姓 □ 名 □」で、「名」と書いて「姓」の欄）。
 * 「□ 年 □ 月 □ 日」のように、うしろに単位を書いた欄は、すぐうしろの文字で見る。
 * own は、項目名（表の見出しや、横の名前）が、この欄1つだけのものと分かるとき。別の名前の付いた欄にも使うので、いくつも並ぶ欄の、まとまりの名前（「お知らせ」の下の「メール」「電話」）では、own としない
 */
const whoseField = onElement((el, { deepAll, up, key, textOf, visible }, label: string): 'own' | 'other' | undefined => {
  const FIELD = 'input:not([type=hidden]),select,textarea,[role=combobox],[role=textbox],[role=switch],[role=checkbox],[role=radio],[contenteditable]:not([contenteditable=false])';
  const tidy = (s: string) => key(s).replace(/[:：*＊※]+$|(?:必須|任意)$/g, '');
  const want = tidy(label);
  /** 「（全角カタカナ）」のような注は、名前ではない。「（確認）」は、別の欄だと言う注 */
  const isNote = (said: string) => /^[（(](?!.*(?:確認|再)).*[)）]$/.test(said);
  const holds = (n: Node | null) => n instanceof Element && (n.matches(FIELD) || deepAll(FIELD, n).length > 0);
  const say = (n: Node) => tidy(n instanceof Element ? textOf(n) : n instanceof Text ? n.data : '');
  /** すぐ前の文字と、それと並ぶ箱（at）。間に別の欄があれば、ない */
  const before = (e: Element): { said: string; from?: Node; at?: Element } => {
    for (let at: Element | null = e; at && at !== document.body; at = up(at)) {
      for (let p = at.previousSibling; p; p = p.previousSibling) {
        if (holds(p)) return { said: '' };
        const said = say(p);
        if (said && !isNote(said)) return { said, from: p, at };
      }
    }
    return { said: '' };
  };
  /** ほかの欄と並ぶところまで、包んでいる箱 */
  const holder = (e: Element): Element => {
    let at = e;
    for (let a = up(at); a && a !== document.body && deepAll(FIELD, a).length === 1; a = up(at)) at = a;
    return at;
  };
  const after = (e: Element): string => {
    const top = holder(e);
    for (let at: Element | null = e; at; at = at === top ? null : up(at)) {
      for (let n = at.nextSibling; n && !holds(n); n = n.nextSibling) if (say(n)) return say(n);
    }
    return '';
  };
  const [mine, group] = [before(el), up(holder(el))];
  const row = group ? deepAll(FIELD, group).filter((f) => visible(f) && up(holder(f)) === group) : [];
  const lead = row.length ? before(row[0]).at : undefined;
  if (row.length > 1 && row.every((f) => after(f)) && (/^[年月日時分秒]$/.test(want) || !lead || up(lead) !== group) && row.some((f) => after(f) === want)) return after(el) === want ? 'own' : 'other';
  if (mine.said === want && mine.at && deepAll(FIELD, mine.at).length <= 1 && !holds(mine.at.nextElementSibling)) {
    // 「□ 朝 □ 夜」のように、うしろに名前のあるチェックの、前の名前は、となりのもの
    const toggle = el.matches('[type=checkbox],[type=radio],[role=switch],[role=checkbox],[role=radio]');
    if (!toggle || textOf(mine.at) || (mine.from instanceof Element && mine.from.matches('th,dt,legend'))) return 'own';
  }
  return mine.said && mine.said !== want && deepAll(FIELD).some((f) => f !== el && visible(f) && before(f).said === want) ? 'other' : undefined;
});

/** 名前のほかに、手順の表記と比べるもの。開発者の付けた名前は、画面に出る名前がないか、短いとき（「×」「Go」）だけ */
const namesOf = (c: Candidate) => [c.name, c.uncut?.name, c.shown, ...(c.also ?? []), ...([c.name, c.shown ?? ''].some((n) => plain(n).length > 3) ? [] : c.hints ?? [])].filter((s): s is string => Boolean(s));

/** となりにあると、名前の意味が変わる文字（「共有」と「しない」、「配信」と「停止」） */
const TURNS = /^(?:(?:し|せ|でき)?(?:ない|ません)|せず|不可|禁止|非|未|不|解除|停止|中止|終了|解約|退会|取り?消し?|削除|除外|キャンセル|not|no|don['’]?t|do not|cancel|stop|remove|delete|without|un|off)[:：]?$/i;
/** 切り替えの、いまの状態。名前の意味を変えない */
const STATES = /^(?:停止|無効|オフ|off)$/i;
/** 名前の中で、頼んだ表記が、1つのまとまりになっているか。続きが、件数・説明・いまの値なら、その名前のもの（「お知らせ」と「3件」） */
function alone(c: Candidate, label: string): boolean {
  return partsOf(c, label).some((parts) => {
    const at = parts.findIndex((p) => plain(p) === plain(label));
    return at >= 0 && standsApart(c, parts, at);
  });
}
/** 名前の、まとまりごとの文字。日本語の名前は、空白や「：」でも分ける（「締切：未設定」） */
const partsOf = (c: Candidate, label: string): string[][] => (plain(label) ? [c.runs ?? [], /[ぁ-んァ-ヶ一-龠]/.test(label) ? c.name.split(/[\s:：|｜]+/) : [], c.role === 'switch' ? c.name.split(/[\s:：]+(?=(?:on|off)$)/i) : []] : []);
/** 頼んだ表記に、件数か新着の印だけが付いた名前か（「お知らせ」と「3」） */
const counted = (c: Candidate, label: string) => partsOf(c, label).some((parts) => parts.length > 1 && parts.filter((p) => plain(p) !== plain(label)).every((p) => /^(?:[（(]?[0-9０-９]+[+＋]?(?:件|個|点)?[)）]?|new|新着|未読)$/i.test(p.trim())) && parts.some((p) => plain(p) === plain(label)));
/** 名前のまとまりの1つ（parts の at 番目）が、となりの文字と合わせて1つの名前になっていないか */
function standsApart(c: Candidate, runs: string[], at: number): boolean {
  const [before, after] = [runs[at - 1], runs[at + 1]].map((r) => r?.trim() ?? '');
  // 「通知」と「を止める」は、続けて1つの名前。「パスワード」と「（確認）」は、別の欄の名前
  if (/^[をにのがはへでとし]/.test(after) || AGAIN.test(after)) return false;
  if (['checkbox', 'radio', 'option'].includes(c.role) && /^.{1,8}(?:ない|ません)$/.test(after)) return false;
  return !TURNS.test(before) && !(TURNS.test(after) && !(c.role === 'switch' && STATES.test(after)));
}

/** 欄の名前を書いた「選ぶ」で、選んだ要素が、欄ではなく、選ぶ値そのものか（「サイズ」で「M」を選ぶ、の「M」のボタン） */
function isValue(step: Step, c: Candidate): boolean {
  if (step.kind !== 'select' || c.tag === 'select') return false;
  if (CHOICES.includes(c.role) || (!step.target.trim() && ['button', 'link'].includes(c.role))) return true;
  return c.role !== 'combobox' && [c.name, c.shown ?? ''].some((n) => n && named(n, step.value, true));
}

/** 画面にない「田中さん」は、「田中」と読む */
const bareName = (row: string, pageText: string) => (normalizeShown(pageText).includes(normalizeShown(row)) ? row : row.replace(/(?<=.)\s*(?:さん|さま|様|くん|君|氏)$/, ''));
/** 行や区画の名前として確かめるもの。選ぶ値そのものを押すとき、欄の名前は、まとまりの名前（「サイズ」で「M」を選ぶ） */
function rowsToFind(step: Step, c: Candidate, pageText: string): string[] {
  if (!needsTarget(step)) return [];
  const { label, rows } = quotedIn(step);
  return [...rows.map((row) => bareName(row, pageText)), ...(label !== undefined && isValue(step, c) && !namesOf(c).some((n) => named(n, label, true)) ? [label] : [])];
}

/** 名前のない欄を、手順の表記のすぐあとにあるかで確かめるときの、その表記 */
function fieldLabel(step: Step, c: Candidate): string | undefined {
  if (!needsTarget(step) || !['fill', 'select'].includes(step.kind) || isValue(step, c) || (c.name && !c.soft)) return undefined;
  const { label } = quotedIn(step);
  return label !== undefined && namesOf(c).some((n) => named(n, label, false)) ? undefined : label;
}

/**
 * 選んだ要素（c）が、手順の「」の表記と合わない理由。合っていれば undefined。
 * pageText は、画面の文字の全部（まわりの文字を読み取れていないだけのものと、画面にないものを分けるため）。own は、画面の中の並びから、この要素のものと分かっている行の名前、title は、画面の題
 */
export function mismatch(step: Step, c: Candidate, candidates: Candidate[], pageText: string, own: string[] = [], title = ''): string | undefined {
  if (!needsTarget(step)) return undefined;
  // 文字のないボタンの名前（aria-label）と、まとまりの名前は、画面の文字には出てこない
  const onPage = (label: string) => normalizeShown(pageText).includes(normalizeShown(label)) || candidates.some((o) => o !== c && normalizeShown(o.name) === normalizeShown(label));
  // 外す手順が、外すボタン（「在庫ありを外す」と名付けた ×）を選ぶのは、頼んだとおり
  const presses = step.kind === 'click' || (step.kind === 'check' && (step.checked || CHOICES.includes(c.role))) || step.kind === 'select' || (step.kind === 'expectState' && ['checkbox', 'switch', 'radio'].includes(c.role));
  const is = (label: string) => alone(c, label) || (namesOf(c).some((n) => named(n, label, presses) || signed(n, label)) && !(presses && c.name && !c.soft && !named(c.name, label, true) && named(c.name, label, false)));
  const value = isValue(step, c);

  // 選ぶ値が名前になっている要素（ラジオボタン・選択肢）は、値と同じ名前でなければならない
  if (step.kind === 'select' && value && !is(step.value) && (c.name || c.shown || !step.target.trim())) return `「${step.value}」という選択肢ではない`;

  const { label } = quotedIn(step);
  const rows = rowsToFind(step, c, pageText);
  if (label !== undefined && !value) {
    const no = `「${label}」という名前ではない`;
    const same = (o: Candidate) => o !== c && o.role === c.role && !o.blocked;
    const exact = (s: string | undefined) => s !== undefined && [s, s.replace(NOTES, ' ')].some((n) => plain(n) === plain(label));
    if (is(label)) {
      // 名前の一部が合うだけのもの（「送信予約」「電話番号（携帯）」）は、名前がちょうど同じものが、同じ行に別にあれば、選び違えている。行の名前も入った名前（「りんごの詳細」）は、そのもの
      const says = rows.length > 0 && rows.every((r) => normalizeShown(c.name).includes(normalizeShown(r)));
      if (plain(label) && !says && !counted(c, label) && !namesOf(c).some((n) => plain(n) === plain(label)) && candidates.some((o) => same(o) && plain(o.name) === plain(label) && !placed(outsideQuotes(step.target), c, o) && (!exact(c.name) || !c.name.match(NOTES)?.every((n) => /[0-9０-９]/.test(n))) && rows.every((r) => rowFit(o, r) >= rowFit(c, r)))) return `${no}（その名前のものが、ほかにある）`;
    } else {
      // 例文や、いまの値が名前になっている欄は、名前のない欄と同じに、まわりの文字で見る
      const isSoft = (o: Candidate) => o.soft || (step.kind === 'upload' && PICKER.test(o.name));
      const soft = isSoft(c);
      // 別の名前を持つ欄は、まわりにその表記があっても、となりの欄の名前のことが多い（「Street」と書いて「City」の欄）
      if (!soft && (step.kind === 'click' ? !/[\p{L}\p{N}]/u.test(label) && c.name : c.name)) return no;
      if (!soft && [c.name, c.shown ?? ''].some((n) => /[\p{L}\p{N}]/u.test(n))) return no;
      // 名前のないボタン（アイコンや、記号の字形だけ）は、照らせるものがない
      if (soft || step.kind !== 'click') {
        // 名前のない欄は、まわりの文字で見る。欄の名前が離れた所にあって、読み取れていないこともある
        const near = (o: Candidate) => normalizeShown([around(o), o.value ?? '', ...(o.options ?? [])].join(' ')).includes(normalizeShown(label));
        const others = candidates.filter((o) => same(o) && (named(o.name, label, presses) || ((!o.name || isSoft(o)) && near(o))));
        if (near(c) ? others.some((o) => !isSoft(o) && plain(o.name) === plain(label)) : !onPage(label) || others.length) return no;
      }
    }
  }

  // 行の名前も入った名前のボタン（「軍手を棚から出す」）が別にあるのに、ほかの言葉の付いたボタン（「養生テープを棚から出す」）を選んでいる
  const full = (o: Candidate) => [label ?? '', ...rows].every((r) => normalizeShown(o.name).includes(normalizeShown(r)));
  if (label !== undefined && !value && rows.length && plain(c.name) !== plain(label) && !full(c) && candidates.some((o) => o !== c && o.role === c.role && !o.blocked && full(o))) return `「${rows[0]}」の所にある要素ではない`;

  // 画面の題にだけある名前は、画面を言ったもの。題の一部（「渡辺書店」の「渡辺」）や、同じ名前のボタンが並ぶ画面では、行の名前のことがある
  const titled = (row: string) => title.split(/\s*[|｜–—:：«»]\s*|\s+-\s+/).some((t) => plain(t) !== '' && plain(t) === plain(row)) && !candidates.some((o) => o !== c && o.role === c.role && !o.blocked && normalizeShown(o.name) === normalizeShown(c.name));
  // 行や区画の名前。同じ名前のボタンが、書いた行のほうにあれば、選び違えている
  for (const row of rows.filter((r) => !own.includes(r))) {
    const fit = rowFit(c, row);
    if (fit === 2) continue;
    if (candidates.some((o) => o !== c && o.role === c.role && !o.blocked && normalizeShown(o.name) === normalizeShown(c.name) && rowFit(o, row) > fit)) return `「${row}」の所にある要素ではない`;
    // 「「歯車」アイコンをクリック」の「歯車」は、絵の呼び名で、画面の文字ではない
    if (fit === 0 && !onPage(row) && !titled(row) && !PLACE.test(row) && !(!plain(c.name) && new RegExp(`${row.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[」』"”]\\s*の?\\s*(?:アイコン|マーク|印|icon)`, 'i').test(step.target))) return `「${row}」が画面にない`;
  }
  return undefined;
}

/** 名前より前にあるボタンを言う書き方（「「合計」の上の「適用」」「「共有」の左の「保存」」） */
const BEFORE_NAME = /[」』"”]\s*の\s*(?:すぐ|真)?(?:上|左|手前|前)(?:にある|に出ている|側)?の?\s*[「『"“]/;
/** 行を選ぶチェックの、どの行でも同じ名前 */
const PICKS_ROW = /^(?:(?:この)?(?:行|項目)を?)?選択(?:する)?$|^select(?: (?:this )?(?:row|item))?$/i;

/** 選んだ要素（at。画面を読んだときの c）が、手順の「」の表記と合わない理由。合っていれば undefined。画面の中の並びも見る */
export async function misfit(at: Locator, step: Step, c: Candidate, snap: PageSnapshot): Promise<string | undefined> {
  const ahead = needsTarget(step) && BEFORE_NAME.test(step.target);
  const whose = (label: string) => at.evaluate(whoseRow, { label, ahead }, { timeout: 1000 }).catch(() => undefined);
  const pageText = snap.fullText || snap.text;
  const [, name, wrote] = (needsTarget(step) && step.target.match(BY_COLUMN)) || [];
  const value = wrote && bareName(wrote, pageText);
  const cell = name && value ? await at.evaluate(whoseCell, { name, value }, { timeout: 1000 }).catch(() => undefined) : undefined;
  if (cell === 'other') return `「${name}」が「${value}」の行のものではない`;
  if (cell === 'none') return `「${name}」が「${value}」の行が、画面の表にない（その行の「${name}」は、別の値）`;
  // 列の名前が画面に出ていない並び（カード）では、値のほうだけで見る
  const known = (row: string) => (cell === 'own' && [name, value].includes(row)) || (row === name && !normalizeShown(pageText).includes(normalizeShown(row)));
  const rows = await Promise.all(rowsToFind(step, c, pageText).map(async (row) => ({ row, whose: known(row) ? 'own' as const : await whose(row) })));
  // 「「林」を選択」で、林の行のチェック
  if (step.kind === 'select' && !step.target.trim() && ['checkbox', 'radio'].includes(c.role) && PICKS_ROW.test(c.name.trim()) && (await whose(step.value)) === 'own') return undefined;
  // 項目名で書いた欄が、別の名前（「必要」「希望する」「開」）を持っている
  const label = needsTarget(step) && ['fill', 'select', 'check', 'upload', 'expectState'].includes(step.kind) && !(step.kind === 'select' && isValue(step, c)) ? quotedIn(step).label : undefined;
  const field = label === undefined ? undefined : await at.evaluate(whoseField, label, { timeout: 1000 }).catch(() => undefined);
  const titled = field === 'own' && (step.kind !== 'check' || !OPPOSITE.test(c.name) || (c.role === 'switch' && STATES.test(c.name)));
  const why = mismatch(step, titled ? { ...c, name: label!, soft: undefined } : c, snap.candidates, pageText, rows.filter((r) => r.whose === 'own').map((r) => r.row), snap.title);
  if (why !== undefined) return why;
  if (field === 'other' && fieldLabel(step, c) !== undefined) return `「${label}」という名前ではない`;
  const other = rows.find((r) => r.whose === 'other');
  if (other) return `「${other.row}」の所にある要素ではない`;
  // 行の区切りのない並びで、見分けのつかないものがほかにもあれば、どの行のものか分からない
  const lost = rows.find((r) => r.whose === undefined);
  if (lost && twinsOf(c, snap.candidates).length) return `「${lost.row}」の所にあるものかを決められない（見分けのつかないものが、ほかにもある）`;
  return outOfOrder(at, step, c, snap);
}

/** 順番（「2番目」の2。最後は -1）と、それが行の数え方か（「2行目」） */
type Nth = { n: number; row: boolean; label: string };
const KANJI = '〇一二三四五六七八九十';
/** 「一番上の「承認」」「3番目の「カートに入れる」」「2行目の「編集」」の、順番と名前。ほかの言葉もある文（「「山田」の2番目の「編集」」）は、読まない */
function nthIn(step: Step): Nth | undefined {
  if (!needsTarget(step)) return undefined;
  const [label] = labelsOf(step.target);
  const m = outsideQuotes(step.target).normalize('NFKC').trim().match(/^(?:(?:画面|ページ|一覧|表|リスト)の)?(?:(一番上|いちばん上|最初|先頭)|(一番下|いちばん下|最後|末尾)|(?:上から)?\s*([0-9]+|[一二三四五六七八九十])\s*(番目|つ目|個目|件目|行目))の\s*[「『"”“][^「」『』"]*[」』"”]\s*(?:の?\s*(?:ボタン|リンク|アイコン|チェックボックス|欄))?$/);
  if (!m || label === undefined) return undefined;
  return { n: m[1] ? 1 : m[2] ? -1 : KANJI.indexOf(m[3]) > 0 ? KANJI.indexOf(m[3]) : Number(m[3]), row: m[4] === '行目', label };
}
/**
 * 選んだ要素（el）が、書いた順番のものか。見出しやまとめの行の数え方は、画面の作りからは1つに決まらないことが多いので、どれかの数え方に合えばよい。
 * 並びが見つからなければ undefined。sets は、同じ名前の要素（名前がちょうど同じもの、件数などの付いたもの）の id
 */
const inOrder = onElement((el, { deepAll, up, within, key, textOf }, { n, row, sets }: { n: number; row: boolean; sets: string[][] }): boolean | undefined => {
  const at = <T>(list: T[]) => list.at(n < 0 ? n : n - 1);
  /** 見えている順。縦に1列なら、それだけ。横にも並ぶなら、書いた順も認める */
  const orders = (list: Element[]): Element[][] => {
    const box = new Map(list.map((e) => [e, e.getBoundingClientRect()]));
    if (list.some((e) => !box.get(e)!.height)) return [list];
    const lines: Element[][] = [];
    for (const e of [...list].sort((a, b) => box.get(a)!.top - box.get(b)!.top)) {
      const last = lines.at(-1);
      if (last && box.get(e)!.top < (box.get(last[0])!.top + box.get(last[0])!.bottom) / 2) last.push(e);
      else lines.push([e]);
    }
    const seen = lines.flatMap((l) => l.sort((a, b) => box.get(a)!.left - box.get(b)!.left));
    return lines.length === list.length ? [seen] : [seen, list];
  };
  const marked = new Map(deepAll('[data-jev-id]').map((e) => [e.getAttribute('data-jev-id')!, e]));
  // 端をつなげて回る並びは、うしろの写しを前にも置いている。写しは数えない
  const lists = sets.map((ids) => ids.flatMap((id) => marked.get(id) ?? []).filter((e) => e === el || !e.closest('[class*=clone],[class*=duplicate]')));
  const ROW = 'tr,li,[role=row],[role=listitem]';
  const BOX = 'table,[role=table],[role=grid],[role=treegrid],ul,ol,[role=list]';
  /** 行の形。区切りの行や見出しの行は、ほかの行と、中の作りが違うことが多い */
  const shape = (r: Element) => `${Array.from(r.children, (c) => (c.matches('td,[role=cell],[role=gridcell]') ? 'cell' : c.localName))} ${deepAll('input:not([type=checkbox],[type=radio],[type=hidden]),select,textarea', r).length > 0}`;
  const isHead = (r: Element) => r.closest('thead') !== null || Array.from(r.children).some((c) => c.matches('[role=columnheader]')) || (r.children.length > 0 && Array.from(r.children).every((c) => c.localName === 'th'));
  /** 描かれている行か。中身が float だと、行そのものには高さがない */
  const drawn = (x: Element) => x.getBoundingClientRect().height > 0 || getComputedStyle(x).display === 'contents' || (getComputedStyle(x).overflowY === 'visible' && Array.from(x.children).some((c) => c.getBoundingClientRect().height > 0));
  const has = (x: Element) => lists.flat().some((e) => within(x, e));
  /** 同じ形で並んだ箱（カード） */
  const boxesOf = (card: Element) => Array.from(up(card)?.children ?? []).filter((x) => x.localName === card.localName && x.className === card.className && x.getBoundingClientRect().height > 0);
  /** 行（mine）の中に、同じ名前のものを1つずつ入れた箱が、縦に並んでいるか。行に見えるのは中の箱のほうで、外側の行は、配置のための入れ物 */
  const stacked = (mine: Element) => {
    for (let card = up(el); card && card !== mine; card = up(card)) if (boxesOf(card).some((x) => x !== card && has(x) && Math.abs(x.getBoundingClientRect().top - card!.getBoundingClientRect().top) >= x.getBoundingClientRect().height / 2)) return true;
    return false;
  };
  let [found, hit] = [false, false];
  const outer: Element[] = [];
  for (let r: Element | null = el; r; r = up(r)) if (r.matches(ROW)) outer.push(r);
  // 行の中の、操作だけを並べた小さな一覧（<li>編集</li><li>削除</li>）は、行ではない
  const real = outer.filter((r) => key(textOf(r)) !== key(textOf(el)));
  // いちばん内側の並びだけで決める。外側の並び（月ごとの区画、配置のための表）で数えると、中のどれを選んでも合ってしまう
  for (const mine of real.length ? real : outer.filter((r) => r.matches('tr,[role=row]'))) {
    if (stacked(mine)) break;
    const box = mine.closest(BOX) ?? mine.parentElement!;
    const all = deepAll(mine.matches('tr,[role=row]') ? 'tr,[role=row]' : 'li,[role=listitem]', box).filter((x) => x.closest(BOX) === mine.closest(BOX) && drawn(x) && getComputedStyle(x).visibility === 'visible');
    const rows = all.filter((x) => !isHead(x));
    // 1行だけの表（配置のための表、1件ごとの表）は、並びではない。その名前のものが、画面に1つだけなら、1件しかない表
    if (rows.length < 2 && !(rows.length === 1 && mine.matches('tr,[role=row]') && lists.every((l) => l.length < 2))) continue;
    // 作りの違う行、この要素のある列が空の行（まとめの行）、見出しの行かもしれない最初の行を、除いて数える
    const column = Array.from(mine.children).findIndex((c) => within(c, el));
    const blank = (x: Element) => !/[\p{L}\p{N}]/u.test(textOf(x.children[column] ?? x)) && !deepAll('button,a,input,img,svg', x.children[column] ?? x).length;
    const same = lists.find((l) => l.includes(el)) ?? [];
    const alike = (x: Element) => x === mine || same.some((e) => e.closest(ROW) === x) || (shape(x) === shape(mine) && !(blank(x) && !has(x)));
    const like = rows.filter((x, k) => x === mine || has(x) || (alike(x) && (k > 0 || rows.length < all.length)));
    // 1行目が表の題で、次が見出しの行
    const titled = rows.length > 2 && mine.children.length > 1 && rows[0].children.length === 1 && rows[1].children.length > 1 && !deepAll('button,a,input', rows[1]).length ? rows.slice(2) : rows;
    found = true;
    hit = [rows, like, rows.filter(alike), titled].some((list) => orders(list).some((o) => at(o) === mine));
    break;
  }
  if (row) return found ? hit : undefined;
  // 行の区切りのない、同じ形の箱の並び（カード）で、何枚目か
  for (let card = found ? null : up(el); card; card = up(card)) {
    const cards = boxesOf(card);
    if (!cards.some((x) => x !== card && has(x))) continue;
    hit = orders(cards).some((o) => at(o) === card);
    break;
  }
  /** 同じ行き先のリンク（カードの絵と題）は、1つと数える。行き先が # などのリンクは、押すと動くボタン */
  const first = (list: Element[], e: Element) => (e instanceof HTMLAnchorElement && !/^(?:javascript:.*|)$|#$/i.test(e.getAttribute('href')?.trim() ?? '') ? list.find((x) => x instanceof HTMLAnchorElement && x.href === e.href)! : e);
  return hit || lists.some((list) => list.includes(el) && (orders(list).some((o) => at(o) === el) || orders(list.filter((e) => first(list, e) === e)).some((o) => at(o) === first(list, el))));
});
/** 順番で指した手順（「一番上の「承認」」）で、選んだ要素が、どう数えてもその順番にならない理由。モデルは、近くの行を選ぶことがある */
async function outOfOrder(at: Locator, step: Step, c: Candidate, snap: PageSnapshot): Promise<string | undefined> {
  const nth = nthIn(step);
  if (!nth) return undefined;
  const all = snap.candidates.filter((o) => c.blocked || !o.blocked);
  const exact = all.filter((o) => namesOf(o).some((x) => plain(x) === plain(nth.label)));
  const loose = all.filter((o) => exact.includes(o) || namesOf(o).some((x) => named(x, nth.label, false)));
  // 名前の違うものは、mismatch で見る。いくつもの枠にまたがる並びは、画面の中では数えられない
  if (!loose.includes(c) || loose.some((o) => (o.frame ?? []).join() !== (c.frame ?? []).join())) return undefined;
  // メニューにも同じ名前のものがある画面では、同じ区画のものだけの並びを数える
  const near = (list: Candidate[]) => [list.filter((o) => o.region === c.region)].map((l) => (l.length > 1 ? l : list)).flatMap((l) => [l, l.filter((o) => o.role === c.role)]);
  const sets = [...near(exact), ...near(loose)].map((list) => list.map((o) => o.id));
  const fits = await at.evaluate(inOrder, { n: nth.n, row: nth.row, sets }, { timeout: 1000 }).catch(() => undefined);
  return fits === false ? OUT_OF_ORDER : undefined;
}
/** 表記は合っているのに、順番が違うと退けた理由。書き直し方の案内が、ほかの理由と違う */
export const OUT_OF_ORDER = '書いた順番のものではない';
