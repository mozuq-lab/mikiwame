// Claude に操作させる計測から、計測のロックを使うための入口。
// ロックの中身は bench/lock.ts（並べ方の実験の計測スクリプトと同じファイル。Ollama に問い合わせて数字を取る作業は、1度に1つ）

import { MEASURE_LOCK, MeasureLockError, acquireMeasureLock } from '../lock.ts';

/**
 * ロックを取る。取れなければ、利用者に見せる理由を返す（ほかの計測が動いている、置き場所にロックでないものがある、など）。
 * どの場合も、ロックのほかのファイルは変えない。思いがけないエラー（フォルダを作れない、など）は、そのまま投げる
 */
export function takeLock(what: string, file = MEASURE_LOCK): { release(): void } | { refused: string } {
  let got: ReturnType<typeof acquireMeasureLock>;
  try {
    got = acquireMeasureLock(what, file);
  } catch (e) {
    if (!(e instanceof MeasureLockError)) throw e;
    return { refused: e.message };
  }
  if ('held' in got) return { refused: `ほかの計測が動いています（pid ${got.held.pid}、${got.held.startedAt} から: ${got.held.what}）。終わってから、流し直してください` };
  return got;
}
