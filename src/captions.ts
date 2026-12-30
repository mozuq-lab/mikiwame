// 見せるモードの字幕に出す言葉（要素をどう選んだか、何をするか）

import { clip, pct } from './format.ts';
import { quotedLabel } from './ground.ts';
import type { StepRecord } from './record.ts';
import type { Tone } from './show.ts';
import type { Step } from './steps.ts';

const HOW_JA = { double: 'ダブルクリック', right: '右クリック', ctrl: 'Ctrl+クリック', shift: 'Shift+クリック', long: '長押し' };

/** 見せるモードの枠に添える、操作の短い言い方 */
export function verb(step: Step): string {
  switch (step.kind) {
    case 'click':
      return step.how ? HOW_JA[step.how] : 'クリック';
    case 'fill':
      return `入力「${clip(step.value, 20)}」`;
    case 'select':
      return `選択「${clip(step.value, 20)}」`;
    case 'check':
      return step.checked ? 'チェックを入れる' : 'チェックを外す';
    case 'hover':
      return 'マウスを載せる';
    case 'drag':
      return 'ドラッグ';
    default:
      return 'クリック';
  }
}

/** 見せるモードで、モデルがどう選んだかを1行で言う */
function modelDetail(rec: StepRecord): string {
  const [first, second] = (rec.model ?? '').split('→');
  const pool = rec.total && rec.considered && rec.total > rec.considered ? `${rec.total} 個の要素を ${rec.considered} 個に絞り、` : `${rec.considered ?? 0} 個の要素から、`;
  const who = second ? `${first} が迷ったので ${second} に聞き直して` : `${first} が`;
  const chosen = (rec.chosen ?? '').split(' ／ ').slice(0, 2).join(' ／ ');
  const waited = rec.waited ? `（描画を${rec.waited}回待った）` : '';
  const healed = rec.healed ? '。保存済みのロケータが外れたので選び直した' : '';
  return `${pool}${who}${clip(chosen, 60)} を選んだ。確率 ${pct(rec.probability)}${waited}${healed}`;
}

/** 見せるモードで、要素をどう選んだかを出す言葉（色・見出し・説明・枠の上の言葉） */
export function choiceCaption(rec: StepRecord): { tone: Tone; label: string; detail: string; badge: string } {
  if (rec.via === 'label') {
    const healed = rec.healed ? '。保存済みのロケータが外れたので選び直した' : '';
    const label = quotedLabel(rec.step);
    const why = label !== undefined ? `手順の「${label}」と名前が同じ要素は1つだけ` : '手順が画面の説明の例と同じで、その例の要素は1つだけ';
    return { tone: 'label', label: '表記が一致', detail: `${why}。モデルは呼ばない${healed}`, badge: verb(rec.step) };
  }
  return { tone: rec.healed ? 'heal' : 'model', label: rec.healed ? '自己修復' : 'モデル', detail: modelDetail(rec), badge: `${verb(rec.step)}　${pct(rec.probability)}` };
}
