// ほかの人も使う公開デモで、Claude に動作確認をさせるときの安全の仕掛け：読むだけの通信（GET・HEAD・OPTIONS）のほかは、相手に届く前に止める
//
//   node --import ./bench/detect/read-only.ts src/cli.ts mcp …
//   READ_ONLY_CLI=<Playwright MCP の cli.js> node --import ./bench/detect/read-only.ts <同じ cli.js> …
//
// 依頼の文でも「登録・変更・削除をしない」と頼むが、選び違いで「保存」や「打刻」を押すことがあるので、通信でも止める。
// 止めた通信は、環境変数 READ_ONLY_LOG のファイルに1行ずつ残す（止めたせいで出た表示を、不具合の報告と取り違えないため）。
// Playwright MCP は、このリポジトリのものとは別の Playwright を使う。READ_ONLY_CLI を渡すと、そちらにも付ける。

import { appendFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import type { BrowserContext, BrowserType } from 'playwright';

const READS = ['GET', 'HEAD', 'OPTIONS'];

/** 読むだけの通信なら true。違えば、記録して false */
function allowed(method: string, url: string): boolean {
  if (READS.includes(method)) return true;
  if (process.env.READ_ONLY_LOG) appendFileSync(process.env.READ_ONLY_LOG, `${method} ${url}\n`);
  return false;
}

async function guard(context: BrowserContext): Promise<BrowserContext> {
  await context.route('**/*', (route) => (allowed(route.request().method(), route.request().url()) ? route.fallback() : route.abort('blockedbyclient')));
  // page.request の通信は、上の route を通らない。post や delete も、中でこの fetch を呼ぶ
  const fetch = context.request.fetch.bind(context.request);
  context.request.fetch = async (target, options) => {
    const [url, method] = typeof target === 'string' ? [target, 'GET'] : [target.url(), target.method()];
    const m = (options?.method ?? method).toUpperCase();
    if (!allowed(m, url)) throw new Error(`読むだけの確認なので、${m} の通信を止めた: ${url}`);
    return fetch(target, options);
  };
  return context;
}

function guardLaunch(type: BrowserType): void {
  const launch = type.launch.bind(type);
  type.launch = async (...args) => {
    const browser = await launch(...args);
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...o) => guard(await newContext(...o));
    return browser;
  };
}

guardLaunch(chromium);
if (process.env.READ_ONLY_CLI) guardLaunch((createRequire(process.env.READ_ONLY_CLI)('playwright-core') as { chromium: BrowserType }).chromium);
