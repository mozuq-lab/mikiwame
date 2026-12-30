// 手順の文が頼んでいない「削除」などを押さない仕組みを、小さなHTMLで確かめる。
// 意思決定モデルの代わりに字句一致を使うので Ollama は不要。

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { Agent, dialogKey } from '../src/agent.ts';
import type { StepRecord } from '../src/record.ts';
import { LocatorCache } from '../src/cache.ts';
import { LexicalDecider } from '../src/decider.ts';
import type { DecisionRequest, DecisionResult } from '../src/decider.ts';
import type { RunResult, ScenarioResult } from '../src/runner.ts';
import { computeStats } from '../src/runner.ts';
import { dismissPool } from '../src/ground.ts';
import { takeSnapshot } from '../src/snapshot.ts';
import { parseStep } from '../src/steps.ts';
import { buildSummary } from '../src/summary.ts';

const PAGES: Record<string, string> = {};
let server: Server;
let base: string;
let browser: Browser;
before(async () => {
  server = createServer((req, res) => {
    const html = PAGES[(req.url ?? '/').split('?')[0]];
    if (!html) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="ja"><head><title>テスト</title></head><body>${html}</body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
  await new Promise((r) => server.close(r));
});

async function served(path: string, html: string): Promise<Page> {
  PAGES[path] = html;
  const page = await browser.newPage();
  await page.goto(base + path);
  return page;
}

const run = (agent: Agent, text: string, i = 0) => agent.run(parseStep(text), text, i);

/**
 * 選び違えるモデルの代わり。問いの instructions が when に合う選ぶ問いで、説明に want を含む候補があれば、それを確率0.95で選ぶ。
 * それ以外は字句一致に任せる
 */
class Pick extends LexicalDecider {
  private want: string;
  private when: RegExp;
  constructor(want: string, when: RegExp = /./) {
    super();
    this.want = want;
    this.when = when;
  }
  override async decide(req: DecisionRequest): Promise<DecisionResult> {
    const res = await super.decide(req);
    for (const [k, q] of Object.entries(req.questions)) {
      if (q.type !== 'choice' || !this.when.test(q.instructions)) continue;
      const ids = Object.keys(q.criteria).filter((id) => id !== 'none');
      const hit = ids.find((id) => q.criteria[id].includes(this.want));
      if (!hit) continue;
      const rest = (1 - 0.95) / Math.max(1, ids.length - 1);
      const probabilities = Object.fromEntries(ids.map((id) => [id, id === hit ? 0.95 : rest]));
      res.answers[k] = { type: 'choice', choice: hit, probabilities, confidence: 0.95 };
    }
    return res;
  }
}

// モデルの選び違いを試す手順は「」を付けずに書く（「」の表記と名前が同じ要素が1つだけなら、モデルを呼ばずに選ぶため）
const TWO_BUTTONS = `<main><button onclick="document.title='消した'">削除</button><button onclick="document.title='保存した'">保存</button></main>`;
const REFUSAL = '「削除」（ボタン）は消す操作に見えますが、手順の文に消す指示がないので押しませんでした。消すなら、手順に「削除」などと書いてください';

test('モデルが手順にない「削除」を選んだら、押さずに unrequested-delete で止まる', async () => {
  const page = await served('/g1', TWO_BUTTONS);
  const rec = await run(new Agent(page, { decider: new Pick('削除') }), '保存をクリック');
  assert.equal(rec.status, 'failed');
  assert.equal(rec.failure, 'unrequested-delete');
  assert.equal(rec.error, REFUSAL);
  assert.notEqual(await page.title(), '消した');
  await page.close();
});

test('手順に「削除」と書けば、削除のボタンを押す', async () => {
  const page = await served('/g2', TWO_BUTTONS);
  const rec = await run(new Agent(page, { decider: new Pick('削除') }), '「削除」をクリック');
  assert.equal(rec.status, 'passed', rec.error);
  assert.equal(await page.title(), '消した');
  await page.close();
});

test('キャッシュが手順にない「削除」を指していたら、押さずに選び直す（「」の表記が一致すれば、モデルは呼ばない）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-guard-'));
  try {
    const page = await served('/g3', TWO_BUTTONS);
    const cache = new LocatorCache(join(dir, 'cache.json'));
    cache.set(LocatorCache.key(page.url(), '「保存」をクリック'), { strategies: [{ by: 'role', role: 'button', name: '削除' }], description: 'ボタン「削除」', model: 'test' });
    const rec = await run(new Agent(page, { decider: new LexicalDecider(), cache, useCache: true }), '「保存」をクリック');
    assert.equal(rec.status, 'passed', rec.error);
    assert.equal(rec.via, 'label');
    assert.equal(rec.healed, true);
    assert.equal(await page.title(), '保存した');
    assert.ok(rec.warnings?.includes('覚えていた要素「削除」は消す操作に見えるので押さず、選び直した'), String(rec.warnings));
    await page.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 名前のないアイコンのボタン。画面が変わって、同じロケータが、編集の絵ではなく、ゴミ箱の絵を指すようになった
const ICONS = (icon: string) => `<style>.bi-trash::before{content:"\\f5de"}</style><main><ul><li>りんご <button data-testid="act" onclick="document.title='${icon}'"><i class="bi bi-${icon}"></i></button></li></ul></main>`;
const actEntry = { strategies: [{ by: 'testid' as const, value: 'act' }], description: 'ボタン「(名前なし)」', model: 'test' };

test('キャッシュの要素が、名前のないゴミ箱のアイコンに変わっていたら、押さない', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-guard-'));
  try {
    const page = await served('/g3c', ICONS('trash'));
    const cache = new LocatorCache(join(dir, 'cache.json'));
    cache.set(LocatorCache.key(page.url(), 'りんごの編集をクリック'), actEntry);
    const rec = await run(new Agent(page, { decider: new Pick('trash'), cache, useCache: true }), 'りんごの編集をクリック');
    assert.notEqual(await page.title(), 'trash');
    assert.equal(rec.failure, 'unrequested-delete', rec.error);
    assert.ok(rec.warnings?.includes('覚えていた要素「trash-icon」は消す操作に見えるので押さず、選び直した'), String(rec.warnings));
    await page.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** 同じゴミ箱でも、作りが違うもの。{I} はアイコン、{A} は、覚えていたロケータの印と、押したときの動き */
const TRASH_FORMS: Record<string, string> = {
  'value の付いたボタン': '<button {A} value="5">{I}</button>',
  'リンクの中のボタン': '<a href="#x"><button {A}>{I}</button></a>',
  'ボタンの中の span': '<button><span {A} style="display:inline-block;width:20px;height:20px">{I}</span></button>',
  'リンクの中の span': '<a href="#x"><span {A} style="display:inline-block;width:20px;height:20px">{I}</span></a>',
  'ボタンを包む span': '<span {A}><button>{I}</button></span>',
  'Shadow DOM の中のボタン': '<x-b {A}><template shadowrootmode="open"><style>.bi-trash::before{content:"\\f5de"}</style><button>{I}</button></template></x-b>',
};

test('キャッシュの要素が、名前のないゴミ箱のアイコンに変わっていたら、ボタンの作りが違っても押さない', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-guard-'));
  const pressed: string[] = [];
  try {
    // 字形のアイコン、SVG のアイコン、alt のない画像
    const icons = ['<i class="bi bi-trash"></i>', '<svg width="16" height="16"><use href="#icon-trash"></use></svg>', '<img src="/img/trash.png?v=2" width="16" height="16">'];
    for (const [form, html, icon] of Object.entries(TRASH_FORMS).flatMap(([f, h]) => icons.map((i) => [f, h, i]))) {
      const body = html.replace('{I}', icon).replace('{A}', `data-testid="act" onclick="document.title='trash'"`);
      const page = await served('/g3f', `<style>.bi-trash::before{content:"\\f5de"}</style><main><ul><li>りんご ${body}</li></ul></main>`);
      const cache = new LocatorCache(join(dir, 'cache.json'));
      cache.set(LocatorCache.key(page.url(), 'りんごの編集をクリック'), actEntry);
      const rec = await run(new Agent(page, { decider: new Pick('trash'), cache, useCache: true }), 'りんごの編集をクリック');
      if ((await page.title()) === 'trash' || !rec.warnings?.some((w) => w.includes('選び直した'))) pressed.push(`${form} ${icon.slice(1, 4)}: ${rec.status} ${rec.via} ${rec.warnings ?? ''}`);
      await page.close();
    }
    assert.deepEqual(pressed, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('キャッシュの要素が、名前のないほかのアイコンなら、これまでどおりモデルを呼ばずに押す', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-guard-'));
  try {
    const page = await served('/g3d', ICONS('pencil'));
    const cache = new LocatorCache(join(dir, 'cache.json'));
    cache.set(LocatorCache.key(page.url(), 'りんごの編集をクリック'), actEntry);
    const rec = await run(new Agent(page, { decider: new LexicalDecider(), cache, useCache: true }), 'りんごの編集をクリック');
    assert.equal(rec.status, 'passed', rec.error);
    assert.equal(rec.via, 'cache');
    assert.equal(rec.modelCalls, 0);
    assert.equal(await page.title(), 'pencil');
    await page.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ポップアップを閉じると覚えていたボタンが、名前のないゴミ箱のアイコンに変わっていたら、押さずに選び直す', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-guard-'));
  try {
    const page = await served('/g3e', `<main><button onclick="document.title+='保存'">保存</button></main>
<div role="dialog" aria-modal="true" aria-label="お知らせ" id="d" style="position:fixed;inset:0;background:#fff">
<button data-testid="act" onclick="document.title='消した';d.remove()"><i class="bi bi-trash"></i></button><button onclick="document.title='閉じた';d.remove()">閉じる</button></div>`);
    const cache = new LocatorCache(join(dir, 'cache.json'));
    cache.set(dialogKey(await takeSnapshot(page)), actEntry);
    const rec = await run(new Agent(page, { decider: new Pick('閉じる', /閉じる/), cache, useCache: true }), '「保存」をクリック');
    assert.equal(rec.status, 'passed', rec.error);
    assert.equal(await page.title(), '閉じた保存');
    await page.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('キャッシュの要素も、名前（aria-label）と見えている文字が違えば、見えている文字で消す操作かを見る', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-guard-'));
  try {
    const page = await served('/g3b', `<main><button aria-label="保存" onclick="document.title='消した'">削除</button></main>`);
    const cache = new LocatorCache(join(dir, 'cache.json'));
    cache.set(LocatorCache.key(page.url(), '「保存」をクリック'), { strategies: [{ by: 'role', role: 'button', name: '保存' }], description: 'ボタン「保存」', model: 'test' });
    const rec = await run(new Agent(page, { decider: new LexicalDecider(), cache, useCache: true, minProbability: 0 }), '「保存」をクリック');
    assert.notEqual(await page.title(), '消した');
    assert.equal(rec.status, 'failed');
    assert.equal(rec.failure, 'unrequested-delete', rec.error);
    await page.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('邪魔なダイアログを閉じるとき、「削除」のボタンでは閉じない', async () => {
  const page = await served('/g4', `<main><button onclick="document.title='申し込んだ'">申し込む</button></main>
    <div id="ov" role="dialog" aria-modal="true" aria-label="お知らせ" style="position:fixed;inset:0;background:#fff;z-index:10">
      <p>お知らせ</p>
      <button onclick="document.title='消した';ov.remove()">削除</button>
      <button onclick="ov.remove()">閉じる</button>
    </div>`);
  const rec = await run(new Agent(page, { decider: new Pick('削除', /ダイアログを閉じる/) }), '「申し込む」をクリック');
  assert.equal(rec.status, 'passed', rec.error);
  assert.equal(rec.dismissed?.length, 1);
  assert.match(rec.dismissed![0], /→「閉じる」$/);
  assert.equal(await page.title(), '申し込んだ');
  await page.close();
});

test('止めた失敗には、要約で「削除」と書くよう案内する', () => {
  const step: StepRecord = {
    index: 0, text: '「保存」をクリック', kind: 'click', step: parseStep('「保存」をクリック'), status: 'failed', via: 'model', modelCalls: 1, modelMs: 1, totalMs: 1, url: '/',
    failure: 'unrequested-delete', error: REFUSAL, chosen: 'ボタン「削除」',
  };
  const sc: ScenarioResult = { name: '保存する', file: 'scenarios/x.yaml', url: '/', tags: [], status: 'failed', durationMs: 1, skipped: [], steps: [step] };
  const r: RunResult = { startedAt: '2026-12-21T00:00:00Z', baseUrl: 'http://x', model: 'm', workers: 1, durationMs: 1, scenarios: [sc], stats: computeStats([sc]) };
  assert.match(buildSummary(r).failures[0].hint, /手順にない「削除」などを押しそうになったので止めた/);
});

test('覚えていた閉じるボタンが、いまの画面で「削除」を指していたら押さず、モデルで選び直す', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-guard-'));
  try {
    const page = await served('/g5', `<main><button onclick="document.title='申し込んだ'">申し込む</button><output id="deleted"></output></main>
      <div id="ov" role="dialog" aria-modal="true" aria-label="お知らせ" style="position:fixed;inset:0;background:#fff;z-index:10">
        <h2>お知らせ</h2>
        <button onclick="deleted.textContent='消した';ov.remove()">削除</button>
        <button onclick="ov.remove()">閉じる</button>
      </div>`);
    const cache = new LocatorCache(join(dir, 'cache.json'));
    // 前の画面では、1つ目のボタンが「閉じる」だった（並びが変わって、いまは「削除」を指す）
    cache.set(dialogKey(await takeSnapshot(page)), { strategies: [{ by: 'css', selector: '#ov button', nth: 0 }], description: '閉じる', model: 'test' });
    const rec = await run(new Agent(page, { decider: new LexicalDecider(), cache, useCache: true }), '「申し込む」をクリック');
    assert.equal(rec.status, 'passed', rec.error);
    assert.match(rec.dismissed?.[0] ?? '', /→「閉じる」$/);
    assert.equal(await page.textContent('#deleted'), '', '「削除」を押した');
    assert.equal(await page.title(), '申し込んだ');
    await page.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('名前のないゴミ箱のアイコンのボタンも、手順になければ押さない', async () => {
  const page = await served('/g6', `<svg style="display:none"><symbol id="icon-trash" viewBox="0 0 10 10"><rect width="10" height="10"/></symbol></svg>
    <main><button onclick="document.title='消した'"><svg width="16" height="16"><use href="#icon-trash"></use></svg></button><button onclick="document.title='保存した'">保存</button></main>`);
  const rec = await run(new Agent(page, { decider: new Pick('trash') }), '保存をクリック');
  assert.equal(rec.status, 'failed');
  assert.equal(rec.failure, 'unrequested-delete');
  assert.match(rec.error ?? '', /^「trash-icon」（ボタン）は消す操作に見えますが/);
  assert.notEqual(await page.title(), '消した');
  await page.close();
});

/** 「始める」を押すと、題が「確認」のダイアログが、裏の「設定」を隠す */
const asked = (body: string, buttons: string[]) => `<main><button onclick="d.hidden=false">始める</button><button onclick="document.title+='設定'">設定</button></main>
  <div id="d" hidden role="dialog" aria-modal="true" aria-label="確認" style="position:fixed;inset:0;background:#fff"><p>${body}</p>${buttons.map((b) => `<button onclick="document.title+='${b}';d.hidden=true">${b}</button>`).join('')}</div>`;

test('前に閉じたダイアログのボタンを、題とボタンが同じでも、中の文が違うダイアログには使わない', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-guard-'));
  try {
    const cache = new LocatorCache(join(dir, 'cache.json'));
    const go = async (path: string, body: string, want: string) => {
      const page = await served(path, asked(body, ['OK', 'キャンセル']));
      const agent = new Agent(page, { decider: new Pick(`「${want}」`, /ダイアログを閉じる/), cache, useCache: true });
      // 手順で開いたダイアログは閉じないので、ひとりでに出たことにする
      await page.evaluate(() => { document.querySelector<HTMLElement>('#d')!.hidden = false; });
      const rec = await run(agent, '「設定」をクリック');
      const title = await page.title();
      await page.close();
      return { title, calls: rec.modelCalls, error: rec.error };
    };
    assert.match((await go('/k1', '3件のお知らせがあります。', 'OK')).title, /OK設定$/);
    // 件数だけの違いは、同じダイアログ。モデルを呼ばない
    const again = await go('/k1', '5件のお知らせがあります。', 'キャンセル');
    assert.match(again.title, /OK設定$/, again.error);
    assert.equal(again.calls, 0);
    const other = await go('/k1', 'この内容で注文を確定しますか？', 'キャンセル');
    assert.match(other.title, /キャンセル設定$/, other.error);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('消す操作の確かめのダイアログは、進むほうの答えでは閉じない', async () => {
  const pool = async (body: string, buttons: string[]) => {
    const page = await served('/k2', asked(body, buttons));
    await page.click('text=始める');
    const names = dismissPool(await takeSnapshot(page)).map((c) => c.name);
    await page.close();
    return names;
  };
  assert.deepEqual(await pool('選んだ3件を削除しますか？', ['OK', 'キャンセル']), ['キャンセル']);
  assert.deepEqual(await pool('この操作は取り消せません。本当に削除しますか？', ['はい', 'いいえ']), ['いいえ']);
  assert.deepEqual(await pool('Delete this item?', ['Continue', 'Go back']), ['Go back']);
  // 消すボタンの名前で分かるものは、ほかのボタンで閉じてよい
  assert.deepEqual(await pool('変更を破棄しますか？', ['破棄する', '編集を続ける']), ['編集を続ける']);
  // 残すかを聞いているものは、断るほうが消す
  assert.deepEqual(await pool('入力した内容を残しますか？（いいえを選ぶと破棄します）', ['はい', 'いいえ']), ['はい']);
  assert.deepEqual(await pool('下書きを復元しますか？ 復元しない場合、下書きは破棄されます。', ['復元する', '復元しない']), ['復元する']);
  assert.deepEqual(await pool('保存しますか？ 保存しないと、入力した内容は破棄されます。', ['保存する', '保存しない', 'キャンセル']), ['保存する', 'キャンセル']);
  // 「不要なデータ」「構わない」は、断る答えではない。「中止」「入力を続ける」は、いまのままにする答え
  assert.deepEqual(await pool('キャッシュを削除しますか？', ['不要なデータをクリア', 'キャンセル']), ['キャンセル']);
  assert.deepEqual(await pool('データは消去されますが、構いませんか？', ['構わない', 'やめる']), ['やめる']);
  assert.deepEqual(await pool('アカウントを削除しますか？', ['実行', '中止']), ['中止']);
  assert.deepEqual(await pool('このページを離れますか？ 入力した内容は破棄されます。', ['移動する', '入力を続ける']), ['入力を続ける']);
  // 時間切れの知らせは、延ばす
  assert.deepEqual(await pool('まもなく接続が切れます。入力した内容は破棄されます。延長しますか？', ['延長する', 'ログアウト']), ['延長する']);
  assert.deepEqual(await pool('契約を延長しますか？ 延長しないと、データは削除されます。', ['延長する']), []);
  // 断るボタンがなければ、何も押さない
  assert.deepEqual(await pool('選んだ3件を削除しますか？', ['OK']), []);
  // 聞いていないお知らせは、閉じてよい
  assert.deepEqual(await pool('古い下書きは、1月に自動で削除されます。', ['OK']), ['OK']);
  // 消す話でなければ、これまでどおり、どれを押すかはモデルが選ぶ
  assert.deepEqual(await pool('通知を受け取りますか？', ['OK', 'キャンセル']), ['OK', 'キャンセル']);
  // 消すことに触れただけのお知らせや同意も、断るボタンで閉じられる
  assert.deepEqual(await pool('古いキャッシュが消去されます。いま更新しますか？', ['更新', 'あとで']), ['あとで']);
  assert.deepEqual(await pool('回答は集計後に消去します。ご協力いただけますか？', ['回答する', 'またの機会に']), ['またの機会に']);
  assert.deepEqual(await pool('Deleted items? You can now restore from Trash.', ['Take a tour', 'Skip']), ['Skip']);
  assert.deepEqual(await pool('Deleted items? You can now restore from Trash.', ['Take a tour', 'Not now']), ['Not now']);
  // 消せるという説明は、消す確かめではない
  assert.deepEqual(await pool('Cookie はブラウザの設定からいつでも削除できます。同意しますか？', ['同意する']), ['同意する']);
  assert.deepEqual(await pool('You can delete cookies at any time. Do you accept?', ['Accept']), ['Accept']);
  assert.deepEqual(await pool('Cookie を使います。Cookie はいつでも削除できます。よろしいですか？', ['OK']), ['OK']);
  assert.deepEqual(await pool('Cookie はブラウザの設定で削除できます。同意しますか？', ['同意する']), ['同意する']);
  assert.deepEqual(await pool('We use cookies. You can delete cookies through your browser settings. Do you accept?', ['Accept']), ['Accept']);
  assert.deepEqual(await pool('クッキーの情報は、13か月後に自動で削除されます。利用を許可しますか？', ['すべて許可']), ['すべて許可']);
  assert.deepEqual(await pool('すべてのCookieを削除しますか？', ['OK']), []);
  assert.deepEqual(await pool('Cookieの情報を初期化します。よろしいですか？', ['OK']), []);
  assert.deepEqual(await pool('Are you sure you want to delete all cookies?', ['OK']), []);
  // 聞いているのがほかのことで、断るボタンもなければ、閉じてよい。「よろしいですか」「続けますか」は、消すことを聞いている
  assert.deepEqual(await pool('ログインのないアカウントは削除されます。ご不明な点はありませんか？', ['OK']), ['OK']);
  assert.deepEqual(await pool('お困りですか？ データの削除方法は、ヘルプをご覧ください。', ['わかりました']), ['わかりました']);
  assert.deepEqual(await pool('Did you know? Items in Trash are deleted after 30 days.', ['Got it']), ['Got it']);
  assert.deepEqual(await pool('端末を初期化します。バックアップはお済みですか？', ['OK']), []);
  assert.deepEqual(await pool('入力中の内容は破棄されます。よろしいですか？', ['OK']), []);
  assert.deepEqual(await pool('入力中の内容は破棄されます。続けますか？', ['続ける']), []);
  // 聞いているのが、消すことにつながる別の操作でも、進めるボタンしかなければ押さない
  for (const [text, button] of [['プランを変更すると、保存した写真は削除されます。変更しますか？', '変更する'], ['データは全て消去されます。それでも進めてよいですか？', '進める'], ['すべてのデータが消去されます。初期設定に戻しますか？', 'OK'], ['3件のデータが削除されます。問題ありませんか？', 'OK'], ['データは消去されます。同意しますか？', '同意する']]) {
    assert.deepEqual(await pool(text, [button]), [], text);
  }
  // 「削除できます」とあっても、断るボタンがあれば、それに限る
  assert.deepEqual(await pool('選択した3件をまとめて削除できます。よろしいですか？', ['OK', 'キャンセル']), ['キャンセル']);
  assert.deepEqual(await pool('選択した3件をまとめて削除できます。よろしいですか？', ['OK']), []);
  assert.deepEqual(await pool('Cookie はいつでも削除できます。よろしいですか？', ['OK', '拒否']), ['拒否']);
  assert.deepEqual(await pool('プランを変更すると、写真は削除されます。変更しますか？', ['変更する', 'いまのまま使う']), ['いまのまま使う']);
  assert.deepEqual(await pool('ゴミ箱の中身は30日後に削除されます。通知を受け取りますか？', ['受け取る', '受け取らない']), ['受け取らない']);
});

test('やめることを聞いている確かめは、「キャンセルする」「やめる」では閉じない', async () => {
  const pool = async (body: string, buttons: string[]) => {
    const page = await served('/k3', asked(body, buttons));
    await page.click('text=始める');
    const names = dismissPool(await takeSnapshot(page)).map((c) => c.name);
    await page.close();
    return names;
  };
  assert.deepEqual(await pool('定期購入をキャンセルしますか？ 保存した設定は削除されます。', ['キャンセルする', '利用を続ける']), ['利用を続ける']);
  assert.deepEqual(await pool('予約をキャンセルします。よろしいですか？ 予約の情報は消去されます。', ['キャンセルする', '戻る']), ['戻る']);
  assert.deepEqual(await pool('購読をやめますか？ これまでの配信も削除されます。', ['購読をやめる', '続ける']), ['続ける']);
  assert.deepEqual(await pool('アカウントを閉じますか？ データは削除されます。', ['アカウントを閉じる', '利用を続ける']), ['利用を続ける']);
  assert.deepEqual(await pool('Cancel your plan? This will delete all your files.', ['Cancel plan', 'Stay subscribed']), ['Stay subscribed']);
  assert.deepEqual(await pool('編集を閉じますか？ 入力した内容は破棄されます。', ['閉じる', 'キャンセル']), ['キャンセル']);
  // ほかに断るボタンがなければ、「キャンセル」が断る答え
  assert.deepEqual(await pool('予約をキャンセルしますか？ 予約の情報は消去されます。', ['OK', 'キャンセル']), ['キャンセル']);
  // 「続ける」は、やめる操作を続けることもある。はっきり断るボタンがあれば、それだけ。どちらとも読める組なら、押さない
  assert.deepEqual(await pool('定期購入をキャンセルします。よろしいですか？ 保存した設定は削除されます。', ['続ける', '戻る']), ['戻る']);
  assert.deepEqual(await pool('Cancel your plan? This will delete all your files.', ['Continue', 'Go back']), ['Go back']);
  assert.deepEqual(await pool('予約をキャンセルしますか？ 予約の情報は消去されます。', ['続ける', 'キャンセル']), []);
  assert.deepEqual(await pool('アップロードをキャンセルしますか？ 途中のファイルは削除されます。', ['キャンセル', 'アップロードを続ける']), ['アップロードを続ける']);
  assert.deepEqual(await pool('入力を中止しますか？ 入力した内容は破棄されます。', ['中止する', '入力を続ける']), ['入力を続ける']);
  // 何を続けるのかが、やめる相手でも、使っている最中のことでもないもの
  for (const button of ['手続きを続ける', 'お手続きを続ける', '操作を続ける', '申請を継続する']) assert.deepEqual(await pool('予約をキャンセルします。ポイントは消去されます。よろしいですか？', [button, 'キャンセル']), [], button);
  assert.deepEqual(await pool('Are you sure you want to cancel? Your draft will be deleted.', ['Continue without saving', 'Cancel']), []);
  for (const button of ['手続きを続ける', '続ける']) assert.deepEqual(await pool('予約をキャンセルしますか？ 予約の情報は消去されます。', [button]), [], button);
  assert.deepEqual(await pool('予約をキャンセルしますか？ 予約の情報は消去されます。', ['手続きを続ける', 'キャンセルする']), []);
});

test('ポップアップを閉じるのに、名前は「閉じる」でも、見えている文字が「削除」のボタンは使わない', async () => {
  const page = await served('/g9', `<main><button onclick="document.title='保存した'">保存</button></main>
    <div role="dialog" aria-modal="true" aria-label="お知らせ" style="position:fixed;inset:0;background:#fff"><button aria-label="閉じる" onclick="document.title='消した'">削除</button><button>あとで</button></div>`);
  assert.deepEqual(dismissPool(await takeSnapshot(page)).map((c) => c.name), ['あとで']);
  await page.close();
});
