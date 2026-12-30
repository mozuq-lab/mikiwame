// 手順に「」で書いた表記と、名前がぴったり同じ要素が1つだけなら、モデルを呼ばずにそれを選ぶ
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { Agent } from '../src/agent.ts';
import { choiceCaption } from '../src/captions.ts';
import type { StepRecord } from '../src/record.ts';
import { LocatorCache } from '../src/cache.ts';
import { LexicalDecider } from '../src/decider.ts';
import { formatScenario, writeReports } from '../src/report.ts';
import { computeStats } from '../src/runner.ts';
import type { RunResult, ScenarioResult } from '../src/runner.ts';
import { BrowserSession } from '../src/session.ts';
import { exactLabelMatch, ground, quotedLabel } from '../src/ground.ts';
import type { Decider, DecisionRequest, DecisionResult } from '../src/decider.ts';
import type { Candidate, PageSnapshot } from '../src/snapshot.ts';
import { parseStep } from '../src/steps.ts';
import { picker } from './helpers/agent-page.ts';

let n = 0;
const C = (p: Partial<Candidate>): Candidate => ({
  id: `e${++n}`, role: 'button', name: '', tag: 'button', context: '', section: '', region: 'メイン', states: [],
  inModal: false, blocked: false, order: n, ...p,
});
const S = (text: string) => parseStep(text);

test('手順の対象に「」がちょうど1つなら、その表記を取り出す', () => {
  assert.equal(quotedLabel(S('「ホット」をクリック')), 'ホット');
  assert.equal(quotedLabel(S('「ホット」ボタンをクリック')), 'ホット');
  assert.equal(quotedLabel(S('『次へ』を押す')), '次へ');
  assert.equal(quotedLabel(S('「年齢」に「30」と入力')), '年齢');
  assert.equal(quotedLabel(S('「利用規約に同意する」にチェックを入れる')), '利用規約に同意する');
});

test('「」がない・2つ以上・値だけが「」のときは、表記を取り出さない', () => {
  assert.equal(quotedLabel(S('ホットをクリック')), undefined);
  assert.equal(quotedLabel(S('「年齢を入力してください」の「次へ」をクリック')), undefined);
  assert.equal(quotedLabel(S('年齢に「30」と入力')), undefined);
  assert.equal(quotedLabel(S('「ようこそ」と表示されている')), undefined);
});

test('「」の外に、要素の種類（ボタン・リンク・欄など）以外の言葉があれば、表記を取り出さない（「」が値や目印のことがある）', () => {
  assert.equal(quotedLabel(S('「Admin」の行の鉛筆アイコンをクリック')), undefined);
  assert.equal(quotedLabel(S('ユーザー名で「Admin」を検索する欄に入れる')), undefined);
  assert.equal(quotedLabel(S('フッターの「Contact us」をクリック')), undefined);
  assert.equal(quotedLabel(S('日本語の「ようこそ」ボタンをクリック')), undefined);
  assert.equal(quotedLabel(S('「Add」ボタンを押す')), 'Add');
  assert.equal(quotedLabel(S('「お問い合わせ」リンクをクリック')), 'お問い合わせ');
  assert.equal(quotedLabel(S('「保存」のボタンをクリック')), '保存');
  assert.equal(quotedLabel(S('「Login」 button をクリック')), 'Login');
});

test('同じ意味の別の要素（Hot）があっても、名前が「ホット」の要素を選ぶ', () => {
  const hot = C({ role: 'generic', tag: 'span', name: 'Hot' });
  const ja = C({ name: 'ホット' });
  assert.equal(exactLabelMatch(S('「ホット」をクリック'), [hot, ja, C({ name: 'お茶' })]), ja);
});

test('全角半角・大文字小文字・空白の違いは同じとみなす', () => {
  const b = C({ name: 'ＳＩＧＮ  ｕｐ' });
  assert.equal(exactLabelMatch(S('「Sign up」をクリック'), [C({ name: 'Log in' }), b]), b);
});

test('名前の一部だけが合う要素は選ばない', () => {
  assert.equal(exactLabelMatch(S('「次へ」をクリック'), [C({ name: '次へ進む' }), C({ name: '戻る' })]), undefined);
});

test('名前が同じ要素が2つあれば、選ばずにモデルに任せる', () => {
  assert.equal(exactLabelMatch(S('「カートに追加」をクリック'), [C({ name: 'カートに追加' }), C({ name: 'カートに追加' })]), undefined);
});

test('名前も行き先も同じリンクは1つとみなし、最初のものを選ぶ', () => {
  const a = C({ role: 'link', tag: 'a', name: '登録はこちら', href: '/signup' });
  const b = C({ role: 'link', tag: 'a', name: '登録はこちら', href: '/signup' });
  assert.equal(exactLabelMatch(S('「登録はこちら」をクリック'), [a, b]), a);
  const other = C({ role: 'link', tag: 'a', name: '登録はこちら', href: '/other' });
  assert.equal(exactLabelMatch(S('「登録はこちら」をクリック'), [a, other]), undefined);
});

test('無効の要素は数えない（無効の「次へ」が後ろにあっても、有効なほうを選ぶ）', () => {
  const on = C({ name: '次へ' });
  assert.equal(exactLabelMatch(S('「次へ」をクリック'), [on, C({ name: '次へ', states: ['無効'] })]), on);
  assert.equal(exactLabelMatch(S('「次へ」をクリック'), [C({ name: '次へ', states: ['無効'] })]), undefined);
});

test('入力の手順では、同じ名前のボタンではなく入力欄を選ぶ', () => {
  const box = C({ role: 'textbox', tag: 'input', name: '年齢' });
  assert.equal(exactLabelMatch(S('「年齢」に「30」と入力'), [C({ name: '年齢' }), box]), box);
});

test('名前のない要素や、「」の中が空白だけのときは選ばない', () => {
  assert.equal(exactLabelMatch(S('「 」をクリック'), [C({ name: '' }), C({ name: ' ' })]), undefined);
});

/** 呼ばれたら失敗にするモデル */
const never: Decider = {
  name: 'never',
  vision: false,
  async decide(_req: DecisionRequest): Promise<DecisionResult> {
    throw new Error('モデルが呼ばれた');
  },
};
const snapshotOf = (candidates: Candidate[]): PageSnapshot => ({ url: 'http://x/', title: '', headings: [], alerts: [], candidates, text: '', fullText: '' });

test('表記が一致すれば、モデルを呼ばずに選び、確率1・exact として返す', async () => {
  const ja = C({ name: 'ホット' });
  const g = await ground(never, snapshotOf([C({ role: 'generic', tag: 'span', name: 'Hot' }), ja]), S('「ホット」をクリック'));
  assert.equal(g.candidate, ja);
  assert.equal(g.probability, 1);
  assert.equal(g.exact, true);
  assert.equal(g.ms, 0);
  assert.equal(g.model, '');
});

// ---- ブラウザで（記録と表示） ----

const LESSON = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>レッスン</title></head><body><main>
<h1>この文を翻訳してください</h1>
<p><span role="button" tabindex="0" onclick="out.textContent='Hot を押した'">Hot</span> tea, please.</p>
<button onclick="out.textContent='ホット を押した'">ホット</button><button onclick="out.textContent='お茶 を押した'">お茶</button>
<button onclick="document.title='消した'; out.textContent='削除した'">削除</button>
<output id="out"></output></main></body></html>`;

let browser: Browser;
let server: Server;
let base: string;
let dir: string;
before(async () => {
  browser = await chromium.launch();
  server = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(LESSON));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  dir = mkdtempSync(join(tmpdir(), 'mikiwame-exact-'));
});
after(async () => {
  await browser.close();
  await new Promise((r) => server.close(r));
  rmSync(dir, { recursive: true, force: true });
});

/** いつも「Hot」を選ぶモデル（同じ意味の別の要素を選び違える形） */
class PicksHot extends LexicalDecider {
  calls = 0;
  override async decide(req: DecisionRequest): Promise<DecisionResult> {
    this.calls++;
    const res = await super.decide(req);
    const q = req.questions.target;
    if (q?.type === 'choice') {
      const hot = Object.keys(q.criteria).find((id) => /「Hot」/.test(q.criteria[id]));
      if (hot) res.answers.target = { type: 'choice', choice: hot, probabilities: { [hot]: 0.9, none: 0.1 }, confidence: 0.9 };
    }
    return res;
  }
}

test('「ホット」と書けば、モデルが「Hot」を選ぶ場合でも「ホット」のボタンを押し、表記の一致として記録する。2回目はキャッシュで動く', async () => {
  const cache = new LocatorCache(join(dir, 'hot.json'));
  const page = await browser.newPage();
  try {
    await page.goto(`${base}/lesson`);
    const decider = new PicksHot();
    const text = '「ホット」をクリック';
    const rec = await new Agent(page, { decider, cache, useCache: true }).run(parseStep(text), text, 0);
    assert.equal(rec.status, 'passed', rec.error);
    assert.equal(await page.locator('#out').textContent(), 'ホット を押した');
    assert.deepEqual([rec.via, rec.modelCalls, rec.probability, decider.calls], ['label', 0, 1, 0]);
    assert.match(rec.chosen ?? '', /^ボタン「ホット」/);
    await page.reload();
    const again = await new Agent(page, { decider, cache, useCache: true }).run(parseStep(text), text, 0);
    assert.equal(again.via, 'cache');
    assert.equal(await page.locator('#out').textContent(), 'ホット を押した');
  } finally {
    await page.close();
  }
});

test('「」なしで書いた手順は、今までどおりモデルに選ばせる', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(`${base}/lesson`);
    const decider = new PicksHot();
    const rec = await new Agent(page, { decider }).run(parseStep('ホットをクリック'), 'ホットをクリック', 0);
    assert.equal(rec.via, 'model');
    assert.equal(decider.calls, 1);
  } finally {
    await page.close();
  }
});

test('表記が「削除」と一致して選んだときも、手順に削除とあるので押す', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(`${base}/lesson`);
    const rec = await new Agent(page, { decider: never }).run(parseStep('「削除」をクリック'), '「削除」をクリック', 0);
    assert.equal(rec.status, 'passed', rec.error);
    assert.equal(await page.title(), '消した');
  } finally {
    await page.close();
  }
});

test('MCP の結果の行には、確率の代わりに「（表記が一致）」と出る', async () => {
  const s = new BrowserSession({ baseUrl: base, decider: never });
  try {
    await s.open('/lesson');
    const r = await s.act(['「ホット」をクリック']);
    assert.match(r.text, /^✓ 1\. 「ホット」をクリック → ボタン「ホット」.*（表記が一致）$/m);
  } finally {
    await s.close();
  }
});

test('HTML のレポートでは、選び方の欄に「表記一致」と出る', () => {
  const text = '「ホット」をクリック';
  const rec: StepRecord = { index: 0, text, kind: 'click', step: parseStep(text), status: 'passed', via: 'label', modelCalls: 0, modelMs: 0, totalMs: 1, url: '/', chosen: 'ボタン「ホット」', probability: 1 };
  const sc: ScenarioResult = { name: '翻訳', file: 'a.yaml', url: '/', tags: [], status: 'passed', steps: [rec], skipped: [], durationMs: 1 };
  const run: RunResult = { startedAt: '2026-12-21T00:00:00.000Z', baseUrl: base, model: 'x', workers: 1, durationMs: 1, scenarios: [sc], stats: computeStats([sc]) };
  const html = readFileSync(writeReports(run, join(dir, 'report')).html, 'utf8');
  assert.match(html, /<span class="via label">表記一致<\/span>/);
  assert.match(formatScenario(sc, true), /表記一致/);
});

test('見せるモードの説明は、表記の一致で選んだことと、モデルを呼ばないことを言う', () => {
  const text = '「ホット」をクリック';
  const rec = { index: 0, text, kind: 'click', step: parseStep(text), status: 'passed', via: 'label', modelCalls: 0, modelMs: 0, totalMs: 1, url: '/', chosen: 'ボタン「ホット」' } as StepRecord;
  assert.deepEqual(choiceCaption(rec), { tone: 'label', label: '表記が一致', detail: '手順の「ホット」と名前が同じ要素は1つだけ。モデルは呼ばない', badge: 'クリック' });
});

// ---- 見直しの指摘（違う要素を確率1で選ばない） ----

test('選ぶ手順では、選択欄（select・combobox・listbox）だけを表記の一致で選ぶ（「」が選択肢のまとまりの名前のことがある）', () => {
  const link = C({ role: 'link', tag: 'a', name: 'お支払い方法', href: '/help/pay' });
  const radio = C({ role: 'radio', tag: 'input', name: '代金引換' });
  assert.equal(exactLabelMatch(S('「お支払い方法」で「代金引換」を選択'), [link, radio]), undefined);
  const box = C({ role: 'combobox', tag: 'select', name: 'お支払い方法' });
  assert.equal(exactLabelMatch(S('「お支払い方法」で「代金引換」を選択'), [link, box]), box);
});

test('入力とチェックの手順では、入力欄・チェックボックスだけを表記の一致で選ぶ（ほかに候補がなくても、ボタンやリンクは選ばない）', () => {
  const div = C({ role: 'generic', tag: 'div', name: '検索' });
  assert.equal(exactLabelMatch(S('「検索」に「abc」と入力'), [div, C({ role: 'searchbox', tag: 'input', name: 'キーワード' })]), undefined);
  assert.equal(exactLabelMatch(S('「検索」に「abc」と入力'), [C({ name: '検索' })]), undefined);
  assert.equal(exactLabelMatch(S('「通知」にチェックを入れる'), [C({ role: 'link', tag: 'a', name: '通知', href: '/n' })]), undefined);
  const box = C({ role: 'checkbox', tag: 'input', name: '通知' });
  assert.equal(exactLabelMatch(S('「通知」にチェックを入れる'), [C({ role: 'link', tag: 'a', name: '通知', href: '/n' }), box]), box);
});

test('ダイアログが開いているとき、その裏にある要素は表記の一致で選ばない', () => {
  const row = C({ name: '削除', blocked: true });
  const ok = C({ name: '削除する', inModal: true, region: 'ダイアログ' });
  const cancel = C({ name: 'キャンセル', inModal: true, region: 'ダイアログ' });
  assert.equal(exactLabelMatch(S('「削除」をクリック'), [row, ok, cancel]), undefined);
});

test('「」のあとの種類の言葉（ボタン・リンクなど）と、要素の種類が合わなければ、表記の一致で選ばない', () => {
  const button = C({ name: 'ログイン' });
  const link = C({ role: 'link', tag: 'a', name: 'ログイン', href: '/login' });
  assert.equal(exactLabelMatch(S('「ログイン」リンクをクリック'), [button, C({ role: 'link', tag: 'a', name: 'ログインはこちら', href: '/login' })]), undefined);
  assert.equal(exactLabelMatch(S('「ログイン」リンクをクリック'), [link]), link);
  assert.equal(exactLabelMatch(S('「ログイン」ボタンをクリック'), [button]), button);
  assert.equal(exactLabelMatch(S('「ログイン」ボタンをクリック'), [link]), undefined);
});

// ---- 「選ぶ」の値と、アポストロフィ ----

test('対象のない「選ぶ」の手順では、値を表記として取り出す', () => {
  assert.equal(quotedLabel(S('「友達・家族」を選ぶ')), '友達・家族');
  assert.equal(quotedLabel(S('「1 coffee」を選択')), '1 coffee');
  assert.equal(quotedLabel(S('「お支払い方法」で「代金引換」を選択')), 'お支払い方法', '対象があれば今までどおり対象');
});

test('「選ぶ」の値は、ラジオボタン・選択肢・タブだけを表記の一致で選ぶ（問題全体の枠や、同じ名前のリンクは選ばない）', () => {
  const frame = C({ role: 'generic', tag: 'div', name: '正しい意味を選んでください コーヒー 1 coffee 2 or 3 tea' });
  const coffee = C({ role: 'radio', tag: 'div', name: '1 coffee' });
  assert.equal(exactLabelMatch(S('「1 coffee」を選ぶ'), [frame, coffee, C({ role: 'radio', tag: 'div', name: '2 or' })]), coffee);
  assert.equal(exactLabelMatch(S('「英語」を選ぶ'), [C({ role: 'link', tag: 'a', name: '英語', href: '/en' })]), undefined);
  assert.equal(exactLabelMatch(S('「英語」を選ぶ'), [C({ name: '英語' })]), undefined);
  const tab = C({ role: 'tab', tag: 'button', name: '月額' });
  assert.equal(exactLabelMatch(S('「月額」を選ぶ'), [tab]), tab);
});

test('「」の中のアポストロフィは引用符として読まない（「I\'d」は1つの表記）', () => {
  assert.equal(quotedLabel(S("「I'd」をクリック")), "I'd");
  assert.equal(quotedLabel(S("「I'd」ボタンをクリック")), "I'd");
  assert.equal(quotedLabel(S("「Don't save」をクリック")), "Don't save");
  assert.equal(quotedLabel(S("「I'd」の横の「like」をクリック")), undefined);
  const id = C({ name: "I'd" });
  assert.equal(exactLabelMatch(S("「I'd」をクリック"), [C({ name: 'like' }), id]), id);
});

test('ブラウザで「「1 coffee」を選ぶ」と書けば、問題の枠ではなくラジオボタンを選び、表記の一致として記録する', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(`<main><div onclick="void 0" style="cursor:pointer"><h1>正しい意味を選んでください</h1><p>コーヒー</p>
      <label><input type="radio" name="a" value="1"> 1 coffee</label><label><input type="radio" name="a" value="2"> 2 or</label><label><input type="radio" name="a" value="3"> 3 tea</label></div></main>`);
    const rec = await new Agent(page, { decider: never }).run(parseStep('「1 coffee」を選ぶ'), '「1 coffee」を選ぶ', 0);
    assert.equal(rec.status, 'passed', rec.error);
    assert.equal(rec.via, 'label');
    assert.equal(await page.locator('input[value="1"]').isChecked(), true);
  } finally {
    await page.close();
  }
});

// ---- 見直しの指摘（キャッシュ・選択欄の選択肢） ----

const COFFEE = `<main><div id="frame" onclick="void 0" style="cursor:pointer"><h1>正しい意味を選んでください</h1><p>コーヒー</p>
  <label><input type="radio" name="a" value="1"> 1 coffee</label><label><input type="radio" name="a" value="2"> 2 or</label></div>
  <button onclick="document.title='Save を押した'">Save</button></main>`;

test('覚えていた要素が、表記の一致する要素と違えば、キャッシュを使わずに選び直す（前にモデルが選び違えた要素を残さない）', async () => {
  const cache = new LocatorCache(join(dir, 'stale.json'));
  const page = await browser.newPage();
  try {
    await page.setContent(COFFEE);
    cache.set(LocatorCache.key(page.url(), '「1 coffee」を選ぶ'), { strategies: [{ by: 'css', selector: '#frame' }], description: 'クリックできる要素「正しい意味を選んでください…」', model: 'test' });
    const rec = await new Agent(page, { decider: never, cache, useCache: true }).run(parseStep('「1 coffee」を選ぶ'), '「1 coffee」を選ぶ', 0);
    assert.equal(rec.status, 'passed', rec.error);
    assert.deepEqual([rec.via, rec.healed], ['label', true]);
    assert.equal(await page.locator('input[value="1"]').isChecked(), true);
    assert.ok(rec.warnings?.some((w) => /^覚えていた要素「.*」は、手順の「1 coffee」と名前が同じ要素と違うので、選び直した$/.test(w)), String(rec.warnings));
  } finally {
    await page.close();
  }
});

test('表記の一致する要素がなければ、覚えていても、名前の違う要素は使わない（「」は、画面の表記を書くもの）', async () => {
  const cache = new LocatorCache(join(dir, 'keep.json'));
  const page = await browser.newPage();
  try {
    await page.setContent(COFFEE);
    const before = await page.title();
    cache.set(LocatorCache.key(page.url(), '「保存」をクリック'), { strategies: [{ by: 'role', role: 'button', name: 'Save' }], description: 'ボタン「Save」', model: 'test' });
    const rec = await new Agent(page, { decider: picker('Save'), cache, useCache: true, actionTimeout: 500 }).run(parseStep('「保存」をクリック'), '「保存」をクリック', 0);
    assert.equal(rec.status, 'failed');
    assert.match(String(rec.error), /「Save」は、「保存」という名前ではない/);
    assert.equal(await page.title(), before);
  } finally {
    await page.close();
  }
});

test('「選ぶ」の値を選択肢に持つ選択欄も、同じ名前の要素として数える（タブと選択欄の両方にあれば、モデルに任せる）', () => {
  const tab = C({ role: 'tab', tag: 'button', name: '英語' });
  const lang = C({ role: 'combobox', tag: 'select', name: '字幕の言語', options: ['日本語', '英語'] });
  assert.equal(exactLabelMatch(S('「英語」を選ぶ'), [tab, lang]), undefined);
  assert.equal(exactLabelMatch(S('「英語」を選ぶ'), [C({ role: 'link', tag: 'a', name: '英語', href: '/en' }), lang]), lang);
});

test('ブラウザで、値を選択肢に持つ選択欄が1つだけなら、その選択欄で選ぶ', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(`<main><label>字幕の言語 <select id="sub"><option>日本語</option><option>英語</option></select></label></main>`);
    const rec = await new Agent(page, { decider: never }).run(parseStep('「英語」を選ぶ'), '「英語」を選ぶ', 0);
    assert.equal(rec.status, 'passed', rec.error);
    assert.equal(rec.via, 'label');
    assert.equal(await page.locator('#sub').inputValue(), '英語');
  } finally {
    await page.close();
  }
});

test('押すと切り替わるボタン（aria-pressed）とタブの状態の確かめも、「」の表記の一致で決める', () => {
  const bold = C({ role: 'button', tag: 'button', name: '太字', toggle: true });
  const plain = C({ role: 'button', tag: 'button', name: '保存' });
  const tab = C({ role: 'tab', tag: 'button', name: '一覧' });
  assert.equal(exactLabelMatch(S('「太字」にチェックが入っている'), [plain, bold, tab]), bold);
  assert.equal(exactLabelMatch(S('「太字」にチェックを入れる'), [plain, bold, tab]), bold);
  assert.equal(exactLabelMatch(S('「一覧」が選ばれている'), [plain, bold, tab]), tab);
  assert.equal(exactLabelMatch(S('「保存」にチェックが入っている'), [plain, bold, tab]), undefined, '状態を持たないボタンは選ばない');
});
