// 画面の要素の一覧（mikiwame outline）
//
// シナリオを書く人（Claude を含む）が、画面の表記どおりに手順を書けるようにするためのもの。
// 画面の表記どおりに書いた手順は、言い換えた手順より誤りがずっと少ない
// （要素選択の計測で、表記どおりの302問は誤採用1、言い換えた223問は誤採用8。候補12）。
// 要素ごとに、シナリオに書くときの例（「「ログイン」をクリック」など）を添える。

import { TEXT_INPUT, examplesOf } from './examples.ts';
import { oneLine, pathOf } from './format.ts';
import { describe, roleJa, shownCandidate } from './prune.ts';
import { clipMarked as clip, cutMarked, hideCut, mapStrings } from './redact.ts';
import type { Hide } from './redact.ts';
import type { PageSnapshot } from './snapshot.ts';

export type OutlineItem = {
  role: string;
  /** ロールの日本語名（ボタン、リンク、入力欄など） */
  kind: string;
  name: string;
  region: string;
  section?: string;
  context?: string;
  states?: string[];
  value?: string;
  /** スライダーの範囲 */
  range?: string;
  options?: string[];
  href?: string;
  hints?: string[];
  /** ドラッグで動かせる */
  drag?: true;
  /** 同じロールと名前の要素が画面にいくつあるか（2以上のときだけ） */
  sameName?: number;
  /** シナリオに書くときの例。名前がない要素では付けない */
  example?: string;
  /** モデルに渡す説明と同じ1行 */
  line: string;
};

export type Outline = {
  url: string;
  title: string;
  headings: string[];
  alerts: string[];
  modal?: { title: string };
  /** 本文の冒頭 */
  text: string;
  items: OutlineItem[];
};

/** hide は、Claude に返す文で伏せる処理。切り詰めたあとの文では、値の切れ残りを見分けられないので、項目ごとに、切り詰める前に当てる */
export function buildOutline(snap: PageSnapshot, maxText = 400, hide: Hide = (s) => s): Outline {
  // 画面が読み取りの処理を書き換えると、名前や題に改行が入る。1行で出す項目は1行にして、画面の文が返事の行の頭に来ないようにする
  const show = (s: string) => hide(oneLine(String(s)));
  const count = new Map<string, number>();
  for (const c of snap.candidates) count.set(`${c.role}|${c.name}`, (count.get(`${c.role}|${c.name}`) ?? 0) + 1);
  const shown = snap.candidates.map((c) => shownCandidate(c, show));
  const examples = examplesOf(snap.candidates, shown);
  const items = snap.candidates.map((raw, k): OutlineItem => {
    const same = count.get(`${raw.role}|${raw.name}`) ?? 1;
    const c = shown[k];
    const it: OutlineItem = { role: c.role, kind: roleJa(c.role), name: c.name, region: c.region, line: describe(c, 160) };
    if (c.section) it.section = c.section;
    if (c.context && c.context !== c.name) it.context = c.context;
    if (c.states.length) it.states = c.states;
    if (c.value) it.value = c.value;
    if (c.range) it.range = c.range;
    if (c.options?.length) it.options = c.options;
    if (c.href) it.href = c.href;
    if (c.hints?.length) it.hints = c.hints;
    if (c.drag) it.drag = true;
    if (same > 1) it.sameName = same;
    if (examples[k]) it.example = show(examples[k]);
    return it;
  });
  return {
    url: show(snap.url),
    title: show(snap.title),
    headings: mapStrings(snap.headings, show),
    alerts: mapStrings(snap.alerts, show),
    modal: snap.modal ? { title: hideCut(snap.modal.title, snap.modal.uncut, show) } : undefined,
    text: cutMarked(hideCut(String(snap.text), snap.uncutText, hide), maxText),
    items,
  };
}

/** 1要素1行の一覧（失敗した画面の記録用） */
export function outlineLines(o: Outline, max = 150): string[] {
  return o.items.slice(0, max).map((i) => (i.example ? `${i.line}　例: ${i.example}` : i.line));
}

/** 本文の冒頭（1行）。入力欄の値は要素の行に出すので、検証のために本文の前へ並べた ［入力値］ の行は省く */
const bodyOf = (o: Outline) => o.text.replace(/^［入力値］.*(\n|$)/m, '').replace(/\s+/g, ' ').trim();

const REGION_ORDER = ['ダイアログ', 'ヘッダー', 'メイン', 'フッター'];

/** 人と Claude が読むための一覧。区画ごとにまとめ、書き方の例を添える */
export function formatOutline(o: Outline): string {
  const head = [`画面: ${o.title}（${o.url}）`];
  if (o.headings.length) head.push(`見出し: ${o.headings.slice(0, 6).join(' / ')}`);
  if (o.modal) head.push(`ダイアログ: 「${o.modal.title}」が開いている（手順に書いていなければ、操作の邪魔になったときに自動で閉じる）`);
  if (o.alerts.length) head.push(`通知: ${o.alerts.join(' / ')}`);
  const text = bodyOf(o);
  if (text) head.push(`本文の冒頭: ${cutMarked(text, 200)}`);
  const groups = new Map<string, OutlineItem[]>();
  for (const i of o.items) {
    const key = i.region === 'メイン' && i.section ? `メイン ／ ${i.section}` : i.region;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  const rank = (k: string) => {
    const r = REGION_ORDER.indexOf(k.split(' ／ ')[0]);
    return r < 0 ? REGION_ORDER.length : r;
  };
  const body = [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0])).map(([k, items]) => {
    const lines = items.map((i) => `  ${i.line}${i.drag ? '（ドラッグできる）' : ''}${i.sameName ? `（同じ名前が${i.sameName}個）` : ''}${i.example ? `\n      例: ${i.example}` : ''}`);
    return `■ ${k}\n${lines.join('\n')}`;
  });
  return [...head, '', ...body].join('\n');
}

// ── Claude に渡す短い画面の説明 ──────────────────────────────
//
// 要素ごとに「書き方の例」だけを1行で出す。ヘッダーとフッターは名前だけを1行に並べ、
// 前の画面と同じなら「前の画面と同じ」の1行で済ませる（ほとんどの画面で同じなので、毎回読ませない）。

const CHROME = ['ヘッダー', 'フッター'];

/** ヘッダー・フッターの要素は名前だけ */
function chromeName(i: OutlineItem): string {
  if (!i.name) return `（名前なし${i.kind}）`;
  if (TEXT_INPUT.has(i.role)) return `${i.name}（入力欄）`;
  if (i.role === 'combobox' || i.role === 'listbox') return `${i.name}（選択）`;
  return `「${i.name}」`;
}

/** メインの要素は書き方の例と、入力済みの値・選択肢・無効などの状態 */
function briefLine(i: OutlineItem): string {
  const extra: string[] = [];
  if (i.range) extra.push(`スライダー ${i.range}`);
  if (i.value) extra.push(`${i.range ? 'いまの値' : '入力済み'}: ${clip(i.value, 30)}`);
  if (i.options?.length) extra.push(`選択肢: ${i.options.slice(0, 6).map((o) => clip(o, 16)).join(' / ')}${i.options.length > 6 ? ` …全${i.options.length}` : ''}`);
  if (i.states?.includes('無効')) extra.push('無効');
  if (i.drag) extra.push('ドラッグできる');
  const head = i.example ?? `${i.kind}（名前なし）${i.hints?.length ? ` ［${i.hints.slice(0, 2).join(' ')}］` : ''}${i.context ? ` 周辺: ${clip(i.context, 30)}` : ''}`;
  return `- ${head}${extra.length ? `（${extra.join('、')}）` : ''}`;
}

/** 同じ区画で同じ種類の要素がこれより多く続く一覧（学校名の一覧など）は、先頭の KEEP_OF_RUN 件と件数にまとめる */
const LONG_RUN = 30;
const KEEP_OF_RUN = 10;

export function formatBrief(o: Outline, prevChrome?: string): { text: string; chrome: string } {
  const lines = [`画面: ${o.title}（${pathOf(o.url)}）`];
  if (o.alerts.length) lines.push(`通知: ${o.alerts.map((a) => clip(a.replace(/\s+/g, ' '), 120)).join(' / ')}`);
  if (o.modal) lines.push(`ダイアログ: 「${o.modal.title}」が開いている（手順に書かなくても、操作の邪魔になれば自動で閉じる）`);
  const text = bodyOf(o);
  if (text) lines.push(`本文: ${clip(text, 140)}`);

  const chromeLines = CHROME.map((r) => {
    const xs = o.items.filter((i) => i.region === r);
    return xs.length ? `${r}: ${xs.map(chromeName).join(' ')}` : '';
  });
  const chrome = chromeLines.filter(Boolean).join('\n');
  const same = Boolean(chrome) && chrome === prevChrome;
  if (same) lines.push('ヘッダー・フッター: 前の画面と同じ');
  else if (chromeLines[0]) lines.push(chromeLines[0]);

  const main = o.items.filter((i) => !CHROME.includes(i.region));
  const groupOf = (i: OutlineItem) => (i.region === 'メイン' ? (i.section ?? '') : i.region);
  let group = '';
  for (let k = 0; k < main.length; ) {
    const i = main[k];
    const g = groupOf(i);
    if (g !== group) {
      if (g) lines.push(`［${g}］`);
      group = g;
    }
    // 入力欄と選択欄は、いくつ続いても全部出す（どれに何を入れるかを Claude が決めるため）
    let end = k + 1;
    if (!TEXT_INPUT.has(i.role) && i.role !== 'combobox' && i.role !== 'listbox') {
      while (end < main.length && main[end].role === i.role && groupOf(main[end]) === g) end++;
    }
    if (end - k > LONG_RUN) {
      for (const x of main.slice(k, k + KEEP_OF_RUN)) lines.push(briefLine(x));
      lines.push(`- …ほか${end - k - KEEP_OF_RUN}件の${i.kind}（ここでは省略。名前で指定できる）`);
      k = end;
    } else {
      lines.push(briefLine(i));
      k++;
    }
  }
  if (!same && chromeLines[1]) lines.push(chromeLines[1]);
  return { text: lines.join('\n'), chrome };
}
