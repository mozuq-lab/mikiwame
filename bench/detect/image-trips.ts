// 画像を頼み直す往復が、何回あって、何秒かかったかを、Claude Code の記録（log.jsonl）から数える。
//
//   node bench/detect/image-trips.ts reports/detect-image-together

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readEvents } from './metrics.ts';

type Block = { type: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown };
type Line = { type?: string; timestamp?: string; message?: { id?: string; content?: unknown } };

export type ImageTrips = {
  /** 操作（open_page・run_steps）の結果が返ってから、別の返事で頼んだ画像が届くまでの秒数 */
  trips: number[];
  /** 操作に image: true を付けて頼んだ数 */
  together: number;
  /** 操作と同じ返事の中で、続けて look を頼んだ数（往復は増えない） */
  batched: number;
  /** 届いた画像の枚数 */
  images: number;
};

export function imageTrips(events: Line[]): ImageTrips {
  const out: ImageTrips = { trips: [], together: 0, batched: 0, images: 0 };
  const time = (l: Line) => Date.parse(l.timestamp ?? '') / 1000;
  /** 直前の呼び出し */
  let last: { id: string; action: boolean; message?: string } | undefined;
  /** 結果が返った時刻 */
  const ended = new Map<string, number>();
  /** 画像の呼び出し → その前の操作 */
  const waiting = new Map<string, string>();
  for (const l of events) for (const c of (Array.isArray(l.message?.content) ? l.message.content : []) as Block[]) {
    if (c.type === 'tool_use') {
      const action = /__(?:open_page|run_steps)$/.test(c.name!);
      if (action && c.input?.image) out.together++;
      if (/__look$/.test(c.name!) && c.input?.image && last?.action) {
        if (last.message === l.message!.id) out.batched++;
        else waiting.set(c.id!, last.id);
      }
      last = { id: c.id!, action, message: l.message!.id };
    } else if (c.type === 'tool_result') {
      ended.set(c.tool_use_id!, time(l));
      if (Array.isArray(c.content)) out.images += c.content.filter((x: Block) => x.type === 'image').length;
      const before = waiting.get(c.tool_use_id!);
      if (before !== undefined && ended.has(before)) out.trips.push(time(l) - ended.get(before)!);
    }
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const sum = (ns: number[]) => ns.reduce((x, y) => x + y, 0);
  const groups = new Map<string, { trips: number[]; together: number; batched: number; images: number; wall: number; usd: number; turns: number; correct: boolean }[]>();
  for (const dir of process.argv.slice(2)) for (const name of readdirSync(dir).sort()) {
    const at = join(dir, name);
    if (!existsSync(join(at, 'meta.json'))) continue;
    const meta = JSON.parse(readFileSync(join(at, 'meta.json'), 'utf8'));
    if (meta.condition === 'playwright') continue;
    const events = readEvents(readFileSync(join(at, 'log.jsonl'), 'utf8'));
    const turns = (events as { type?: string; num_turns?: number }[]).findLast((e) => e.type === 'result')?.num_turns ?? 0;
    const correct = existsSync(join(at, 'metrics.json')) && JSON.parse(readFileSync(join(at, 'metrics.json'), 'utf8')).correct === true;
    const r = { ...imageTrips(events as Line[]), wall: meta.wallMs / 1000, usd: meta.costUsd ?? 0, turns, correct };
    const arm = meta.arm ?? '記録';
    groups.set(arm, [...(groups.get(arm) ?? []), r]);
    console.log(`${name.padEnd(24)} 頼み直し ${r.trips.length}回（${r.trips.map((t) => t.toFixed(1)).join('・') || '—'}秒）・一緒に ${r.together}・同じ返事で ${r.batched}・画像 ${r.images}枚・ターン ${turns}・${r.wall.toFixed(0)}秒・$${r.usd.toFixed(2)}${correct ? '' : '・結論は要確認'}`);
  }
  for (const [arm, rs] of groups) {
    const trips = rs.flatMap((r) => r.trips);
    const mean = (f: (r: (typeof rs)[number]) => number) => sum(rs.map(f)) / rs.length;
    console.log(`\n[${arm}] ${rs.length}回の平均: 頼み直し ${mean((r) => r.trips.length).toFixed(2)}回・${mean((r) => sum(r.trips)).toFixed(1)}秒（1往復 ${(sum(trips) / (trips.length || 1)).toFixed(2)}秒）・一緒に ${mean((r) => r.together).toFixed(2)}・画像 ${mean((r) => r.images).toFixed(1)}枚・ターン ${mean((r) => r.turns).toFixed(1)}・全体 ${mean((r) => r.wall).toFixed(1)}秒・$${mean((r) => r.usd).toFixed(3)}`);
  }
}
