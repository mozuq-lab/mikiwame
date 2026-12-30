// 同じ手順（モデルを読み込み直す → 同じ問題を同じ順に流す）を続けて繰り返して、答えの確率がビットまで同じになるかを見る。使い捨て。
//   node reports/bench/prompt-layout-2026-12/probes/repeat-check.mjs [回数（既定 3）]
// 流すのは strands-decider だけ・いまの形・公開サイトの記録の最初の9画面（122問）。計測のロックは、このスクリプトが持つ。
// 途中の記録は、OS の一時フォルダに置く（残さない）。結果の行は標準出力に出る
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const W = fileURLToPath(new URL('../../../../', import.meta.url));
const N = Number(process.argv[2] ?? 3);
const { lockOrExit } = await import(W + 'bench/measure.ts');
lockOrExit(`同じ手順を${N}回繰り返して、答えが同じになるかを見る（strands-decider・122問×${N}。約3分）`);
const dir = mkdtempSync(join(tmpdir(), 'jev-e2e-repeat-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
const fixtures = join(dir, 'first-screens.json');
writeFileSync(fixtures, JSON.stringify(JSON.parse(readFileSync(W + 'bench/public/fixtures.json', 'utf8')).slice(0, 9)));
// 中で流す計測スクリプトには、別の場所のロックを使わせる（本物のロックは、このスクリプトが持っている）
const env = { ...process.env, JEV_E2E_MEASURE_LOCK: join(dir, 'inner.lock') };
for (let i = 1; i <= N; i++) {
  execFileSync('ollama', ['stop', 'strands-decider'], { stdio: 'ignore' });
  console.log(new Date().toISOString(), `${i}回目`, execFileSync('uptime').toString().trim());
  const r = spawnSync(process.execPath, ['bench/public/run.ts', '--models', 'strands-decider', '--embed', 'embeddinggemma', '--only', 'ground', '--id', 'none', '--layouts', 'current', '--fixtures', fixtures, '--out', dir, '--name', `run-${i}`], { cwd: W, env, stdio: ['ignore', 'ignore', 'inherit'] });
  if (r.status !== 0) { console.error('失敗', r.status); process.exit(1); }
}
const runs = [];
for (let i = 1; i <= N; i++) runs.push(JSON.parse(readFileSync(join(dir, `run-${i}.json`), 'utf8'))[0].ground);
for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
  const a = runs[i], b = runs[j];
  const same = a.filter((r, k) => r.p === b[k].p && r.rawMargin === b[k].rawMargin).length;
  const req = a.filter((r, k) => r.req === b[k].req).length;
  const first = a.findIndex((r, k) => r.p !== b[k].p || r.rawMargin !== b[k].rawMargin);
  const maxd = Math.max(...a.map((r, k) => Math.abs(r.p - b[k].p)));
  console.log(`${i + 1}回目と${j + 1}回目: 問い合わせの指紋が同じ ${req}／${a.length}、確率と差がビットまで同じ ${same}／${a.length}、最初に違った問題 ${first < 0 ? 'なし' : `${first + 1}問目（${a[first].id}）`}、確率の違いの最大 ${maxd.toExponential(2)}`);
}
console.log(new Date().toISOString(), '終わり');
