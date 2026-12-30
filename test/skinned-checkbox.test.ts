// 本体を透明にして、見た目を別の要素に描かせているチェックボックス（MUI の表の行、iCheck など）。ラベルがなくても、一覧に出し、押せること

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { takeSnapshot } from '../src/snapshot.ts';
import { html, startSites, stopSites, withPage } from './helpers/shot-site.ts';

before(startSites);
after(stopSites);

const drawn = 'position:relative;display:inline-block;width:20px;height:20px;border:1px solid #888';
/** 本体が、描かれた箱の手前にある（MUI・Vuetify・PrimeReact） */
const over = (attrs = '') => `<span style="position:relative;display:inline-flex;padding:9px;cursor:pointer"><input type="checkbox" ${attrs} style="position:absolute;opacity:0;width:100%;height:100%;top:0;left:0;margin:0;z-index:1"><svg width="24" height="24"><rect width="24" height="24"/></svg></span>`;
/** 本体の手前に、透明な別の要素が重なっている（iCheck）。押されるのは手前の要素で、本体の checked はスクリプトが変える */
const under = () => `<div style="${drawn}" onclick="const i=this.firstChild;i.checked=!i.checked"><input type="checkbox" style="position:absolute;opacity:0" onclick="return false"><ins style="position:absolute;top:0;left:0;display:block;width:100%;height:100%;opacity:0"></ins></div>`;
const table = (cell: () => string) => html(`<main><h1>商談</h1><table><tr><th></th><th>件名</th></tr>${['営業日報', '設備点検', '品質記録'].map((n) => `<tr><td>${cell()}</td><td>${n}</td></tr>`).join('')}</table></main>`);

for (const [name, cell] of [['手前に透明な本体がある作り', over], ['本体の手前に別の要素が重なる作り', under]] as const) {
  test(`${name}：行の題で見分けて、チェックを入れ、外せる`, async () => {
    await withPage(table(() => cell()), {}, async (s) => {
      const snap = await takeSnapshot(s.page!);
      const boxes = snap.candidates.filter((c) => c.role === 'checkbox');
      assert.deepEqual(boxes.map((c) => [c.around, c.states]), [['営業日報', ['チェックなし']], ['設備点検', ['チェックなし']], ['品質記録', ['チェックなし']]]);
      const checked = () => s.page!.locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).checked));
      const on = await s.act(['「設備点検」の行のチェックボックスにチェックを入れる', '「品質記録」の行のチェックボックスにチェックを入れる']);
      assert.deepEqual(await checked(), [false, true, true], on.text);
      const off = await s.act(['「設備点検」の行のチェックボックスのチェックを外す']);
      assert.deepEqual(await checked(), [false, false, true], off.text);
    });
  });
}

test('見えている箱のない透明なチェックボックスは、一覧に出さない', async () => {
  const hidden = [
    `<div style="opacity:0">${over()}</div>`, // 箱ごと透明
    `<div style="height:0;overflow:hidden">${over()}</div>`, // 閉じた欄の中
    '<p>説明の文<input type="checkbox" style="opacity:0"></p>', // 文の中に、ただ透明な本体がある
    `<div style="width:300px;height:200px"><input type="checkbox" style="opacity:0"></div>`, // 箱が大きすぎる
    `<div inert>${over()}</div>`,
    `<div style="${drawn}"><input type="text" style="position:absolute;opacity:0"></div>`, // 文字の欄は対象にしない
  ];
  for (const h of hidden) await withPage(html(`<main><h1>一覧</h1>${h}</main>`), {}, async (s) => {
    assert.deepEqual((await takeSnapshot(s.page!)).candidates.map((c) => c.role), [], h);
  });
});

test('名前（aria-label）の付いた透明なチェックボックスは、その名前で押せる', async () => {
  await withPage(html(`<main>${over('aria-label="全件を選択"')}${over('aria-label="営業日報を選択"')}</main>`), {}, async (s) => {
    const r = await s.act(['「営業日報を選択」にチェックを入れる']);
    assert.deepEqual(await s.page!.locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).checked)), [false, true], r.text);
  });
});

test('ほかの要素に隠れているときは、押さずに、覆われていることを伝える', async () => {
  await withPage(html(`<main>${over('aria-label="営業日報を選択"')}</main><div class="overlay" style="position:fixed;inset:0;z-index:2;background:#fff">お知らせ</div>`), {}, async (s) => {
    const r = await s.act(['「営業日報を選択」にチェックを入れる']);
    assert.equal(await s.page!.locator('input').isChecked(), false, r.text);
    assert.match(r.text, /ほかの要素が上に重なっている/);
  });
});

test('ラベルの付いた透明なチェックボックスとラジオボタンも、これまでどおり押せる', async () => {
  const label = (type: string, text: string) => `<label style="cursor:pointer"><span style="position:relative"><input type="${type}" name="r" style="position:absolute;inset:0;opacity:0"><span style="${drawn}"></span></span><span>${text}</span></label>`;
  await withPage(html(`<main>${label('checkbox', '同意する')}${label('radio', '交通費')}${label('radio', '宿泊費')}</main>`), {}, async (s) => {
    const r = await s.act(['「同意する」にチェックを入れる', '「宿泊費」を選ぶ']);
    assert.deepEqual(await s.page!.locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).checked)), [true, false, true], r.text);
  });
});
