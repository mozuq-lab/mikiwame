// テストの一時フォルダを、プロジェクトの中（git が無視する test-results/）に作る。
// mikiwame が読み書きするファイル（送るファイル・保存するシナリオ・ログインの状態）は、プロジェクトの中だけなので
import { after } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const made: string[] = [];
// そのテストのファイルが終わったら消す
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

export function projectTmp(prefix: string): string {
  const root = join(process.cwd(), 'test-results');
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, prefix));
  made.push(dir);
  return dir;
}
