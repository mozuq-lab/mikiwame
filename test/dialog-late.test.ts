// 操作の少しあとに出るブラウザのダイアログ（サーバーに聞いてから確かめる画面など）に、書いたとおりに答え、あとで確かめられること
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { parseStep } from '../src/steps.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(() => site.close());

const out = (page: import('playwright').Page) => page.evaluate(() => document.getElementById('out')?.textContent);

const LATE = (word: string, message: string, ms = 700) => `<button onclick="out.textContent='処理中';setTimeout(()=>{out.textContent=confirm('${message}')?'${word}した':'やめた'},${ms})">${word}</button><p id=out>なし</p>`;

test('操作のあと、待つ手順や確かめの間に出たダイアログも、確かめられる', async () => {
  for (const between of ['1秒待つ', '「公開した」と表示されている']) {
    const { page, recs } = await site.run(LATE('公開', '公開しますか？'), ['「公開」をクリック', between, '「公開しますか」というダイアログが出る']);
    assert.deepEqual(recs.map((r) => r.error), [undefined, undefined, undefined]);
    assert.equal(recs[1].browserDialogs?.[0].message, '公開しますか？');
    await page.close();
  }
});

test('手順と手順の間に出たダイアログも、確かめられる', async () => {
  const { page, agent } = await site.run(LATE('公開', '公開しますか？', 400), ['「公開」をクリック']);
  await page.waitForFunction(() => document.getElementById('out')?.textContent === '公開した');
  const t = '「公開しますか」というダイアログが出る';
  assert.equal((await agent.run(parseStep(t), t, 1)).status, 'passed');
  await page.close();
});

test('「削除」を押したあと、待つ間に出た消す確かめには、OK で答える', async () => {
  const { page, recs } = await site.run(LATE('削除', '本当に削除しますか？'), ['「削除」をクリック', '1秒待つ', '「削除した」と表示されている']);
  assert.deepEqual(recs.map((r) => r.error), [undefined, undefined, undefined]);
  await page.close();
});

test('決めておいた答えは、操作のあとに遅れて出たダイアログにも使う', async () => {
  const { page, recs } = await site.run(LATE('公開', '公開しますか？', 1200), ['次の確認ダイアログでキャンセルを押す', '「公開」をクリック', '「やめた」と表示されている']);
  assert.deepEqual(recs.map((r) => r.error), [undefined, undefined, undefined]);
  assert.equal(recs[1].warnings, undefined);
  await page.close();
});

test('決めておいた答えは、その次の操作で出たダイアログには使わない', async () => {
  const html = `<button onclick="out.textContent='何もしない'">確かめる</button><button onclick="out.textContent=confirm('公開しますか？')?'公開した':'やめた'">公開</button><p id=out>なし</p>`;
  const { page, recs } = await site.run(html, ['次の確認ダイアログでキャンセルを押す', '「確かめる」をクリック', '「公開」をクリック']);
  assert.match(recs[1].warnings!.join(), /ダイアログが出なかった（決めた答え: キャンセル）/);
  assert.equal(await out(page), '公開した');
  await page.close();
});

const ORDER = `<button onclick="st.textContent='処理中';fetch('/slow').then(()=>{out.textContent=confirm('注文を確定しますか？')?'注文した':'やめた'})">注文</button><p id=st></p><p id=out>なし</p>`;
test('決めておいた答えは、応答の遅い画面の確認にも使う（待つのをやめて、OK と答えない）', async () => {
  site.pages['/slow'] = (_q, res) => void setTimeout(() => res.end('ok'), 6000);
  const { page, recs } = await site.run(ORDER, ['次の確認ダイアログでキャンセルを押す', '「注文」をクリック', '「やめた」と表示されている'], { decider: picker('注文') });
  assert.deepEqual(recs.map((r) => r.error), [undefined, undefined, undefined]);
  assert.equal(recs[1].warnings, undefined);
  await page.close();
});

test('決めておいた答えは、次の操作の前なら、待つ手順や確かめの間に出たダイアログにも使う', async () => {
  // 通信をしないので、いつ出るのかは分からない
  const { page, recs } = await site.run(LATE('公開', '公開しますか？', 2800), ['次の確認ダイアログでキャンセルを押す', '「公開」をクリック', '2秒待つ', '「やめた」と表示されている']);
  assert.deepEqual(recs.map((r) => r.error), [undefined, undefined, undefined, undefined]);
  await page.close();
});

test('答えを続けて書いたら、出た順に使う。前の操作で使わなかった答えは、次に決めた答えの前に使わない', async () => {
  const two = `<button onclick="const a=confirm('下書きを保存しますか？'), b=confirm('全員に送信しますか？'); out.textContent=a+','+b">実行</button><button onclick="out.textContent='何もしない'">確かめる</button><p id=out></p>`;
  const { page, recs } = await site.run(two, ['次の確認ダイアログでOKを押す', '次の確認ダイアログでキャンセルを押す', '「実行」をクリック'], { decider: picker('実行') });
  assert.equal(await out(page), 'true,false');
  assert.deepEqual(recs[2].browserDialogs?.map((d) => d.answer), ['OK', 'キャンセル']);
  assert.equal(recs[2].warnings, undefined);
  await page.close();
  const asked = ['確かめる', '実行'];
  const next = await site.run(two, ['次の確認ダイアログでキャンセルを押す', '「確かめる」をクリック', '次の確認ダイアログでOKを押す', '次の確認ダイアログでキャンセルを押す', '「実行」をクリック'], { decider: picker((c) => Object.keys(c).find((k) => c[k].includes(asked.shift()!))) });
  assert.equal(await out(next.page), 'true,false');
  await next.page.close();
});
