// 使った量の記録。run と mcp が終わるたびに、数だけを1行ずつ残す（URL・シナリオの名前・手順の文・画面の文字は残さない）。
// 自分のアプリでどれだけモデルを呼ばずに済んでいるか、Claude にどれだけの文字を返しているかを、あとから mikiwame usage で見る。
// 記録は手元のファイルだけで、どこにも送らない。MIKIWAME_USAGE=off で残さない

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export type UsageEntry =
  | {
      at: string; kind: 'run';
      scenarios: number; passed: number; failed: number; steps: number;
      modelCalls: number; cacheHits: number; labelHits: number; targetedSteps: number; durationMs: number;
    }
  | {
      at: string; kind: 'mcp';
      /** 道具ごとの呼び出しの回数 */
      toolCalls: Record<string, number>;
      /** Claude に返した文字数（道具の結果の合計） */
      charsOut: number;
      steps: number; modelCalls: number; durationMs: number;
    };

export const usageFile = (): string => process.env.MIKIWAME_USAGE_FILE ?? join(homedir(), '.mikiwame', 'usage.jsonl');

/** 1行足す。書けなくても、本来の仕事は止めない */
export function recordUsage(entry: UsageEntry): void {
  if (process.env.MIKIWAME_USAGE === 'off') return;
  // テスト（node --test とそこから起動した CLI）の中では、残す場所を指定したときだけ残す（手元の記録を汚さない）
  if (process.env.NODE_TEST_CONTEXT && !process.env.MIKIWAME_USAGE_FILE) return;
  try {
    const file = usageFile();
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify(entry)}\n`);
  } catch {
    // 記録できないだけ
  }
}

export function readUsage(file = usageFile()): UsageEntry[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => {
    try {
      return [JSON.parse(l) as UsageEntry];
    } catch {
      return [];
    }
  });
}

const n = (x: number) => x.toLocaleString('en-US');

export function summarizeUsage(entries: UsageEntry[], days: number, now = Date.now()): string {
  const since = now - days * 86_400_000;
  const recent = entries.filter((e) => Date.parse(e.at) >= since);
  const head = `直近${days}日の mikiwame の使用（${usageFile()}。記録をやめるには、環境変数 MIKIWAME_USAGE=off）`;
  if (!recent.length) return `${head}\nまだ記録がない`;
  const lines = [head];
  const runs = recent.filter((e): e is Extract<UsageEntry, { kind: 'run' }> => e.kind === 'run');
  if (runs.length) {
    const sum = (k: 'scenarios' | 'passed' | 'steps' | 'modelCalls' | 'cacheHits' | 'labelHits' | 'targetedSteps' | 'durationMs') => runs.reduce((a, e) => a + e[k], 0);
    const steps = sum('steps');
    lines.push(`run: ${runs.length}回・シナリオ ${n(sum('scenarios'))}件（成功 ${n(sum('passed'))}）・手順 ${n(steps)}件・モデル呼び出し ${n(sum('modelCalls'))}回（手順100件あたり ${steps ? ((sum('modelCalls') / steps) * 100).toFixed(1) : '0'}回）・合計 ${(sum('durationMs') / 1000).toFixed(0)}秒`);
    lines.push(`  要素の特定 ${n(sum('targetedSteps'))}件: キャッシュ ${n(sum('cacheHits'))}・表記一致 ${n(sum('labelHits'))}・モデル ${n(Math.max(0, sum('targetedSteps') - sum('cacheHits') - sum('labelHits')))}`);
  }
  const mcps = recent.filter((e): e is Extract<UsageEntry, { kind: 'mcp' }> => e.kind === 'mcp');
  if (mcps.length) {
    const calls: Record<string, number> = {};
    for (const e of mcps) for (const [k, v] of Object.entries(e.toolCalls)) calls[k] = (calls[k] ?? 0) + v;
    const total = Object.values(calls).reduce((a, b) => a + b, 0);
    const chars = mcps.reduce((a, e) => a + e.charsOut, 0);
    const byTool = Object.entries(calls).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join('・');
    lines.push(`mcp: ${mcps.length}回・道具の呼び出し ${n(total)}回（${byTool}）・Claude に返した文字 ${n(chars)}字（呼び出し1回あたり ${n(Math.round(chars / Math.max(1, total)))}字）・手順 ${n(mcps.reduce((a, e) => a + e.steps, 0))}件・モデル呼び出し ${n(mcps.reduce((a, e) => a + e.modelCalls, 0))}回`);
  }
  return lines.join('\n');
}
