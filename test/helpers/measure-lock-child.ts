// 親が知らせた時刻まで待ってから、計測のロックを取りにいく子プロセス（test/lock.test.ts が、同時に始めるために使う）。
// 答えたあとも、親が止めるまで生きている（取れたロックの持ち主が、試しのあいだに死なないように）。
// *.test.ts ではないので、テストとしては実行されない

import { createInterface } from 'node:readline';
import { acquireMeasureLock } from '../../bench/lock.ts';

const file = process.argv[2];
console.log('ready');
createInterface({ input: process.stdin }).once('line', (line) => {
  const at = Number(line);
  while (Date.now() < at) {
    // 決めた時刻まで回って待つ（そろえて始めるため）
  }
  let answer: string;
  try {
    answer = 'release' in acquireMeasureLock('同時に始める試し', file) ? 'got' : 'held';
  } catch (e) {
    answer = `error: ${(e as Error).message.replaceAll('\n', ' ')}`;
  }
  console.log(answer);
});
setInterval(() => undefined, 1000);
