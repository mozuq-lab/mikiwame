// サイト巡回トリアージ
//
// 同じサイト内のリンクをたどって画面を開き、画面ごとに複数のyes/no質問を「1回の問い合わせ」でまとめて判定する。
// 「エラーが出ていないか」「変な値がそのまま出ていないか」のような、決まった文字列では拾いにくい異常の一次仕分けに使う。

import type { Browser, Page, Response } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { plainError } from './action-error.ts';
import { launch, newContext, openPage } from './browser.ts';
import type { BrowserSetup } from './browser.ts';
import type { Login } from './config.ts';
import type { Decider } from './decider.ts';
import type { Embedder } from './embed.ts';
import { judge } from './ground.ts';
import { readLinks, risky, withoutHash } from './links.ts';
import { preflight } from './preflight.ts';
import { clipMarked, mapStrings } from './redact.ts';
import type { Hide } from './redact.ts';
import { settle, takeSnapshot } from './snapshot.ts';

export type TriageQuestion = { key: string; text: string };

export const DEFAULT_QUESTIONS: TriageQuestion[] = [
  { key: 'error', text: 'エラー画面、またはシステムのエラーメッセージが表示されている' },
  { key: 'notfound', text: 'ページが見つからないことを示す画面である' },
  { key: 'broken', text: 'undefined、NaN、null、{{ }} のような、プログラムの値や記号がそのまま画面に出ている' },
  { key: 'empty', text: '本来表示されるはずの内容がなく、画面がほとんど空である' },
];

export type TriageOptions = {
  decider: Decider;
  maxPages: number;
  cookies: Record<string, string>;
  /** ブラウザの状態のファイル・画面の大きさ・止める通信 */
  browser?: BrowserSetup;
  workers: number;
  reportDir: string;
  questions?: TriageQuestion[];
  threshold?: number;
  /** 巡回の起点に加えるURL（リンクからたどれない管理画面など） */
  seeds?: string[];
  /** 巡回の前に同じブラウザで実行する準備（ログインやカート投入など）。Cookieは巡回にも引き継がれる */
  prepare?: (page: Page) => Promise<void>;
  /** 対象のサイトの Basic 認証（URL に書いてあったもの） */
  login?: Login;
  /** 準備の手順で使う埋め込みモデル（始める前に、判定のモデルと同時に載るかを確かめる） */
  embedder?: Embedder;
  /** 画面が開くのを待つ時間（ミリ秒。既定は Playwright の30秒） */
  openTimeout?: number;
  /** 画面の答えを待つ時間の上限（ミリ秒） */
  pageTimeout?: number;
  /** 開いてよいサイト（指定がなければ、どのサイトの枠も読む） */
  allowOrigins?: string[];
  /** 結果に入れる、画面から読んだ文から、伏せる文字（準備の手順で使った環境変数の値など）を消す処理 */
  hide?: Hide;
};

export type TriagePage = {
  url: string;
  status: number;
  title: string;
  /** モデルが「はい」と答えた質問 */
  flags: { key: string; text: string; p: number; source: 'model' | 'rule' }[];
  scores: Record<string, number>;
  consoleErrors: string[];
  ms: number;
};

export type TriageResult = {
  start: string;
  model: string;
  durationMs: number;
  pages: TriagePage[];
  /** リンクの先が画面ではなかったもの（ダウンロードなど）。画面として判定していないので、pages に入れない */
  notPages: string[];
  /** ほかのサイトへ転送された画面と、転送された先のサイト。対象のサイトの画面ではないので、判定しない */
  offsite: { url: string; to: string }[];
  /** ログアウトや消す操作に見えるので、開かなかったリンク */
  skipped: string[];
  /** 画面の数の上限で、開かなかったリンクの数（開いた画面から見つかった分だけ） */
  left: number;
  /** 途中で続けられなくなった理由（ブラウザが落ちたなど）。それまでに開いた画面の結果は残る */
  stopped?: string;
};

const FILES = /\.(pdf|zip|png|jpe?g|gif|svg|webp)$/i;
// 決まった文字列で拾える異常（モデルと突き合わせるための基準）
const RULES: [RegExp, string][] = [
  [/\{\{[^}]*\}\}/, 'テンプレートの変数がそのまま出ている'],
  [/(^|[^a-z])(undefined|NaN)([^a-z]|$)/, 'undefined / NaN が出ている'],
];

/** エラーの1行目（Playwright のエラーは、2行目から呼び出しの記録が続く） */

export async function triage(start: string, opts: TriageOptions): Promise<TriageResult> {
  const t0 = performance.now();
  await preflight(opts.decider, { embedder: opts.embedder });
  const browser = await launch();
  try {
    const found = await crawl(browser, start, opts);
    const result: TriageResult = mapStrings({
      start, model: opts.decider.name, durationMs: performance.now() - t0,
      pages: found.pages.sort((a, b) => a.url.localeCompare(b.url)),
      notPages: found.notPages.sort(),
      offsite: found.offsite.sort((a, b) => a.url.localeCompare(b.url)),
      skipped: found.skipped.sort(), left: found.left,
      ...(found.stopped ? { stopped: found.stopped } : {}),
    }, opts.hide ?? String);
    mkdirSync(opts.reportDir, { recursive: true });
    writeFileSync(join(opts.reportDir, 'triage.json'), JSON.stringify(result, null, 2));
    return result;
  } finally {
    await browser.close();
  }
}

async function crawl(browser: Browser, start: string, opts: TriageOptions): Promise<Pick<TriageResult, 'pages' | 'notPages' | 'offsite' | 'skipped' | 'left' | 'stopped'>> {
  const questions = opts.questions ?? DEFAULT_QUESTIONS;
  const threshold = opts.threshold ?? 0.5;
  const { origin } = new URL(start);
  const context = await newContext(browser, { ...opts.browser, login: opts.login, cookies: { values: opts.cookies, site: start } });

  if (opts.prepare) {
    const page = await context.newPage();
    try {
      await opts.prepare(page);
    } finally {
      await page.close();
    }
  }

  const starts = [start, ...(opts.seeds ?? []).map((s) => new URL(s, start).toString())].map(withoutHash);
  const seen = new Set<string>(starts);
  const queue = [...seen];
  const pages: TriagePage[] = [];
  const notPages: string[] = [];
  const offsite: TriageResult['offsite'] = [];
  const skipped = new Set<string>();
  const left = new Set<string>();
  let stopped: string | undefined;

  /** 画面を1つ開いて判定する。画面ではなかったとき（notPages）と、ほかのサイトへ転送されたとき（offsite）は undefined */
  const visit = async (url: string): Promise<TriagePage | undefined> => {
    const p0 = performance.now();
    const page = await context.newPage();
    const out: TriagePage = { url, status: 0, title: '', flags: [], scores: {}, consoleErrors: [], ms: 0 };
    const rule = (key: string, text: string) => out.flags.push({ key, text, p: 1, source: 'rule' });
    page.on('pageerror', (e) => out.consoleErrors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') out.consoleErrors.push(m.text());
    });
    try {
      let res: Response | null;
      try {
        res = await openPage(page, url, opts.openTimeout);
      } catch (e) {
        if (/Download is starting|ERR_ABORTED/.test((e as Error).message)) {
          notPages.push(url);
          return undefined;
        }
        // 開けない画面を黙って通すと、止まっているサイトでも「問題なし」になる
        rule('unreachable', `開けない: ${plainError(e).replace(/^\S+ を開けない: /, '')}`);
        return out;
      }
      out.status = res?.status() ?? 0;
      // 1つの画面の判定が失敗しても、巡回を続けて、ほかの画面の結果を残す
      try {
        await settle(page, { ms: opts.pageTimeout });
        const snap = await takeSnapshot(page, { maxText: 2500, ms: opts.pageTimeout, allowOrigins: opts.allowOrigins });
        const landed = new URL(snap.url).origin;
        if (landed !== origin) {
          offsite.push({ url, to: landed });
          return undefined;
        }
        out.title = snap.title;
        const links = await readLinks(page, opts.pageTimeout);
        for (const n of links.keys()) {
          // 先頭の文字で比べると、http://localhost:300 と http://localhost:3000 を同じサイトとみなす
          if (new URL(n).origin !== origin || FILES.test(n) || skipped.has(n)) continue;
          if (risky(n, links)) {
            // 前の画面で、消す名前のないリンクから見つけて、まだ開いていないものも、開かない（人が指定した起点は除く）
            const waiting = queue.indexOf(n);
            if (waiting >= 0 && !starts.includes(n)) queue.splice(waiting, 1);
            if (!seen.has(n) || (waiting >= 0 && !starts.includes(n))) skipped.add(n);
            continue;
          }
          if (seen.has(n)) continue;
          if (seen.size >= opts.maxPages) {
            left.add(n);
            continue;
          }
          seen.add(n);
          queue.push(n);
        }
        await judge(opts.decider, snap, questions.map((q) => q.text)).then(
          (verdicts) => verdicts.forEach((v, i) => {
            out.scores[questions[i].key] = v.p;
            if (v.p >= threshold) out.flags.push({ key: questions[i].key, text: questions[i].text, p: v.p, source: 'model' });
          }),
          (e) => rule('unjudged', `モデルで確かめられない: ${plainError(e)}`),
        );
        for (const [re, text] of RULES) if (re.test(snap.fullText)) rule('rule', text);
      } catch (e) {
        rule('unjudged', `画面を読めない: ${plainError(e)}`);
      }
      if (out.consoleErrors.length) rule('console', `JavaScriptのエラー: ${clipMarked((opts.hide ?? String)(out.consoleErrors[0]), 80)}`);
      if (out.status >= 400) rule('http', `HTTP ${out.status}`);
      return out;
    } finally {
      out.ms = performance.now() - p0;
      await page.close().catch(() => {});
    }
  };

  // キューが空でも、処理中の画面から新しいリンクが見つかる可能性があるので、全員が止まるまで回す
  let active = 0;
  await Promise.all(Array.from({ length: Math.max(1, opts.workers) }, async () => {
    while (stopped === undefined) {
      const url = queue.shift();
      if (!url) {
        if (active === 0) return;
        await new Promise((r) => setTimeout(r, 30));
        continue;
      }
      active++;
      try {
        const p = await visit(url);
        if (p) pages.push(p);
      } catch (e) {
        // 1つの画面の失敗は visit が受け止める。ここに来るのは、ブラウザが落ちたなど、続けられないとき
        stopped ??= plainError(e);
      } finally {
        active--;
      }
    }
  }));
  return { pages, notPages, offsite, skipped: [...skipped], left: left.size, stopped };
}

export function formatTriage(r: TriageResult): string {
  const flagged = r.pages.filter((p) => p.flags.length);
  const lines = [`${r.pages.length} 画面を巡回（${(r.durationMs / 1000).toFixed(1)}秒、モデル ${r.model}）。要確認 ${flagged.length} 画面:`];
  const path = (url: string) => url.replace(/^https?:\/\/[^/]+/, '') || '/';
  for (const p of flagged) {
    lines.push(`  ⚠ ${path(p.url)}${p.title ? `（${p.title}）` : ''}`);
    for (const f of p.flags) lines.push(`      - ${f.text}${f.source === 'model' ? `（モデル ${Math.round(f.p * 100)}%）` : '（規則）'}`);
  }
  const ok = r.pages.filter((p) => !p.flags.length);
  if (ok.length) lines.push(`  問題なし: ${ok.map((p) => path(p.url)).join(', ')}`);
  if (r.notPages.length) lines.push(`  画面ではない（ダウンロードなど）: ${r.notPages.map(path).join(', ')}`);
  if (r.offsite.length) lines.push(`  ほかのサイトへ転送された（判定していない）: ${r.offsite.map((x) => `${path(x.url)} → ${x.to}`).join(', ')}`);
  if (r.skipped.length) lines.push(`  踏まなかったリンク（ログアウトや消す操作に見える）${r.skipped.length}件: ${r.skipped.slice(0, 10).map(path).join(', ')}${r.skipped.length > 10 ? ' ほか' : ''}`);
  if (r.left) lines.push(`  上限の${r.pages.length + r.notPages.length + r.offsite.length}画面で止めた。まだ開いていないリンクが、ほかに${r.left}つ以上ある（--max-pages で増やせる）`);
  if (r.stopped) lines.push(`  途中で続けられなくなった（ここまでの結果だけ）: ${r.stopped}`);
  return lines.join('\n');
}
