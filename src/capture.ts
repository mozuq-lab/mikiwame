// 画面を開いて、要素の一覧を取る（mikiwame outline）

import type { AgentOptions } from './agent.ts';
import { launch, newContext, openPage } from './browser.ts';
import type { BrowserSetup } from './browser.ts';
import type { Login } from './config.ts';
import type { Decider } from './decider.ts';
import { buildOutline } from './outline.ts';
import type { Outline } from './outline.ts';
import { playSteps, redactorOf } from './play.ts';
import { preflight } from './preflight.ts';
import { createRedactor } from './redact.ts';
import type { Scenario } from './scenario.ts';
import { settle, takeAllowed } from './snapshot.ts';

export type CapturedOutline = Outline & {
  /** --after で進めた手順（失敗したらそこで止めて、その画面の一覧を返す） */
  steps?: { number: number; text: string; status: 'passed' | 'failed'; via: string; chosen?: string; error?: string }[];
};

/**
 * ブラウザで画面を開き、要素の一覧を取る。after を指定すると、シナリオを upTo 番目の手順まで進めた画面の一覧を取る
 * （ログインした後やカートに入れた後の画面は、URLを開くだけでは見られないため）。
 */
export async function captureOutline(opts: {
  url?: string;
  /** 対象のサイト。Cookie は、ここにだけ付ける */
  baseUrl: string;
  after?: { scenario: Scenario; upTo?: number };
  decider?: Decider;
  agent?: Partial<Omit<AgentOptions, 'decider'>>;
  cookies: Record<string, string>;
  /** cookies の値に使った環境変数の名前。値を {{env.NAME}} に戻す */
  envNames?: string[];
  /** 対象のサイトの Basic 認証（URL に書いてあったもの） */
  login?: Login;
  /** ブラウザの状態のファイル・画面の大きさ・止める通信 */
  browser?: BrowserSetup;
  headed?: boolean;
}): Promise<CapturedOutline> {
  if (opts.after) {
    if (!opts.decider) throw new Error('シナリオを進めるには意思決定モデルが要ります');
    // 動かせない構成は、ブラウザを開く前に止める。読み込みの時間も、最初の問いの時間切れに入れない
    await preflight(opts.decider, { embedder: opts.agent?.ground?.embedder });
  }
  const browser = await launch(opts.headed);
  try {
    const context = await newContext(browser, { ...opts.browser, login: opts.login, cookies: { values: opts.cookies, site: opts.baseUrl } });
    let page = await context.newPage();
    let steps: CapturedOutline['steps'];
    if (opts.after) {
      const played = await playSteps(page, opts.after.scenario, opts.baseUrl, opts.decider!, { upTo: opts.after.upTo, agent: opts.agent, envNames: opts.envNames });
      steps = played.records.map((r) => ({ number: r.index + 1, text: r.text, status: r.status, via: r.via, ...(r.chosen && r.kind !== 'expect' ? { chosen: r.chosen } : {}), ...(r.error ? { error: r.error } : {}) }));
      // 手順で新しいタブに移っていたら、そのタブの画面を見る
      page = played.page;
    } else {
      await openPage(page, new URL(opts.url ?? '/', opts.baseUrl).toString());
    }
    await settle(page);
    // シナリオの手順で入れた環境変数の値は、入力欄の値・本文・手順のどこにも出さず、{{env.NAME}} に戻す（Claude に渡ることがある）
    const hide = (opts.after ? redactorOf(opts.after.scenario, opts.envNames) : createRedactor(opts.envNames ?? [])).clipped;
    const out: CapturedOutline = buildOutline(await takeAllowed(page, opts.agent?.allowOrigins), undefined, hide);
    if (steps) out.steps = steps;
    return out;
  } finally {
    await browser.close();
  }
}
