// 要素ごとの「シナリオに書くときの例」（「ログイン」をクリック、メールアドレスに「…」と入力、など）
//
// 画面の説明（outline、MCP の画面の説明）に添える例と、例どおりに書かれた手順をモデルなしで決める規則（rule.ts）の両方で使う。
// 両方が同じ作り方をするので、Claude が例をそのまま写した手順は、その例を作った要素に当たる。

import { sameDestination } from './ground.ts';
import type { Candidate } from './snapshot.ts';
import { parseStep } from './steps.ts';

const CLICKABLE = new Set(['button', 'link', 'generic', 'tab', 'menuitem', 'menuitemcheckbox', 'option', 'treeitem', 'cell', 'row', 'gridcell']);
export const TEXT_INPUT = new Set(['textbox', 'searchbox', 'spinbutton']);

/** 選択肢のうち、「選択してください」のような案内でない最初のもの */
function firstRealOption(options: string[] = []): string | undefined {
  return options.find((o) => o && !/選択|選んで|^-+$|^—|please|select|choose/i.test(o));
}

/** 同じ名前の要素を見分けるための語（周辺の文字のうち、名前でも金額でもない最初の語） */
function qualifier(c: Candidate): string | undefined {
  // 金額や数字だけの語、助詞から始まる語（「に同意する」のような文の切れ端）は見分けに使わない
  const words = (c.context || '').split(/\s+/).filter((w) => w.length >= 2 && w !== c.name && !/^[¥$€\d,.:/%()（）-]+$/.test(w) && !/^[にのをがはでとへもや]/.test(w));
  return words[0];
}

/**
 * 名前に「」を付けない書き方が、その名前の要素を操作する手順に読めるなら plain、読めなければ quoted。
 * 「お問い合わせ内容を入力。500文字まで」「Never expire」のような名前は、そのまま書くと、断る文や別の手順に読める
 */
function readable(plain: string, target: string, quoted: string): string {
  try {
    const step = parseStep(plain);
    if ((step.kind === 'fill' || step.kind === 'check' || step.kind === 'select') && step.target === target) return plain;
  } catch {
    // 読めない書き方なので、「」を付ける
  }
  return quoted;
}

function example(c: Candidate, same: number, regions: Set<string>, interchangeable = false): string | undefined {
  const name = c.name.trim();
  if (!name) return undefined;
  // 同じ名前の要素が複数あれば、周辺の語（商品名など）か、区画の名前（ヘッダー・フッターなど）を添えて見分ける。
  // 名前も行き先も同じリンクは、どれを押しても同じなので周辺の語は付けない（区画が違えば区画の名前だけ付ける）
  const region = regions.size > 1 ? c.region : undefined;
  const q = same > 1 ? (interchangeable ? region : (qualifier(c) ?? region)) : undefined;
  const of = q ? `${q}の` : '';
  const label = `${of}「${name}」`;
  const named = (rest: string) => readable(`${of}${name}${rest}`, `${of}${name}`, `${label}${rest}`);
  if (TEXT_INPUT.has(c.role)) return named('に「…」と入力');
  if (c.role === 'slider') return named('を「…」にする');
  if (c.role === 'combobox' || c.role === 'listbox') return c.tag === 'select' ? named(`で「${firstRealOption(c.options) ?? '…'}」を選択`) : `${label}をクリック`;
  if (c.role === 'checkbox' || c.role === 'switch') return c.states.some((s) => s === 'チェックあり' || s === 'オン') ? named('のチェックを外す') : named('にチェックを入れる');
  if (c.role === 'radio') return `${label}を選ぶ`;
  if (CLICKABLE.has(c.role)) return `${label}をクリック`;
  return undefined;
}

/**
 * 候補ごとの書き方の例（候補と同じ順。名前のない要素は undefined）。
 * shown は、例の文に使う候補（伏せたもの）。同じ名前の要素は、伏せる前の名前で数える（伏せて同じ名前になった要素を、同じ名前の要素として数えない）
 */
export function examplesOf(candidates: Candidate[], shown: Candidate[] = candidates): (string | undefined)[] {
  const count = new Map<string, number>();
  const regions = new Map<string, Set<string>>();
  const first = new Map<string, Candidate>();
  // 名前も行き先も同じリンクだけの組（どれを押しても同じなので、書き方の例で見分ける必要がない）
  const interchangeable = new Map<string, boolean>();
  for (const c of candidates) {
    const key = `${c.role}|${c.name}`;
    count.set(key, (count.get(key) ?? 0) + 1);
    regions.set(key, (regions.get(key) ?? new Set()).add(c.region));
    if (!first.has(key)) first.set(key, c);
    interchangeable.set(key, (interchangeable.get(key) ?? true) && sameDestination(c, first.get(key)!));
  }
  return candidates.map((c, k) => {
    const key = `${c.role}|${c.name}`;
    return example(shown[k], count.get(key) ?? 1, regions.get(key) ?? new Set(), interchangeable.get(key));
  });
}
