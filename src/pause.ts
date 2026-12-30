// 待つ処理。途中でやめる合図を受けたら、残りを待たずにやめる

import { StepError } from './record.ts';

/** 取り消されていれば、StepError を投げる。画面を操作する直前に呼ぶ（モデルが考えている間に取り消されることがある） */
export function goOn(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw stopped();
}

const stopped = () => new StepError('取り消されたので、途中でやめた', 'other');

/** promise を待つ。signal で取り消されたら、終わるのを待たずに StepError を投げる（モデルの答えなど、途中で止められないものに使う） */
export function orStopped<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(stopped());
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** ms 待つ。signal で取り消されたら、すぐに StepError を投げる（待つ時間の残りで、プロセスの終わりを遅らせない） */
export async function pause(ms: number, signal?: AbortSignal): Promise<void> {
  goOn(signal);
  await new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(stopped());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}
