// スライダーと長押し：文の読み方と、標準の部品・自前で描いた部品での動き

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LexicalDecider } from '../src/decider.ts';
import { exportRun } from '../src/export.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { runScenarios } from '../src/runner.ts';
import type { RunResult } from '../src/runner.ts';
import { amountOf } from '../src/slider.ts';
import { parseStep } from '../src/steps.ts';
import { playwright } from './helpers/playwright-run.ts';
import { projectTmp } from './project-tmp.ts';
import { html, site, startSites, stopSites, withPage } from './helpers/shot-site.ts';

before(startSites);
after(stopSites);

const fill = (target: string, value: string, slide?: true) => ({ kind: 'fill', target, value, slide });
const long = (target: string, holdMs?: number) => ({ kind: 'click', target, how: 'long', holdMs });
const reads: [unknown, Record<string, unknown>][] = [
  ['「音量」を70にする', fill('「音量」', '70')],
  ['「音量」を70%にする', fill('「音量」', '70%')],
  ['「価格の上限」を5,000円に変更する', fill('「価格の上限」', '5,000円')],
  ['「音量」を70まで上げる', fill('「音量」', '70')],
  ['「音量」を「70」まで動かす', fill('「音量」', '70', true)],
  ['「音量」のスライダーを70に合わせる', fill('「音量」のスライダー', '70', true)],
  ['「音量」のスライダーを「70」までドラッグする', fill('「音量」のスライダー', '70', true)],
  ['「音量」のスライダーを右端まで動かす', fill('「音量」のスライダー', '最大', true)],
  ['「音量」を最大にする', fill('「音量」', '最大', true)],
  ['「音量」を最小値に設定する', fill('「音量」', '最小', true)],
  [{ slide: '音量', value: 70 }, { ...fill('音量', '70', true), text: '音量を「70」まで動かす' }],
  ['「消去」を長押し', long('「消去」')],
  ['「議事録」の行を長押しする', long('「議事録」の行')],
  ['「消去」を3秒間長押しする', long('「消去」', 3000)],
  ['「消去」を1.5秒押し続ける', long('「消去」', 1500)],
  ['「消去」を２秒間押す', long('「消去」', 2000)],
  ['long press "Delete"', long('"Delete"')],
  [{ long_press: '消去' }, { ...long('消去'), text: '消去を長押し' }],
  // 名前にその言葉が入っているだけの要素と、スライダーではない言い方は、これまでどおり
  ['「長押し」をクリック', { kind: 'click', target: '「長押し」', how: undefined }],
  ['「最大にする」をクリック', { kind: 'click', target: '「最大にする」' }],
  ['「ウィンドウ」を最大化する', { kind: 'click', target: '「ウィンドウ」を最大化する' }],
  ['表示を3列にする', { kind: 'click', target: '表示を3列にする' }],
  ['「文字サイズ」を「大」にする', fill('「文字サイズ」', '大')],
];
for (const [raw, want] of reads) test(`読み方: ${JSON.stringify(raw)}`, () => {
  const got = parseStep(raw) as Record<string, unknown>;
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, got[k]])), want);
});
for (const [raw, why] of [
  ['「消去」を長押ししない', /しない手順/], ['「消去」を長押しして「はい」を押す', /動作が2つ以上/], ['「A」と「B」を長押し', /対象が2つ以上/], ['長押しする', /どこを/],
  ['Enterキーを長押しする', /対応していない/], ['「消去」を90秒長押しする', /60秒まで/], ['「音量」のスライダーを動かす', /どこまで/], ['「音量」のスライダーを少し上げる', /どこまで/],
] as const) test(`止める: ${raw}`, () => assert.throws(() => parseStep(raw), why));

test('書かれた値を、スライダーの範囲の数にする', () => {
  const at = (value: string, min = 0, max = 100, shown?: string) => amountOf(value, { min, max, now: 30, shown });
  assert.deepEqual(['70', '７０', '70%', '最大', '最小'].map((v) => at(v)), [70, 70, 70, 100, 0]);
  assert.equal(at('5,000円', 0, 100_000), 5000);
  // 桁の語を落とすと、「3万」が3になる
  assert.deepEqual(['3万', '3万円', '1.5万', '2千', '2百円', '1百万', '3k', '3K', '0.05M'].map((v) => at(v, 0, 10_000_000)), [30_000, 30_000, 15_000, 2000, 200, 1_000_000, 3000, 3000, 50_000]);
  assert.deepEqual(['30km', '30kg', '30分', '30MB'].map((v) => at(v)), [30, 30, 30, 30]);
  assert.equal(at('50万円', 0, 100, '30万円'), 50);
  assert.equal(amountOf('5万円', { min: 0, max: 100_000, now: 30_000, shown: '3万円' }), 50_000);
  assert.throws(() => at('3万'), /「3万」には動かせない（このスライダーの範囲は0〜100。万で数えたスライダーなら、「3」と書く）/);
  // 桁で数えているかが画面から分からないときは、書き方を案内する。いまの値が0のときは、範囲で決まる
  assert.throws(() => at('50万円'), /範囲は0〜100。万で数えたスライダーなら、「50」と書く/);
  assert.throws(() => at('500万円'), (e: Error) => !e.message.includes('と書く'));
  const zero = (max: number) => amountOf('5万円', { min: 0, max, now: 0, shown: '0万円' });
  assert.deepEqual([zero(100), zero(1_000_000)], [5, 50_000]);
  // 画面の値を数えている桁が分かれば、違う桁で書いても、その桁に直す
  const counted = (value: string) => amountOf(value, { min: 0, max: 10_000, now: 3000, shown: '3,000万円' });
  assert.deepEqual(['5千万円', '5000万円', '0.5億円'].map(counted), [5000, 5000, 5000]);
  assert.throws(() => counted('5億円'), /「5億円」には動かせない（このスライダーの範囲は0〜10000）/);
  // いまの値が別の桁で書かれていても（10000 が「1億円」）、桁の語のない円の額でも、同じ
  const at1 = (value: string, now: number, shown?: string, max = 10_000) => amountOf(value, { min: 0, max, now, shown });
  assert.deepEqual([at1('5千万円', 10_000, '1億円'), at1('5000万円', 10_000, '1億円以上'), at1('5千万円', 12_000, '1億2,000万円', 20_000), at1('1億2千万円', 3000, '3,000万円', 20_000), at1('5千万円', 1000, '1千万円')], [5000, 5000, 5000, 12_000, 5000]);
  assert.deepEqual([at1('50000000円', 3000, '3,000万円'), at1('5000円', 3000, '3,000万円'), at1('5000', 3000, '3,000万円'), at1('5k', 10, '10K', 100)], [5000, 0.5, 5000, 5]);
  // いまの値の言い方に、ほかの数（人数、段階）が先に書かれていても、額のほうで数え方を決める
  assert.deepEqual([at1('50万円', 30, '2人で30万円', 100), at1('50万円', 30, '第3段階: 30万円', 100)], [50, 50]);
  assert.throws(() => at1('2人で30万円', 30, '30万円', 100), /数に読めない/);
  // 数え方が分からないときの案内は、日本語でふつうに使う桁（万・億）で書く
  assert.throws(() => at1('5千万円', 3000), /範囲は0〜10000。万で数えたスライダーなら、「5000」と書く/);
  assert.deepEqual(['10k円', '10K円'].map((v) => at(v, 0, 100_000)), [10_000, 10_000]);
  assert.equal(at('50%', 0, 1), 0.5);
  assert.equal(at('120%', 50, 200, '30%'), 120);
  for (const [v, min, max, why] of [['50%', 0, 255, /値か、割合か/], ['120', 0, 100, /範囲は0〜100/], ['大', 0, 100, /数で書く/]] as const) assert.throws(() => at(v, min, max), why, v);
});

/** 自前で描いたスライダー。keys が false なら、マウスでしか動かない */
const PAGE = html(`<style>.t{position:relative;width:300px;height:6px;background:#ccc;margin:26px 20px}.h{position:absolute;top:-7px;width:20px;height:20px;margin-left:-10px;background:#36c;border-radius:10px;touch-action:none}.v{width:6px;height:200px}.v .h{left:3px;top:auto;margin-bottom:-10px}</style>
  <main><h1>設定</h1><p><label>音量 <input type="range" min="0" max="100" step="5" value="30" id="n"></label></p><div id="c"></div><p id="s"></p><button id="b">消去</button><p id="d"></p></main>
  <script>
    const say = () => { document.querySelector('#s').textContent = [...document.querySelectorAll('.h')].map((h) => h.getAttribute('aria-label') + '=' + h.getAttribute('aria-valuenow')).join(' ') + ' 音量=' + n.value; };
    n.oninput = say;
    for (const [name, min, max, step, now, keys, vertical] of [['明るさ', 0, 100, 5, 30, true], ['予算', 0, 100000, 1, 1000, true], ['濃さ', 0, 1, 0.05, 0.3, true], ['手動', 0, 200, 1, 20, false], ['高さ', 0, 500, 1, 30, true, true]]) {
      const t = Object.assign(document.createElement('div'), { className: vertical ? 't v' : 't' }), h = Object.assign(document.createElement('div'), { className: 'h', tabIndex: 0 });
      t.append(h); c.append(t); h.setAttribute('role', 'slider'); h.setAttribute('aria-label', name); h.setAttribute('aria-valuemin', min); h.setAttribute('aria-valuemax', max); if (vertical) h.setAttribute('aria-orientation', 'vertical');
      const set = (v) => { v = +(Math.round(Math.min(max, Math.max(min, v)) / step) * step).toFixed(4); h.setAttribute('aria-valuenow', v); h.style[vertical ? 'bottom' : 'left'] = (v - min) / (max - min) * 100 + '%'; say(); };
      const now_ = () => +h.getAttribute('aria-valuenow'); set(now);
      if (keys) h.onkeydown = (e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); set(now_() + d * step); } };
      h.onpointerdown = (e) => { h.setPointerCapture(e.pointerId); h.onpointermove = (m) => { const r = t.getBoundingClientRect(); set(min + (max - min) * (vertical ? (r.bottom - m.clientY) / r.height : (m.clientX - r.left) / r.width)); }; };
      h.onpointerup = () => { h.onpointermove = null; };
    }
    let held; b.onmousedown = () => { held = setTimeout(() => { d.textContent = '消去しました'; }, 900); }; b.onmouseup = () => clearTimeout(held);
  </script>`);

test('標準のスライダーも、自前で描いたスライダーも、書いた値に合わせる。段の多いもの・縦のもの・マウスでしか動かないものも', { timeout: 60_000 }, async () => {
  await withPage(PAGE, {}, async (s) => {
    // 名前と、いまの値と、範囲が、画面の説明に出る
    const seen = await s.look();
    assert.match(seen, /- 音量を「…」にする（スライダー 0〜100、いまの値: 30）/);
    assert.match(seen, /- 予算を「…」にする（スライダー 0〜100000、いまの値: 1000）/);
    const r = await s.act(['「音量」を最大にする', '「明るさ」を70にする', '「予算」を「50,000円」にする', '濃さを「0.55」にする', '「手動」を150まで動かす', '「高さ」のスライダーを「400」にする',
      '「明るさ=70 予算=50000 濃さ=0.55 手動=150 高さ=400 音量=100」と表示されている', '「明るさ」の欄が「70」になっている']);
    assert.match(r.text, /8手順中8手順が通過/);
    assert.doesNotMatch(r.text, /注意/);
    const near = await s.act(['「明るさ」を42にする', '「音量」を「62」にする']);
    assert.match(near.text, /注意: 「42」にはできず、近い「40」にした/);
    assert.match(near.text, /注意: 「62」にはできず、近い「60」にした/);
    for (const [step, why] of [['「音量」を「120」にする', /範囲は0〜100/], ['「音量」を上げる', /スライダーに当たった/]] as const) assert.match((await s.act([step])).text, why, step);
    assert.match(await s.page!.locator('#s').innerText(), /音量=60$/);
  });
  // スライダーではないものは、動かさずに止まる
  await withPage(PAGE, { agent: { minProbability: 0.5, actionTimeout: 1000 } }, async (s) => {
    assert.match((await s.act(['「消去」を最大にする'])).text, /特定できない|スライダーではない/);
    assert.match(await s.page!.locator('#s').innerText(), /予算=1000 .* 音量=30$/);
  });
});

test('長押しは、押したまま待ってから離す。短いクリックとは別のもの', async () => {
  await withPage(PAGE, {}, async (s) => {
    assert.match((await s.act(['「消去」をクリック'])).text, /画面が変わらなかった/);
    const r = await s.act(['「消去」を長押し', '「消去しました」と表示されている']);
    assert.match(r.text, /2手順中2手順が通過/);
  });
});

test('スライダーと長押しを、2回目の実行と、書き出したテストでも、同じように動かす', { timeout: 90_000 }, async () => {
  const dir = projectTmp('slider-');
  await withPage(PAGE, {}, async () => {
    const run = () => runScenarios(parseScenarioDocs(`name: 設定を変える
url: /
steps:
  - 「音量」を最大にする
  - 「予算」を50,000円にする
  - 「高さ」を400まで動かす
  - 「予算=50000 濃さ=0.3 手動=20 高さ=400 音量=100」と表示されている
  - 「消去」を1.5秒長押しする
  - 「消去しました」と表示されている
`, 'slider.yaml'), { baseUrl: site.url, decider: new LexicalDecider(), cacheFile: join(dir, 'cache.json'), workers: 1, headed: false, cookies: {}, reportDir: join(dir, 'report'), screenshots: false, trace: false, agent: { useCache: true, expectTimeout: 300 } });
    const first = await run();
    assert.equal(first.scenarios[0].status, 'passed', first.scenarios[0].error);
    const again = await run();
    assert.equal(again.scenarios[0].status, 'passed', again.scenarios[0].error);
    assert.deepEqual(again.scenarios[0].steps.map((x) => x.via), ['cache', 'cache', 'cache', 'direct', 'cache', 'direct']);
    const out = join(dir, 'out');
    const [file] = exportRun(JSON.parse(JSON.stringify(first)) as RunResult, out);
    const code = readFileSync(file, 'utf8');
    assert.match(code, /\.fill\('100'\);[^]*await slideTo\(page, [^\n]*, 50000\);[^]*\.click\(\{ delay: 1500 \}\);/);
    const r = await playwright(out, site.url);
    assert.deepEqual(r.results, { '設定を変える': 'passed' }, r.output);
  });
});
