// 実行中に起きたページの異常（JavaScript のエラーと500番台の応答）をためて、短くまとめる
//
// 手順は通ったのに、裏でサーバーがエラーを返していた、画面のスクリプトが落ちていた、という不具合を見逃さないため。
// 拾うのは、捕まえられなかった JavaScript のエラーと、画面の表示に関わる通信（document・xhr・fetch）の500番台だけ。
// console.error、400番台、通信の失敗は、正常な画面でも普通に起きるので拾わない。
// 1つの手順に出すのは3行・各200字まで（同じ500が何十回も続く画面で、結果が埋もれないように）。

import { clipMarked } from './redact.ts';
import type { Hide } from './redact.ts';

/** 1つの手順に出す行の上限 */
const MAX_INCIDENT_LINES = 3;
/** 1行の長さの上限 */
const MAX_INCIDENT_CHARS = 200;
/** ためておく、文の違う異常の上限（問い合わせのたびに URL が変わる通信が続いても、際限なくためない） */
const MAX_DISTINCT = 50;

/** lines は表示する行（多くて3行）。count は起きた回数の合計 */
export type Incidents = { lines: string[]; count: number };

/** 行が多すぎるときは、先頭の2行と、全部の件数だけにする */
function cap(lines: string[], count: number): string[] {
  return lines.length > MAX_INCIDENT_LINES ? [...lines.slice(0, MAX_INCIDENT_LINES - 1), `ほかにもある（全部で ${count} 件）`] : lines;
}

export class IncidentLog {
  /** 文 → 起きた回数（最初に起きた順） */
  private seen = new Map<string, number>();
  /** 文の種類が上限を超えたあとに起きた回数 */
  private overflow = 0;
  private readonly hide: Hide;

  /** hide は、切り詰める前に、伏せる文字を印に替える処理 */
  constructor(hide: Hide = (s) => s) {
    this.hide = hide;
  }

  add(text: string): void {
    const t = clipMarked(this.hide(text.replace(/\s*\n\s*/g, ' ').trim()), MAX_INCIDENT_CHARS);
    const n = this.seen.get(t);
    if (n === undefined && this.seen.size >= MAX_DISTINCT) this.overflow++;
    else this.seen.set(t, (n ?? 0) + 1);
  }

  /** たまっている異常を取り出す。取り出したものは、次からは返さない。何もなければ undefined */
  take(): Incidents | undefined {
    if (!this.seen.size) return undefined;
    const entries = [...this.seen];
    const count = entries.reduce((n, [, c]) => n + c, 0) + this.overflow;
    this.seen = new Map();
    this.overflow = 0;
    const lines = entries.map(([t, c]) => {
      const times = c > 1 ? `（${c}回）` : '';
      return clipMarked(t, MAX_INCIDENT_CHARS - times.length) + times;
    });
    return { lines: cap(lines, count), count };
  }
}

/** 2つの記録を1つにする（手順のあとに遅れて起きたものを、最後の手順に足すときなど） */
export function mergeIncidents(a: Incidents | undefined, b: Incidents | undefined): Incidents | undefined {
  if (!a || !b) return a ?? b;
  const count = a.count + b.count;
  // 同じ異常は1行にまとめ、行の終わりの回数を足す
  const times = new Map<string, number>();
  for (const line of [...a.lines, ...b.lines]) {
    const m = line.match(/^(.*)（(\d+)回）$/s);
    const text = m ? m[1] : line;
    times.set(text, (times.get(text) ?? 0) + (m ? Number(m[2]) : 1));
  }
  return { lines: cap([...times].map(([t, n]) => (n > 1 ? `${t}（${n}回）` : t)), count), count };
}

export function jsErrorText(message: string): string {
  return `JavaScript のエラー: ${message.split(/\r\n|[\n\r\u2028\u2029]/)[0].trim()}`;
}

/** 同じサイトへの通信はパスだけ、別のサイトへの通信は URL で書く（:// がないとホストだと分からず、伏せる値がホストに入っていても残る） */
export function httpErrorText(status: number, method: string, url: string, pageUrl: string): string {
  let where = url;
  try {
    const u = new URL(url);
    // ページの URL が読めないときや about:blank のときは、同じサイトとは言えないので、URL で書く
    let sameSite = false;
    try {
      sameSite = new URL(pageUrl).origin === u.origin;
    } catch {
      sameSite = false;
    }
    where = (sameSite ? '' : `${u.protocol}//${u.host}`) + u.pathname + u.search;
  } catch {
    // URL として読めなければ、そのまま書く
  }
  return `HTTP ${status}: ${method} ${where}`;
}
