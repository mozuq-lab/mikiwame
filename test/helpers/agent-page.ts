// 小さな画面を開いて、エージェントに手順を流すテストの共通の準備

import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { Agent } from '../../src/agent.ts';
import type { AgentOptions } from '../../src/agent.ts';
import type { StepRecord } from '../../src/record.ts';
import type { ChoiceQuestion, Decider } from '../../src/decider.ts';
import { parseStep } from '../../src/steps.ts';

/** 説明に pick を含む選択肢を、確率 p（選択肢を見て決める関数でもよい）で選ぶ偽のモデル（なければ先頭）。asked は聞いた回数。before は答える前に待つ処理 */
export function picker(pick: string | ((criteria: Record<string, string>) => string | undefined), prob: number | ((criteria: Record<string, string>) => number) = 0.95, before?: () => Promise<unknown>): Decider & { asked: Record<string, string>[] } {
  const asked: Record<string, string>[] = [];
  return {
    name: 'stub',
    vision: false,
    asked,
    async decide(req) {
      await before?.();
      const answers: Record<string, never> = {};
      for (const [k, q] of Object.entries(req.questions)) {
        if (q.type === 'noul') {
          (answers as Record<string, unknown>)[k] = { type: 'noul', noul: typeof prob === 'number' ? prob : 1 };
          continue;
        }
        const criteria = (q as ChoiceQuestion).criteria;
        asked.push(criteria);
        const p = typeof prob === 'number' ? prob : prob(criteria);
        const ids = Object.keys(criteria);
        const id = (typeof pick === 'function' ? pick(criteria) : ids.find((i) => criteria[i].includes(pick))) ?? ids[0];
        const rest = (1 - p) / Math.max(1, ids.length - 1);
        (answers as Record<string, unknown>)[k] = { type: 'choice', choice: id, probabilities: Object.fromEntries(ids.map((i) => [i, i === id ? p : rest])), confidence: p };
      }
      return { answers, ms: 1, model: 'stub', inputTokens: 1 };
    },
  } as Decider & { asked: Record<string, string>[] };
}

export type Site = {
  base: string;
  browser: Browser;
  /** パスごとの画面。関数なら、その応答をそのまま返す */
  pages: Record<string, string | ((req: IncomingMessage, res: ServerResponse) => void)>;
  /** 画面を開き、手順を順に流す。失敗しても続ける */
  run(html: string, steps: (string | object)[], opts?: Partial<AgentOptions> & { path?: string; prepare?: (page: Page) => Promise<unknown> }): Promise<{ page: Page; agent: Agent; recs: StepRecord[] }>;
  close(): Promise<void>;
};

const wrap = (html: string) => (/^<!doctype/i.test(html) ? html : `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>画面</title></head><body>${html}</body></html>`);

export async function openSite(): Promise<Site> {
  const pages: Site['pages'] = {};
  const server: Server = createServer((req, res) => {
    const page = pages[req.url ?? '/'] ?? pages[(req.url ?? '/').split('?')[0]];
    if (typeof page === 'function') return page(req, res);
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.statusCode = page === undefined ? 404 : 200;
    res.end(wrap(page ?? '<h1>ない画面</h1>'));
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const browser = await chromium.launch();
  return {
    base,
    browser,
    pages,
    async run(html, steps, { path = '/', prepare, ...opts } = {}) {
      if (html) pages[path.split('#')[0]] = html;
      const page = await browser.newPage();
      const agent = new Agent(page, { decider: picker(''), useCache: Boolean(opts.cache), ...opts });
      await agent.ready();
      await page.goto(base + path);
      await prepare?.(page);
      const recs: StepRecord[] = [];
      for (const [i, t] of steps.entries()) recs.push(await agent.run(parseStep(t), typeof t === 'string' ? t : parseStep(t).text, i));
      return { page: agent.page, agent, recs };
    },
    async close() {
      await browser.close();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}
