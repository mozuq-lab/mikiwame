// 手順1つについて、モデルに見せる候補とモデルの選択を表示する（シナリオを書くときの確認用）

import { launch, newContext, openPage } from './browser.ts';
import type { BrowserSetup } from './browser.ts';
import type { Login } from './config.ts';
import type { Decider } from './decider.ts';
import { buildGroundingRequest, ground, semanticExtra } from './ground.ts';
import type { GroundOptions } from './ground.ts';
import { preflight } from './preflight.ts';
import { describe, scoreCandidates } from './prune.ts';
import { settle, takeAllowed } from './snapshot.ts';
import { ENV_REF, needsTarget, parseStep, resolveStep } from './steps.ts';
import { createRedactor } from './redact.ts';

export async function inspect(url: string, stepText: string, opts: { decider: Decider; login?: Login; cookies: Record<string, string>; envNames?: string[]; browser?: BrowserSetup; ground: GroundOptions; headed: boolean; allowOrigins?: string[] }) {
  const step = resolveStep(parseStep(stepText), {});
  // 環境変数の値は出さず、{{env.NAME}} のまま見せる（モデルに見せる state や候補の説明にも入るので、出す文すべてで戻す）
  const redactor = createRedactor([...(opts.envNames ?? []), ...[...stepText.matchAll(ENV_REF)].map((m) => m[1])]);
  const print = (...parts: string[]) => console.log(...parts.map((p) => redactor.clipped(p)));
  print('手順の解釈:', JSON.stringify(resolveStep(parseStep(stepText), {}, { keepEnv: true })));
  if (!needsTarget(step)) {
    print('この手順は要素を特定しないので、モデルの要素選択は使いません。');
    return;
  }
  await preflight(opts.decider, { embedder: opts.ground.embedder });
  const browser = await launch(opts.headed);
  try {
    const context = await newContext(browser, { ...opts.browser, login: opts.login, cookies: { values: opts.cookies, site: url } });
    const page = await context.newPage();
    await openPage(page, url);
    await settle(page);
    const snap = await takeAllowed(page, opts.allowOrigins);
    const g = opts.ground;
    const { extra, ms: embedMs } = await semanticExtra(step, snap.candidates, g);
    const { request, shown } = buildGroundingRequest(snap, step, g, undefined, extra);
    const scores = new Map(scoreCandidates(step, snap.candidates, extra).map((s) => [s.c.id, s.score]));
    const how = extra ? `字句の一致と意味の近さ（${g.embedder?.model}、${embedMs?.toFixed(0)}ms）で` : '字句の一致で';
    print(`\n画面の要素 ${snap.candidates.length} 個のうち、${shown.length < snap.candidates.length ? how + '選んだ' : ''}上位 ${shown.length} 個をモデルに見せます。${snap.modal ? `（ダイアログ表示中: ${snap.modal.title}）` : ''}`);
    print('\n--- state ---\n' + request.state + '\n');
    const result = await ground(opts.decider, snap, step, g);
    const probs = new Map(result.ranked.map((r) => [r.id, r.p]));
    for (const c of shown) {
      const p = probs.get(c.id);
      const mark = result.candidate?.id === c.id ? '▶' : ' ';
      print(`${mark} ${c.id.padEnd(4)} 点 ${scores.get(c.id)!.toFixed(2)}  モデル ${p === undefined ? '  - ' : (p * 100).toFixed(0).padStart(3) + '%'}  ${c.blocked ? '[ダイアログの裏] ' : ''}${describe(c)}`);
    }
    print(`\nモデル ${result.model} の選択: ${result.candidate ? describe(result.candidate) : '該当なし'}（確率 ${(result.probability * 100).toFixed(0)}%、2位との差 ${(result.margin * 100).toFixed(0)}pt、${result.ms.toFixed(0)}ms）`);
  } finally {
    await browser.close();
  }
}
