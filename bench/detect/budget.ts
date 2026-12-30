// 計測の費用の記録（<out>/budget.json）。練習・計測・測り直しを、全部足していく

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Spent } from './setup.ts';

export type BudgetEntry = Spent & { at: string; set: string; dir: string };

export const totalOf = (entries: Spent[]): number => entries.reduce((n, s) => n + s.costUsd, 0);

/** 記録を読む。なければ空。あるのに読めないときは、使った額が分からず、上限の見張りが 0 から数え直してしまうので、エラーにする */
export function readBudget(file: string): BudgetEntry[] {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  try {
    const { sessions } = JSON.parse(text) as { sessions: BudgetEntry[] };
    if (Array.isArray(sessions) && sessions.every((s) => Number.isFinite(s?.costUsd))) return sessions;
  } catch {
    // JSON でない（下で、読めない扱いにする）
  }
  throw new Error(`費用の記録（${file}）が読めないので、止めます。使った額が分からないまま続けると、上限を超えても気づけません。中身を直してから、流し直してください`);
}

export function addBudget(file: string, entry: BudgetEntry, limitUsd: number): void {
  const sessions = [...readBudget(file), entry];
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ limitUsd, totalUsd: Math.round(totalOf(sessions) * 10000) / 10000, sessions }, null, 2) + '\n');
}
