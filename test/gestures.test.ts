// ダブルクリックと右クリック：文の読み方と、ボタンでもリンクでもない行やカードを相手にした操作

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { takeSnapshot } from '../src/snapshot.ts';
import { wasPressed } from '../src/action-error.ts';
import { LexicalDecider } from '../src/decider.ts';
import { exportRun } from '../src/export.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { parseStep } from '../src/steps.ts';
import { runScenarios } from '../src/runner.ts';
import type { RunResult } from '../src/runner.ts';
import { playwright } from './helpers/playwright-run.ts';
import { projectTmp } from './project-tmp.ts';
import { html, site, startSites, stopSites, withPage } from './helpers/shot-site.ts';

before(startSites);
after(stopSites);

const reads: [unknown, Record<string, unknown>][] = [
  ['「議事録」をダブルクリック', { kind: 'click', target: '「議事録」', how: 'double' }],
  ['「議事録」の行をダブルクリックする', { kind: 'click', target: '「議事録」の行', how: 'double' }],
  ['「議事録」をダブルクリックしてください', { kind: 'click', target: '「議事録」', how: 'double' }],
  ['「議事録」を右クリックします。', { kind: 'click', target: '「議事録」', how: 'right' }],
  ['「議事録」の上で右クリック', { kind: 'click', target: '「議事録」', how: 'right' }],
  ['「議事録」を右ボタンでクリックする', { kind: 'click', target: '「議事録」', how: 'right' }],
  ['Double click "Save"', { kind: 'click', target: '"Save"', how: 'double' }],
  ['right-click on the "Report" row', { kind: 'click', target: 'the "Report" row', how: 'right' }],
  [{ double_click: '議事録' }, { kind: 'click', target: '議事録', how: 'double', text: '議事録をダブルクリック' }],
  [{ right_click: '議事録' }, { kind: 'click', target: '議事録', how: 'right', text: '議事録を右クリック' }],
  ['Ctrlキーを押しながら「議事録」をクリック', { kind: 'click', target: '「議事録」', how: 'ctrl' }],
  ['Ctrl を押しながら、「議事録」の行をクリックする', { kind: 'click', target: '「議事録」の行', how: 'ctrl' }],
  ['コマンドキーを押したまま「議事録」を押す', { kind: 'click', target: '「議事録」', how: 'ctrl' }],
  ['シフトキーを押しながら「議事録」を選択する', { kind: 'click', target: '「議事録」', how: 'shift' }],
  ['「議事録」をShiftキーを押しながらクリックします', { kind: 'click', target: '「議事録」', how: 'shift' }],
  ['「議事録」をCtrl+クリック', { kind: 'click', target: '「議事録」', how: 'ctrl' }],
  ['「議事録」を Shift クリックする', { kind: 'click', target: '「議事録」', how: 'shift' }],
  ['ctrl-click "Report"', { kind: 'click', target: '"Report"', how: 'ctrl' }],
  ['Shift+click on the "Report" row', { kind: 'click', target: 'the "Report" row', how: 'shift' }],
  [{ ctrl_click: '議事録' }, { kind: 'click', target: '議事録', how: 'ctrl', text: 'Ctrlキーを押しながら議事録をクリック' }],
  [{ shift_click: '議事録' }, { kind: 'click', target: '議事録', how: 'shift', text: 'Shiftキーを押しながら議事録をクリック' }],
  // その言葉が名前に入っているだけの要素は、ふつうに押す
  ['「Shiftキーを押しながらクリック」をクリック', { kind: 'click', target: '「Shiftキーを押しながらクリック」', how: undefined }],
  ['「Shift」をクリック', { kind: 'click', target: '「Shift」', how: undefined }],
  ['「右クリック」をクリック', { kind: 'click', target: '「右クリック」', how: undefined }],
  ['右クリックメニューの「開く」をクリック', { kind: 'click', target: '右クリックメニューの「開く」', how: undefined }],
  ['行の右クリックメニューをクリック', { kind: 'click', target: '行の右クリックメニュー', how: undefined }],
];
for (const [raw, want] of reads) test(`読み方: ${JSON.stringify(raw)}`, () => {
  const got = parseStep(raw) as Record<string, unknown>;
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, got[k]])), want);
});
for (const [raw, why] of [
  ['「議事録」をダブルクリックしない', /しない手順/], ['「議事録」を3回右クリック', /回数/], ['「議事録」を右クリックして「開く」を選ぶ', /動作が2つ以上/],
  ['「A」と「B」をダブルクリック', /対象が2つ以上/], ['Ctrlキーを押しながら「A」と「B」をクリック', /対象が2つ以上/], ['Ctrlキーを押しながら「A」をクリックして「削除」を押す', /動作が2つ以上/],
  ['Ctrlキーを押しながら「A」をクリックしない', /しない手順/], ['Ctrlキーを押しながらクリック', /どこを/], ['右クリックする', /どこを/], ['ダブルクリック', /どこを/],
] as const) test(`止める: ${raw}`, () => assert.throws(() => parseStep(raw), why));

// 行は、ボタンでもリンクでもない。ダブルクリックで開き、右クリックでメニューが出る
const FILES = html(`<main><h1>ファイル</h1><table><tr><th>名前</th><th>更新</th></tr>${['議事録.docx', '見積もり.xlsx'].map((n) => `<tr class="f"><td>${n}</td><td>昨日</td></tr>`).join('')}</table>
  <ul id="menu" role="menu" hidden><li role="menuitem">名前を変える</li><li role="menuitem">削除</li></ul><p id="s"></p><p>議事録.docx の説明</p><p id="t" tabindex="0">何も起きない所</p></main>
  <script>
    const say = (t) => { document.querySelector('#s').textContent = t; };
    let clicks = 0;
    for (const tr of document.querySelectorAll('.f')) {
      const name = tr.firstChild.textContent;
      tr.addEventListener('click', () => { clicks++; });
      tr.addEventListener('dblclick', () => say(name + ' を開いた（クリック' + clicks + '回）'));
      tr.addEventListener('contextmenu', (e) => { e.preventDefault(); document.querySelector('#menu').hidden = false; say(name + ' のメニュー'); });
    }
    document.querySelector('[role=menuitem]').onclick = () => say('名前を変えた');
  </script>`);

test('ボタンでもリンクでもない行を、ダブルクリックで開き、右クリックでメニューを出す', async () => {
  await withPage(FILES, {}, async (s) => {
    const r = await s.act(['「議事録.docx」をダブルクリック', '「議事録.docx を開いた（クリック2回）」と表示されている', '「見積もり.xlsx」を右クリック', '「見積もり.xlsx のメニュー」と表示されている', '「名前を変える」をクリック', '「名前を変えた」と表示されている']);
    assert.match(r.text, /6手順中6手順が通過/);
    // 名前が同じ要素が1つだけなので、モデルを呼ばずに決まる
    assert.match(r.text, /✓ 1\. 「議事録\.docx」をダブルクリック → .*（表記が一致）/);
  });
});

test('行の文字を候補に足すのは、その手順のときだけ（ふだんの手順の候補と、モデルへの問いを変えない）', async () => {
  await withPage(FILES, {}, async (s) => {
    const names = async (labels?: string[]) => (await takeSnapshot(s.page!, { labels })).candidates.map((c) => c.name);
    assert.deepEqual(await names(), ['何も起きない所']);
    // 同じ文字を含むだけの説明文は、足さない
    assert.deepEqual(await names(['議事録.docx']), ['議事録.docx', '何も起きない所']);
    // その名前の、操作できる要素があれば、足さない
    assert.deepEqual(await names(['何も起きない所']), ['何も起きない所']);
    await s.act(['「議事録.docx」をダブルクリック']);
    assert.ok(!/「議事録\.docx」/.test((await s.look(true)).replace(/^本文.*$/gm, '')), '次の画面の説明には、出さない');
  });
});

test('効き目のない右クリックは、注意を付けて記録しない。頼んでいない「削除」は、ダブルクリックでも押さない', async () => {
  await withPage(FILES, {}, async (s) => {
    const r = await s.act(['「何も起きない所」を右クリック']);
    assert.match(r.text, /画面が変わらなかった[\s\S]*ブラウザのメニューだけ/);
    assert.match(r.text, /この手順は記録していない/);
  });
  await withPage(html('<main><button ondblclick="document.title=1">すべて消去</button></main>'), {}, async (s) => {
    assert.match((await s.act(['すべてのボタンをダブルクリック'])).text, /消す操作に見えます/);
  });
});

test('入力欄・チェックボックス・選択欄の右クリックは、値を変えない', async () => {
  await withPage(html('<main><label><input type="checkbox">同意する</label><p id="s"></p></main><script>document.querySelector("input").addEventListener("contextmenu",(e)=>{e.preventDefault();document.querySelector("#s").textContent="メニュー"})</script>'), {}, async (s) => {
    const r = await s.act(['「同意する」を右クリック', '「メニュー」と表示されている', '「同意する」のチェックが外れている']);
    assert.match(r.text, /3手順中3手順が通過/);
  });
});

test('ダブルクリックが画面に届いたあとの時間切れを、届いたと見分ける（もう一度押さない）', () => {
  const log = (action: string) => new Error(`locator.${action}: Timeout 5000ms exceeded.\nCall log:\n  - performing ${action} action`);
  assert.equal(wasPressed(log('click')), true);
  assert.equal(wasPressed(log('dblclick')), true);
  assert.equal(wasPressed(new Error('locator.dblclick: Timeout\n - performing dblclick action\n - <div>…</div> intercepts pointer events\n - retrying dblclick action')), false);
});

test('2回目の実行（覚えたロケータ）と、書き出したテストでも、同じ押し方をする', { timeout: 90_000 }, async () => {
  const dir = projectTmp('gestures-');
  await withPage(FILES, {}, async () => {
    const run = () => runScenarios(parseScenarioDocs(`name: 行の操作
url: /
steps:
  - 「議事録.docx」をダブルクリック
  - 「議事録.docx を開いた」と表示されている
  - 「見積もり.xlsx」を右クリック
  - 「見積もり.xlsx のメニュー」と表示されている
`, 'files.yaml'), { baseUrl: site.url, decider: new LexicalDecider(), cacheFile: join(dir, 'cache.json'), workers: 1, headed: false, cookies: {}, reportDir: join(dir, 'report'), screenshots: false, trace: false, agent: { useCache: true, expectTimeout: 300 } });
    const first = await run();
    assert.equal(first.scenarios[0].status, 'passed', first.scenarios[0].error);
    const again = await run();
    assert.equal(again.scenarios[0].status, 'passed', again.scenarios[0].error);
    assert.deepEqual(again.scenarios[0].steps.map((x) => x.via), ['cache', 'direct', 'cache', 'direct']);
    const out = join(dir, 'out');
    const [file] = exportRun(JSON.parse(JSON.stringify(first)) as RunResult, out);
    const code = readFileSync(file, 'utf8');
    assert.match(code, /getByText\('議事録\.docx', \{ exact: true \}\)\.dblclick\(\);/);
    assert.match(code, /getByText\('見積もり\.xlsx', \{ exact: true \}\)\.click\(\{ button: 'right' \}\);/);
    const r = await playwright(out, site.url);
    assert.deepEqual(r.results, { '行の操作': 'passed' }, r.output);
  });
});

// 一覧の行を、Ctrl で1つずつ、Shift で続けて選ぶ（Mac では Command。どちらのキーも受け付けるのがふつう）
const ROWS = html(`<style>.sel{background:#cde}</style><main><h1>一覧</h1><div id="l" role="grid" aria-multiselectable="true">${['一月', '二月', '三月', '四月', '五月'].map((n) => `<div role="row" class="r"><span role="gridcell">${n}</span></div>`).join('')}</div><p id="s"></p></main><script>
  const rows = [...document.querySelectorAll('.r')]; let last = 0;
  rows.forEach((r, i) => r.addEventListener('click', (e) => {
    if (e.shiftKey) rows.forEach((x, k) => x.classList.toggle('sel', k >= Math.min(last, i) && k <= Math.max(last, i)));
    else if (e.ctrlKey || e.metaKey) { r.classList.toggle('sel'); last = i; }
    else { rows.forEach((x) => x.classList.toggle('sel', x === r)); last = i; }
    document.querySelector('#s').textContent = '選択中: ' + rows.filter((x) => x.classList.contains('sel')).map((x) => x.textContent).join('、');
  }));
</script>`);

test('Ctrl や Shift を押しながら、一覧の行をいくつも選ぶ。書き出したテストでも同じ', { timeout: 90_000 }, async () => {
  const steps = ['Ctrlキーを押しながら「一月」をクリック', 'Ctrlキーを押しながら「三月」をクリック', '「選択中: 一月、三月」と表示されている', 'Shiftキーを押しながら「五月」をクリック', '「選択中: 三月、四月、五月」と表示されている'];
  const dir = projectTmp('modifiers-');
  await withPage(ROWS, {}, async (s) => {
    const r = await s.act(steps);
    assert.match(r.text, /5手順中5手順が通過/);
    assert.doesNotMatch(r.text, /注意/);
    const run = await runScenarios(parseScenarioDocs(`name: 行を選ぶ\nurl: /\nsteps:\n${steps.map((x) => `  - ${JSON.stringify(x)}\n`).join('')}`, 'rows.yaml'), { baseUrl: site.url, decider: new LexicalDecider(), workers: 1, headed: false, cookies: {}, reportDir: join(dir, 'report'), screenshots: false, trace: false, agent: { expectTimeout: 300 } });
    assert.equal(run.scenarios[0].status, 'passed', run.scenarios[0].error);
    const out = join(dir, 'out');
    const [file] = exportRun(JSON.parse(JSON.stringify(run)) as RunResult, out);
    assert.match(readFileSync(file, 'utf8'), /\.click\(\{ modifiers: \['ControlOrMeta'\] \}\);[^]*\.click\(\{ modifiers: \['Shift'\] \}\);/);
    const p = await playwright(out, site.url);
    assert.deepEqual(p.results, { '行を選ぶ': 'passed' }, p.output);
  });
});

// 右クリックのメニューの項目は、役割もカーソルの形もない、ただの文字のことがある（elFinder など）。上のナビには、項目と同じ名前のリンクがある
const POPUP = html(`<style>.f{cursor:default}#m{position:absolute;background:#fff;border:1px solid}</style><nav><a href="#top">ホーム</a> <a href="#info">情報</a></nav>
  <main><h1>ファイル</h1>${['議事録.docx', '見積もり.xlsx'].map((n) => `<div class="f">${n}</div>`).join('')}<p id="s"></p></main><div id="m" hidden></div>
  <script>
    const m = document.querySelector('#m'); let on = '';
    for (const f of document.querySelectorAll('.f')) f.addEventListener('contextmenu', (e) => {
      e.preventDefault(); on = f.textContent; f.style.background = '#cde';
      setTimeout(() => {
        m.innerHTML = [['開く', 'Ctrl+O'], ['名前を変更', 'F2'], ['情報', '']].map(([t, k]) => '<div class="i"><span class="icon"></span><span>' + t + '</span><span>' + k + '</span></div>').join('');
        Object.assign(m.style, { left: e.pageX + 'px', top: e.pageY + 'px' }); m.hidden = false;
      }, 150);
    });
    document.addEventListener('mousedown', (e) => { if (!m.contains(e.target)) m.hidden = true; });
    m.addEventListener('click', (e) => { document.querySelector('#s').textContent = on + ' の ' + e.target.closest('.i').children[1].textContent; m.hidden = true; });
  </script>`);

test('右クリックで出たメニューの項目を、画面の説明に出し、同じ名前の裏の要素より優先して押す', async () => {
  await withPage(POPUP, {}, async (s) => {
    const opened = await s.act(['「見積もり.xlsx」を右クリック']);
    assert.match(opened.text, /［開いたメニュー］\n- 「開く」をクリック\n- 「名前を変更」をクリック\n- 「情報」をクリック/);
    assert.doesNotMatch(opened.text, /Ctrl\+O|F2/);
    // メニューを開いたまま、別の行（メニューに隠れていない、上の行）を右クリックしても、出し直されたメニューの項目を押せる
    const r = await s.act(['「議事録.docx」を右クリック', '「情報」をクリック', '「議事録.docx の 情報」と表示されている']);
    assert.match(r.text, /3手順中3手順が通過/);
    assert.doesNotMatch(r.text, /ほかにもある/);
    assert.doesNotMatch(await s.look(), /開いたメニュー/);
    // メニューが閉じていれば、ふだんどおり、ナビのリンクを押す
    await s.act(['「情報」をクリック']);
    assert.match(s.page!.url(), /#info$/);
  });
});

test('右クリックのメニューの項目を、2回目の実行と、書き出したテストでも、同じように押す', { timeout: 90_000 }, async () => {
  const dir = projectTmp('context-menu-');
  await withPage(POPUP, {}, async () => {
    const run = () => runScenarios(parseScenarioDocs(`name: 情報を見る
url: /
steps:
  - 「情報」をクリック
  - 「議事録.docx」を右クリック
  - 「情報」をクリック
  - 「議事録.docx の 情報」と表示されている
`, 'menu.yaml'), { baseUrl: site.url, decider: new LexicalDecider(), cacheFile: join(dir, 'cache.json'), workers: 1, headed: false, cookies: {}, reportDir: join(dir, 'report'), screenshots: false, trace: false, agent: { useCache: true, expectTimeout: 300 } });
    const first = await run();
    assert.equal(first.scenarios[0].status, 'passed', first.scenarios[0].error);
    const again = await run();
    assert.equal(again.scenarios[0].status, 'passed', again.scenarios[0].error);
    assert.deepEqual(again.scenarios[0].steps.map((x) => x.via), ['cache', 'cache', 'cache', 'direct']);
    const out = join(dir, 'out');
    exportRun(JSON.parse(JSON.stringify(first)) as RunResult, out);
    const r = await playwright(out, site.url);
    assert.deepEqual(r.results, { '情報を見る': 'passed' }, r.output);
  });
});

test('ふつうのクリックで押す要素が決まらないとき、同じ文字の行が1つだけあれば、それを押す（1つ目をふつうに、2つ目から Shift を押して選ぶ）', async () => {
  await withPage(ROWS, {}, async (s) => {
    const r = await s.act(['「二月」をクリック', 'Shiftキーを押しながら「四月」をクリック', '「選択中: 二月、三月、四月」と表示されている']);
    assert.match(r.text, /3手順中3手順が通過/);
    assert.match(r.text, /注意: 「二月」は、ボタンでもリンクでもない文字/);
  });
});

// 「送信」のボタンがなくなって、同じ文字の見出しだけが残った画面を、通してしまわない
test('同じ文字の所を押しても画面が変わらなければ、もとの理由で止める。同じ文字がいくつもあるとき、種類を書いたときは、押さない', async () => {
  const page = html(`<main><h1>送信</h1><ul><li>複製</li><li>複製</li></ul></main>
    <script>document.addEventListener('click', () => { window.clicks = (window.clicks ?? 0) + 1; });</script>`);
  await withPage(page, { agent: { actionTimeout: 1000 } }, async (s) => {
    const clicks = () => s.page!.evaluate(() => (window as unknown as { clicks?: number }).clicks ?? 0);
    const quiet = await s.act(['「送信」をクリック']);
    assert.match(quiet.text, /1手順中0手順が通過/);
    assert.match(quiet.text, /特定できない[^\n]*同じ文字の所を押してみたが、画面は変わらなかった/);
    assert.equal(await clicks(), 1);
    for (const step of ['「複製」をクリック', '「送信」ボタンをクリック']) assert.match((await s.act([step])).text, /1手順中0手順が通過/, step);
    assert.equal(await clicks(), 1);
  });
});
