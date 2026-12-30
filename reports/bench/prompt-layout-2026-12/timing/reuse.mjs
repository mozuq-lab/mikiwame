// Ollama のログから、計測の時間帯ごとに、前の問い合わせの計算を使い回せた入力の割合を数える（読むだけ。Ollama には問い合わせない）。
//   node reports/bench/prompt-layout-2026-12/timing/reuse.mjs [ログのファイル（既定 ~/.ollama/logs/server.log）]
// 見る行:
//   - prefix_cache の行（msg="cache hit" か "cache miss"）。total= が入力のトークン数、matched= が、そのうち前の計算を使い回せた数
//   - POST /v1/score の行。問い合わせが1つ終わるたびに出る
// 時間帯:
//   - 7.5（M4）: e2e-steps.json の、1回ごとの始めの時刻から、全体の時間のぶん
//   - 7.3（M5・M6）: ../same-screen.json と ../same-screen-d3.json の、設定ごとの始めの時刻から、次の設定の始めまで。最後の設定は、下の END まで
// ログは Ollama が入れ替えるので、あとからは数え直せない。出力は reuse-result.txt に残してある。
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
const HERE = fileURLToPath(new URL('./', import.meta.url));
const LOG = process.argv[2] ?? `${homedir()}/.ollama/logs/server.log`;
const JA = { current: 'いまの形', screen: '画面の一覧', pruned: '絞った一覧' };
// 計測のスクリプトが終わった時刻（流したときの記録から）
const END = { 'same-screen': '2026-12-19T15:45:54Z', 'same-screen-d3': '2026-12-19T16:02:49Z' };

const cache = [];
const posts = [];
for (const line of readFileSync(LOG, 'utf8').split('\n')) {
  const t = /^time=(\S+)/.exec(line);
  if (!t) continue;
  const c = /prefix_cache\.go:\d+ msg="cache (hit|miss)" total=(\d+) matched=(\d+)/.exec(line);
  if (c) cache.push({ at: Date.parse(t[1]), kind: c[1], total: Number(c[2]), matched: Number(c[3]) });
  else if (line.includes('method=POST path=/v1/score')) posts.push(Date.parse(t[1]));
}

function window(label, from, to) {
  const lines = cache.filter((c) => from <= c.at && c.at < to);
  const n = posts.filter((at) => from <= at && at < to).length;
  const total = lines.reduce((a, c) => a + c.total, 0);
  const matched = lines.reduce((a, c) => a + c.matched, 0);
  const jst = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(11, 19);
  console.log(`| ${label} | ${jst(from)}〜${jst(to)} | ${n} | ${lines.length}（hit ${lines.filter((c) => c.kind === 'hit').length}・miss ${lines.filter((c) => c.kind === 'miss').length}） | ${total} | ${matched} | ${total ? `${((matched / total) * 100).toFixed(1)}%` : '-'} |`);
}
const head = () => {
  console.log('| 時間帯 | 時刻（日本時間） | 終わった問い合わせ（/v1/score） | prefix_cache の行 | total の合計 | matched の合計 | 使い回せた割合 |');
  console.log('|---|---|---|---|---|---|---|');
};

console.log('## 7.5（M4）：デモのシナリオ11本・二段構え・並列4。1回流すごと\n');
head();
for (const p of JSON.parse(readFileSync(`${HERE}e2e-steps.json`, 'utf8'))) {
  const from = Date.parse(p.startedAt);
  window(`${JA[p.layout]} ${p.round}回目（モデル呼び出し ${p.stats.modelCalls}）`, from, from + p.durationMs);
}
for (const [name, title] of [['same-screen', '7.3（M5）：strands-decider だけ・デモの158問を1問ずつ'], ['same-screen-d3', 'M6：d3:4b だけ・デモの158問を1問ずつ']]) {
  console.log(`\n## ${title}。設定ごと\n`);
  head();
  const runs = JSON.parse(readFileSync(`${HERE}../${name}.json`, 'utf8'));
  runs.forEach((r, i) => window(`${JA[r.layout]} ${r.rep}回目（${r.ground.length}問）`, Date.parse(r.startedAt), Date.parse(runs[i + 1]?.startedAt ?? END[name])));
}
