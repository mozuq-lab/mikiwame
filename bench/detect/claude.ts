// 計測する Claude Code（claude -p）を起動し、記録（stream-json）を残し、上限で止める。
// 子は、自分のプロセスグループで動かす。止めるとき・終わったあとに、グループごと片づける（MCP サーバーなどを残さないため）

import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { mcpFailedOf, readEvents } from './metrics.ts';
import type { StreamEvent } from './metrics.ts';

export type Outcome = {
  /** 止めたときは null */
  exitCode: number | null;
  /** 答え（result の行）が出ないまま、上限を過ぎて止めた */
  timedOut: boolean;
  /**
   * 回数に入れない回。mcp: init の時点で MCP サーバーがつながっていない ／ start: init が出ないまま終わった ／
   * interrupted: 答えが出る前に、呼び出し側が止めた（Ctrl-C など）
   */
  aborted?: 'mcp' | 'start' | 'interrupted';
  /** 起動から、プロセスが終わるまで */
  wallMs: number;
  /** 起動から、答えが出るまで */
  resultAtMs?: number;
  startedAt: string;
  endedAt: string;
  init?: StreamEvent;
  /** 起動そのものの失敗（実行ファイルがない、など） */
  error?: string;
};

function killGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // もういない
  }
}

/**
 * dir に log.jsonl（標準出力）と stderr.txt を書く。標準入力は閉じる（開けたままだと、claude が入力を待つ）。
 * limitMs を過ぎたら止める。答えを出したあとも終わらなければ、graceMs で止める（打ち切りには数えない）。
 * 止めるときは、SIGTERM を送り、killAfterMs（既定5秒）たっても終わらなければ SIGKILL を送る。
 * onChild は、いま動いている子を止める関数（終わったら undefined）を知らせる。呼び出し側が、中断（Ctrl-C など）のときに呼ぶ。
 * 答えが出る前に呼ばれた回は、aborted が interrupted になる（ふつうに終わった回や、打ち切りと区別する）
 */
export function runClaude(o: {
  bin?: string;
  args: string[];
  cwd: string;
  dir: string;
  env: NodeJS.ProcessEnv;
  limitMs: number;
  graceMs?: number;
  killAfterMs?: number;
  stopOnMcpFailure: boolean;
  onChild?: (stop: (() => void) | undefined) => void;
}): Promise<Outcome> {
  return new Promise((resolve) => {
    const log = createWriteStream(join(o.dir, 'log.jsonl'));
    const errFile = createWriteStream(join(o.dir, 'stderr.txt'));
    const started = Date.now();
    let init: StreamEvent | undefined;
    let aborted: Outcome['aborted'];
    let timedOut = false;
    let resultAtMs: number | undefined;
    let error: string | undefined;
    let settled = false;
    let grace: NodeJS.Timeout | undefined;
    let force: NodeJS.Timeout | undefined;

    const child = spawn(o.bin ?? 'claude', o.args, { cwd: o.cwd, env: o.env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    const stop = () => {
      killGroup(child.pid, 'SIGTERM');
      force ??= setTimeout(() => killGroup(child.pid, 'SIGKILL'), o.killAfterMs ?? 5000);
    };
    o.onChild?.(() => {
      // 終わったあとに呼ばれても、何もしない（子の番号は、別のプロセスに使い回されることがある）
      if (settled) return;
      // 答えが出ていれば、その回は終わっている（あとは、プロセスが終わるのを待っているだけ）
      if (resultAtMs === undefined) aborted ??= 'interrupted';
      stop();
    });
    const limit = setTimeout(() => {
      timedOut = resultAtMs === undefined;
      stop();
    }, o.limitMs);

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      clearTimeout(grace);
      clearTimeout(force);
      // 残った子や孫（MCP サーバーなど）を片づける
      killGroup(child.pid, 'SIGKILL');
      o.onChild?.(undefined);
      const ended = Date.now();
      errFile.end();
      log.end(() => resolve({
        exitCode, timedOut, aborted: aborted ?? (init ? undefined : 'start'), wallMs: ended - started, resultAtMs,
        startedAt: new Date(started).toISOString(), endedAt: new Date(ended).toISOString(), init, error,
      }));
    };

    const decoder = new StringDecoder('utf8');
    let rest = '';
    child.stdout!.on('data', (d: Buffer) => {
      log.write(d);
      rest += decoder.write(d);
      const lines = rest.split('\n');
      rest = lines.pop() ?? '';
      for (const e of readEvents(lines.join('\n'))) {
        if (!init && e.type === 'system' && e.subtype === 'init') {
          init = e;
          if (o.stopOnMcpFailure && mcpFailedOf(e).length) {
            aborted = 'mcp';
            stop();
          }
        } else if (e.type === 'result' && resultAtMs === undefined) {
          resultAtMs = Date.now() - started;
          grace = setTimeout(stop, o.graceMs ?? 20_000);
        }
      }
    });
    child.stderr!.on('data', (d: Buffer) => errFile.write(d));
    child.once('error', (e) => {
      error = e.message;
      finish(null);
    });
    child.once('close', (code) => finish(code));
  });
}
