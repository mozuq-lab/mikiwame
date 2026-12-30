// レポート（端末・HTML）の文字と、ファイルの場所の書き方

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import type { StepRecord } from '../src/record.ts';
import { formatScenario, writeReports } from '../src/report.ts';
import type { RunResult, ScenarioResult } from '../src/runner.ts';
import { projectTmp } from './project-tmp.ts';

// 画面やシナリオから来る文。そのまま HTML に入ると、要素になって動く
const EVIL = `<img src=x onerror="window.hit=1">"'&`;
const step = { index: 0, text: `手順${EVIL}`, kind: 'click', step: { kind: 'click', text: 'x', target: 'x' }, status: 'failed', via: 'model', modelCalls: 1, modelMs: 1, totalMs: 1, url: '', chosen: `ボタン${EVIL}`, locator: `css${EVIL}`, error: `エラー${EVIL}`, probability: 0.6, alternatives: [{ desc: `次点${EVIL}`, p: 0.3 }], dismissed: [`閉じた${EVIL}`], warnings: [`注意${EVIL}`], incidents: { count: 1, lines: [`異常${EVIL}`] } } as unknown as StepRecord;
const scenario: ScenarioResult = { name: `名前${EVIL}`, file: `f${EVIL}.yaml`, url: '/', tags: [], status: 'failed', steps: [step], skipped: [`残り${EVIL}`], durationMs: 1, error: `失敗${EVIL}`, screenshot: 'screens/a.png', trace: 'traces/a.zip', loadIncidents: { count: 1, lines: [`開く間${EVIL}`] } };
const run: RunResult = {
  startedAt: '2026-12-23T00:00:00Z', baseUrl: `http://x/${EVIL}`, model: `m${EVIL}`, workers: 1, durationMs: 1, scenarios: [scenario],
  stats: { scenarios: 1, passed: 0, failed: 1, steps: 1, modelCalls: 1, modelMs: 1, cacheHits: 0, labelHits: 0, healed: 0, dismissed: 1, targetedSteps: 1, incidents: 2 },
};

test('HTML のレポートでは、画面やシナリオの文が要素にならず、そのままの文字で出る', async () => {
  const dir = projectTmp('report-');
  const { html } = writeReports(run, dir);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(readFileSync(html, 'utf8'));
    // レポートの要素は、失敗したときのスクリーンショットの1枚だけ
    assert.equal(await page.locator('img').count(), 1);
    assert.equal(await page.evaluate(() => (window as unknown as { hit?: number }).hit), undefined);
    const text = await page.evaluate(() => document.body.textContent ?? '');
    for (const head of ['手順', 'ボタン', 'css', 'エラー', '次点', '閉じた', '注意: 注意', '異常', '残り', '名前', '失敗', '開く間', 'http://x/', 'm']) assert.ok(text.includes(`${head}${EVIL}`), head);
  } finally {
    await browser.close();
  }
});

test('スクリーンショットとトレースの場所は、mikiwame を実行した場所からたどれる形で出す', () => {
  const dir = projectTmp('report-');
  for (const d of ['screens', 'traces']) mkdirSync(join(dir, d));
  writeFileSync(join(dir, 'screens/a.png'), '');
  writeFileSync(join(dir, 'traces/a.zip'), '');
  const shot = formatScenario(scenario, false, dir).match(/スクリーンショット: (.*\.png)/)?.[1];
  assert.ok(shot && existsSync(shot), shot);
  const trace = readFileSync(writeReports(run, dir).html, 'utf8').match(/show-trace (?:&quot;)?(.*?\.zip)/)?.[1];
  assert.ok(trace && existsSync(trace), trace);
});
