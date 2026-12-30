// 結果に残す文から、環境変数の値を {{env.NAME}} に戻す（Cookie のような、名前で書けない秘密の値は、決めた印にする）
//
// 画面の読み取りや要素の説明は、長い文字を切り詰める。値の全体だけを探すと、切り詰められて先頭だけ残った値を見逃すので、
// 「…」の直前と、切れ目らしい所の直前にある、値の先頭と同じ並びも戻す。
// 画面の読み取りの段で置き換えないのは、モデルに渡す文（問い合わせ）を変えないため。

/** これより短い値は、ふつうの文字と区別できないので扱わない */
const MIN_VALUE = 4;
/** 「…」の付かない切り詰め（入力欄の値は30字で切る）で、値の先頭とみなす長さの下限 */
const MIN_UNMARKED = 12;
/** 「…」の付かない切り詰めのあとに来る文字（項目の終わり） */
const EDGE = /[\s」』）)］\]"'／]/;

/** ふつうの1語だけの値（admin、田中）。画面にもともとある同じ語と、見分けられない */
export const PLAIN_WORD = /^\s*\p{L}+\s*$/u;
/** 短い数字だけの値（店番の 1234）。画面にもともとある件数や年と、見分けられない */
export const SHORT_NUMBER = /^\s*\d{1,5}\s*$/;

/** 名前で書けない秘密の値と、伏せる指定（mask）に合った文字の代わりに出す文字 */
export const MASKED = '［伏せた値］';

/** 伏せた印。切り詰めるときに、途中で切らないため */
const MARKS = /\{\{env\.[\w.]+\}\}|［伏せた値］/g;

/** 先頭の n 字。伏せた印にかかるときは、印の終わりまで残す（切れた印は、画面の文と見分けられない） */
export function cutMarked(s: string, n: number): string {
  let end = n;
  for (const m of s.matchAll(MARKS)) if (m.index < end && m.index + m[0].length > end) end = m.index + m[0].length;
  return s.slice(0, end);
}

/** n 字に切り詰めて「…」を付ける。伏せた印は、途中で切らない */
export function clipMarked(s: string, n: number): string {
  if (s.length <= n) return s;
  const head = cutMarked(s, n - 1);
  return head.length < s.length ? `${head}…` : s;
}

/** 外に出す文で、伏せる文字を印に替える処理 */
export type Hide = (s: string) => string;

/**
 * 画面を読む段で切り詰めた文字（cut）を、外に出すための形にする。whole は、切り詰める前の全体（切り詰めていなければ undefined）。
 * 切れ残りは伏せる指定に合わないので、全体のほうを伏せてから、同じ長さに切る
 */
export function hideCut(cut: string, whole: string | undefined, hide: Hide): string {
  if (whole === undefined) return hide(cut);
  const shown = hide(whole);
  return shown === whole ? hide(cut) : cutMarked(shown, cut.length);
}

/** 結果の中のすべての文字に fn を当てる（形はそのまま） */
export function mapStrings<T>(value: T, fn: (s: string) => string): T {
  if (typeof value === 'string') return fn(value) as T;
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn)) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)])) as T;
  return value;
}

/**
 * 値の、画面や URL での書き方。URL の中では、入れ方（フォーム・encodeURIComponent・そのまま）で、% の形になる文字が違う
 * （フォームでは ! ( ) ~ も % の形になる。ブラウザは、? の後の ' を %27 にする、など）
 */
function writtenForms(value: string): string[] {
  // 値が URL なら、ホストを小文字にした形も
  const url = value.includes('://') && URL.canParse(value) ? [new URL(value).href.replace(/\/$/, value.endsWith('/') ? '/' : '')] : [];
  // JSON.stringify(v) は、値に " などがあるときの、JavaScript のエラーの文での書き方
  const forms = [value, ...url].flatMap((v) => [v, JSON.stringify(v).slice(1, -1), v.replace(/\s+/g, ' ').trim(), encodeURI(v), encodeURIComponent(v), encodeURIComponent(v).replace(/%20/g, '+'), new URLSearchParams([['', v]]).toString().slice(1)]);
  const inUrl = forms.flatMap((form) => {
    const u = new URL('http://localhost/');
    u.pathname = `/${form}`;
    u.search = `?${form}`;
    u.hash = `#${form}`;
    return [u.pathname, u.search, u.hash].map((part) => part.slice(1));
  });
  // URL として読むと縮むもの（../ など）は、値の形ではない
  const written = [...forms, ...inUrl.filter((form) => form.length >= value.length)];
  // %2F は %2f とも書く。URL を読める文字に戻すと（decodeURI）、記号の一部だけが % の形で残る
  const cased = [...written, ...written.map((form) => form.replace(/%[0-9A-F]{2}/g, (x) => x.toLowerCase()))];
  return [...cased, ...cased.map(readable)];
}

/** URL のホストに入れた値の、ブラウザが書き換えた形（小文字、日本語のホストの xn--…）。ホストに書けない値なら undefined。
 * 値が URL のときも undefined（ホストだけを値の全体に戻すと、同じホストの別の画面の URL が、別の URL になる） */
function hostForm(v: string): string | undefined {
  const url = /^[^\s/?#@\\]+$/.test(v) ? `http://${v}` : '';
  const host = URL.canParse(url) ? new URL(url).host : '';
  return host.length >= MIN_VALUE && host !== v ? host : undefined;
}
/** 文の中の URL の、ホストの前の所。?next= の中の URL は、:// が %3A%2F%2F になる（2重なら %253A…） */
const BEFORE_HOST = `(?::|%(?:25)*3a)(?:/|%(?:25)*2f){2}(?:[^\\s/?#@"'<>%]*@)?`;
/** 文の中の URL の、ホスト（とポート）の所 */
const HOSTS = new RegExp(`(?<=${BEFORE_HOST})[^\\s/?#@"'<>「」（）、。%&]+(?:%(?:25)*3a\\d+)?`, 'gi');
/** ホストの途中までで終わる文 */
const IN_HOST = new RegExp(`${BEFORE_HOST}[^\\s/?#@"'<>%&]*$`, 'i');

/** URL を読める文字に戻したもの。1文字ずつ戻し、UTF-8 でない % は、そのまま残す（文字コードの違うものが混じっていても、ほかは戻す） */
export function readable(url: string): string {
  return url.replace(/%[0-7][0-9A-F]|%[CD][0-9A-F]%[89AB][0-9A-F]|%E[0-9A-F](?:%[89AB][0-9A-F]){2}|%F[0-7](?:%[89AB][0-9A-F]){3}/gi, (char) => {
    try {
      return decodeURI(char);
    } catch {
      return char;
    }
  });
}

/** 何重に % の形になった文字まで読むか（ログインの画面の ?next= に、? の付いた URL を入れると、2重になる） */
const MAX_ENCODED = 3;

/**
 * URL の中で % の形になった文字（taro%40example.com。もう一度 % の形にした taro%2540example.com も）にも、伏せる処理を当てる。
 * 当たった項目（/ ? & = などで区切った1つ）だけを、読める文字に戻して伏せたものに替える
 */
export function hideEncoded(text: string, hide: Hide): string {
  return text.replace(/(?:[\w.~!$'()*+,;:@-]|%[0-9A-Fa-f]{2})+/g, (part) => {
    if (!part.includes('%')) return part;
    for (const form of [part, part.replace(/\+/g, ' ')]) {
      let plain = form;
      for (let depth = 0; depth < MAX_ENCODED && plain.includes('%'); depth++) {
        try {
          plain = decodeURIComponent(plain);
        } catch {
          break;
        }
        const hidden = hide(plain);
        if (hidden !== plain) return hidden;
      }
    }
    return part;
  });
}

/** 英字の大文字を小文字にしたもの。長さは変わらない */
const lower = (s: string) => s.replace(/[A-Z]+/g, (x) => x.toLowerCase());

export type Redactor = {
  /** 値の全体だけを戻す（ロケータなど、切り詰めない文字に） */
  exact(text: string): string;
  /** 「…」で切り詰められた先頭も戻す（エラーの文、URL、タイトルなど） */
  text(text: string): string;
  /** 印を付けずに切り詰められた先頭も戻す（要素の説明、画面の説明など） */
  clipped(text: string): string;
};

/** secrets は、環境変数でない秘密の値（Cookie など）と、代わりに出す印 */
export function createRedactor(names: Iterable<string>, env: Record<string, string | undefined> = process.env, secrets: { value: string; mark: string }[] = []): Redactor {
  const forms = new Map<string, string>();
  // CSS（text-transform）で大文字に見せた値も探す。ふつうの1語だけの値は、書いたとおりの形だけ
  const loose = new Map<string, string>();
  // ホストの形は、URL のホストの所だけで戻す。どこでも戻すと、値がふつうの語（Admin）のとき、画面にある小文字の同じ語まで書き換わる
  const hosts = new Map<string, string>();
  for (const { value: v, mark } of [...Array.from(new Set(names), (name) => ({ value: env[name], mark: `{{env.${name}}}` })), ...secrets]) {
    if (!v || v.length < MIN_VALUE) continue;
    for (const form of writtenForms(v)) {
      if (form.length >= MIN_VALUE && !forms.has(form)) forms.set(form, mark);
    }
    const shown = v.replace(/\s+/g, ' ').trim();
    if (shown.length >= MIN_VALUE && /[A-Za-z]/.test(shown) && !PLAIN_WORD.test(shown)) loose.set(lower(shown), mark);
    const host = hostForm(v);
    if (host && !hosts.has(host)) hosts.set(host, mark);
  }
  // ほかの値を含む値を先に戻す
  const longest = (m: Map<string, string>) => [...m].sort((a, b) => b[0].length - a[0].length);
  const [all, inHost, anyCase] = [longest(forms), longest(hosts), longest(loose)];

  /** 値を印に替える。もう入れた印（{{env.TEST_USER}}）の中は、値（test_user）と同じ文字でも替えない。as は、比べる前に文に当てる処理（長さを変えないもの） */
  const put = (text: string, by: [string, string][], as = (s: string) => s): string => by.reduce((s, [form, mark]) => {
    const seen = as(s);
    let at = seen.indexOf(form);
    if (at < 0) return s;
    const marks = [...s.matchAll(MARKS)].map((m) => [m.index, m.index + m[0].length]);
    let out = '';
    let from = 0;
    while (at >= 0) {
      const inside = marks.find(([a, b]) => at < b && at + form.length > a);
      if (!inside) {
        out += s.slice(from, at) + mark;
        from = at + form.length;
      }
      at = seen.indexOf(form, inside ? Math.max(inside[1], at + 1) : from);
    }
    return out + s.slice(from);
  }, text);
  const swap = (text: string): string => {
    const out = put(put(text, all), anyCase, lower);
    if (!inHost.length || !/:\/\/|%(?:25)*2f/i.test(out)) return out;
    return out.replace(HOSTS, (host) => {
      const hidden = put(host, inHost);
      if (hidden !== host) return hidden;
      // ポートの前の「:」が % の形になったもの
      const plain = host.replace(/%(?:25)*3a/i, ':');
      const whole = put(plain, inHost);
      return whole === plain ? host : whole;
    });
  };
  const exact = (text: string): string => {
    const out = swap(text);
    return all.length && out.includes('%25') ? hideEncoded(out, swap) : out;
  };

  /** 切れ目の直前にある、値の先頭と同じ並びを戻す */
  const heads = (text: string, unmarked: boolean): string => {
    // 長い本文でも遅くならないよう、先頭の並びがどこにもない値は探さない
    let low = lower(text);
    const near = [
      ...all.map(([form, mark]) => ({ form, mark, host: false, any: false })), ...inHost.map(([form, mark]) => ({ form, mark, host: true, any: false })),
      ...anyCase.map(([form, mark]) => ({ form, mark, host: false, any: true })),
    ].filter(({ form, any }) => (any ? low : text).includes(form.slice(0, MIN_VALUE)));
    if (!near.length) return text;
    for (let end = text.length; end > 0; end--) {
      const next = text[end];
      const min = next === '…' ? MIN_VALUE : unmarked && (next === undefined || EDGE.test(next)) ? MIN_UNMARKED : undefined;
      if (min === undefined) continue;
      let best: { length: number; mark: string } | undefined;
      for (const { form, mark, host, any } of near) {
        for (let n = Math.min(form.length - 1, end); n >= min && n > (best?.length ?? 0); n--) {
          if ((any ? low : text).startsWith(form.slice(0, n), end - n) && (!host || IN_HOST.test(text.slice(Math.max(0, end - n - 300), end - n)))) best = { length: n, mark };
        }
      }
      if (!best) continue;
      text = text.slice(0, end - best.length) + best.mark + text.slice(end);
      low = lower(text);
      end -= best.length;
    }
    return text;
  };

  return {
    exact,
    text: (s) => heads(exact(s), false),
    clipped: (s) => heads(exact(s), true),
  };
}
