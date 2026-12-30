// 入力した値が、欄に残っているか。画面が書き方を整えただけの違いと、値が変わったことを見分ける
//
// 整えただけとみなすのは、次の書き方の違いだけ。ほかの違い（番号の先頭の0や、間の記号が落ちたものなど）は、変わったとみなす。
// - 全角半角、大文字小文字、空白の数、マイナスの記号
// - 数の桁区切り・通貨の記号・小数点の後ろの0（1280 → ¥1,280.00）と、単位の前の空白
// - 日付と時刻、その期間の書き方（2026/1/5 → 2026年01月05日(月)、9:30 → 09:30:00、9:00-18:00 → 09:00 - 18:00）
// - 電話番号やカード番号の区切りの、足し引き（0312345678 → 03-1234-5678）と、郵便番号の「〒」

/** 0で始まる番号、国番号の付いた電話番号、数では表し切れない長い番号。数で比べると、先頭の0や下の桁が変わっても気づけない */
const CODE = /^-?(?:00|0\d{2,}|\+\d{10,}|\d{16,}(?:\.\d+)?)$/;
/** 区切りを足し引きしてよい、数字だけの番号（電話番号、郵便番号、カード番号、空白で桁を区切った数）。「1000-2000」のような範囲は、区切りが要る */
const GROUPED = /^(?:(?=(?:\D*\d){7})[+(]?0?\d[\d()]*(?:[ -]\(?\d+\)?){2,}|\(?0\d+\)?[ -]?\d+(?:[ -]\d+)*|\d{3}-\d{4}|\d{1,3}(?: \d{3})+)$/;

const digitsOf = (s: string) => s.replace(/[^\d.+-]|(?<=.)[+-]/g, '');

/** 数と単位（1,280円、¥1,280、1.50kg）。桁区切りは、後ろが3桁のカンマだけ */
function amountOf(s: string): { n: number; unit: string; sign: string } | undefined {
  // 「¥」と「円」は同じもの。片方だけに付いた記号は、画面が足し引きしたもの
  const sign = [...new Set((s.match(/[¥$€£円%]/g) ?? []).map((c) => (c === '円' ? '¥' : c)))].join('');
  const m = s.replace(/(?<=\d),(?=\d{3}(?!\d))|[¥$€£円%]/g, '').match(/^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*([^\d.,:/-]*)$/);
  return m ? { n: Number(m[1]), unit: m[2].trim(), sign } : undefined;
}

/** 日付と時刻。[年, 月, 日, 時, 分, 秒] の、書いてあるものだけ。loose なら、数字だけや「.」で区切ったもの（1227、9.30）も読む。「.」のあとが1桁なら、小数（1.5 は、1月5日でも1時5分でもない） */
function momentsOf(s: string, loose: boolean): string[] {
  const text = s.replace(/\([月火水木金土日]\)/g, ' ').trim();
  const YM = [/^(\d{4})[-/年](0?[1-9]|1[0-2])月?$/];
  const D = [/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/, /^(\d{4})(\d{2})(\d{2})$/];
  const MD = [/^(\d{1,2}) ?[/月] ?(\d{1,2})日?$/, ...(loose ? [/^(\d{2})(\d{2})$/, /^(\d{1,2})\.(\d{2})$/] : [])];
  const T = [/^(\d{1,2})[:時](\d{1,2})(?:[:分](\d{1,2})?秒?)?$/, ...(loose ? [/^(\d{1,2})(\d{2})$/, /^(\d{1,2})\.(\d{2})$/] : [])];
  const read = (forms: RegExp[], x: string, form: (g: number[]) => string) => forms.flatMap((f) => { const m = x.match(f); return m ? [form(m.slice(1).map((g) => Number(g ?? 0)))] : []; });
  const date = (x: string) => [...read(D, x, ([y, m, d]) => `${y}-${m}-${d}`), ...read(YM, x, ([y, m]) => `${y}-${m}`), ...read(MD, x, ([m, d]) => `${m}-${d}`)];
  const time = (x: string) => read(T, x, ([h, m, sec = 0]) => `${h}:${m}:${sec}`);
  const [head, tail, ...rest] = text.split(/(?<=\d日?)(?:t| +)(?=\d{1,2}[:時])/);
  return tail === undefined ? [...date(head), ...time(head)] : rest.length ? [] : date(head).flatMap((d) => time(tail).map((t) => `${d} ${t}`));
}

/** 期間の、始まりと終わり（2026/1/5〜2026/1/9、9:00-18:00）。「-」は、日付の区切りにも使うので、空白で挟んだものと、時刻や「/」の日付のあとのものだけ */
const ENDS = / ?[〜~] ?| - |(?<=[:時/月]\d{1,2}[分日]?)-(?=\d{1,4}[:時/年月])/;

/** 欄の値 now が、入力した value のままか */
export function keptAs(now: string, value: string): boolean {
  // マイナスの記号のゆれ（−・‐・▲）と、数字の間に打った長音はそろえる
  const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[−‐‑–△▲]|(?<=\d)ー(?=\d)/g, '-').replace(/[^\S\n]+/g, ' ').trim().replace(/^〒 ?(?=\d)/, '');
  const [a, b] = [plain(now), plain(value)];
  if (a.replace(/\s+/g, ' ') === b.replace(/\s+/g, ' ')) return true;
  if (!a || !b) return false;
  if (momentsOf(b, true).some((m) => momentsOf(a, false).includes(m))) return true;
  const [from, to] = [a.split(ENDS), b.split(ENDS)];
  if (from.length === 2 && to.length === 2 && to.every((x, i) => momentsOf(x, false).some((m) => momentsOf(from[i], false).includes(m)))) return true;
  // 番号の区切り。数字だけに区切りを足したか、番号の形の区切りを落とした
  const separated = (s: string) => /^[+(]?\d[\d() ,/:-]*$/.test(s);
  if (digitsOf(a) === digitsOf(b) && separated(a) && ((/^\+?\d{3,}$/.test(b) && !/[/:]/.test(a)) || GROUPED.test(b))) return true;
  if (CODE.test(b.replace(/[\s,()]|(?<=\d)-/g, ''))) return false;
  const [p, q] = [amountOf(a), amountOf(b)];
  if (p && q) return p.n === q.n && p.unit === q.unit && (p.sign === q.sign || !p.sign || !q.sign);
  // 記号と数字の間の区切り（A-001 → A001、5 kg → 5kg）
  const joined = (s: string) => s.replace(/(?<=\p{L})[- ](?=\d)|(?<=\d)[- ](?=\p{L})/gu, '');
  return joined(a) === joined(b);
}
