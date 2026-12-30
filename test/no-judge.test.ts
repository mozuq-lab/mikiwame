// モデルなしの設定（--model lexical）では、モデルが要る確かめを、合格にしない

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';
import type { Step } from '../src/steps.ts';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

test('モデルなしの設定では、画面に近い文字があっても、モデルで判定する確かめを失敗にして、直し方を出す', async () => {
  const p = await browser.newPage();
  await p.setContent('<main><h1>注文が完了していません</h1><p>氏名 山田</p></main>');
  const agent = new Agent(p, { decider: new LexicalDecider(), minProbability: 0, expectTimeout: 5000 });
  const steps = ['確認: 注文が完了している', '確認: 氏名が山田と書いてある'].map((t, index) => ({ step: parseStep(t) as Extract<Step, { kind: 'expect' }>, index }));
  const t0 = performance.now();
  for (const r of await agent.runExpectations(steps)) {
    assert.equal(r.status, 'failed', r.text);
    assert.equal(r.modelCalls, 0);
    assert.match(r.error ?? '', /モデルなし（lexical）では判定できない.*「「…」と表示されている」/, r.text);
  }
  assert.ok(performance.now() - t0 < 3000, '答えの出ない確かめを、時間切れまで待たない');
  // 規則で見る確かめは、モデルなしでも、これまでどおり
  assert.equal((await agent.run(parseStep('「氏名 山田」と表示されている'), 'x', 2)).status, 'passed');
  await p.close();
});
