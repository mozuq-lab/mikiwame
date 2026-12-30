// 計測のロック。Ollama に問い合わせて精度や時間を測る作業は、1度に1つ。
// 始めるときに ~/.mikiwame/measure.lock を作り、終わったら消す。ほかの作業フォルダの計測スクリプトとも、同じファイルと同じ形を使う。
// ほかのファイルに依らない（node の標準の部品だけを使う）ので、このファイルごと写して使える。
//
// 守っていること（同じ決まりで動くプロセスどうしで）
// - ロックは、中身を書き終えたファイルを、決めた名前に link して作る。その名前がすでにあれば失敗するので、同時に始めた
//   いくつかのプロセスのうち、作れるのは1つだけ。空のファイルや書きかけが、ほかのプロセスから見えることもない
// - ロックを消してよいのは、持ち主（release）と、「置き換えの番」（<ロック>.break）を取って、読み直しても持ち主が死んでいると
//   確かめた者だけ。古いロックを見てから消すまでの間に、ほかのプロセスが置いた新しいロックを、消してしまうことがない
// - ロックの形でないファイル（空、JSON でない、pid がない）は、置き換えも、消しもしない。置き換えの番のファイルも、自動では消さない
//
// 守れないこと
// - 持ち主のプロセス番号を、あとから別のプロセスが使っていると、古いロックでも「動いている」とみなす（確かめて、手で消す）
// - 一時ファイル（<ロック>.<プロセス番号>.<乱数>.tmp）や、置き換えの番のファイルを置いてから消すまでの、ごく短い間に強制終了されると、
//   そのファイルが残る。一時ファイルは害がない。置き換えの番のファイルが残ると、古いロックを置き換えられず、場所を書いたエラーになる
// - ハードリンクを作れない置き場所では使えない（エラーになる）
// - この決まりを守らないプロセス（ロックのファイルを、じかに書いたり消したりするもの）とは、取り合いを防げない

import { randomBytes } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** ロックの置き場所。MIKIWAME_MEASURE_LOCK は、テストと、Ollama を使わない試し流しのときだけ使う */
export const MEASURE_LOCK = process.env.MIKIWAME_MEASURE_LOCK ?? join(homedir(), '.mikiwame', 'measure.lock');

export type MeasureLock = { pid: number; what: string; startedAt: string };

/** ロックを取ろうとして、何も変えずにあきらめたとき（置き場所にロックでないものがある、置き換えの番が空かない、やり直しの上限に達した）のエラー */
export class MeasureLockError extends Error {
  override name = 'MeasureLockError';
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM は、プロセスはあるが、ほかの利用者のもので信号を送れないとき
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

type Found = { kind: 'missing' } | { kind: 'lock'; lock: MeasureLock } | { kind: 'other' };

/** ロックの置き場所を読む。ない／ロック／ロックの形でないもの（空、JSON でない、pid がない）のどれか。読めないもの（フォルダなど）はエラー */
function look(file: string): Found {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' };
    throw new MeasureLockError(`${file} を読めません（${e instanceof Error ? e.message : String(e)}）。計測のロックの置き場所が合っているかを確かめてください`);
  }
  try {
    const d = JSON.parse(text) as Partial<MeasureLock> | null;
    if (typeof d?.pid === 'number' && Number.isInteger(d.pid) && d.pid > 0) return { kind: 'lock', lock: { pid: d.pid, what: String(d.what ?? ''), startedAt: String(d.startedAt ?? '') } };
  } catch {
    // JSON でない
  }
  return { kind: 'other' };
}

/**
 * 中身を書き終えたファイルを、決めた名前で置く。その名前がすでにあれば、何も変えずに false。
 * 同じフォルダの一時ファイルに書いてから link するので、置けたときには、中身が全部入っている。一時ファイルは必ず消す
 */
function putNew(file: string, body: string): boolean {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, body, { flag: 'wx' });
  try {
    linkSync(tmp, file);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    return false;
  } finally {
    rmSync(tmp, { force: true });
  }
}

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** ほかのプロセスが古いロックを置き換え終わるのを待つ間隔と、やり直しを続ける上限 */
const WAIT_MS = 20;
const LIMIT_MS = 1000;

/**
 * 上限までやり直しても取れなかったときの文面。last は、最後に置き場所を読んだときの様子（ない／古いロック）。
 * 置き換えの番のファイルが残っていれば、その場所と、消し方を書く
 */
function gaveUp(file: string, breaker: string, last: 'missing' | 'lock'): string {
  const tried = `${file} を、${LIMIT_MS / 1000}秒のあいだ、くり返し取りにいきましたが、取れませんでした`;
  // その名前は「すでにある」ので置けないのに、読もうとすると「ない」。古いロックがあるわけではない
  if (last === 'missing') return `${tried}（置こうとすると「すでにある」、読もうとすると「ない」が続きました）。置き場所に、行き先のないリンクなどが置かれていないかを確かめ、ほかの計測が動いていないことも確かめてから、流し直してください`;
  const left = look(breaker);
  if (left.kind === 'missing') return `${tried}（古いロックの置き換えが、終わりませんでした）。ほかの計測が動いていないことを確かめてから、流し直してください`;
  const who = left.kind === 'lock' ? `（置いたのは pid ${left.lock.pid}。そのプロセスは、${alive(left.lock.pid) ? 'まだ動いています' : 'もう動いていません'}）` : '';
  return `古いロックを置き換える番のファイル（${breaker}）が、残り続けています${who}。ほかの計測が動いていないことを確かめ、このファイルを消してから、流し直してください`;
}

/**
 * 計測のロックを取る。取れたら release を返す。生きているプロセスのロックがあれば、その中身を held に入れて返す（ファイルは変えない）。
 * 持ち主のプロセスが死んでいる古いロックは、置き換える。
 * 置き場所にロックの形でないものがあるときと、上限までやり直しても取れないときは、何も変えずに MeasureLockError を投げる
 */
export function acquireMeasureLock(what: string, file = MEASURE_LOCK): { release: () => void } | { held: MeasureLock } {
  mkdirSync(dirname(file), { recursive: true });
  const body = JSON.stringify({ pid: process.pid, what, startedAt: new Date().toISOString() } satisfies MeasureLock) + '\n';
  const breaker = `${file}.break`;
  const until = Date.now() + LIMIT_MS;
  let vanished = 0;
  // その名前がすでにあれば、置けない。同じ決まりで動くプロセスどうしなら、同時に始めても、置けるのは1つだけ
  while (!putNew(file, body)) {
    const found = look(file);
    if (found.kind === 'other') {
      throw new MeasureLockError(`${file} の中身が、ロックの形ではありません。計測のロックの置き場所が合っているかを確かめてください。合っていて、ほかの計測が動いていなければ、このファイルを消してから、流し直してください`);
    }
    if (found.kind === 'lock' && alive(found.lock.pid)) return { held: found.lock };
    // ここから下は、もう一度、置くところからやり直す
    if (Date.now() >= until) throw new MeasureLockError(gaveUp(file, breaker, found.kind));
    if (found.kind === 'missing') {
      // 見にいく間に、消えた。すぐにやり直す。続けて「ない」になるとき（行き先のないリンクが置かれている、など）は、少し待ってから
      if (++vanished > 1) sleep(WAIT_MS);
      continue;
    }
    vanished = 0;
    // 持ち主が死んでいる古いロック。置き換えの番を取ってから、読み直して、いまも古いロックであるときだけ消す
    // （番を取るまでの間に、ほかのプロセスが古いロックを消して、新しいロックを置いているかもしれない）
    if (putNew(breaker, body)) {
      try {
        const again = look(file);
        if (again.kind === 'lock' && !alive(again.lock.pid)) rmSync(file, { force: true });
      } finally {
        rmSync(breaker, { force: true });
      }
      continue;
    }
    // ほかのプロセスが、置き換えの最中。少し待つ
    sleep(WAIT_MS);
  }
  return {
    release: () => {
      try {
        const now = look(file);
        if (now.kind === 'lock' && now.lock.pid === process.pid) rmSync(file, { force: true });
      } catch {
        // 読めなければ、消さない（自分のロックだと確かめられない）
      }
    },
  };
}

const SIGNAL_EXIT = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 } as const;

/**
 * 計測スクリプトの最初に呼ぶ。ほかの計測が動いていれば、持ち主を伝えて、測らずに終了コード2で終わる。
 * 置き場所にロックでないファイルがあるときなど、ロックを取るところであきらめたときも、その文面だけを伝えて、同じく終了コード2で終わる（ファイルは変えない）。
 * 取れたら、このプロセスが終わるとき（最後まで流れたとき、エラーで落ちたとき、途中で止められたとき）にロックを消す
 */
export function lockOrExit(what: string, file = MEASURE_LOCK): void {
  let lock: ReturnType<typeof acquireMeasureLock>;
  try {
    lock = acquireMeasureLock(what, file);
  } catch (e) {
    if (!(e instanceof MeasureLockError)) throw e;
    console.error(`計測のロックを取れないので、始めません。\n  ${e.message}`);
    process.exit(2);
  }
  if ('held' in lock) {
    console.error(`ほかの計測が動いているので、始めません（${file}）\n  pid ${lock.held.pid}: ${lock.held.what}（${lock.held.startedAt} から）\n終わってから、流し直してください。`);
    process.exit(2);
  }
  process.once('exit', lock.release);
  // シグナルで止められたときは、そのままでは exit の処理が走らないので、自分で終わる
  for (const [signal, code] of Object.entries(SIGNAL_EXIT)) process.once(signal, () => process.exit(code));
}
