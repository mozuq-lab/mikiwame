// 要素を特定できずに止まったとき、手順の「」の表記の要素が閉じた欄の中にあれば、そう知らせる。
// 「ご注文の流れ」が閉じた欄の中にある画面で、「手順の書き方を画面の表記に近づけて」とだけ出て、本当の原因が分からなかった

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import type { DecisionRequest, DecisionResult } from '../src/decider.ts';
import { lastQuotedLabel, trailingQuotedLabel } from '../src/ground.ts';
import { parseStep } from '../src/steps.ts';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

async function pageWith(html: string): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html lang="ja"><head><title>テスト</title></head><body>${html}</body></html>`);
  return page;
}

/** 迷うモデル（最初の候補を40%で選ぶ）か、「該当なし」と答えるモデルの代わり */
class Answer extends LexicalDecider {
  private mode: 'unsure' | 'none';
  constructor(mode: 'unsure' | 'none') {
    super();
    this.mode = mode;
  }
  override async decide(req: DecisionRequest): Promise<DecisionResult> {
    const res = await super.decide(req);
    for (const [k, q] of Object.entries(req.questions)) {
      if (q.type !== 'choice') continue;
      const ids = Object.keys(q.criteria).filter((id) => id !== 'none');
      const choice = this.mode === 'none' ? 'none' : ids[0];
      const probabilities = Object.fromEntries([...ids, 'none'].map((id) => [id, id === choice ? 0.4 : 0.6 / ids.length]));
      res.answers[k] = { type: 'choice', choice, probabilities, confidence: 0.4 };
    }
    return res;
  }
}

const run = (page: Page, text: string, mode: 'unsure' | 'none' = 'unsure') => new Agent(page, { decider: new Answer(mode), actionTimeout: 300 }).run(parseStep(text), text, 0);

// タブで切り替える欄のうち、閉じたほうに「ご注文の流れ」がある
const TABS = `<main><div class="tabs"><button>ご注文</button><button>ご利用案内</button></div>
  <div class="panel"><a href="/express">定型サイズで注文する</a></div>
  <div class="panel" style="display:none"><a href="/first">はじめてのお客様へ</a><a href="/flow">ご注文の流れ</a><a href="/guide">ご利用案内</a><a href="/data">データ入稿のご案内</a><a href="/qa">Q&amp;A</a></div></main>`;

test('「」の表記の要素が display:none の欄の中にあれば、止まった文で知らせ、同じ欄の項目を3つまで挙げる', async () => {
  const page = await pageWith(TABS);
  const rec = await run(page, '「ご注文の流れ」をクリック');
  assert.equal(rec.status, 'failed');
  assert.match(rec.error ?? '', /「ご注文の流れ」は画面の中にあるが、閉じた欄（メニュー・タブ・折りたたみなど）の中にあって見えていない（同じ欄に「はじめてのお客様へ」「ご利用案内」「データ入稿のご案内」）。先にその欄を開く手順を入れる/);
  assert.equal(rec.hiddenTarget, true);
  assert.ok(!/画面の表記に近づけて/.test(rec.error ?? ''), rec.error);
  await page.close();
});

test('高さ0の欄（閉じたアコーディオン）の中でも知らせる。「…」の「…」と書いた手順は、最後の「」の表記で探す', async () => {
  const page = await pageWith(`<main><h2>デザイン、プリントについて</h2>
    <div style="cursor:pointer" onclick="this.nextElementSibling.style.height='auto'">折りパンフレット印刷</div>
    <dl style="height:0;overflow:hidden"><p>くわしくは <a href="/faq/brochures">こちらのFAQページ</a></p></dl></main>`);
  const rec = await run(page, '「デザイン、プリントについて」の「こちらのFAQページ」をクリック', 'none');
  assert.equal(rec.status, 'failed');
  assert.match(rec.error ?? '', /^操作する要素を特定できない（モデルの答え:「該当なし」）。候補: .*。「こちらのFAQページ」は画面の中にあるが、閉じた欄（メニュー・タブ・折りたたみなど）の中にあって見えていない。先にその欄を開く手順を入れる/);
  assert.equal(rec.hiddenTarget, true);
  await page.close();
});

test('見えない同名の要素がなければ、止まった文は今までのまま', async () => {
  const page = await pageWith(TABS);
  const rec = await run(page, '「会社概要」をクリック');
  assert.equal(rec.status, 'failed');
  assert.ok(!/閉じた欄/.test(rec.error ?? ''), rec.error);
  assert.equal(rec.hiddenTarget, undefined);
  await page.close();
});

test('同じ名前の要素が見えていれば、閉じた欄の知らせは出さない', async () => {
  // 見えている「ご利用案内」タブがあるので、閉じた欄の中の「ご利用案内」リンクのことは言わない
  const page = await pageWith(TABS.replace('<button>ご利用案内</button>', '<button disabled>ご利用案内</button>'));
  const rec = await run(page, '「ご利用案内」リンクをクリック');
  assert.ok(!/閉じた欄/.test(rec.error ?? ''), rec.error);
  assert.equal(rec.hiddenTarget, undefined);
  await page.close();
});

test('lastQuotedLabel: 手順の対象の最後の「」の表記（対象のない「選ぶ」は値）', () => {
  assert.equal(lastQuotedLabel(parseStep('「年齢」の「次へ」をクリック')), '次へ');
  assert.equal(lastQuotedLabel(parseStep('「ログイン」をクリック')), 'ログイン');
  assert.equal(lastQuotedLabel(parseStep('ログインをクリック')), undefined);
  assert.equal(lastQuotedLabel(parseStep('「英語」を選ぶ')), '英語');
});

/** 説明に want を含む候補を確率0.95で選ぶモデルの代わり（よくある質問の画面で、閉じた欄の見出しを選んだことがある） */
class Pick extends LexicalDecider {
  private want: string;
  constructor(want: string) {
    super();
    this.want = want;
  }
  override async decide(req: DecisionRequest): Promise<DecisionResult> {
    const res = await super.decide(req);
    for (const [k, q] of Object.entries(req.questions)) {
      if (q.type !== 'choice') continue;
      const ids = Object.keys(q.criteria).filter((id) => id !== 'none');
      const hit = ids.find((id) => q.criteria[id].includes(this.want));
      if (!hit) continue;
      const probabilities = Object.fromEntries([...ids, 'none'].map((id) => [id, id === hit ? 0.95 : 0.05 / ids.length]));
      res.answers[k] = { type: 'choice', choice: hit, probabilities, confidence: 0.95 };
    }
    return res;
  }
}
const pick = (page: Page, want: string, text: string) => new Agent(page, { decider: new Pick(want), actionTimeout: 300 }).run(parseStep(text), text, 0);

test('手順が「」の表記で終わり、その名前の要素が閉じた欄の中にしかないなら、モデルが名前の違う要素を選んでも押さずに知らせる', async () => {
  const page = await pageWith(`<main><div class="q" style="cursor:pointer" onclick="document.title='見出しを押した'">デザイン、プリントについて よくある質問</div>
    <dl style="height:0;overflow:hidden"><p>くわしくは <a href="/faq/brochures">こちらのFAQページ</a></p></dl></main>`);
  const rec = await pick(page, 'よくある質問', '「デザイン、プリントについて よくある質問」の「こちらのFAQページ」をクリック');
  assert.equal(rec.status, 'failed');
  assert.equal(rec.failure, 'no-element');
  assert.match(rec.error ?? '', /^手順の要素が画面に見えていない（モデルはクリックできる要素「デザイン、プリントについて よくある質問」を選んだが、名前が違う）。「こちらのFAQページ」は画面の中にあるが、閉じた欄/);
  assert.equal(rec.hiddenTarget, true);
  assert.notEqual(await page.title(), '見出しを押した');
  await page.close();
});

test('「」の表記が目印で、手順が別の言葉で終わるときは、同じ名前の要素が閉じた欄にあっても止めない', async () => {
  const page = await pageWith(`<main><p>ログイン <button aria-label="設定" onclick="document.title='設定を押した'">⚙</button></p>
    <div style="display:none"><a href="/login">ログイン</a></div></main>`);
  const rec = await pick(page, '設定', '「ログイン」の横の歯車アイコンをクリック');
  assert.equal(rec.status, 'passed', rec.error);
  assert.equal(await page.title(), '設定を押した');
  await page.close();
});

test('trailingQuotedLabel: 手順の対象が「」の表記（と要素の種類の言葉）で終わるときだけ、その表記', () => {
  assert.equal(trailingQuotedLabel(parseStep('「年齢」の「次へ」をクリック')), '次へ');
  assert.equal(trailingQuotedLabel(parseStep('「次へ」ボタンをクリック')), '次へ');
  assert.equal(trailingQuotedLabel(parseStep('「Admin」の行の鉛筆アイコンをクリック')), undefined);
});

// ---- 見直しの指摘 ----
test('body が overflow:hidden で中身が絶対配置のページでは、見えている要素を閉じた欄の中と言わない', async () => {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html><head><style>body{margin:0;overflow:hidden} #app{position:absolute;inset:0}</style></head><body><div id="app"><button>保存</button></div></body></html>`);
  const rec = await run(page, '「保存」をクリック');
  assert.equal(rec.status, 'passed', rec.error);
  await page.close();
});

test('同じ名前（を含む名前）の要素が画面の候補にあれば、閉じた欄の知らせは出さない（a・button でない要素や、名前に添え書きのあるリンクでも）', async () => {
  const page = await pageWith(`<main><div style="cursor:pointer">カート</div><div style="cursor:pointer">カート</div>
    <a href="/flow">ご注文の流れ<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">（新しいタブで開く）</span></a>
    <div style="display:none"><a href="/cart">カート</a><a href="/fav">お気に入り</a><a href="/flow">ご注文の流れ</a></div></main>`);
  for (const step of ['「カート」をクリック', '「ご注文の流れ」をクリック']) {
    const rec = await run(page, step);
    assert.ok(!/閉じた欄/.test(rec.error ?? ''), `${step}: ${rec.error}`);
  }
  await page.close();
});

test('知らせに挙げる同じ欄の項目の名前は、30字までで切る', async () => {
  const long = 'とても長いカードの説明文がそのままリンクの名前になっているもの'.repeat(3);
  const page = await pageWith(`<main><a href="/top">トップへ</a><div style="display:none"><a href="/a">${long}</a><a href="/flow">ご注文の流れ</a></div></main>`);
  const rec = await run(page, '「ご注文の流れ」をクリック');
  const item = (rec.error ?? '').match(/同じ欄に「([^」]+)」/)?.[1] ?? '';
  assert.ok(item.length <= 30 && item.endsWith('…'), item);
  await page.close();
});

test('入力・選択の手順や、選んだリンクと行き先が同じ隠れたリンクがあるときは、名前が違っても止めない', async () => {
  const page = await pageWith(`<main><input aria-label="キーワードで検索"><a href="#s" title="Search">🔍</a>
    <div style="display:none"><a href="#k">検索</a><a href="#s">サイト内検索</a></div></main>`);
  const fill = await pick(page, 'キーワード', '「検索」に「イヤホン」と入力');
  assert.equal(fill.status, 'passed', fill.error);
  const click = await pick(page, '🔍', '「サイト内検索」をクリック');
  assert.equal(click.status, 'passed', click.error);
  await page.close();
});
