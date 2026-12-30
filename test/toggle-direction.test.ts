// チェックボックスと切り替えを、頼んだ向きにする。向きの分からない文では、押さずに止まる
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(async () => { await site.close(); });

const box = (name: string, on: boolean) => `<h1>設定</h1><label><input type=checkbox id=x ${on ? 'checked' : ''}> ${name}</label>`;
const sw = (name: string, on: boolean) => `<h1>設定</h1><button role=switch id=x aria-checked=${on} onclick="this.setAttribute('aria-checked',this.getAttribute('aria-checked')!=='true')">${name}</button>`;
let count = 0;
/** 手順を流したあとの状態と、止まった理由 */
async function go(html: string, step: string): Promise<{ on: boolean; error?: string }> {
  const { page, recs } = await site.run(html, [step], { path: `/${++count}`, decider: picker(() => undefined, 0.99), actionTimeout: 800 });
  const on = await page.evaluate(() => { const x = document.querySelector('#x')!; return x instanceof HTMLInputElement ? x.checked : x.getAttribute('aria-checked') === 'true'; });
  await page.close();
  return { on, error: recs[0].error };
}

test('オンにするとも、オフにするとも読めない文では、押さずに止まる', async () => {
  for (const [name, step] of [
    ['セール情報の配信', 'セール情報の配信を断る'], ['友だちの検索を許可する', '友だちの検索を拒否する'], ['友だちの検索を許可する', '友だちの検索を禁止する'],
    ['プロフィールを公開', 'プロフィールを非公開にする'], ['メールの受信', 'メールの受信を辞退する'], ['メールの受信', 'メールの受信の許可を拒否する'], ['Weekly newsletter', 'Unsubscribe from the weekly newsletter'],
    // 名前のほうが打ち消し
    ['お知らせを受け取らない', 'お知らせを受け取る'], ['検索を許可しない', '検索を許可する'], ['受信を辞退する', '受信を許可する'], ['プロフィールを非公開にする', 'プロフィールの公開を許可する'], ['Do not track me', 'Allow tracking'],
  ]) for (const make of [box, sw]) for (const on of [false, true]) {
    const r = await go(make(name, on), step);
    assert.equal(r.on, on, `${step} → ${name}`);
    assert.match(String(r.error), /オンにするのか、オフにするのか/, `${step} → ${name}`);
  }
});

test('向きの分かる文は、いまの状態にかかわらず、その状態にする', async () => {
  const cases = [
    ['自動更新', '自動更新を有効にする', true], ['自動更新', '自動更新を無効にする', false], ['メール通知', '「メール通知」を切る', false], ['メール通知', 'メール通知を受け取る', true],
    ['利用規約に同意する', '利用規約に同意する', true], ['利用規約に同意する 必須', '利用規約に同意する', true], ['プロフィールを公開', 'プロフィールを公開する', true],
    ['位置情報の利用', '位置情報の利用を許可する', true],
    ['Wifi', 'Turn "Wifi" off', false], ['Wifi', 'Turn "Wifi" on', true], ['Wifi', 'Switch off "Wifi"', false], ['Wifi', 'Untick "Wifi"', false], ['Wifi', 'Deselect "Wifi"', false], ['Wifi', 'Enable "Wifi"', true], ['Wifi', 'Activate "Wifi"', true], ['Wifi', 'Deactivate "Wifi"', false],
    ['Wifi', 'Set "Wifi" to "Off"', false], ['Wifi', 'Set "Wifi" to "On"', true], ['Email me', 'Opt out of "Email me"', false], ['自動更新', '自動更新を始める', true],
    // 選択を外すと書いてあれば、名前が打ち消しでも、外す
    ['お知らせを停止', 'Deselect "お知らせを停止"', false],
  ] as const;
  const all = cases.flatMap(([name, step, want]) => [box, sw].flatMap((make) => [false, true].map((on) => ({ name, step, want, make, on }))));
  while (all.length) await Promise.all(all.splice(0, 12).map(async ({ name, step, want, make, on }) => {
    const r = await go(make(name, on), step);
    assert.equal(r.error, undefined, `${step} → ${name}`);
    assert.equal(r.on, want, `${step} → ${name}（はじめは ${on}）`);
  }));
});

test('いまの状態が名前に付いている切り替えも、書いた向きにする', async () => {
  for (const [name, step, want] of [['夜間モード オフ', '「夜間モード」をオンにする', true], ['Night mode Off', 'Turn on "Night mode"', true], ['Night mode On', 'Turn off "Night mode"', false]] as const) for (const on of [false, true]) {
    const r = await go(sw(name, on), step);
    assert.equal(r.on, want, `${step} → ${name}（はじめは ${on}）${r.error}`);
  }
});

test('名前だけを書いた文と、押すと書いた文は、これまでどおり', async () => {
  for (const step of ['「ダークモード」', '「ダークモード」をクリック']) {
    assert.equal((await go(box('ダークモード', false), step)).on, true);
    // 切り替えは、押すと逆になる
    for (const on of [false, true]) assert.equal((await go(sw('ダークモード', on), step)).on, !on);
  }
});

test('「切り替える」は、いまと逆の状態にする。値を入れる手順には、オンかオフしか書けない', async () => {
  for (const make of [box, sw]) for (const on of [false, true]) {
    for (const step of ['「ダークモード」を切り替える', 'ダークモードを切り替える', 'Toggle "ダークモード"']) assert.deepEqual(await go(make('ダークモード', on), step), { on: !on, error: undefined }, step);
    for (const [step, want] of [['「ダークモード」をオンに切り替える', true], ['「ダークモード」を有効に切り替える', true], ['「ダークモード」を無効に切り替える', false]] as const) assert.equal((await go(make('ダークモード', on), step)).on, want, step);
    const r = await go(make('ダークモード', on), 'Set "ダークモード" to "blue"');
    assert.equal(r.on, on);
    assert.match(String(r.error), /「blue」を入れられない/);
  }
});

const all = `<h1>一覧</h1><label><input type=checkbox id=x> すべて選択</label><label><input type=checkbox class=c checked> A</label><label><input type=checkbox class=c> B</label><script>x.indeterminate=true;x.onchange=()=>document.querySelectorAll('.c').forEach(i=>{i.checked=x.checked})</script>`;
const allAria = `<h1>一覧</h1><div role=checkbox tabindex=0 id=x aria-checked=mixed onclick="this.setAttribute('aria-checked',this.getAttribute('aria-checked')!=='true')">すべて選択</div>`;

test('一部だけ選ばれた「すべて選択」は、入っているとも、外れているともみなさない', async () => {
  for (const html of [all, allAria]) for (const [step, want] of [['「すべて選択」のチェックを外す', 'false'], ['「すべて選択」にチェックを入れる', 'true']]) {
    const { page, recs } = await site.run(html, [step], { actionTimeout: 1500 });
    assert.equal(recs[0].status, 'passed', recs[0].error);
    assert.equal(await page.evaluate(() => { const x = document.querySelector('#x')!; return x instanceof HTMLInputElement ? (x.indeterminate ? 'mixed' : String(x.checked)) : x.getAttribute('aria-checked'); }), want, step);
    if (html === all) assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLInputElement>('.c')].map((c) => String(c.checked))), [want, want]);
    await page.close();
  }
  for (const html of [all, allAria]) for (const step of ['「すべて選択」にチェックが入っていない', '「すべて選択」にチェックが入っている']) {
    const { page, recs } = await site.run(html, [step], { expectTimeout: 200 });
    assert.equal(recs[0].status, 'failed', step);
    assert.match(String(recs[0].error), /一部だけ/, step);
    await page.close();
  }
});

test('いくつも選べる一覧では、もう選んである選択肢を押さない（押すと外れる）', async () => {
  const list = (sel: string[], multi = true) => `<h1>検索</h1><span id=l>タグ</span><div role=combobox tabindex=0 aria-labelledby=l aria-expanded=false aria-controls=lb onclick="lb.hidden=!lb.hidden;this.setAttribute('aria-expanded',!lb.hidden)">${sel.join('、') || '選択してください'}</div>
    <ul role=listbox id=lb ${multi ? 'aria-multiselectable=true' : ''} hidden>${['重要', '至急', '保留'].map((x) => `<li role=option aria-selected=${sel.includes(x)} onclick="n.textContent=+n.textContent+1;this.setAttribute('aria-selected',this.getAttribute('aria-selected')!='true')">${x}</li>`).join('')}</ul><p id=n>0</p>`;
  for (const [html, value, want, clicks] of [
    [list(['重要']), '重要', '重要', '0'], [list(['重要', '至急']), '至急', '重要,至急', '0'], [list(['重要']), '至急', '重要,至急', '1'],
    // 1つだけ選ぶ一覧の aria-selected は、いま当たっている行の印のこともある
    [list(['重要'], false), '重要', '', '1'],
  ] as const) {
    const { page, recs } = await site.run(html, [`「タグ」で「${value}」を選ぶ`], { actionTimeout: 1000 });
    assert.equal(recs[0].status, 'passed', recs[0].error);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('[role=option][aria-selected=true]')].map((e) => e.textContent).join()), want);
    assert.equal(await page.textContent('#n'), clicks);
    await page.close();
  }
});

test('もう選んであるボタンや、出ている一覧の項目を「選ぶ」手順で、外さない', async () => {
  const flip = (attr: string) => `onclick="n.textContent=+n.textContent+1;this.setAttribute('${attr}',this.getAttribute('${attr}')!=='true')"`;
  const n = '<span id=n>0</span>';
  for (const [i, make] of [
    (on: boolean) => `<ul role=listbox aria-multiselectable=true aria-label=地域><li role=option tabindex=0 aria-selected=${on} ${flip('aria-selected')}>東京</li></ul>`,
    (on: boolean) => `<button aria-pressed=${on} ${flip('aria-pressed')}>東京</button>`, (on: boolean) => `<button role=switch aria-checked=${on} ${flip('aria-checked')}>東京</button>`,
    // 開くと、チェックボックスが並ぶ選択欄
    (on: boolean) => `<button aria-haspopup=listbox aria-expanded=false onclick="lb.hidden=!lb.hidden">地域</button><div id=lb hidden><label><input type=checkbox ${on ? 'checked' : ''} onchange="n.textContent=+n.textContent+1"> 東京</label></div>`,
  ].entries()) for (const on of [true, false]) for (const step of [...(i < 3 ? ['「東京」を選ぶ'] : []), ...(i === 0 || i === 3 ? ['「地域」で「東京」を選ぶ'] : [])]) {
    const { page, recs } = await site.run(`<h1>検索</h1>${make(on)}${n}`, [step], { path: `/${++count}`, decider: picker(() => undefined, 0.99), actionTimeout: 1000 });
    assert.equal(recs[0].status, 'passed', recs[0].error);
    assert.equal(await page.textContent('#n'), on ? '0' : '1', `${step} ← ${make(on)}`);
    await page.close();
  }
});

test('チェックや切り替えの「有効になっている」は、押せることではなく、入っていることを確かめる。ボタンは、押せること', async () => {
  const say = async (html: string, step: string) => (await go(html, step)).error;
  for (const make of [box, sw]) {
    assert.equal(await say(make('掲示板の通知', true), '「掲示板の通知」が有効になっている'), undefined);
    assert.match(String(await say(make('掲示板の通知', false), '「掲示板の通知」が有効になっている')), /オフになっている[^]*「押せる」と書く/);
    assert.match(String(await say(make('掲示板の通知', false), '「掲示板の通知」が無効になっている')), /「オフになっている」と書く/);
    assert.equal(await say(make('掲示板の通知', false), '「掲示板の通知」が押せる'), undefined);
  }
  assert.equal(await say('<h1>設定</h1><button id=x>掲示板に書く</button>', '「掲示板に書く」が有効になっている'), undefined);
});
