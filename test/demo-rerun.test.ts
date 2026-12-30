// 同梱のデモを続けて流しても、同じように通るか。
// 2回目からは、覚えた要素を使うので速い。商品の画面で0.7秒後に出る広告が、押した直後に重なると、手順で開いたものとみなして止まる（own-dialog.ts の決まり。わざとそうしてある）。
// 初めての人が最初に流すのは、このデモなので、流すたびに結果が変わらないようにしておく

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { startDemoServer } from '../demo-app/server.ts';
import { LexicalDecider } from '../src/decider.ts';
import { runScenarios } from '../src/runner.ts';
import { loadScenarios } from '../src/scenario.ts';
import { projectTmp } from './project-tmp.ts';

test('カートに入れてからカートを開くデモのシナリオは、覚えた要素を使って流し直しても、広告で止まらない', { timeout: 60_000 }, async () => {
  const last = 'ヘッダーのカートを開く';
  // モデルの代わりに字句の一致で選ぶので、モデルが要る確かめ（確認: …）は除き、カートを開く所までを流す
  const cut = loadScenarios([join(import.meta.dirname, '../scenarios')]).flatMap((sc) => {
    const end = sc.steps.findIndex((s) => s.step.text === last);
    return end < 0 ? [] : [{ ...sc, steps: sc.steps.slice(0, end + 1).filter((s) => s.step.kind !== 'expect') }];
  });
  assert.equal(cut.length, 2);
  const dir = projectTmp('demo-rerun-');
  for (const round of [1, 2, 3]) {
    const server = await startDemoServer(0);
    try {
      const run = await runScenarios(cut, { baseUrl: server.url, decider: new LexicalDecider(), workers: 2, headed: false, cookies: {}, reportDir: dir, cacheFile: join(dir, 'locators.json'), screenshots: false, trace: false, agent: { minProbability: 0 } });
      for (const s of run.scenarios) assert.equal(s.status, 'passed', `${round}回目 ${s.name}: ${s.steps.at(-1)?.text} ${s.steps.at(-1)?.error ?? s.error}`);
    } finally {
      await server.close();
    }
  }
});
