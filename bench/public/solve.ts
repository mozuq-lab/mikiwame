// 記録した画面の1問を解かせて、記録にする

import { createHash } from 'node:crypto';
import { margin } from '../../src/decider.ts';
import type { ChoiceAnswer, ChoiceQuestion, Decider, DecisionRequest } from '../../src/decider.ts';
import { ground } from '../../src/ground.ts';
import type { GroundOptions } from '../../src/ground.ts';
import type { PageSnapshot } from '../../src/snapshot.ts';
import type { Step } from '../../src/steps.ts';
import type { Row } from './tally.ts';

/** 問い合わせの指紋（1文字でも違えば変わる）。2つの計測が同じ問い合わせを送ったかどうかを、あとで確かめるのに使う */
export function requestFingerprint(req: DecisionRequest): string {
  return createHash('sha256').update(JSON.stringify(req)).digest('hex').slice(0, 16);
}

/** 1問ぶんの記録のうち、解かせて分かる部分 */
export type Solved = Omit<Row, 'id' | 'set' | 'site' | 'page' | 'variant' | 'nth' | 'layout' | 'err'>;

/**
 * 1問を解かせる。ground() が実際に送った問い合わせと、返ってきた答えそのものを横から見て、記録に足す
 * （ground() の戻り値には、送った問い合わせも、まとめる前の差も入っていないので）。
 * 計測IDを付けるときは、付ける包み（withMeasureId）を済ませた decider を渡す。指紋は、ID を付ける前の問い合わせで取る
 */
export async function solve(decider: Decider, snapshot: PageSnapshot, step: Step, expect: string[], opts: GroundOptions): Promise<Solved> {
  let last: { req: DecisionRequest; answer: ChoiceAnswer } | undefined;
  const watched: Decider = {
    name: decider.name,
    get vision() {
      return decider.vision;
    },
    get contextTokens() {
      return decider.contextTokens;
    },
    async decide(req) {
      const res = await decider.decide(req);
      last = { req, answer: res.answers.target as ChoiceAnswer };
      return res;
    },
  };
  const g = await ground(watched, snapshot, step, opts);
  const sent = last as { req: DecisionRequest; answer: ChoiceAnswer } | undefined;
  return {
    ok: Boolean(g.candidate && expect.includes(g.candidate.id)),
    inPool: sent ? Object.keys((sent.req.questions.target as ChoiceQuestion).criteria).some((id) => expect.includes(id)) : Boolean(g.exact),
    p: g.probability,
    margin: g.margin,
    rawMargin: sent ? margin(sent.answer) : g.exact ? 1 : 0,
    ms: g.ms,
    embedMs: g.embedMs,
    inputTokens: g.inputTokens,
    escalated: g.model.includes('→'),
    chosen: g.candidate ? `${g.candidate.role}「${g.candidate.name.slice(0, 30)}」` : 'none',
    chosenId: g.candidate?.id,
    req: sent ? requestFingerprint(sent.req) : '',
    considered: g.considered,
    total: g.total,
    ...(g.exact ? { exact: true as const } : {}),
  };
}
