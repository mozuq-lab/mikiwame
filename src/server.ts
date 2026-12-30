// 動作確認の前に、対象のアプリのサーバー（npm run dev など）を起動し、応答するまで待つ。終わったら止める。
// もう応答しているなら、起動せずにそれを使う（開発中に自分で起動しているサーバーを、止めたり二重に起動したりしない）

import { spawn } from 'node:child_process';

export type ServerOptions = {
  /** 起動するコマンド（シェルで実行する） */
  command: string;
  /** 応答を待つ URL（ふつうは対象のサイトの URL） */
  url: string;
  /** 応答するまで待つ時間 */
  timeoutMs: number;
  /** コマンドを実行する場所（既定: 今いる場所） */
  cwd?: string;
};

export type StartedServer = {
  /** もう応答していたので、起動しなかった */
  reused: boolean;
  /** 起動したサーバーを止める（使っただけのサーバーは止めない） */
  stop(): Promise<void>;
  /** この合図を受けても、すぐには終わらない（呼び出し側が受けて、後始末をしてから stop を呼ぶ） */
  leave(signals: NodeJS.Signals[]): void;
};

/** 出力のうち、失敗のときに見せる終わりの行数 */
const TAIL = 15;

const responds = async (url: string): Promise<boolean> => {
  try {
    // 応答の中身は問わない（404 や 500 でも、サーバーは動いている）
    await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
};

/** 強制終了までに、サーバーの後始末を待つ秒数 */
const GRACE = 3;

/**
 * プロセスグループが GRACE 秒たっても残っていたら、強制終了する。mikiwame はもう終わるところで、待てないので、
 * 小さな sh に任せる（グループが先になくなれば、そこで終わる）。
 * kill に -- は付けない: Ubuntu の sh（dash）は「kill -0 -- -番号」を受け付けず、もう終わったと読み違えて、残したまま終わる
 */
function killLater(group: number) {
  const script = 'i=0; while [ $i -lt $2 ]; do kill -0 "-$1" 2>/dev/null || exit 0; sleep 0.1; i=$((i+1)); done; kill -KILL "-$1" 2>/dev/null';
  spawn('/bin/sh', ['-c', script, 'sh', String(group), String(GRACE * 10)], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

export async function startServer(opts: ServerOptions): Promise<StartedServer> {
  if (await responds(opts.url)) return { reused: true, stop: async () => {}, leave: () => {} };

  // 自分のプロセスグループで起動する（npm run dev が起動した子のサーバーも、まとめて止めるため）
  const child = spawn(opts.command, { shell: true, detached: true, cwd: opts.cwd, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const lines: string[] = [];
  const keep = (b: Buffer) => {
    lines.push(...b.toString().split('\n').filter((l) => l.trim()));
    lines.splice(0, Math.max(0, lines.length - TAIL));
  };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  let exit: number | null | undefined;
  const exited = new Promise<void>((resolve) => child.once('exit', (code, signal) => ((exit = code ?? (signal ? -1 : null)), resolve())));
  // mikiwame が途中で終わっても、起動したサーバーを残さない。サーバーは自分のプロセスグループにいるので、
  // 端末の Ctrl+C（SIGINT）も、MCP のクライアントが送る SIGTERM も届かない。受け取ったら止めてから終わる
  // （ほかの後始末が先に process.exit を呼ぶこともあるので、どの終わり方でも通る exit で止める）
  const onExit = () => {
    if (kill('SIGTERM')) killLater(child.pid!);
  };
  const onSignal = (signal: NodeJS.Signals) => {
    process.exit(128 + (signal === 'SIGINT' ? 2 : signal === 'SIGHUP' ? 1 : 15));
  };
  const SIGNALS: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  process.once('exit', onExit);
  for (const s of SIGNALS) process.once(s, onSignal);
  const release = () => {
    process.off('exit', onExit);
    for (const s of SIGNALS) process.off(s, onSignal);
  };

  /** プロセスグループに合図を送る。1つも残っていなければ false。先頭のシェルが終わっても、サーバーは残っていることがあるので、シェルが終わったかでは決めない */
  function kill(signal: NodeJS.Signals | 0): boolean {
    if (child.pid === undefined) return false;
    try {
      return process.kill(-child.pid, signal);
    } catch {
      return false;
    }
  }
  /** グループのプロセスが1つもなくなるまで、ms まで待つ */
  const gone = async (ms: number): Promise<boolean> => {
    for (const end = Date.now() + ms; kill(0); await new Promise((r) => setTimeout(r, 50))) if (Date.now() >= end) return false;
    return true;
  };
  const stop = async () => {
    kill('SIGTERM');
    if (!(await gone(GRACE * 1000))) {
      kill('SIGKILL');
      await gone(1000);
    }
    // 止め終わるまでは、Ctrl+C を受けたら止めてから終わる
    release();
  };
  const output = () => (lines.length ? `\nサーバーの出力の終わり:\n${lines.map((l) => `  ${l}`).join('\n')}` : '');

  const deadline = Date.now() + opts.timeoutMs;
  while (Date.now() < deadline) {
    if (exit !== undefined) {
      // 裏で動かしたサーバー（「npm run dev &」など）が残っていることがある
      await stop();
      throw new Error(`サーバーが、応答する前に終わった（終了コード ${exit}）: ${opts.command}${output()}`);
    }
    if (await responds(opts.url)) return { reused: false, stop, leave: (signals) => signals.forEach((s) => process.off(s, onSignal)) };
    await Promise.race([exited, new Promise((r) => setTimeout(r, 250))]);
  }
  await stop();
  throw new Error(`サーバーが ${opts.timeoutMs / 1000} 秒待っても応答しない: ${opts.url}（コマンド: ${opts.command}）。待つ時間は --server-timeout で延ばせる${output()}`);
}
