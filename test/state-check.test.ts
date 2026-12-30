// 要素の状態（押せる・押せない・チェック）と、入力欄の値の確かめ

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';
import { scenarioCode } from '../src/export.ts';
import { picker } from './helpers/agent-page.ts';
import type { ScenarioResult } from '../src/runner.ts';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

const PAGE = `<!doctype html><html lang="ja"><head><title>状態</title></head><body><main><form onsubmit="return false">
<label>数量 <input id="q" value="12"></label>
<button id="reg" disabled>登録する</button>
<button type="button">戻る</button>
<label><input type="checkbox" checked> 利用規約に同意する</label>
<label><input type="checkbox"> メールを受け取る</label>
<dl><dt>合計</dt><dd>¥1,280</dd></dl>
<button type="button" onclick="q.value = '2'; reg.disabled = false">数量を2にする</button>
</form></main></body></html>`;

async function page(): Promise<Page> {
  const p = await browser.newPage();
  await p.setContent(PAGE);
  return p;
}
const agentOn = (p: Page) => new Agent(p, { decider: new LexicalDecider(), minProbability: 0, expectTimeout: 300 });
const run = (agent: Agent, text: string, i = 0) => agent.run(parseStep(text), text, i);

test('状態と値の確かめの書き方を読む', () => {
  assert.deepEqual(parseStep('「登録する」ボタンが押せない'), { kind: 'expectState', text: '「登録する」ボタンが押せない', target: '「登録する」ボタン', state: 'disabled' });
  assert.deepEqual(parseStep('「戻る」ボタンが押せる'), { kind: 'expectState', text: '「戻る」ボタンが押せる', target: '「戻る」ボタン', state: 'enabled' });
  assert.deepEqual(parseStep('確認: 「登録する」は無効になっている'), { kind: 'expectState', text: '確認: 「登録する」は無効になっている', target: '「登録する」', state: 'disabled' });
  assert.deepEqual(parseStep('「利用規約に同意する」にチェックが入っている'), { kind: 'expectState', text: '「利用規約に同意する」にチェックが入っている', target: '「利用規約に同意する」', state: 'checked' });
  assert.deepEqual(parseStep('「メールを受け取る」にチェックが入っていない'), { kind: 'expectState', text: '「メールを受け取る」にチェックが入っていない', target: '「メールを受け取る」', state: 'unchecked' });
  assert.deepEqual(parseStep('「数量」が「2」になっている'), { kind: 'expectText', text: '「数量」が「2」になっている', value: '2', negate: false, scope: '数量', whole: true });
  assert.deepEqual(parseStep('数量の欄が「2」になっている'), { kind: 'expectText', text: '数量の欄が「2」になっている', value: '2', negate: false, scope: '数量', whole: true });
  assert.deepEqual(parseStep({ expect_state: '登録する', state: 'disabled' }), { kind: 'expectState', text: '「登録する」が押せない', target: '「登録する」', state: 'disabled' });
});

test('押せない・押せる・チェックの状態を、モデルを呼ばずに確かめる（「」の表記の要素）', async () => {
  const p = await page();
  const agent = agentOn(p);
  for (const [i, t] of ['「登録する」ボタンが押せない', '「戻る」ボタンが押せる', '「利用規約に同意する」にチェックが入っている', '「メールを受け取る」にチェックが入っていない'].entries()) {
    const r = await run(agent, t, i);
    assert.equal(r.status, 'passed', `${t}: ${r.error}`);
    assert.equal(r.modelCalls, 0, t);
  }
  const ng = await run(agent, '「登録する」ボタンが押せる', 9);
  assert.equal(ng.status, 'failed');
  assert.equal(ng.failure, 'state-mismatch');
  assert.match(ng.error ?? '', /ボタン「登録する」は押せない（無効）/);
  await p.close();
});

test('状態が変わるのを、いつもの確かめの時間まで待つ', async () => {
  const p = await page();
  const agent = new Agent(p, { decider: new LexicalDecider(), minProbability: 0, expectTimeout: 2000 });
  await p.evaluate(() => setTimeout(() => ((document.getElementById('reg') as HTMLButtonElement).disabled = false), 500));
  const r = await run(agent, '「登録する」ボタンが押せる');
  assert.equal(r.kind, 'expectState');
  assert.equal(r.status, 'passed', r.error);
  await p.close();
});

test('入力欄の値を確かめる。値の一部だけが同じ（「12」に「2」）では通さない', async () => {
  const p = await page();
  const agent = agentOn(p);
  const ng = await run(agent, '「数量」が「2」になっている');
  assert.equal(ng.status, 'failed');
  assert.match(ng.error ?? '', /「数量」の欄は「12」で、「2」ではない/);
  assert.equal((await run(agent, '「数量」が「12」になっている', 1)).status, 'passed');
  await run(agent, '「数量を2にする」をクリック', 2);
  const ok = await run(agent, '「数量」が「2」になっている', 3);
  assert.equal(ok.status, 'passed', ok.error);
  assert.equal(ok.modelCalls, 0);
  assert.equal((await run(agent, '合計が「¥1,280」になっている', 4)).status, 'passed');
  await p.close();
});

test('値を確かめる欄が画面になければ、これまでどおりモデルに判定させる', async () => {
  const p = await page();
  class Judge extends LexicalDecider {
    override readonly judges = true;
  }
  const agent = new Agent(p, { decider: new Judge(), minProbability: 0, expectTimeout: 300 });
  const r = await run(agent, '送料が「無料」になっている');
  assert.equal(r.via, 'model');
  assert.equal(r.kind, 'expectText');
  await p.close();
});

test('状態と値の確かめを、Playwright Test のコードに書き出す', async () => {
  const p = await page();
  const agent = agentOn(p);
  const steps = [await run(agent, '「登録する」ボタンが押せない'), await run(agent, '「利用規約に同意する」にチェックが入っている', 1), await run(agent, '「数量」が「12」になっている', 2)];
  await p.close();
  const sc: ScenarioResult = { name: '状態', file: 'x.yaml', url: '/', tags: [], status: 'passed', steps, skipped: [], durationMs: 0 };
  const code = scenarioCode(sc);
  assert.match(code, /await expect\(page\.getByRole\('button', \{ name: '登録する', exact: true \}\)\)\.toBeDisabled\(\);/);
  assert.match(code, /\.getByRole\('checkbox', \{ name: '利用規約に同意する', exact: true \}\)\)\.toBeChecked\(\);/);
  assert.match(code, /await seeText\(page, '12', \{ in: '数量', whole: true \}\);/);
});

test('書き出した確かめと操作も、一部だけ選ばれたものや、もう選んであるものを、本体と同じに扱う', async () => {
  const p = await browser.newPage();
  await p.setContent(`<h1>設定</h1><label><input type=checkbox> 週報を受け取る</label><button aria-pressed=false>斜体</button><label><input type=checkbox role=switch checked> 自動保存</label><button role=switch aria-checked=true>夜間モード</button>
<div><span>色</span><button aria-pressed=false onclick="this.ariaPressed='true'">青</button></div><label>音量 <input type=range max=100 value=20></label>`);
  // 値の「青」は、項目名のほうを指した文なので、ことばの近さだけでは選べない
  const agent = new Agent(p, { decider: picker('「青」', 0.99), minProbability: 0, expectTimeout: 300 });
  const steps: Awaited<ReturnType<typeof run>>[] = [];
  for (const s of ['「週報を受け取る」にチェックが入っていない', '「斜体」が選択されていない', '「自動保存」が有効になっている', '「夜間モード」が有効になっている', '「色」で「青」を選ぶ', '「音量」を「60」にする']) steps.push(await run(agent, s, steps.length));
  await p.close();
  assert.deepEqual(steps.map((s) => s.error), steps.map(() => undefined));
  const code = scenarioCode({ name: '状態', file: 'x.yaml', url: '/', tags: [], status: 'passed', steps, skipped: [], durationMs: 0 });
  for (const line of [
    /'週報を受け取る'[^\n]*\.not\.toBeChecked\(\);\n\s*await expect\([^\n]*\)\.not\.toBeChecked\(\{ indeterminate: true \}\);/,
    /'斜体'[^\n]*\.toHaveAttribute\('aria-pressed', \/\^\(\?:false\)\?\$\/\);/,
    /'自動保存'[^\n]*\.toBeChecked\(\);\n\s*await expect\([^\n]*'自動保存'[^\n]*\.toBeEnabled\(\);/,
    /'夜間モード'[^\n]*\.toHaveAttribute\('aria-checked', 'true'\);/,
    /setSwitch\([^\n]*'青'[^\n]*, 'aria-pressed', true\);/,
    /'音量'[^\n]*\.toHaveValue\('60'\);/,
  ]) assert.match(code, line);
});

test('「「表示」で「一覧」が選択されている」は、名前が画面に見えていない並びでも、選んだ印で決める。モデルには聞かない', async () => {
  const p = await browser.newPage();
  const tab = (name: string, on: boolean) => `<button role=tab aria-selected=${on}>${name}</button>`;
  const press = (name: string, on: boolean) => `<button aria-pressed=${on}>${name}</button>`;
  const radio = (name: string, on: boolean) => `<label><input type=radio name=r ${on ? 'checked' : ''}>${name}</label>`;
  const forms: ((a: boolean) => string)[] = [
    (a) => `<div role=tablist aria-label="並べ方">${tab('地図', a)}${tab('写真', !a)}</div>`, (a) => `<div role=group aria-label="並べ方">${press('地図', a)}${press('写真', !a)}</div>`, (a) => `<div role=radiogroup aria-label="並べ方">${radio('地図', a)}${radio('写真', !a)}</div>`,
    (a) => `<h2 id=n style="position:absolute;opacity:0">並べ方</h2><div role=tablist aria-labelledby=n>${tab('地図', a)}${tab('写真', !a)}</div>`,
    (a) => `<select aria-label="並べ方"><option ${a ? 'selected' : ''}>地図<option ${a ? '' : 'selected'}>写真</select>`, (a) => `<button aria-haspopup=listbox aria-label="並べ方">${a ? '地図' : '写真'}</button>`,
    // 並びの名前が、どこにもない
    (a) => `<div role=tablist>${tab('地図', a)}${tab('写真', !a)}</div>`,
  ];
  for (const form of forms) for (const on of [true, false]) {
    await p.setContent(`<main><h1>観光の案内</h1>${form(on)}</main>`);
    const agent = new Agent(p, { decider: picker('「地図」', 1), minProbability: 0, expectTimeout: 300 });
    const named = form !== forms.at(-1);
    for (const [step, want] of [['「並べ方」で「地図」が選択されている', on], ['「並べ方」に「地図」が選択されていない', !on], ...(named ? [['「並べ方」が「地図」になっている', on]] as const : [])] as const) {
      const r = await run(agent, step);
      assert.notEqual(r.verdict !== undefined, true, `モデルに判定させた: ${step} ← ${form(on)}`);
      if (named || !want) assert.equal(r.status, want ? 'passed' : 'failed', `${step} ← ${form(on)} ${r.error}`);
    }
  }
  // 並びの名前と、少し違う文字だけが画面にあるときは、並びを探して、選んだ印で決める。書き出しも同じ
  for (const head of ['<h2>並べ方の設定</h2>', '<p>並べ方を選んでください</p>']) for (const on of [true, false]) for (const negate of [true, false]) {
    await p.setContent(`<main><h1>観光の案内</h1>${head}<div role=tablist>${tab('地図', on)}${tab('写真', !on)}</div></main>`);
    const r = await run(new Agent(p, { decider: picker('「地図」', 1), minProbability: 0, expectTimeout: 300 }), `「並べ方」で「地図」が選択されて${negate ? 'いない' : 'いる'}`);
    assert.equal(r.status, on === negate ? 'failed' : 'passed', `${head} ${on} ${negate} ${r.error}`);
    if (r.status === 'passed') assert.match(scenarioCode({ name: '並べ方', file: 'x.yaml', url: '/', tags: [], status: 'passed', steps: [r], skipped: [], durationMs: 0 }), negate ? /'地図'[^\n]*'aria-selected', \/\^\(\?:false\)/ : /'地図'[^\n]*'aria-selected', 'true'/);
  }
  // いくつも選べる欄
  const boxes = (on: boolean) => `<fieldset><legend>学びたい言語</legend><label><input type=checkbox checked>英語</label><label><input type=checkbox ${on ? 'checked' : ''}>中国語</label></fieldset>`;
  for (const on of [true, false]) {
    await p.setContent(boxes(on));
    assert.equal((await run(agentOn(p), '「学びたい言語」に「中国語」が選択されている')).status, on ? 'passed' : 'failed');
    assert.equal((await run(agentOn(p), '「学びたい言語」に「中国語」が選択されていない')).status, on ? 'failed' : 'passed');
  }
  await p.close();
});
