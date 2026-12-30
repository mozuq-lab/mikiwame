// 候補要素の絞り込みと、モデルに渡す説明文づくり
//
// 意思決定モデルの選択肢は最大26個で、コンテキストも2K〜4Kトークンしかない。
// そこで文字のバイグラム一致と操作の種類から候補に点をつけ、上位だけをモデルに見せる。

import { clipMarked as clip, hideCut, mapStrings } from './redact.ts';
import type { Hide } from './redact.ts';
import type { Candidate } from './snapshot.ts';
import type { Step } from './steps.ts';

export function normalize(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[\s「」『』"“”'’、。・,.:：;!！?？()（）［］[\]{}<>＜＞/\\|_\-ー~〜…]+/g, '');
}

/**
 * 画面の文字と比べるための正規化。全角半角・大文字小文字・空白の違いだけをなくし、記号は残す
 * （normalize は記号も消すので、「¥1,280」と「¥12,800」を同じとみなしてしまう）
 */
export function normalizeShown(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

export function bigrams(s: string): Set<string> {
  const n = normalize(s);
  const out = new Set<string>();
  if (n.length === 1) out.add(n);
  for (let i = 0; i < n.length - 1; i++) out.add(n.slice(i, i + 2));
  return out;
}

/** query のバイグラムのうち target に含まれる割合 */
export function coverage(query: Set<string>, target: Set<string>): number {
  if (!query.size) return 0;
  let hit = 0;
  for (const b of query) if (target.has(b)) hit++;
  return hit / query.size;
}

// 手順の文に含まれても要素の特定には役立たない語
const NOISE = /(を|に|へ|で|から|の)?(クリック|押下|押す|押して|タップ|選択|選ぶ|入力|記入|する|ボタン|リンク|欄|フィールド|チェックを入れる|チェック|画面|ページ)/g;

const ROLE_HINTS: [RegExp, string[]][] = [
  [/ボタン|button/i, ['button']],
  [/リンク|link/i, ['link']],
  [/欄|フィールド|入力|textbox|field/i, ['textbox', 'searchbox', 'spinbutton']],
  [/タブ|tab/i, ['tab']],
  [/チェック|checkbox/i, ['checkbox', 'switch']],
  [/スイッチ|switch|トグル/i, ['switch']],
  [/プルダウン|リスト|セレクト|select|dropdown/i, ['combobox', 'listbox']],
];

function rolePrior(step: Step, c: Candidate): number {
  const r = c.role;
  let p = 0;
  switch (step.kind) {
    case 'fill':
      p += ['textbox', 'searchbox', 'spinbutton', 'combobox'].includes(r) ? 0.6 : -0.6;
      if (r === 'combobox' && c.tag === 'select') p -= 0.4;
      break;
    case 'select':
      if (r === 'combobox' || r === 'listbox') p += 0.4;
      else if (r === 'radio' || r === 'option' || r === 'tab' || r === 'menuitem') p += 0.3;
      else if (r === 'textbox' || r === 'searchbox') p -= 0.4;
      break;
    case 'check':
      p += ['checkbox', 'switch', 'radio', 'menuitemcheckbox'].includes(r) ? 0.6 : -0.3;
      break;
    case 'expectState':
      if (step.state === 'checked' || step.state === 'unchecked') p += ['checkbox', 'switch', 'radio', 'menuitemcheckbox'].includes(r) ? 0.6 : -0.3;
      // 押せないことを確かめる手順では、無効な要素を下げない（下の -0.3 を打ち消す）
      else if (c.states.includes('無効')) p += 0.3;
      break;
    case 'click':
    case 'hover':
      if (['button', 'link', 'tab', 'menuitem', 'option', 'checkbox', 'radio', 'switch', 'generic'].includes(r)) p += 0.1;
      if (['textbox', 'searchbox', 'spinbutton'].includes(r)) p -= 0.3;
      break;
  }
  for (const [re, roles] of ROLE_HINTS) {
    if ('target' in step && re.test(step.target) && roles.includes(r)) p += 0.15;
  }
  if (c.states.includes('無効')) p -= 0.3;
  return p;
}

/** 手順の「」の中の言葉のうち、要素の名前と違うもの（どの行・どのカードかを指す言葉）が、近くの文字にまるごとあるか。「3」は「2026-11-13」には当たらない */
function namesRow(quoted: string[], c: Candidate): boolean {
  const near = ` ${(c.around ?? c.context).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')} `;
  return quoted.some((q) => normalizeShown(q) !== normalizeShown(c.name) && near.includes(` ${q} `));
}

export type Scored = { c: Candidate; score: number };

/**
 * 字句の一致と操作の種類から点をつけて並べる。
 * extra は候補 id ごとに足す点（埋め込みモデルによる意味の近さなど）。
 */
export function scoreCandidates(step: Step, candidates: Candidate[], extra?: Map<string, number>): Scored[] {
  const target = 'target' in step ? step.target : '';
  const value = 'value' in step ? String(step.value) : '';
  const query = bigrams((target || step.text).replace(NOISE, ' '));
  const valueGrams = bigrams(value);
  const full = bigrams(step.text.replace(NOISE, ' '));
  const quoted = [...target.matchAll(/[「『"“]([^「」『』"“”]+)[」』"”]/g)].map((m) => m[1].normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()).filter(Boolean);
  return candidates.map((c) => {
    const name = bigrams(c.name);
    const around = bigrams(`${c.context} ${c.section}`);
    let s = 1.0 * coverage(query, name) + 0.5 * coverage(query, around) + 0.25 * coverage(full, bigrams(`${c.name} ${c.context} ${c.section} ${c.region}`));
    if (normalize(c.name) && normalize(target).includes(normalize(c.name))) s += 0.3;
    if (value && (step.kind === 'select' || step.kind === 'check')) {
      s += 0.6 * coverage(valueGrams, name);
      if (c.options?.some((o) => normalize(o).includes(normalize(value)))) s += 0.5;
    }
    if (namesRow(quoted, c)) s += 0.5;
    if (c.inModal) s += 0.15;
    s += rolePrior(step, c);
    s += extra?.get(c.id) ?? 0;
    return { c, score: s };
  }).sort((a, b) => b.score - a.score);
}

const FILLABLE = new Set(['textbox', 'searchbox', 'spinbutton', 'combobox', 'listbox', 'slider']);
const CHECKABLE = new Set(['checkbox', 'switch', 'radio', 'menuitemcheckbox']);

/** 操作の種類から、明らかに対象になりえない要素を外す（該当がひとつもなければ外さない） */
export function eligible(step: Step, candidates: Candidate[]): Candidate[] {
  const keep = step.kind === 'fill' ? FILLABLE : step.kind === 'check' || (step.kind === 'expectState' && (step.state === 'checked' || step.state === 'unchecked')) ? CHECKABLE : undefined;
  if (!keep) return candidates;
  const out = candidates.filter((c) => keep.has(c.role) || (keep === CHECKABLE && c.toggle) || (step.kind === 'fill' && c.role === 'generic' && c.tag !== 'a'));
  return out.length ? out : candidates;
}

/**
 * 説明がまったく同じ要素（商品カードの「Add to cart」と、ホバーで出る同じリンクなど）は、画面の先にあるものだけを残す。
 * 両方見せるとモデルの確率が半分ずつに割れ、どちらも「確信がない」扱いになってしまう
 */
export function uniqueByDescription(candidates: Candidate[]): Candidate[] {
  const seen = new Set<string>();
  return candidates.filter((c) => {
    const d = looks(c);
    if (seen.has(d)) return false;
    seen.add(d);
    return true;
  });
}

/** 要素の見た目。説明は途中で切ってあるので、切る前の文字と行き先の全体も入れる（先頭だけが同じ、別の行や別のリンクを同じとみなさない） */
function looks(c: Candidate): string {
  return [describe(c), c.name, c.around ?? c.context, c.section, c.dest ?? ''].join('\u0001');
}

/**
 * c と見分けのつかない、ほかの要素（モデルにも見せていない）。どれを押しても同じものは数えない：
 * 行き先まで同じリンクと、同じものの番号（data-product-id など）が付いていて、動きに関わる属性も全部同じ要素
 * （商品カードの「カートに入れる」と、マウスを乗せると重なって出る同じボタンなど）
 */
export function twinsOf(c: Candidate, candidates: Candidate[]): Candidate[] {
  const numbered = pointsAtItem(c, candidates);
  return candidates.filter((x) => x.id !== c.id && x.blocked === c.blocked && looks(x) === looks(c) && !(c.role === 'link' && c.dest) && !(numbered && x.tag === c.tag && x.item?.all === c.item?.all));
}

/**
 * c に付いた番号が、行や商品を1つに決めるものか。名前の同じ要素どうしで番号が違い（どの行でも同じ、開く窓の番号などではない）、
 * 同じ番号の要素は見た目も同じ（ほかの行にも付く、分類の番号などではない）ときだけ
 */
function pointsAtItem(c: Candidate, candidates: Candidate[]): boolean {
  if (!c.item) return false;
  const peers = candidates.filter((x) => x.id !== c.id && x.role === c.role && x.name === c.name && x.item);
  return peers.some((x) => x.item!.id !== c.item!.id) && peers.every((x) => x.item!.id !== c.item!.id || looks(x) === looks(c));
}

/**
 * モデルに見せる候補を選ぶ。表示順は画面上の順（DOM順）に戻す。
 * - 候補が k 個以下なら全部見せる（字句が一致しない言い換えも拾えるように）
 * - モーダルが開いているときは、モーダル内の要素を必ず含める
 */
export function pruneCandidates(step: Step, candidates: Candidate[], k: number, extra?: Map<string, number>): Candidate[] {
  candidates = uniqueByDescription(candidates);
  let pool = eligible(step, candidates);
  // 候補が少なすぎると（「該当なし」との二択など）モデルの判断が不安定になるので、ほかの要素も少し足す
  const MIN = 4;
  if (pool.length < MIN && candidates.length > pool.length) {
    const pad = scoreCandidates(step, candidates.filter((c) => !pool.includes(c)), extra).slice(0, MIN - pool.length).map((x) => x.c);
    pool = [...pool, ...pad];
  }
  if (pool.length <= k) return [...pool].sort((a, b) => a.order - b.order);
  const ranked = scoreCandidates(step, pool, extra).map((s) => s.c);
  const modal = ranked.filter((c) => c.inModal).slice(0, Math.min(8, Math.floor(k / 2)));
  const picked = new Set(modal);
  // 一覧の「カートに追加」「削除」のように同じ名前の要素が並ぶと、それだけで枠が埋まってしまう。
  // 同じ名前は上位 MAX_SAME 個までにして、ほかの要素にも枠を残す（足りなければあとで足す）
  const MAX_SAME = Math.max(3, Math.floor(k / 4));
  const seen = new Map<string, number>();
  const held: Candidate[] = [];
  for (const c of ranked) {
    if (picked.size >= k) break;
    if (picked.has(c)) continue;
    // 名前のないアイコンボタンは、アイコンの種類（trash-icon など）まで含めて同じかどうかを見る
    const key = `${c.role}|${normalize(c.name)}|${c.name ? '' : (c.hints ?? []).join(' ')}`;
    const n = seen.get(key) ?? 0;
    if (n >= MAX_SAME) {
      held.push(c);
      continue;
    }
    seen.set(key, n + 1);
    picked.add(c);
  }
  for (const c of held) {
    if (picked.size >= k) break;
    picked.add(c);
  }
  return [...picked].sort((a, b) => a.order - b.order);
}

const ROLE_JA: Record<string, string> = {
  button: 'ボタン', link: 'リンク', textbox: '入力欄', searchbox: '検索欄', checkbox: 'チェックボックス', radio: 'ラジオボタン',
  combobox: 'プルダウン', listbox: 'リスト', spinbutton: '数値入力欄', tab: 'タブ', switch: 'スイッチ', option: '選択肢',
  menuitem: 'メニュー項目', menuitemcheckbox: 'メニュー項目', slider: 'スライダー', generic: 'クリックできる要素',
};

export function roleJa(role: string): string {
  return ROLE_JA[role] ?? role;
}

/** 説明の中の区切り */
const SEPARATOR = ' ／ ';

/** 説明（describe）のうち、はじめの部分（役割と名前、リンクなら行き先）だけ */
export function headOf(desc: string): string {
  return desc.split(SEPARATOR)[0];
}

/** 外に出す文（返事・記録・注意）に使う形の要素。読む段で切り詰めた項目は、切り詰める前の全体を伏せてから、同じ長さに切る */
export function shownCandidate(c: Candidate, hide: Hide): Candidate {
  const { uncut, item: _item, sends: _sends, ...rest } = c;
  const shown: Candidate = mapStrings(rest, hide);
  for (const [k, whole] of Object.entries(uncut ?? {}) as [keyof NonNullable<Candidate['uncut']>, string][]) shown[k] = hideCut(c[k] ?? '', whole, hide);
  return shown;
}

/** 要素の呼び名（名前・見えている文字・開発者の付けた名前のどれか）を、外に出す文に使う形にする */
export function shownLabel(c: Candidate, label: string, hide: Hide): string {
  return hideCut(label, label === c.name ? c.uncut?.name : label === c.shown ? c.uncut?.shown : undefined, hide);
}

/**
 * 説明の ［］ に入れる、名前のほかの手がかり。フォームを送るボタンには submit を足す（開発者の付けた名前から分かるときは、重ねない）。
 * 人が読む文では、shownCandidate が sends を外すので、開発者の付けた名前だけになる
 */
export function marksOf(c: Candidate): string[] {
  const hints = c.hints ?? [];
  return c.sends && !hints.some((w) => /submit/i.test(w)) ? [...hints.slice(0, 2), 'submit'] : hints;
}

/** モデルに渡す1要素ぶんの説明。stableOnly のときは、操作すると変わる部分（「入力済み」の値と状態）を入れない */
export function describe(c: Candidate, maxLen = 110, stableOnly = false): string {
  let head = `${roleJa(c.role)}「${clip(c.name || '(名前なし)', 36)}」`;
  if (c.href) head += ` → ${clip(c.href, 30)}`;
  const marks = marksOf(c);
  if (marks.length) head += ` ［${marks.join(' ')}］`;
  const parts = [head];
  if (c.options?.length) parts.push(`選択肢: ${clip(c.options.filter(Boolean).slice(0, 6).join('/'), 40)}`);
  if (!stableOnly && c.value && c.tag !== 'select') parts.push(`入力済み: ${clip(c.value, 16)}`);
  if (c.context && c.context !== c.name) parts.push(`周辺: ${clip(c.context, 44)}`);
  if (c.section) parts.push(`区画: ${clip(c.section, 24)}`);
  if (c.region !== 'メイン') parts.push(c.region);
  if (!stableOnly && c.states.length) parts.push(c.states.join('・'));
  return clip(parts.join(SEPARATOR), maxLen);
}

/**
 * 要素の説明のうち、操作しても変わらない部分（役割・名前・リンク先・開発者の付けた名前・選択肢・周辺の文字・区画・位置）。
 * 要素の一覧の1行に使う（問い合わせの並べ方「絞った一覧」）
 */
export function describeStable(c: Candidate, maxLen = 110): string {
  return describe(c, maxLen, true);
}

/**
 * 選択肢の短い呼び名（役割と名前）。キーは要素の id で、渡した順に並ぶ。
 * - 操作すると変わる部分（「入力済み」の値と状態）は、一覧の行ではなく、こちらに付ける
 * - 同じ呼び名が並ぶとき（行ごとの「削除」など）は、見分けられる文字を足す。周辺の文字、なければ区画、なければ位置
 * - それでも同じになるものには、何個目かを付ける
 */
export function shortLabels(shown: Candidate[]): Record<string, string> {
  const base = (c: Candidate) => {
    const s = `${roleJa(c.role)}「${clip(c.name || '(名前なし)', 36)}」`;
    // 名前のないアイコンボタンは、アイコンの種類（trash-icon など）が呼び名の代わりになる
    return !c.name && c.hints?.length ? `${s} ［${c.hints.join(' ')}］` : s;
  };
  const count = new Map<string, number>();
  for (const c of shown) count.set(base(c), (count.get(base(c)) ?? 0) + 1);
  const used = new Map<string, number>();
  const out: Record<string, string> = {};
  for (const c of shown) {
    const parts = [base(c)];
    if (count.get(parts[0])! > 1) parts.push(c.context && c.context !== c.name ? `周辺: ${clip(c.context, 30)}` : c.section ? `区画: ${clip(c.section, 24)}` : c.region);
    if (c.value && c.tag !== 'select') parts.push(`入力済み: ${clip(c.value, 16)}`);
    if (c.states.length) parts.push(c.states.join('・'));
    const label = parts.join(' ／ ');
    const n = (used.get(label) ?? 0) + 1;
    used.set(label, n);
    out[c.id] = n > 1 ? `${label}（${n}つ目）` : label;
  }
  return out;
}
