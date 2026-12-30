// 画面の説明の例を写した手順を、意思決定モデルを呼ばずに決める規則
//
// 手順が、画面の説明に添えた「例」（examples.ts）のどれかと同じ形（操作の種類と、対象の書き方が同じ）で、
// その例を作った要素が画面に1つだけなら、それに決める（2つ以上なら、モデルに任せる）。
// Claude が画面の説明の例を写した手順は、ほぼすべてこれに当たる（実際のアプリの動作確認で、要素を使う71手順のすべて）。
// 入力する値・選ぶ値は見ない（「招待コードに「…」と入力」の例に、「招待コードに「abc」と入力」が当たる）。
// 「「保存」をクリック」のように対象が「」の表記だけの手順は、ground.ts の表記の一致（exactLabelMatch）でも決まる。
// こちらは、「気づいたことに「…」と入力」のように、対象を「」で引かない例も受け持つ。

import { examplesOf } from './examples.ts';
import { exactLabelMatch, sameDestination } from './ground.ts';
import { normalizeShown, uniqueByDescription } from './prune.ts';
import type { Candidate, PageSnapshot } from './snapshot.ts';
import { parseStep } from './steps.ts';
import type { Step, TargetStep } from './steps.ts';

/** 画面の説明の例と同じ形の手順が指す要素 */
export type RuleMatch = { candidate: Candidate; how: 'example' };

/** 手順の「形」。操作の種類（ホバーはクリックと同じ要素）と、対象の書き方。値は入れない */
function shapeOf(step: Step): string | undefined {
  switch (step.kind) {
    case 'click':
    case 'hover':
      return `click|${normalizeShown(step.target)}`;
    case 'fill':
      return `fill|${normalizeShown(step.target)}`;
    case 'select':
      // 「「代金引換」を選ぶ」は対象がなく、選ぶものの名前が対象の代わり
      return step.target ? `select|${normalizeShown(step.target)}` : `pick|${normalizeShown(step.value)}`;
    case 'check':
      return `check|${normalizeShown(step.target)}`;
    default:
      return undefined;
  }
}

function shapeOfText(text: string): string | undefined {
  try {
    return shapeOf(parseStep(text));
  } catch {
    return undefined;
  }
}

/** 当たった要素が1つだけならそれを返す。名前も行き先も同じリンクだけなら、どれを押しても同じなので先頭を返す */
function only(hits: Candidate[]): Candidate | undefined {
  if (hits.length === 1) return hits[0];
  if (hits.length > 1 && hits.every((c) => sameDestination(c, hits[0]))) return hits[0];
  return undefined;
}

/** 手順の対象を、モデルを呼ばずに決められるなら決める。決められなければ undefined（モデルに任せる） */
export function ruleChoice(snap: PageSnapshot, step: TargetStep): RuleMatch | undefined {
  const all = snap.candidates;
  const shape = shapeOf(step);
  if (!all.length || !shape) return undefined;
  // 説明がまったく同じ要素（ホバーで出る同じリンクなど）は、モデルにも先頭しか見せていない。それにそろえる
  const kept = new Set(uniqueByDescription(all));
  const examples = examplesOf(all);
  const c = only(all.filter((c, k) => kept.has(c) && examples[k] !== undefined && shapeOfText(examples[k]!) === shape));
  // 無効な要素と、開いているダイアログの裏にある要素は、モデルに任せる（表記の一致と同じ）
  if (!c || c.blocked || c.states.includes('無効')) return undefined;
  return { candidate: c, how: 'example' };
}

/**
 * モデルで決めた要素を、次からはモデルを呼ばずに同じ要素に決まる書き方（画面の説明の例の形）にした手順。
 * 入力・選択の値と、チェックの向きは、手順のままにする。操作の種類が変わる書き方になるとき、書き換えても同じ要素に
 * 決まらないとき、もとの手順と同じ文になるときは undefined
 */
export function rewriteFor(snap: PageSnapshot, step: TargetStep, chosen: Candidate): string | undefined {
  const k = snap.candidates.findIndex((c) => c.id === chosen.id);
  const example = k < 0 ? undefined : examplesOf(snap.candidates)[k];
  if (!example) return undefined;
  let text = example;
  if (step.kind === 'fill' || step.kind === 'select') {
    if (/[「」]/.test(step.value)) return undefined;
    text = step.kind === 'fill' ? example.replace(/「…」(と入力|にする)$/, `「${step.value}」$1`) : example.replace(/「[^「」]*」を選択$/, `「${step.value}」を選択`);
  }
  if (step.kind === 'click' && step.how) {
    if (step.how === 'ctrl' || step.how === 'shift') text = `${step.how === 'ctrl' ? 'Ctrl' : 'Shift'}キーを押しながら${example}`;
    else text = example.replace(/をクリック$/, step.how === 'right' ? 'を右クリック' : step.how === 'long' ? `を${step.holdMs ? `${step.holdMs / 1000}秒` : ''}長押し` : 'をダブルクリック');
  }
  if (step.kind === 'check') text = example.replace(/(?:にチェックを入れる|のチェックを外す)$/, step.checked ? 'にチェックを入れる' : 'のチェックを外す');
  let again: Step;
  try {
    again = parseStep(text);
  } catch {
    // 要素の名前が、断る文の形（「〜しない」など）で、手順に読めない
    return undefined;
  }
  if (again.kind !== step.kind || !('target' in again)) return undefined;
  if (again.kind === 'click' && step.kind === 'click' && (again.how !== step.how || again.holdMs !== step.holdMs)) return undefined;
  if (again.kind === 'check' && step.kind === 'check' && again.checked !== step.checked) return undefined;
  if ((again.kind === 'fill' || again.kind === 'select') && (step.kind === 'fill' || step.kind === 'select') && again.value !== step.value) return undefined;
  const got = ruleChoice(snap, again)?.candidate ?? exactLabelMatch(again, snap.candidates);
  return got?.id === chosen.id && text !== step.text ? text : undefined;
}
