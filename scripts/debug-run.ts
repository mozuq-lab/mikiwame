// テスト用の偽モデルでシナリオを流し、手順ごとの選択を表示する（デバッグ用）
import { startDemoServer } from '../demo-app/server.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { runScenarios } from '../src/runner.ts';
import { createDecider } from '../src/decider.ts';
import { readFileSync } from 'node:fs';
const [file, model = 'strands-decider', ...cookieArgs] = process.argv.slice(2);
const server = await startDemoServer(0);
const run = await runScenarios(parseScenarioDocs(readFileSync(file, 'utf8'), file), {
  baseUrl: server.url, decider: createDecider(model), workers: 1, headed: false,
  cookies: Object.fromEntries(cookieArgs.map((kv) => kv.split('='))), reportDir: 'reports/debug', screenshots: true, trace: false, agent: {},
});
for (const s of run.scenarios) {
  console.log(s.status, s.name, s.error ?? '');
  for (const r of s.steps) console.log(`  ${r.status} ${r.index + 1}. ${r.text} | ${r.via} ${r.probability?.toFixed(2) ?? ''} ${r.verdict?.toFixed(2) ?? ''} → ${r.chosen ?? ''} ${r.dismissed ? 'DISMISSED ' + r.dismissed.join(',') : ''} ${r.error ?? ''} (${r.totalMs.toFixed(0)}ms) ${r.url}`);
}
await server.close();
