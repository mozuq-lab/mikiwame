// ドラッグ＆ドロップ：文の読み方と、HTML の drag イベントの画面・マウスの動きで作った画面での操作

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LexicalDecider } from '../src/decider.ts';
import { exportRun } from '../src/export.ts';
import { runScenarios } from '../src/runner.ts';
import type { RunResult } from '../src/runner.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import type { BrowserSession } from '../src/session.ts';
import { takeSnapshot } from '../src/snapshot.ts';
import { parseStep } from '../src/steps.ts';
import { playwright } from './helpers/playwright-run.ts';
import { projectTmp } from './project-tmp.ts';
import { html, site, startSites, stopSites, withPage } from './helpers/shot-site.ts';

before(startSites);
after(stopSites);

const reads: [unknown, Record<string, unknown>][] = [
  ['「見積もり」を「完了」にドラッグ', { kind: 'drag', target: '「見積もり」', to: '「完了」' }],
  ['「見積もり」を「完了」へドラッグ&ドロップする', { kind: 'drag', target: '「見積もり」', to: '「完了」' }],
  ['「見積もり」のカードを「完了」の列までドラッグ＆ドロップしてください', { kind: 'drag', target: '「見積もり」のカード', to: '「完了」の列' }],
  ['「見積もり」を「完了」の上にドラッグします。', { kind: 'drag', target: '「見積もり」', to: '「完了」' }],
  ['「A」を「B」にドラッグして移動する', { kind: 'drag', target: '「A」', to: '「B」' }],
  ['「A」を［完了］にドラッグ', { kind: 'drag', target: '「A」', to: '「完了」' }],
  ['Drag "A" to "B"', { kind: 'drag', target: '"A"', to: '"B"' }],
  ['drag and drop "A" onto the "Done" column', { kind: 'drag', target: '"A"', to: 'the "Done" column' }],
  [{ drag: '見積もり', to: '完了' }, { kind: 'drag', target: '見積もり', to: '完了', text: '見積もりを完了にドラッグ' }],
  ['「ドラッグ&ドロップでアップロード」をクリック', { kind: 'click', target: '「ドラッグ&ドロップでアップロード」' }],
];
for (const [raw, want] of reads) test(`読み方: ${JSON.stringify(raw)}`, () => {
  const got = parseStep(raw) as Record<string, unknown>;
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, got[k]])), want);
});
for (const [raw, why] of [
  ['「A」をドラッグする', /どこに落とすのか/], ['「A」を右に100pxドラッグ', /どこに落とすのか/], ['「A」を「B」にドラッグしない', /しない手順/], ['ドラッグする', /どこに落とすのか/],
  ['「A」と「B」を「C」にドラッグ', /対象が2つ以上/], ['「A」を「B」にドラッグして「保存」を押す', /動作が2つ以上/], [{ drag: 'A' }, /to/],
] as const) test(`止める: ${JSON.stringify(raw)}`, () => assert.throws(() => parseStep(raw), why));

const card = (n: string, attrs = 'draggable="true"') => `<div class="card" ${attrs}><b>${n}</b><small>担当: 佐藤</small></div>`;
const columns = (attrs?: string) => `<style>.board{display:flex;gap:16px}.col{width:200px;border:1px solid #888}.list{min-height:200px}.card{margin:6px;padding:8px;border:1px solid #aaa;background:#fff;user-select:none}</style>
  <main><h1>作業</h1><div class="board">
  <section class="col"><h2>未着手</h2><div class="list">${card('見積もり', attrs)}${card('発注', attrs)}</div></section>
  <section class="col"><h2>完了</h2><div class="list"></div></section>
  </div><div id="trash" role="button" style="width:200px;height:60px;border:1px dashed">ゴミ箱</div><p id="s"></p></main>`;
/** HTML の drag イベント。受け付けるのは、列の中の一覧（見出しの上では受け付けない） */
const NATIVE = html(`${columns()}<script>
  let held;
  document.addEventListener('dragstart', (e) => { held = e.target; e.dataTransfer.setData('text', 'x'); });
  for (const box of [...document.querySelectorAll('.list'), document.querySelector('#trash')]) {
    box.addEventListener('dragover', (e) => e.preventDefault());
    box.addEventListener('drop', (e) => {
      e.preventDefault();
      const name = held.querySelector('b').textContent;
      if (box.id === 'trash') { held.remove(); document.querySelector('#s').textContent = name + 'を捨てた'; return; }
      const at = e.target.closest('.card');
      if (at && at !== held) at.before(held); else box.append(held);
      document.querySelector('#s').textContent = name + 'を移した: ' + [...box.children].map((c) => c.querySelector('b').textContent).join('、');
    });
  }
</script>`);
/** マウスの動きで作った画面。8px 動かすと始まり、写しがカーソルについてくる */
const MOUSE = html(`${columns('style="cursor:grab"')}<script>
  let from, held, ghost, moves = 0;
  document.addEventListener('pointerdown', (e) => { from = e; held = e.target.closest('.card'); moves = 0; });
  document.addEventListener('pointermove', (e) => {
    if (!held || !e.buttons) return;
    moves++;
    if (!ghost && Math.hypot(e.x - from.x, e.y - from.y) > 8) { ghost = held.cloneNode(true); ghost.style.cssText = 'position:fixed;margin:0;width:150px;z-index:9;pointer-events:none'; document.body.append(ghost); }
    if (ghost) { ghost.style.left = e.x - 20 + 'px'; ghost.style.top = e.y - 10 + 'px'; }
  });
  document.addEventListener('pointerup', (e) => {
    const box = ghost && moves > 3 && document.elementFromPoint(e.x, e.y)?.closest('.list');
    ghost?.remove(); ghost = undefined;
    if (box) { box.append(held); document.querySelector('#s').textContent = held.querySelector('b').textContent + 'を移した: ' + [...box.children].map((c) => c.querySelector('b').textContent).join('、'); }
    held = undefined;
  });
</script>`);
const board = (s: BrowserSession) => s.page!.locator('.list').evaluateAll((xs) => xs.map((x) => [...x.children].map((c) => c.querySelector('b')!.textContent)));

for (const [name, page] of [['HTML の drag イベント', NATIVE], ['マウスの動き', MOUSE]] as const) {
  test(`${name}の画面で、列の見出しを書けば、その列の中に落とす`, async () => {
    await withPage(page, {}, async (s) => {
      const r = await s.act(['「見積もり」を「完了」にドラッグ', '「見積もりを移した: 見積もり」と表示されている', '「発注」を「完了」の列へドラッグ&ドロップする', '「発注を移した: 見積もり、発注」と表示されている']);
      assert.match(r.text, /4手順中4手順が通過/);
      assert.deepEqual(await board(s), [[], ['見積もり', '発注']]);
      // どちらも表記が一致するので、モデルを呼ばない。何をどこに落としたかを返す
      assert.match(r.text, /✓ 1\. .* → .*「見積もり.*」 → .*「完了」（表記が一致）/);
      assert.match(r.text, /モデル呼び出し0回/);
    });
  });
}

test('カードの上に落とす手順では、列の終わりではなく、そのカードの上に落とす', async () => {
  await withPage(NATIVE, {}, async (s) => {
    const r = await s.act(['「発注」を「見積もり」の上にドラッグ']);
    assert.deepEqual(await board(s), [['発注', '見積もり'], []], r.text);
  });
});

test('落とす先が消す所（ゴミ箱）なら、手順にそう書いてあるときだけ落とす', async () => {
  await withPage(NATIVE, {}, async (s) => {
    const r = await s.act(['「見積もり」をいちばん下のボタンにドラッグ']);
    assert.match(r.text, /消す操作に見えます/);
    assert.deepEqual(await board(s), [['見積もり', '発注'], []], r.text);
    const ok = await s.act(['「見積もり」を「ゴミ箱」にドラッグ']);
    assert.match(ok.text, /1手順中1手順が通過/);
    assert.deepEqual(await board(s), [['発注'], []]);
  });
});

test('動かないものをドラッグしたら、注意を付けて記録しない。ない名前なら、何もせずに止める', async () => {
  await withPage(NATIVE, {}, async (s) => {
    const r = await s.act(['「作業」を「完了」にドラッグ']);
    assert.match(r.text, /落としたが画面が変わらなかった[\s\S]*この手順は記録していない/);
    // マウスのボタンを押したままにしない
    const next = await s.act(['「見積もり」を「完了」にドラッグ', '「見積もりを移した」と表示されている']);
    assert.match(next.text, /2手順中2手順が通過/);
  });
});

test('つかむと落とす先が消える画面では、手順の時間の上限で止まる（マウスを押したまま、30秒待たない）', async () => {
  const gone = html(`${columns('style="cursor:grab"')}<script>document.addEventListener('pointerdown', () => { document.querySelectorAll('.col')[1].remove(); });</script>`);
  await withPage(gone, {}, async (s) => {
    const t0 = performance.now();
    const r = await s.act(['「見積もり」を「完了」にドラッグ']);
    assert.match(r.text, /✗ 1\./);
    assert.ok(performance.now() - t0 < 15_000, `${Math.round(performance.now() - t0)}ミリ秒`);
  });
});

test('画面の説明では、動かせる要素に、ドラッグできると添える', async () => {
  for (const page of [NATIVE, MOUSE]) await withPage(page, {}, async (s) => {
    assert.match(await s.look(), /「見積もり.*（ドラッグできる）/);
  });
});

test('書き出したテストでも、同じ所に落とす', { timeout: 90_000 }, async () => {
  const dir = projectTmp('drag-');
  await withPage(MOUSE, {}, async () => {
    const run = await runScenarios(parseScenarioDocs(`name: 列を移す
url: /
steps:
  - 「見積もり」を「完了」にドラッグ
  - 「見積もりを移した: 見積もり」と表示されている
`, 'board.yaml'), { baseUrl: site.url, decider: new LexicalDecider(), workers: 1, headed: false, cookies: {}, reportDir: join(dir, 'report'), screenshots: false, trace: false, agent: { expectTimeout: 300 } });
    assert.equal(run.scenarios[0].status, 'passed', run.scenarios[0].error);
    const out = join(dir, 'out');
    const [file] = exportRun(JSON.parse(JSON.stringify(run)) as RunResult, out);
    assert.match(readFileSync(file, 'utf8'), /await dragTo\(page, page\.getByText\('見積もり', \{ exact: true \}\), page\.getBy\w+\([^\n]*'完了'[^\n]*, \{ at: \{ x: \d+, y: \d+ \} \}\);/);
    const r = await playwright(out, site.url);
    assert.deepEqual(r.results, { '列を移す': 'passed' }, r.output);
  });
});

/** 列やカードの作りの違い。どこに落ちたかを、受け付けた要素の data-day で見る */
const SHAPES: Record<string, { page: string; step: string; want: string }> = {
  '列の中に一覧の入れ物がなく、カードが直に並ぶ': {
    page: '<div style="display:flex"><div class="col" data-day="a"><h3>未着手</h3><div class="card" draggable="true">見積もり</div></div><div class="col" data-day="b"><h3>完了</h3><div class="card" draggable="true">請求</div></div></div>',
    step: '「見積もり」を「完了」にドラッグ', want: 'b',
  },
  'クラスのない要素だけでできた、空の列': {
    page: '<div style="display:flex"><div><div>未着手</div><div data-day="a" style="height:150px"><div draggable="true">見積もり</div></div></div><div><div>完了</div><div data-day="b" style="height:150px"></div></div></div>',
    step: '「見積もり」を［完了］にドラッグ', want: 'b',
  },
  'カレンダーの日の数字': {
    page: `<table>${['9 10 11', '16 17 18'].map((w) => `<tr>${w.split(' ').map((d) => `<td class="day" data-day="${d}"><div class="top">${d}日</div><div class="events" data-day="${d}" style="height:40px">${d === '10' ? '<a class="event" draggable="true">定例会議</a>' : ''}</div></td>`).join('')}</tr>`).join('')}</table>`,
    step: '「定例会議」を「18日」にドラッグ', want: '18',
  },
  'クラスのない要素だけでできた、カレンダーの日': {
    page: `<div>${['9 10 11', '16 17 18'].map((w) => `<div style="display:flex">${w.split(' ').map((d) => `<div data-day="${d}" style="width:100px;height:60px">${d}日${d === '10' ? '<div draggable="true">定例会議</div>' : ''}</div>`).join('')}</div>`).join('')}</div>`,
    step: '「定例会議」を「18日」にドラッグ', want: '18',
  },
  '表の行の並べ替え': {
    page: `<table>${['一番', '二番', '三番'].map((n) => `<tr class="row" draggable="true" data-day="${n}"><td>${n}</td><td>内容</td></tr>`).join('')}</table>`,
    step: '「一番」を「三番」にドラッグ', want: '三番',
  },
  '落とす先が、列ではない1つの枠': {
    page: '<ul><li draggable="true">写真.png</li><li draggable="true">地図.png</li></ul><div data-day="box" style="height:80px;border:1px dashed">ここにファイルを置く</div>',
    step: '「写真.png」を「ここにファイルを置く」にドラッグ', want: 'box',
  },
  '画面の外にある列': {
    page: '<div class="col"><h3>未着手</h3><div class="list" data-day="a" style="height:1500px"><div class="card" draggable="true">見積もり</div></div></div><div class="col"><h3>完了</h3><div class="list" data-day="b" style="height:900px"></div></div>',
    step: '「見積もり」を「完了」にドラッグ', want: 'b',
  },
};
for (const [name, { page, step, want }] of Object.entries(SHAPES)) test(`落とす場所：${name}`, async () => {
  await withPage(html(`<style>td{width:120px;border:1px solid}.col{width:200px;min-height:120px}</style><main>${page}</main><p id="s"></p><script>
    document.addEventListener('dragstart', (e) => e.dataTransfer.setData('text', 'x'));
    document.addEventListener('dragover', (e) => { if (e.target.closest?.('[data-day]')) e.preventDefault(); });
    document.addEventListener('drop', (e) => { e.preventDefault(); document.querySelector('#s').textContent = '落ちた所=' + e.target.closest('[data-day]').dataset.day; });
  </script>`), {}, async (s) => {
    const r = await s.act([step, `「落ちた所=${want}」と表示されている`]);
    assert.match(r.text, /2手順中2手順が通過/);
    assert.match(r.text, /モデル呼び出し0回/);
  });
});

test('写しがカーソルの下に重なる画面でも、1回だけ落とす', async () => {
  await withPage(MOUSE.replace(';pointer-events:none', '').replace("document.elementFromPoint(e.x, e.y)", "document.elementsFromPoint(e.x, e.y).find((x) => !ghost.contains(x))"), {}, async (s) => {
    const r = await s.act(['「見積もり」を「完了」にドラッグ', '「見積もりを移した: 見積もり」と表示されている']);
    assert.match(r.text, /2手順中2手順が通過/);
  });
});

test('つかめるカードの中の、別に押せる文字も、これまでどおり一覧に出して押せる', async () => {
  const inner = '<div class="card" style="cursor:grab"><span style="cursor:pointer" onclick="document.querySelector(\'#s\').textContent=\'詳細を開いた\'">見積もり</span><small>佐藤</small></div>';
  const outer = '<ul style="cursor:pointer"><li draggable="true">写真.png</li></ul>';
  await withPage(html(`<main>${inner}${outer}<p id="s"></p></main>`), {}, async (s) => {
    const seen = (await takeSnapshot(s.page!)).candidates.map((c) => [c.name, c.drag]);
    assert.deepEqual(seen.filter(([n]) => n !== '見積もり佐藤' && n !== '見積もり 佐藤'), [['見積もり', undefined], ['写真.png', true]]);
    assert.match((await s.act(['「見積もり」をクリック', '「詳細を開いた」と表示されている'])).text, /2手順中2手順が通過/);
  });
});

test('埋め込みの枠（iframe）の中でもドラッグできる。枠の内と外をまたぐものは、止める', async () => {
  const inner = NATIVE.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  await withPage(html(`<main><h1>外側</h1><p style="height:300px">説明</p><iframe title="作業の板" srcdoc="${inner}" style="width:600px;height:420px"></iframe></main>`), {}, async (s) => {
    const r = await s.act(['「見積もり」を「完了」にドラッグ', '「見積もりを移した: 見積もり」と表示されている', '「発注」を「外側」にドラッグ']);
    assert.match(r.text, /✓ 2\./);
    assert.match(r.text, /✗ 3\.[\s\S]*枠（iframe）の内と外をまたぐドラッグはできない/);
  });
});

/** つかむまでに条件のある画面。hold は押してから待つ長さ（その間に動かすと、つかめない）、grip はつまみだけでつかめる作り */
const picky = (o: { hold?: number; grip?: boolean }) => html(`<style>li{padding:8px;border:1px solid #aaa;width:220px}.l{min-height:120px}svg{vertical-align:middle}</style><main><div style="display:flex;gap:16px">
  ${[['未着手', ['見積もり', '発注']], ['完了', []]].map(([k, v]) => `<section><h2>${k as string}</h2><ul class="l">${(v as string[]).map((n) => `<li>${o.grip ? '<svg class="grip" width="16" height="16" style="cursor:grab"><circle cx="8" cy="8" r="6"/></svg>' : ''}<b>${n}</b><button>編集</button></li>`).join('')}</ul></section>`).join('')}</div><p id="s"></p></main><script>
  let held, from, at;
  document.addEventListener('pointerdown', (e) => { if (${o.grip ? "e.target.closest('.grip')" : 'true'}) { held = e.target.closest('li'); from = e; at = performance.now(); } });
  document.addEventListener('pointermove', (e) => { if (held && performance.now() - at < ${o.hold ?? 0} && Math.hypot(e.x - from.x, e.y - from.y) > 5) held = undefined; });
  document.addEventListener('pointerup', (e) => { const l = document.elementFromPoint(e.x, e.y)?.closest('.l'); if (held && l && l !== held.parentElement) { l.append(held); document.querySelector('#s').textContent = held.querySelector('b').textContent + 'を移した'; } held = undefined; });
</script>`);

test('押してから少し待たないとつかめない画面（dnd-kit や SortableJS の delay）でも、つかめる', async () => {
  await withPage(picky({ hold: 250 }), {}, async (s) => {
    assert.match((await s.act(['「見積もり」を「完了」にドラッグ', '「見積もりを移した」と表示されている'])).text, /2手順中2手順が通過/);
  });
});

test('動かせないもの（見出し）を書いたら、近くのカードのつまみを、代わりにつかまない', async () => {
  await withPage(picky({ grip: true }).replace(/<li>(?:(?!<\/li>).)*発注.*?<\/li>/, ''), {}, async (s) => {
    const r = await s.act(['「未着手」を「完了」にドラッグ']);
    assert.match(r.text, /落としたが画面が変わらなかった/);
  });
});

test('つまみだけで動かせるカードは、名前を書けば、そのカードのつまみをつかむ。書き出したテストでも同じ', { timeout: 90_000 }, async () => {
  const dir = projectTmp('grip-');
  await withPage(picky({ grip: true }), {}, async (s) => {
    assert.match((await s.act(['「発注」を「完了」にドラッグ', '「発注を移した」と表示されている', '「見積もり」を「完了」にドラッグ', '「見積もりを移した」と表示されている'])).text, /4手順中4手順が通過/);
    const run = await runScenarios(parseScenarioDocs('name: つまみ\nurl: /\nsteps:\n  - 「発注」を「完了」にドラッグ\n  - 「発注を移した」と表示されている\n', 'grip.yaml'), { baseUrl: site.url, decider: new LexicalDecider(), workers: 1, headed: false, cookies: {}, reportDir: join(dir, 'report'), screenshots: false, trace: false, agent: { expectTimeout: 300 } });
    assert.equal(run.scenarios[0].status, 'passed', run.scenarios[0].error);
    const out = join(dir, 'out');
    exportRun(JSON.parse(JSON.stringify(run)) as RunResult, out);
    const r = await playwright(out, site.url);
    assert.deepEqual(r.results, { 'つまみ': 'passed' }, r.output);
  });
});
