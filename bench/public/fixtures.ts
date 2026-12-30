// 記録した画面（*-fixtures.json）を読む。
// 外のサイトから記録したものは、公開していない（.gitignore）ので、手元にないことがある。そのときは、取り方を伝えて終わる

import { readFileSync } from 'node:fs';
import type { Fixture } from './capture.ts';

/** カンマ区切りのファイルを、順に読む */
export function readFixturesOrExit(files: string): Fixture[] {
  return files.split(',').flatMap((file) => {
    try {
      return JSON.parse(readFileSync(file, 'utf8')) as Fixture[];
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      console.error(`記録した画面（${file}）がありません。外のサイトの画面は同梱していないので、node bench/public/capture.ts で記録してください（初見のサイトは --unseen、業務ソフトは --business）。デモサイトだけなら --fixtures bench/public/demo-fixtures.json で流せます`);
      process.exit(1);
    }
  });
}
