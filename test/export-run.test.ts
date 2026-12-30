// 書き出したテストが、Playwright Test で本当に動き、mikiwame と同じものを確かめるか

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { LexicalDecider } from '../src/decider.ts';
import { exportRun, scenarioCode } from '../src/export.ts';
import { runScenarios } from '../src/runner.ts';
import type { RunResult, ScenarioResult } from '../src/runner.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { parseStep } from '../src/steps.ts';
import { playwright as runPlaywright } from './helpers/playwright-run.ts';
import { projectTmp } from './project-tmp.ts';

const dir = projectTmp('export-');

let server: Server;
let base: string;
before(async () => {
  server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    const own = OWN_PARTS[(req.url ?? '').split('?')[0]];
    if (own) return void res.end(`<!doctype html><html lang="ja">${own}`);
    const member = /(^|; )member=yes($|;)/.test(req.headers.cookie ?? '');
    // 同じ文字が、先に隠れた所（閉じたメニューなど）にあり、あとに見える所にもある
    res.end(`<title>${member ? '会員' : 'ゲスト'}</title><div style="display:none"><p>受付済み</p><p>準備中</p></div><h1>${member ? '会員の画面' : 'ゲストの画面'}</h1><p>受付済み</p><button onclick="this.after(document.createTextNode('準備中です'))">進める</button>
      <button onclick="alert('お知らせ'); this.after(confirm('進めますか') ? '進めた' : 'やめた')">申し込む</button>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

/** 作り込んだ部品（role=combobox の選択欄、aria-pressed の切り替え、ラベルの中に隠したチェックボックス）と、自分で閉じるタブ */
const OWN_PARTS: Record<string, string> = {
  '/parts': `<title>部品</title><h1>部品</h1>
    <label id="l">色</label><div id="box" role="combobox" aria-labelledby="l" aria-expanded="false" tabindex="0">未選択</div>
    <ul id="list" role="listbox" hidden><li role="option">赤</li><li role="option">青</li></ul>
    <button aria-pressed="false" onclick="this.ariaPressed = String(this.ariaPressed !== 'true'); say('通知は' + this.ariaPressed)">通知</button>
    <button role="switch" aria-checked="true" onclick="this.ariaChecked = String(this.ariaChecked !== 'true'); say('公開は' + this.ariaChecked)">公開</button>
    <p id="log"></p>
    <script>const say = (t) => { log.textContent = t; };
      const show = (on) => { list.hidden = !on; box.setAttribute('aria-expanded', on); };
      box.onclick = () => show(list.hidden);
      list.onclick = (e) => { box.textContent = e.target.textContent; show(false); say(e.target.textContent + 'を選んだ'); };</script>`,
  '/states': `<title>状態</title><style>.none{display:none}.zero{position:absolute;opacity:0;width:0;height:0}</style><h1>状態</h1>
    <input type="checkbox" id="a" class="none" onchange="log.textContent = '規約は' + this.checked"><label for="a">規約に同意する</label>
    <input type="checkbox" id="b" class="zero" checked onchange="log.textContent = 'お知らせは' + this.checked"><label for="b">お知らせを受け取る</label>
    <button aria-pressed="true">太字</button><button aria-pressed="false">斜体</button><div role="tablist"><button role="tab" aria-selected="true">一覧</button></div><button role="switch" aria-checked="true">公開</button>
    <p id="log"></p>`,
  '/notice': `<title>お知らせ</title><h1>お問合せ</h1><p role="alert" aria-label="エラーメッセージ">名前は必須です</p><p role="status" aria-label="状況" style="min-height:20px"></p><h2>送信内容の確認</h2><a href="#a">編集</a><button>すべて削除</button><label>氏名 <input></label><label>区分 <select><option></option><option>法人</option></select></label>`,
  '/entries': `<title>欄</title><label>個数 <input id="n" type="number"></label><label>色 <select id="s"><option>赤</option></select></label><label>状態 <select><option>在籍</option><option>退会済み</option></select></label><button>検 索</button><div role="alert" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">欄</div><iframe style="opacity:0;position:absolute" srcdoc="<p role=alert aria-label=警告>内部の文</p>"></iframe><script>onload = () => { s.selectedIndex = -1; n.focus(); document.execCommand('insertText', false, '1e'); }</script>`,
  '/unnamed': `<title>お知らせ</title><h1>お問合せ</h1><p role="alert">名前は必須です</p>`,
  '/framed': `<title>枠</title><h1>外側</h1><iframe src="/inner" title="お支払い" width="400" height="160"></iframe><iframe src="/hidden" width="400" height="60" style="display:none"></iframe>`,
  '/inner': '<meta charset="utf-8"><title>中</title><p>合計 1,280円</p><label>名義<input value="YAMADA"></label>',
  '/form': `<meta charset="utf-8"><title>中</title><label>名義<input id="n"></label><input type="checkbox" id="k" style="display:none"><label for="k">保存する</label><button onclick="o.textContent=n.value+k.checked+'で受け付けました'">送る</button><p id="o"></p><iframe src="/deep" name="deep" width="300" height="60"></iframe>`,
  '/deep': '<meta charset="utf-8"><button onclick="this.textContent=\'認証済み\'">認証する</button>',
  '/formed': '<title>枠の操作</title><h1>外側</h1><iframe src="/form" title="お支払い" width="400" height="200"></iframe>',
  '/hidden': '<meta charset="utf-8"><p>見えない枠の文</p>',
  '/opener': `<title>元</title><h1>元の画面</h1><a href="/login" target="_blank" rel="opener">ログインの窓</a><p id="state">未ログイン</p>`,
  '/login': `<title>窓</title><h1>ログインの窓です</h1><button onclick="opener.document.querySelector('#state').textContent = 'ログイン済み'; setTimeout(() => window.close(), 150)">許可する</button>`,
};

/** 書き出したフォルダを Playwright Test で動かし、テストの題ごとの結果を返す */
const playwright = (folder: string) => runPlaywright(folder, base, { env: { MIKIWAME_EXPORT_WORD: '東京' } });

const YAML = `name: 見えている文字とURL
url: /お知らせ/一覧?q=東京
cookies: { member: yes, "it's": "a'b" }
steps:
  - 「会員の画面」と表示されている
  - 「受付済み」と表示されている
  - 「準備中」が表示されていない
  - URLが「/お知らせ/一覧」を含む
  - URLが「/お知らせ/.+q=/」を含む
  - URLが「q=」を含む
---
name: 同じ題
steps:
  - 「ゲストの画面」と表示されている
---
name: 同じ題
steps:
  - 「受付済み」と表示されている
`;

test('書き出したテストは、隠れた同じ文字や日本語の URL、シナリオの Cookie、同じ題のシナリオがあっても、mikiwame と同じに通る', { timeout: 90_000 }, async () => {
  const run = await runScenarios(parseScenarioDocs(YAML, 'scenarios/visible.yaml'), { baseUrl: base, decider: new LexicalDecider(), workers: 1, headed: false, cookies: {}, reportDir: join(dir, 'report'), screenshots: false, trace: false, agent: { expectTimeout: 300 } });
  assert.deepEqual(run.scenarios.map((s) => [s.status, s.error]), run.scenarios.map(() => ['passed', undefined]));
  const out = join(dir, 'pass');
  // results.json を経由するので、JSON にして読み直したものを渡す
  exportRun(JSON.parse(JSON.stringify(run)) as RunResult, out);
  const r = await playwright(out);
  assert.deepEqual(r.results, { '見えている文字とURL': 'passed', '同じ題': 'passed', '同じ題（2）': 'passed' }, r.output);
});

const rec = (index: number, text: string): ScenarioResult['steps'][number] => ({ index, text, kind: parseStep(text).kind, step: parseStep(text), status: 'passed', via: 'direct', modelCalls: 0, modelMs: 0, totalMs: 1, url: '' });
const result = (name: string, file: string, steps: string[], extra: Partial<ScenarioResult> = {}): ScenarioResult => ({ name, file, url: '/', tags: [], status: 'passed', skipped: [], durationMs: 1, steps: steps.map((t, i) => rec(i, t)), ...extra });
const runOf = (scenarios: ScenarioResult[]) => ({ scenarios, model: 'm', startedAt: 't', baseUrl: base }) as unknown as RunResult;

test('書き出したテストでも、埋め込みの枠（iframe）の中の文字を、同じように確かめる', { timeout: 90_000 }, async () => {
  const out = join(dir, 'framed');
  const at = (name: string, steps: string[]) => result(name, 'a.yaml', steps, { url: '/framed' });
  exportRun(runOf([
    at('枠の中を見る', ['「合計 1,280円」と表示されている', '「お支払い」の区画に「1,280円」と表示されている', '「名義」が「YAMADA」になっている', '「見えない枠の文」が表示されていない']),
    at('枠の中にある', ['「合計 1,280円」が表示されていない']),
    at('見えない枠にだけある', ['「見えない枠の文」と表示されている']),
  ]), out);
  const r = await playwright(out);
  assert.deepEqual(r.results, { '枠の中を見る': 'passed', '枠の中にある': 'failed', '見えない枠にだけある': 'failed' }, r.output);
});

test('書き出したテストでも、役割と名前の確かめと、空欄の確かめを、mikiwame と同じに決める', { timeout: 90_000 }, async () => {
  const pass = ['「エラーメッセージ」（alert）が表示されている', '「状況」（status）が表示されていない', '「送信」（button）が表示されていない', '「お問合せ」（heading）が表示されている', '「氏名」が空欄である', '「区分」が空欄である', '「色」が空欄である', '「検索」（button）が表示されている', '「退会済み」（option）が表示されている', '「警告」（alert）が表示されていない'];
  const fail = ['「入力エラー」（alert）が表示されていない', '「エラーメッセージ」（alert）が表示されていない', '「状況」（status）が表示されている', '「編集」（button）が表示されていない', '「削除」（button）が表示されていない', '「お問合せ」（button）が表示されている', '「個数」が空欄である', '「警告」（alert）が表示されている'];
  const run = await runScenarios([...pass, ...fail].flatMap((t) => parseScenarioDocs(`name: ${t}\nurl: ${t.includes('入力エラー') ? '/unnamed' : /色|検索|退会|警告|個数/.test(t) ? '/entries' : '/notice'}\nsteps:\n  - ${t}\n`, 'notice.yaml')), { baseUrl: base, decider: new LexicalDecider(), workers: 2, headed: false, cookies: {}, reportDir: join(dir, 'report-notice'), screenshots: false, trace: false, agent: { expectTimeout: 300 } });
  const want = Object.fromEntries([...pass.map((t) => [t, 'passed']), ...fail.map((t) => [t, 'failed'])]);
  assert.deepEqual(Object.fromEntries(run.scenarios.map((s) => [s.name, s.status])), want);
  // 失敗した確かめも、書き出したテストが失敗することを見るために、通ったものとして書き出す
  const all = (JSON.parse(JSON.stringify(run)) as RunResult);
  for (const s of all.scenarios) { s.status = 'passed'; for (const r of s.steps) r.status = 'passed'; }
  const out = join(dir, 'notice');
  exportRun(all, out);
  const r = await playwright(out);
  assert.deepEqual(r.results, want, r.output);
});

test('埋め込みの枠（iframe）の中の操作も、流した結果から書き出したテストで、同じように動く', { timeout: 90_000 }, async () => {
  const run = await runScenarios(parseScenarioDocs(`name: 枠の操作
url: /formed
steps:
  - 「名義」に「YAMADA」と入力
  - 「保存する」にチェックを入れる
  - 「送る」をクリック
  - 「YAMADAtrueで受け付けました」と表示されている
  - 「認証する」をクリック
  - 「認証済み」と表示されている
`, 'framed.yaml'), { baseUrl: base, decider: new LexicalDecider(), workers: 1, headed: false, cookies: {}, reportDir: join(dir, 'report-formed'), screenshots: false, trace: false, agent: { expectTimeout: 300 } });
  assert.equal(run.scenarios[0].status, 'passed', run.scenarios[0].error);
  const out = join(dir, 'formed');
  const [file] = exportRun(JSON.parse(JSON.stringify(run)) as RunResult, out);
  assert.match(readFileSync(file, 'utf8'), /page\.frameLocator\('iframe\[title="お支払い"\]'\)\.frameLocator\('iframe\[name="deep"\]'\)\.getByRole\('button', \{ name: '認証する', exact: true \}\)\.click\(\)/);
  const r = await playwright(out);
  assert.deepEqual(r.results, { '枠の操作': 'passed' }, r.output);
});

test('書き出したテストは、画面が変わって確かめが成り立たなくなったら、失敗する', { timeout: 90_000 }, async () => {
  const out = join(dir, 'fail');
  exportRun(runOf([
    result('見えない文字だけ', 'a.yaml', ['「準備中」と表示されている']),
    result('見えている文字が残る', 'a.yaml', ['「受付済み」が表示されていない']),
    result('違うURL', 'a.yaml', ['URLが「/注文」を含む']),
    result('合わない正規表現', 'a.yaml', ['URLが「/^about:/」を含む']),
  ]), out);
  const r = await playwright(out);
  assert.deepEqual(r.results, { '見えない文字だけ': 'failed', '見えている文字が残る': 'failed', '違うURL': 'failed', '合わない正規表現': 'failed' }, r.output);
});

test('書き出したテストでも、決めておいたダイアログの答えは、先に出たお知らせ（alert）では使わず、次の確認で使う', { timeout: 90_000 }, async () => {
  const out = join(dir, 'dialogs');
  const click = { strategy: { by: 'role', role: 'button', name: '申し込む' } } as const;
  const decided = result('答えを決めておく', 'a.yaml', ['次の確認ダイアログでキャンセルを押す', '「申し込む」をクリック', '「やめた」と表示されている']);
  Object.assign(decided.steps[1], click);
  exportRun(runOf([decided]), out);
  const r = await playwright(out);
  assert.deepEqual(r.results, { '答えを決めておく': 'passed' }, r.output);
});

const OWN_YAML = `name: 作り込んだ部品
url: /parts
steps:
  - 「色」で「青」を選ぶ
  - 「青を選んだ」と表示されている
  - 「通知」にチェックを入れる
  - 「通知はtrue」と表示されている
  - 「公開」のチェックを外す
  - 「公開はfalse」と表示されている
---
name: 見えないチェックと状態
url: /states
steps:
  - 「規約に同意する」にチェックを入れる
  - 「規約はtrue」と表示されている
  - 「お知らせを受け取る」のチェックを外す
  - 「お知らせはfalse」と表示されている
  - 「規約に同意する」にチェックが入っている
  - 「太字」にチェックが入っている
  - 「斜体」にチェックが入っていない
  - 「一覧」が選ばれている
  - 「公開」がオンになっている
---
name: 自分で閉じるタブ
url: /opener
steps:
  - 「ログインの窓」をクリック
  - 「ログインの窓です」と表示されている
  - 「許可する」をクリック
  - 「ログイン済み」と表示されている
`;

test('書き出したテストは、作り込んだ選択欄・切り替えを同じに操作し、タブが自分で閉じたら元のタブに戻る', { timeout: 90_000 }, async () => {
  const folder = join(dir, 'own');
  mkdirSync(folder, { recursive: true });
  const run = await runScenarios(parseScenarioDocs(OWN_YAML, 'scenarios/own.yaml'), { baseUrl: base, decider: new LexicalDecider(), workers: 2, headed: false, cookies: {}, reportDir: join(folder, 'report'), screenshots: false, trace: false, agent: { minProbability: 0 } });
  assert.deepEqual(run.scenarios.map((s) => s.error), [undefined, undefined, undefined]);
  exportRun(run, folder);
  const { results, output } = await playwright(folder);
  assert.deepEqual(results, { 作り込んだ部品: 'passed', 見えないチェックと状態: 'passed', 自分で閉じるタブ: 'passed' }, output);
});

test('URL の確かめに環境変数があれば、日本語の値でも合うように、読める形に戻した URL と比べる', () => {
  assert.match(scenarioCode(result('t', 'a.yaml', ['URLが「q={{env.MIKIWAME_EXPORT_WORD}}」を含む'])), /await expect\.poll\(\(\) => readable\(page\.url\(\)\)\)\.toContain\(readable\(`q=\$\{env\('MIKIWAME_EXPORT_WORD'\)\}`\)\);/);
});

test('違うフォルダの同じ名前のシナリオは、別のファイルに書き出す', () => {
  const out = join(dir, 'names');
  mkdirSync(out, { recursive: true });
  const files = ['scenarios/admin/login.yaml', 'scenarios/shop/login.yaml', 'scenarios/shop/Login.yml', 'scenarios/cart.yaml', '../other/login.yaml'];
  const written = exportRun(runOf(files.map((f) => result(f, f, ['「入口」と表示されている']))), out);
  assert.equal(new Set(written.map((w) => w.toLowerCase())).size, files.length, written.join('\n'));
  assert.equal(readdirSync(out).length, files.length);
  // 書いたファイルの中身が、それぞれのシナリオのものになっている
  written.forEach((w, i) => assert.ok(readFileSync(w, 'utf8').includes(`test('${files[i]}'`), w));
  // 重ならない名前は、これまでどおり短いまま。重なるものは、フォルダの名前で見分ける
  assert.equal(basename(written[3]), 'cart.spec.ts');
  assert.equal(basename(written[0]), 'scenarios-admin-login.spec.ts');
});

const COVER = 'style="position:fixed;inset:0;background:#fff"';
const CLOSE = '<button onclick="this.closest(\'[role],dialog\').remove()">閉じる</button>';
/** 開くとすぐポップアップ（dialog）が出る画面。after は、画面の続き */
const withPopup = (dialog: string, after = '') => `<title>お知らせ</title><h1>申し込み</h1><button onclick="this.after('受け付けました')">申し込む</button>${after}
  <script>setTimeout(() => document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(dialog).replaceAll('</', '<\\/')}), 0)</script>`;
/** 画面ごとに、シナリオを流し、書き出したテストを動かす。閉じたポップアップの題と、書き出したテストの結果を返す */
async function exportPopups(name: string, pages: Record<string, string>, steps: (n: string) => string[]) {
  for (const [n, html] of Object.entries(pages)) OWN_PARTS[`/${name}-${n}`] = html;
  const yaml = Object.keys(pages).map((n) => `name: ${n}\nurl: /${name}-${n}\nsteps:\n${steps(n).map((t) => `  - ${t}\n`).join('')}`).join('---\n');
  const run = await runScenarios(parseScenarioDocs(yaml, `${name}.yaml`), {
    baseUrl: base, decider: new LexicalDecider(), workers: 2, headed: false, cookies: {}, reportDir: join(dir, `${name}-r`), screenshots: false, trace: false, agent: { minProbability: 0 },
  });
  assert.deepEqual(run.scenarios.filter((s) => s.status !== 'passed').map((s) => [s.name, s.error]), []);
  const out = join(dir, name);
  exportRun(run, out);
  const { results, errors } = await playwright(out);
  const output = JSON.stringify(errors, null, 1);
  return { titles: Object.fromEntries(run.scenarios.map((s) => [s.name, s.steps.flatMap((x) => x.dismissals ?? [])[0]?.dialog])), results, output };
}
const allPassed = (pages: Record<string, string>) => Object.fromEntries(Object.keys(pages).map((n) => [n, 'passed']));

test('題の取り方の違うポップアップを、書き出したテストも閉じる', async () => {
  const box = (inner: string, attrs = '') => withPopup(`<div role="dialog" aria-modal="true" ${attrs} ${COVER}>${inner}${CLOSE}</div>`);
  const pages = {
    heading: box('<h2>キャンペーンのお知らせ</h2><p>本文</p>'),
    label: box('<p>送料が無料です</p>', 'aria-label="ご案内"'),
    labelledby: box('<h2 id="a">大切な</h2><p id="b">お知らせ</p>', 'aria-labelledby="a b"'),
    broken: box('<h2>年末年始の<br>お知らせ</h2>'),
    quotes: box('<h2>it\'s "大事" \\ `x` ${y}</h2>'),
    hidden: box('<h2>お知らせ<span style="display:none">（内部用）</span>です</h2>'),
    icon: box('<h2><i aria-hidden="true">★</i>重要なご案内</h2><p>本文</p>'),
    text: box('<p>送料が無料です</p>'),
    long: box('<p>年末年始の営業についてのご案内です。</p><p>12月29日から1月3日まで (6日間) お休みをいただきます。ご不便をおかけします。</p>'),
    alertdialog: withPopup(`<div role="alertdialog" aria-modal="true" ${COVER}><h2>警告です</h2>${CLOSE}</div>`),
    native: withPopup(`<dialog open style="position:fixed;inset:0;width:100%;height:100%"><h2>ネイティブ</h2>${CLOSE}</dialog>`),
    upper: box('<h2 style="text-transform:uppercase">Welcome back</h2>'),
    upperText: box('<p style="text-transform:uppercase">Free shipping</p>'),
    // 題の横のアイコンは、アクセシブルネームには入るが、画面の文字ではない
    antIcon: box('<div id="t"><span role="img" aria-label="info-circle"><svg width="10" height="10"></svg></span> お知らせ</div>', 'aria-labelledby="t"'),
    svgIcon: box('<div id="t"><svg role="img" width="10" height="10"><title>情報</title></svg> お知らせ</div>', 'aria-labelledby="t"'),
    star: box('<style>#t::before{content:"★"}</style><div id="t">お知らせ</div>', 'aria-labelledby="t"'),
    hiddenStar: box('<div id="t"><span aria-hidden="true">★</span>お知らせ</div>', 'aria-labelledby="t"'),
    closeInTitle: withPopup(`<div role="dialog" aria-modal="true" aria-labelledby="t" ${COVER}><div id="t">お知らせ <button aria-label="閉じる" onclick="this.closest('[role]').remove()">×</button></div></div>`),
    caption: box('<table><caption>営業日</caption><tr><td>月</td></tr></table>'),
    picture: withPopup(`<div role="dialog" aria-modal="true" ${COVER}><img alt="春のセール" width="50" height="50" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><button aria-label="閉じる" onclick="this.closest('[role]').remove()"><svg width="10" height="10"></svg></button></div>`),
    inputButton: withPopup(`<div role="dialog" aria-modal="true" ${COVER}><p>送料が無料です</p><input type="button" value="閉じる" onclick="this.closest('[role]').remove()"></div>`),
    details: box('<p>送料が無料です</p><p style="display:none">内部用</p><details><summary>詳しく</summary>3,000円から</details>'),
    veryLong: box(`<p>${'この規約は、サービスを使うすべての方に適用されます。'.repeat(50)}</p>`),
    // 画面に置いたままの、閉じているダイアログが、前にあっても
    closedFirst: withPopup(`<div role="dialog" aria-modal="true" style="display:none"><h2>設定</h2></div><div role="dialog" aria-modal="true" ${COVER}><h2>お知らせ</h2>${CLOSE}</div>`),
    // 消える動きの間に、もう一度押すと、また出てくる
    fading: withPopup(`<div role="dialog" aria-modal="true" ${COVER}><h2>お知らせ</h2><button onclick="const d=this.closest('[role]');if(d.dataset.n){d.after(d.cloneNode(true))}d.dataset.n=1;d.style.cssText+=';opacity:0;transition:opacity .6s';setTimeout(()=>d.remove(),600)">閉じる</button></div>`),
    faded: withPopup(`<div role="dialog" aria-modal="true" ${COVER}><h2>お知らせ</h2><button onclick="const d=this.closest('[role]');d.style.opacity=0;d.style.pointerEvents='none'">閉じる</button></div>`),
  };
  const { titles, results, output } = await exportPopups('popup', pages, () => ['「申し込む」をクリック', '「受け付けました」と表示されている']);
  assert.deepEqual([titles.heading, titles.label, titles.text], ['キャンペーンのお知らせ', 'ご案内', '送料が無料です 閉じる']);
  assert.deepEqual(results, allPassed(pages), output);
});

test('書き出したテストは、閉じたポップアップの題を途中に含むだけの、手順で答える確認や、出たままの小窓を、勝手に閉じない', async () => {
  const notice = `<div role="dialog" aria-modal="true" aria-label="お知らせ" ${COVER}><p>新機能です</p><button onclick="this.parentElement.remove()">OK</button></div>`;
  /** 「記事を消す」を押すと出る確認。OK を押すと消える */
  const confirming = (attrs: string, inner: string) => withPopup(notice, `<p id="state">記事あり</p><button onclick="document.body.insertAdjacentHTML('beforeend', ask)">記事を消す</button>
    <script>const ask = ${JSON.stringify(`<div role="dialog" aria-modal="true" ${attrs} ${COVER}>${inner}<button onclick="state.textContent='消えた';this.parentElement.remove()">OK</button><button onclick="state.textContent='やめた';this.parentElement.remove()">キャンセル</button></div>`).replaceAll('</', '<\\/')};</script>`);
  const pages = {
    body: confirming('aria-label="確認"', '<p>この「お知らせ」を削除しますか？</p>'),
    bold: confirming('aria-label="確認"', '<p><b>お知らせ</b>を削除しますか？</p>'),
    heading: confirming('', '<h2>お知らせを削除しますか？</h2>'),
    label: confirming('aria-label="お知らせの削除"', '<p>元に戻せません</p>'),
    // 確認の題は別で、消すものの名前が、中の見出しに出る
    inner: confirming('', '<h2>この記事を削除しますか？</h2><h3>お知らせ</h3>'),
    labelAndHeading: confirming('aria-label="記事の削除"', '<h2>お知らせ</h2><p>この記事を削除しますか？</p>'),
    labelledbyAndHeading: confirming('aria-labelledby="q"', '<p id="q">削除しますか？</p><h3>お知らせ</h3>'),
  };
  const { results, output } = await exportPopups('ask', pages, () => ['「記事を消す」をクリック', '「キャンセル」をクリック', '「やめた」と表示されている']);
  assert.deepEqual(results, allPassed(pages), output);
  const chat = { chat: withPopup(notice, '<div role="dialog" aria-label="チャット" style="position:fixed;right:0;bottom:0"><p>お知らせの配信について、ご質問をどうぞ</p></div>') };
  const got = await exportPopups('chat', chat, () => ['「申し込む」をクリック', '「受け付けました」と表示されている']);
  assert.deepEqual(got.results, allPassed(chat), got.output);
});

test('自然文の検証は、書き出したテストでも、何段のモデルでも順に聞く。使えないモデル（gen:・lexical）には聞かない', async () => {
  const asked: string[] = [];
  const ollama = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => {
      const { model } = JSON.parse(body) as { model: string };
      asked.push(model);
      res.end(JSON.stringify({ answers: { q: { noul: model === 'c:1b' ? 0.9 : 0.5 } } }));
    });
  });
  await new Promise<void>((r) => ollama.listen(0, '127.0.0.1', r));
  const env = { MIKIWAME_OLLAMA_URL: `http://127.0.0.1:${(ollama.address() as AddressInfo).port}` };
  const exported = async (model: string, name: string, given?: string) => {
    asked.length = 0;
    const step = { index: 0, text: '確認: 受付が済んでいる', kind: 'expect', step: parseStep('確認: 受付が済んでいる'), status: 'passed', via: 'model', modelCalls: 1, modelMs: 1, totalMs: 1, url: '/' };
    const sc = { name: 'J', file: 'j.yaml', url: '/', tags: [], status: 'passed', steps: [step], skipped: [], durationMs: 1 };
    exportRun({ startedAt: '', baseUrl: base, model, workers: 1, durationMs: 1, scenarios: [sc], stats: {} } as unknown as RunResult, join(dir, name));
    const { results, output } = await runPlaywright(join(dir, name), base, { env: { ...env, ...(given === undefined ? {} : { MIKIWAME_MODEL: given }) } });
    const file = readdirSync(join(dir, name)).find((f) => f.endsWith('.spec.ts'))!;
    return { result: results.J, output, asked: [...asked], code: readFileSync(join(dir, name, file), 'utf8') };
  };
  try {
    const [three, mixed, none] = [await exported('a:1b→b:1b→c:1b', 'j3'), await exported('gen:x→c:1b', 'jm'), await exported('gen:x', 'jn')];
    assert.equal(three.result, 'passed', three.output);
    assert.deepEqual(three.asked, ['a:1b', 'b:1b', 'c:1b']);
    assert.equal(mixed.result, 'passed', mixed.output);
    assert.deepEqual(mixed.asked, ['c:1b']);
    assert.notEqual(none.result, 'passed');
    assert.deepEqual(none.asked, []);
    assert.match(none.output, /モデル（gen:x）は、書き出したテストの判定では使えない。環境変数 MIKIWAME_MODEL に、意思決定モデルを指定する/);
    // 使えない段を抜いたことは、コードに書いておく（mikiwame の実行と、答えが違うことがある）
    assert.match(mixed.code, /記録したときのモデルは gen:x>c:1b。gen:x は、書き出したテストの判定では使えないので、抜いて聞く/);
    assert.doesNotMatch(three.code, /抜いて聞く/);
    // 環境変数の書き方のゆれと、使えないモデル
    assert.deepEqual((await exported('a:1b', 'je', ' b:1b > gen:x > c:1b ')).asked, ['b:1b', 'c:1b']);
    assert.deepEqual((await exported('a:1b', 'jb', '')).asked, ['a:1b']);
    assert.match((await exported('a:1b', 'jg', 'gen:y')).output, /モデル（gen:y）は、書き出したテストの判定では使えない/);
  } finally {
    ollama.close();
  }
});
