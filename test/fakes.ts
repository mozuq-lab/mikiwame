// 並べ方と計測のテストで使う、手で作る画面と、偽の意思決定モデル
// （*.test.ts ではないので、テストとしては実行されない）

import { createHash } from 'node:crypto';
import { DeciderError } from '../src/decider.ts';
import type { ChoiceQuestion, Decider, DecisionRequest } from '../src/decider.ts';
import type { Candidate, PageSnapshot } from '../src/snapshot.ts';

let n = 0;
/** 候補を1つ作る。id と order は、指定しなければ作った順に振る */
export const C = (p: Partial<Candidate> = {}): Candidate => ({
  id: `e${++n}`, role: 'button', name: '', tag: 'button', context: '', section: '', region: 'メイン', states: [],
  inModal: false, blocked: false, order: n, ...p,
});

/** 「商品 i を編集」のボタンを k 個並べた画面の候補（id は e1 から、画面の順） */
export const many = (k: number, p: (i: number) => Partial<Candidate> = () => ({})): Candidate[] =>
  Array.from({ length: k }, (_, i) => C({ id: `e${i + 1}`, order: i + 1, name: `商品${i}を編集`, context: `商品${i}`, ...p(i) }));

export const snap = (candidates: Candidate[], p: Partial<PageSnapshot> = {}): PageSnapshot => ({
  url: 'http://x.test/items', title: '商品の管理', headings: ['商品の管理'], alerts: [], candidates, text: '', fullText: '', ...p,
});

export type FakeOptions = {
  name?: string;
  contextTokens?: number;
  /** エラーの文を返すと、その問い合わせを DeciderError で断る */
  reject?: (req: DecisionRequest) => string | undefined;
  /** 選択肢ごとの確率（書かなかった選択肢は0）。なければ、先頭の選択肢を確率1で選ぶ */
  answer?: (req: DecisionRequest) => Record<string, number>;
};

/** 要素を選ぶ問い合わせの選択肢 */
export const criteriaOf = (req: DecisionRequest): Record<string, string> => (req.questions.target as ChoiceQuestion).criteria;

/** 選択肢の id の並び（「該当する要素がない」を除く） */
export const choiceIds = (req: DecisionRequest): string[] => Object.keys(criteriaOf(req)).filter((k) => k !== 'none');

/** 届いた問い合わせを sent に積み（断ったものも）、決めたとおりに答える偽の意思決定モデル */
export function fake(sent: DecisionRequest[], opts: FakeOptions = {}): Decider {
  const name = opts.name ?? 'fake';
  return {
    name,
    vision: false,
    contextTokens: opts.contextTokens,
    async decide(req) {
      sent.push(req);
      const why = opts.reject?.(req);
      if (why) throw new DeciderError(why);
      const keys = Object.keys(criteriaOf(req));
      const given = opts.answer?.(req) ?? { [keys[0]]: 1 };
      const probabilities = Object.fromEntries(keys.map((k) => [k, given[k] ?? 0]));
      const choice = keys.reduce((a, b) => (probabilities[b] > probabilities[a] ? b : a));
      return { answers: { target: { type: 'choice', choice, probabilities, confidence: probabilities[choice] } }, ms: 1, inputTokens: 100, model: name };
    },
  };
}

/** 問い合わせの指紋（1文字でも違えば変わる） */
export function fingerprint(req: DecisionRequest): string {
  return createHash('sha256').update(JSON.stringify(req)).digest('hex').slice(0, 16);
}
