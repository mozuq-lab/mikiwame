// 「確認: …」をモデルに判定させるとき、モデルに見せる画面の文字。
// 長くて切ったときも、何も足さず、何も除かない
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Decider } from '../src/decider.ts';
import { openSite } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(async () => { await site.close(); });

/** 「確認: …」を判定させたときに、モデルに渡った画面の文字 */
async function shownTo(html: string, claim: string): Promise<string> {
  const states: string[] = [];
  const decider = {
    name: 'stub', vision: false,
    async decide(req: { state: string; questions: object }) {
      states.push(req.state);
      return { answers: Object.fromEntries(Object.keys(req.questions).map((k) => [k, { type: 'noul', noul: 1 }])), ms: 1, model: 'stub' };
    },
  } as unknown as Decider;
  const { page, recs } = await site.run('', [], { decider });
  await page.close();
  assert.equal(recs.length, 0);
  const run = await site.run(html, [], { decider });
  await run.agent.runExpectations([{ step: { kind: 'expect', assertion: claim, text: `確認: ${claim}` }, index: 0 }]);
  await run.page.close();
  return states.at(-1)!;
}

// 切った先の行を、記述に関係のありそうなものだけ足すと、値が名前の前に書いてある画面で、となりの項目の値を、その項目の値と答えさせていた
test('本文が長くて切ったときも、切った先の行を抜き出して足さない', async () => {
  const cards = [['12', '返品'], ['87', '交換'], ['5', '修理']].map(([n, k]) => `<div class=card><h3>${n}</h3><p>${k}</p></div>`).join('');
  const long = Array.from({ length: 400 }, (_, i) => `<p>記録${i + 1} 倉庫の点検</p>`).join('');
  const state = await shownTo(`<h1>今月の受付</h1>${long}${cards}`, '返品が87である');
  assert.match(state, /記録1 倉庫の点検/);
  assert.doesNotMatch(state, /返品|交換|修理/);
});

test('画面の文字から、除くものはない（読み上げのための文字や、読み上げ用の名前の付いた欄も、そのまま見せる）', async () => {
  const field = await shownTo('<main><h1>旅行</h1><label for=a style="position:absolute;width:1px;height:1px;overflow:hidden">行き先</label><input id=a value="箱根"></main>', '行き先に箱根が入っている');
  assert.match(field, /［入力値］行き先[^\n]*=箱根/);
  assert.match(await shownTo('<main><h1>旅行</h1><p>確定 <span style="opacity:0">済み</span></p></main>', '確定している'), /確定 済み/);
});
