// 手順の文から「操作する要素」を意思決定モデルに選ばせる（グラウンディング）
// と、画面が期待どおりかをyes/noで判定させる処理

import type { ChoiceAnswer, Decider, DecisionRequest, NoulAnswer } from './decider.ts';
import { DeciderError, margin, modelInfo, ranked } from './decider.ts';
import { pathOf } from './format.ts';
import type { Candidate, PageSnapshot } from './snapshot.ts';
import type { Step } from './steps.ts';
import { needsTarget } from './steps.ts';
import { describe, describeStable, eligible, normalizeShown, pruneCandidates, shortLabels } from './prune.ts';
import { closable } from './guard.ts';
import { semanticBoost, semanticScores } from './embed.ts';
import type { Embedder } from './embed.ts';

/**
 * 要素を選ぶ問い合わせの並べ方（実験用）
 * - current: いまの形。state は画面の見出しと手順の文、選択肢は絞った候補の説明の全文
 * - pruned:  絞った一覧。state は画面の見出しと、絞った候補の一覧（変わらない部分だけ）、選択肢は短い呼び名
 */
export const LAYOUTS = ['current', 'pruned'] as const;
export type Layout = (typeof LAYOUTS)[number];

export type GroundOptions = {
  /** モデルに見せる候補の数（「該当なし」を除いて最大25） */
  topK: number;
  maxDescLen: number;
  /** 「該当する要素がない」という選択肢を加える */
  includeNone: boolean;
  /**
   * 候補が topK より多いとき、絞り込みに意味の近さも使う（多言語の埋め込みモデル）。
   * 公開の練習用サイト（英語の画面に日本語の手順）では、上位18個に正解が残る割合が 77.7% → 99.1% になった
   */
  embedder?: Embedder;
  /** 意味の近さに掛ける重み */
  semanticWeight: number;
  /** 問い合わせの並べ方。内部の切り替えで、計測のスクリプトからだけ変える（指定しなければ current） */
  layout?: Layout;
};

// 候補の数は、埋め込みを入れた後の計測（604問）で 18個 591問・12個 592問と同じ正解数で、モデルの時間は 223秒→166秒 だったので12個にした
export const DEFAULT_GROUND: GroundOptions = { topK: 12, maxDescLen: 110, includeNone: true, semanticWeight: 0.8 };

export type Grounding = {
  candidate?: Candidate;
  probability: number;
  margin: number;
  ranked: { id: string; p: number; desc: string }[];
  considered: number;
  total: number;
  ms: number;
  model: string;
  inputTokens?: number;
  /** 埋め込みモデルにかかった時間（使わなかったときは undefined） */
  embedMs?: number;
  /** モデルからの注意（2段目が答えず、1段目の答えで進めた、など） */
  notes?: string[];
  /** 確信のない答えなのに、2段目に確かめられなかった（この選択は、キャッシュに残さない） */
  unconfirmed?: boolean;
  /** 手順の「」の表記と名前が同じ要素が1つだけだったので、モデルに聞かずに選んだ */
  exact?: true;
};

const VERB: Record<string, string> = { click: 'クリック', fill: '入力', select: '選択', check: 'チェック', hover: 'マウスを乗せる', expectState: '状態を確かめる', upload: 'ファイルを送る' };

function pageHeader(s: PageSnapshot): string {
  const lines = [`画面: ${s.title}（${pathOf(s.url)}）`];
  if (s.headings.length) lines.push(`見出し: ${s.headings.slice(0, 4).join(' / ')}`);
  if (s.modal) lines.push(`表示中のダイアログ: ${s.modal.title}`);
  return lines.join('\n');
}

/**
 * 並べ方が「絞った一覧」のときの state（画面の見出しと、絞った候補の一覧）。「いまの形」では undefined。
 * 一覧の1行は、要素の id と、説明の変わらない部分
 */
function listState(snapshot: PageSnapshot, shown: Candidate[], opts: GroundOptions): string | undefined {
  if (opts.layout !== 'pruned') return undefined;
  return `${pageHeader(snapshot)}\n操作できる要素:\n${shown.map((c) => `${c.id} ${describeStable(c, opts.maxDescLen)}`).join('\n')}`;
}

/**
 * モデルが取り違える言い方と、書き添える意味。姓と名の欄が並ぶ12画面で、そのままだと「下の名前」は7画面で姓を、
 * 「名字」は5画面で名を、高い確率で選んだ。書き添えると、どれも12画面とも当たった（「苗字」「姓」「名」は、そのままで当たる）
 */
const MEANING: Record<string, string> = { 下の名前: '名、First Name', 上の名前: '姓、Last Name', 名字: '姓、Last Name' };
const KANA = 'フリガナ|カナ|読み仮名|ふりがな|かな|よみがな|読みがな';
/**
 * 姓・名の言い方と、あればフリガナの言葉。
 * 「」の中（画面の表記や、入れる値）、「以下の名前」「一番下の名前」「氏名」「旧姓」（姓や名のことではない）、もう意味の書いてあるものは飛ばす
 */
const NAME_WORD = new RegExp(`「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|'[^']*'|(名字|苗字|(?<=^|[のとや・、。,\\s])(?:姓|名|[上下]の名前))(?:の(${KANA}))?(?!の(?:${KANA})|[（(])`, 'g');

/** モデルに渡す手順の文。取り違える言い方にだけ、意味を書き添える（結果やキャッシュに残す文は、書かれたまま） */
function askedText(step: Step): string {
  return step.text.replace(NAME_WORD, (all, who: string | undefined, kana: string | undefined, at: number) => {
    if (!who) return all;
    if (kana) {
      // 「セイ」「メイ」とだけ書いた欄が多く、そのままだと、漢字の「姓」「名」の欄を選ぶ（「姓のフリガナ」でも選ぶ）。
      // 「名字のフリガナ（セイ）」では「姓（カナ）」の欄を外すことがあったので、姓のほうは「姓」に書き直す
      const hiragana = /^(?:ふりがな|かな|よみがな|読みがな)$/.test(kana);
      return who === '名' || who === '下の名前' ? `${all}（${hiragana ? 'めい' : 'メイ'}）` : `姓の${kana}（${hiragana ? 'せい' : 'セイ'}）`;
    }
    // 「写真の下の名前をクリック」は、位置を言っている
    const place = who !== '名字' && (step.kind === 'click' || step.kind === 'hover') && step.text[at - 1] === 'の';
    return MEANING[who] && !place ? `${who}（${MEANING[who]}）` : all;
  });
}

export function buildGroundingRequest(snapshot: PageSnapshot, step: Step, opts: GroundOptions, pool?: Candidate[], extra?: Map<string, number>) {
  const shown = pruneCandidates(step, pool ?? snapshot.candidates, Math.min(opts.topK, 25), extra);
  // 手順の文は、「いまの形」では state にも入れる。「絞った一覧」では、質問文にだけ入れる
  const list = listState(snapshot, shown, opts);
  const criteria: Record<string, string> = list === undefined ? {} : shortLabels(shown);
  if (list === undefined) for (const c of shown) criteria[c.id] = describe(c, opts.maxDescLen);
  if (opts.includeNone) criteria.none = '該当する要素がない';
  const verb = VERB[step.kind] ?? '操作';
  const text = askedText(step);
  const request: DecisionRequest = {
    state: list ?? `${pageHeader(snapshot)}\nこれから行う操作: ${text}`,
    questions: {
      target: {
        type: 'choice',
        instructions: `操作「${text}」を行うために${verb}する画面上の要素はどれか。`,
        criteria,
      },
    },
  };
  return { request, shown, criteria };
}

async function decideWithShrink(decider: Decider, build: (k: number) => DecisionRequest, k: number) {
  // コンテキストに収まらないと言われたら候補を減らして聞き直す
  for (;;) {
    try {
      return await decider.decide(build(k));
    } catch (e) {
      if (e instanceof DeciderError && /HTTP 4(00|13)/.test(e.message) && k > 4) {
        k = Math.max(4, Math.floor(k * 0.6));
        continue;
      }
      throw e;
    }
  }
}

const embedWarned = new WeakSet<Embedder>();

/** 絞り込みが必要なときだけ、埋め込みモデルで意味の近さを測る。使えなければ字句の一致だけで続ける */
export async function semanticExtra(step: Step, candidates: Candidate[], opts: GroundOptions): Promise<{ extra?: Map<string, number>; ms?: number }> {
  const e = opts.embedder;
  if (!e || eligible(step, candidates).length <= Math.min(opts.topK, 25)) return {};
  const t0 = performance.now();
  try {
    const cos = await semanticScores(e, step.text, candidates);
    return { extra: semanticBoost(cos, opts.semanticWeight), ms: performance.now() - t0 };
  } catch (err) {
    if (!embedWarned.has(e)) {
      embedWarned.add(e);
      console.warn(`⚠ ${(err as Error).message.split('\n')[0]}\n  字句の一致だけで候補を絞り込みます（ollama pull ${e.model} で入れられます。使わないなら --embed none）`);
    }
    return {};
  }
}

export async function ground(decider: Decider, snapshot: PageSnapshot, step: Step, opts: GroundOptions = DEFAULT_GROUND, pool?: Candidate[]): Promise<Grounding> {
  // 操作できる要素がひとつもない（描画の途中など）。選ばせる意味がないので、モデルを呼ばずに「該当なし」を返す
  if (!(pool ?? snapshot.candidates).length) return { candidate: undefined, probability: 0, margin: 0, ranked: [], considered: 0, total: 0, ms: 0, model: '', inputTokens: 0 };
  // 手順の「」の表記と名前が同じ要素が1つだけなら、モデルに聞かずにそれを選ぶ
  const exact = exactLabelMatch(step, pool ?? snapshot.candidates);
  if (exact) return { candidate: exact, probability: 1, margin: 1, ranked: [{ id: exact.id, p: 1, desc: describe(exact, opts.maxDescLen) }], considered: 1, total: (pool ?? snapshot.candidates).length, ms: 0, model: '', exact: true };
  const { extra, ms: embedMs } = await semanticExtra(step, pool ?? snapshot.candidates, opts);
  let built = buildGroundingRequest(snapshot, step, opts, pool, extra);
  const res = await decideWithShrink(decider, (k) => {
    built = buildGroundingRequest(snapshot, step, { ...opts, topK: k }, pool, extra);
    return built.request;
  }, opts.topK);
  const a = res.answers.target as ChoiceAnswer;
  const candidate = a.choice === 'none' ? undefined : built.shown.find((c) => c.id === a.choice);
  let r = ranked(a);
  let probability = a.probabilities[a.choice] ?? 0;
  let gap = margin(a);
  // 名前も行き先も同じリンク（同じ画面のあちこちに置いた「登録はこちら」など）は、どれを押しても同じ。
  // モデルの確率がそれらに割れていたら、合わせて1つの答えとみなす
  const same = candidate ? built.shown.filter((c) => c.id !== candidate.id && sameDestination(c, candidate)).map((c) => c.id) : [];
  if (same.length) {
    probability += same.reduce((n, id) => n + (a.probabilities[id] ?? 0), 0);
    r = r.filter(([id]) => !same.includes(id));
    r[0] = [r[0][0], probability];
    gap = probability - (r[1]?.[1] ?? 0);
  }
  // 順位の説明は、報告や、止まったときの「候補:」に出る。モデルに見せた選択肢が短い呼び名でも（並べ方に依らず）、
  // 行き先や周辺の文字の入った、くわしい説明にする（「いまの形」では、選択肢の文字と同じ）
  const descOf = (id: string): string => {
    const c = built.shown.find((x) => x.id === id);
    return c ? describe(c, opts.maxDescLen) : (built.criteria[id] ?? id);
  };
  return {
    candidate,
    probability,
    margin: gap,
    ranked: r.slice(0, 5).map(([id, p]) => ({ id, p, desc: descOf(id) })),
    considered: built.shown.length,
    total: (pool ?? snapshot.candidates).length,
    ms: res.ms,
    model: res.model,
    inputTokens: res.inputTokens,
    embedMs,
    ...(res.notes ? { notes: res.notes } : {}),
    ...(res.unconfirmed ? { unconfirmed: true } : {}),
  };
}

/** 「」のあとに続いてよい、要素の種類を言う言葉（「「保存」ボタン」「「年齢」の欄」） */
const KIND_WORD = /^(?:の)?\s*(ボタン|リンク|タブ|欄|入力欄|フィールド|メニュー|項目|チェックボックス|ラジオボタン|選択肢|プルダウン|テキストボックス|スライダー|button|link|tab|field|checkbox|slider)?$/i;

const TYPING_ROLES = ['textbox', 'searchbox', 'spinbutton'];
export const FILL_ROLES = ['textbox', 'searchbox', 'spinbutton', 'combobox', 'listbox', 'slider'];
const CHECK_ROLES = ['checkbox', 'switch', 'radio', 'menuitemcheckbox'];

/** 種類の言葉が指す要素の役割（書かれていない言葉は、役割を問わない） */
const KIND_ROLES: Record<string, string[]> = {
  ボタン: ['button'],
  button: ['button'],
  リンク: ['link'],
  link: ['link'],
  タブ: ['tab'],
  tab: ['tab'],
  チェックボックス: ['checkbox', 'switch'],
  checkbox: ['checkbox', 'switch'],
  ラジオボタン: ['radio'],
  欄: FILL_ROLES,
  入力欄: FILL_ROLES,
  フィールド: FILL_ROLES,
  テキストボックス: FILL_ROLES,
  スライダー: ['slider'],
  slider: ['slider'],
  field: FILL_ROLES,
};

/** 開きと閉じが同じ種類の組で囲んだ表記（「「I'd」」の ' は、引用符として読まない） */
const QUOTED = /「([^」]+)」|『([^』]+)』|“([^”]+)”|"([^"]+)"|'([^']+)'/g;

/** 「選ぶ」の値を表記として使うときに、選んでよい要素の役割（同じ名前のリンクやボタンは、別のものの可能性がある） */
const VALUE_ROLES = ['radio', 'option', 'menuitemradio', 'tab'];

/**
 * 手順の対象が、括弧で囲んだ表記1つ（と、要素の種類を言う言葉）だけなら、その表記と種類の言葉。
 * 「「年齢」の「次へ」」のように2つ以上あるとき、「「Admin」の行の鉛筆アイコン」「フッターの「Contact us」」のように
 * ほかの言葉があるとき（「」が値や目印で、要素の名前ではないことがある）は、取り出さない。
 * 対象のない「選ぶ」の手順（「「友達・家族」を選ぶ」）は、選ぶ値を表記とする（valueOnly）
 */
function quotedTarget(step: Step): { label: string; kind?: string; valueOnly?: true } | undefined {
  if (!needsTarget(step)) return undefined;
  // 対象のない「選ぶ」の手順（「「友達・家族」を選ぶ」）は、選ぶ値が表記
  if (step.kind === 'select' && !step.target.trim()) return step.value.trim() ? { label: step.value, valueOnly: true } : undefined;
  const quoted = [...step.target.matchAll(QUOTED)];
  if (quoted.length !== 1) return undefined;
  const q = quoted[0];
  const label = q.slice(1).find((g) => g !== undefined) ?? '';
  const before = step.target.slice(0, q.index).trim();
  const kind = step.target.slice(q.index + q[0].length).trim().match(KIND_WORD);
  return !before && kind ? { label, ...(kind[1] ? { kind: kind[1].toLowerCase() } : {}) } : undefined;
}

/** 手順の対象の、括弧の表記の全部。括弧がなければ、対象の文そのもの */
export function labelsOf(target: string): string[] {
  const quoted = [...target.matchAll(QUOTED)].map((q) => q.slice(1).find((g) => g !== undefined) ?? '');
  return quoted.length ? quoted : [target];
}

/** 手順の対象の最後の括弧の表記（「「年齢」の「次へ」」なら「次へ」）。対象のない「選ぶ」の手順は、選ぶ値 */
export function lastQuotedLabel(step: Step): string | undefined {
  if (!needsTarget(step)) return undefined;
  if (step.kind === 'select' && !step.target.trim()) return step.value.trim() || undefined;
  const q = [...step.target.matchAll(QUOTED)].at(-1);
  return q?.slice(1).find((g) => g !== undefined);
}

/**
 * 手順の対象が括弧の表記（と、要素の種類を言う言葉）で終わるなら、その表記（「「年齢」の「次へ」」の「次へ」）。
 * 押す要素の名前とみなせる。「「Admin」の行の鉛筆アイコン」のように別の言葉で終わるときは、表記は目印なので返さない
 */
export function trailingQuotedLabel(step: Step): string | undefined {
  if (!needsTarget(step) || (step.kind === 'select' && !step.target.trim())) return undefined;
  const q = [...step.target.matchAll(QUOTED)].at(-1);
  if (!q) return undefined;
  const after = step.target.slice(q.index + q[0].length).trim();
  return !after || KIND_WORD.test(after) ? q.slice(1).find((g) => g !== undefined) : undefined;
}

/** 手順の対象が、括弧で囲んだ表記1つ（と、要素の種類を言う言葉）だけなら、その表記 */
export function quotedLabel(step: Step): string | undefined {
  return quotedTarget(step)?.label;
}

/** 表記の一致で選んでよい要素か（操作の種類と、種類の言葉に合うもの。モデルに任せるときより厳しくする） */
function fitsLabelStep(step: Step, quoted: { kind?: string; valueOnly?: true }, c: Candidate): boolean {
  // 状態の確かめは、押せない（無効な）要素も対象にする
  if (c.blocked || (step.kind !== 'expectState' && c.states.includes('無効'))) return false;
  if (step.kind === 'fill' && !(step.slide ? ['slider'] : FILL_ROLES).includes(c.role)) return false;
  // 「「検索」をクリック」は、案内文が「検索」の入力欄より、その横の（名前のない）ボタンのことが多い。入力欄と決めずに、モデルに選ばせる
  if (step.kind === 'click' && !quoted.kind && (TYPING_ROLES.includes(c.role) || (c.role === 'combobox' && c.tag === 'input'))) return false;
  const asksState = step.kind === 'expectState' && (step.state === 'checked' || step.state === 'unchecked');
  // 押すと入る・切れるボタン（aria-pressed）も、チェックの対象。状態の確かめ（「…が選ばれている」）は、タブと選択肢も
  if ((step.kind === 'check' || asksState) && !CHECK_ROLES.includes(c.role) && !c.toggle && !(asksState && ['tab', 'option'].includes(c.role))) return false;
  if (step.kind === 'select') {
    if (quoted.valueOnly ? !VALUE_ROLES.includes(c.role) : c.tag !== 'select' && !['combobox', 'listbox'].includes(c.role)) return false;
  }
  const roles = quoted.kind ? KIND_ROLES[quoted.kind] : undefined;
  return !roles || roles.includes(c.role);
}

/**
 * 手順の「」の表記と名前がぴったり同じ要素が1つだけなら、それ（モデルは、表記が同じ要素より、意味が同じ別の要素を選ぶことがある）。
 * 全角半角・大文字小文字・空白の違いは同じとみなす。数えるのは、操作の種類と種類の言葉に合い、無効でなく、
 * 開いているダイアログの裏にもない要素だけ（入力なら入力欄、「「ログイン」リンク」ならリンク。選ぶ手順は、対象があれば選択欄、
 * 値だけなら、ラジオボタン・選択肢・タブか、その値を選択肢に持つ選択欄）。
 * 名前も行き先も同じリンクは1つとみなす
 */
export function exactLabelMatch(step: Step, candidates: Candidate[]): Candidate | undefined {
  const quoted = quotedTarget(step);
  const want = quoted ? normalizeShown(quoted.label) : '';
  if (!quoted || !want) return undefined;
  const hits = candidates.filter((c) => (normalizeShown(c.name) === want && fitsLabelStep(step, quoted, c)) || (quoted.valueOnly && offersOption(c, want)));
  return hits.length && hits.every((c) => c === hits[0] || sameDestination(c, hits[0])) ? hits[0] : undefined;
}

/**
 * 手順が「」の名前だけで要素を指しているとき、選んだ要素と名前の同じ、別の要素（「「検索」をクリック」で、メニューのリンクと、欄の横のボタン）。
 * どちらのつもりかは手順から分からないので、知らせるのに使う。行き先が同じリンクは、どちらを押しても同じなので数えない
 */
export function sameNamed(step: Step, chosen: Candidate, candidates: Candidate[]): Candidate[] {
  const quoted = quotedTarget(step);
  if (!quoted || quoted.valueOnly || normalizeShown(chosen.name) !== normalizeShown(quoted.label)) return [];
  return candidates.filter((c) => c.id !== chosen.id && normalizeShown(c.name) === normalizeShown(chosen.name) && fitsLabelStep(step, quoted, c) && !sameDestination(c, chosen));
}

/** 値（正規化したもの）を選択肢に持つ、操作できる選択欄か（「「英語」を選ぶ」で、同じ名前のタブと選択欄の選択肢の両方があれば、どちらか分からない） */
function offersOption(c: Candidate, want: string): boolean {
  if (c.blocked || c.states.includes('無効')) return false;
  if (c.tag !== 'select' && c.role !== 'combobox' && c.role !== 'listbox') return false;
  return Boolean(c.options?.some((o) => normalizeShown(o) === want));
}

/** 名前も行き先も同じリンクか（行き先が分からないものは同じとみなさない） */
export function sameDestination(a: Candidate, b: Candidate): boolean {
  return a.role === 'link' && b.role === 'link' && a.name === b.name && Boolean(a.href) && (a.dest ?? a.href) === (b.dest ?? b.href) && (a.frame ?? []).join(' ') === (b.frame ?? []).join(' ');
}

/** ダイアログを閉じるのに押せる要素（ダイアログの中のボタンとリンク）。「削除」などの消す操作と、消す操作の確かめを進める答えは、閉じるのに使わない */
export function dismissPool(snapshot: PageSnapshot): Candidate[] {
  return closable(snapshot.candidates.filter((c) => c.inModal && ['button', 'link', 'generic'].includes(c.role)), snapshot.modal?.text ?? '', snapshot.modal?.said);
}

/** ダイアログを閉じるためのボタンを選ばせる */
export async function chooseDismiss(decider: Decider, snapshot: PageSnapshot): Promise<Grounding | undefined> {
  const pool = dismissPool(snapshot);
  if (!pool.length) return undefined;
  const criteria: Record<string, string> = {};
  for (const c of pool.slice(0, 25)) criteria[c.id] = describe(c);
  // 選択肢は2つ以上必要
  if (pool.length === 1) criteria.none = '閉じるためのボタンはない';
  const res = await decider.decide({
    state: `${pageHeader(snapshot)}\nテストの邪魔になっているダイアログを閉じたい。何かを登録・購入・削除してはいけない。`,
    questions: {
      target: { type: 'choice', instructions: 'このダイアログを閉じる、またはスキップ・同意して先に進むために押すボタンはどれか。', criteria },
    },
  });
  const a = res.answers.target as ChoiceAnswer;
  return {
    candidate: pool.find((c) => c.id === a.choice),
    probability: a.probabilities[a.choice] ?? 0,
    margin: margin(a),
    ranked: ranked(a).slice(0, 3).map(([id, p]) => ({ id, p, desc: criteria[id] })),
    considered: Object.keys(criteria).length,
    total: snapshot.candidates.length,
    ms: res.ms,
    model: res.model,
    inputTokens: res.inputTokens,
    ...(res.notes ? { notes: res.notes } : {}),
    ...(res.unconfirmed ? { unconfirmed: true } : {}),
  };
}

export type Verdict = { assertion: string; p: number; ms: number; model: string; /** モデルからの注意 */ notes?: string[] };

/**
 * ヘッダーやナビゲーションにある項目の名前（「ログイン」「マイページ」「ログアウト」など）。
 * 本文（<main>）には出てこないが、ログインしているかどうかなどの判定の手がかりになる
 */
function menuLine(snapshot: PageSnapshot): string {
  const names: string[] = [];
  for (const c of snapshot.candidates) {
    if (c.region === 'メイン' || c.region === 'フッター' || c.region === 'ダイアログ' || !c.name || c.name.length > 24) continue;
    if (!names.includes(c.name)) names.push(c.name);
    if (names.length >= 15) break;
  }
  return names.length ? `\nメニュー: ${names.join(' / ')}` : '';
}

/** 画面のテキスト要約を、モデルのコンテキストに収まる長さで作る */
export function pageState(snapshot: PageSnapshot, maxChars: number): string {
  const head = pageHeader(snapshot);
  const alerts = (snapshot.alerts.length ? `\n通知: ${snapshot.alerts.join(' / ')}` : '') + menuLine(snapshot);
  const room = Math.max(200, maxChars - head.length - alerts.length);
  return `${head}${alerts}\n本文: ${snapshot.text.slice(0, room)}`;
}

function stateBudget(decider: Decider): number {
  const ctx = decider.contextTokens ?? modelInfo(decider.name.split('→')[0]).contextTokens;
  // 日本語はおおむね1文字1トークン強。質問文と書式のぶんを引いておく
  return Math.max(500, Math.min(3000, Math.floor(ctx * 0.55)));
}

/** 複数の検証文をまとめて1回でyes/no判定させる */
export async function judge(decider: Decider, snapshot: PageSnapshot, assertions: string[], opts: { screenshot?: string } = {}): Promise<Verdict[]> {
  const questions: DecisionRequest['questions'] = {};
  assertions.forEach((a, i) => {
    questions[`q${i}`] = { type: 'noul', instructions: `この画面について次の記述は正しいか: 「${a}」` };
  });
  const req: DecisionRequest = { state: pageState(snapshot, stateBudget(decider)), questions };
  if (opts.screenshot && decider.vision) req.images = [opts.screenshot];
  const res = await decider.decide(req);
  return assertions.map((a, i) => ({ assertion: a, p: (res.answers[`q${i}`] as NoulAnswer).noul, ms: res.ms, model: res.model, ...(res.notes ? { notes: res.notes } : {}) }));
}
