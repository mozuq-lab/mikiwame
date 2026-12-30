// 手順の実行の、細かい取り違え: 消す操作の見張り、状態の確かめの相手、ダイアログが出ないこと、遅れて成り立つ文の確かめ、Shadow DOM の入力欄
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { scenarioCode } from '../src/export.ts';
import { asksToDelete } from '../src/guard.ts';
import { NO_EFFECT } from '../src/record.ts';
import type { ScenarioResult } from '../src/runner.ts';
import { parseStep } from '../src/steps.ts';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(() => site.close());

test('「取り消し」は、消す指示とは読まない', () => {
  for (const t of ['「取り消し」をクリック', '「取消」をクリック', '注文の取り消しボタンを押す', '「取り消す」を押す']) assert.equal(asksToDelete(t), false, t);
  for (const t of ['「投稿」を削除する', '下書きを消す', '条件の表示を消して', 'チェックを外す']) assert.equal(asksToDelete(t), true, t);
});

test('状態の確かめは、「」に書いた名前と違う要素の状態では通さない', async () => {
  const { page, recs } = await site.run('<button disabled>下書き保存</button><button>戻る</button>', ['「登録する」が押せない'], { decider: picker('下書き保存') });
  assert.equal(recs[0].status, 'failed');
  assert.match(recs[0].error ?? '', /「登録する」という名前の要素が画面にない（モデルが選んだのは、ボタン「下書き保存」）/);
  await page.close();
  // 名前の一部や、見えている文字に入っていれば、これまでどおり
  for (const [html, step, pick] of [
    ['<label><input type="checkbox" checked>利用規約に同意する</label>', '「利用規約」にチェックが入っている', '利用規約'],
    ['<button aria-label="登録" disabled>この内容で登録する</button>', '「この内容で登録する」が押せない', '登録'],
  ]) {
    const ok = await site.run(html, [step], { decider: picker(pick) });
    assert.deepEqual(ok.recs.map((r) => [r.status, r.error]), [['passed', undefined]]);
    await ok.page.close();
  }
});

test('「ダイアログが出ない」ことを、直前の操作について確かめる', async () => {
  for (const t of ['「保存しました」というダイアログが出ない', '「保存しました」という確認が表示されていない', 'ダイアログが出ない', 'ダイアログは表示されない']) {
    const s = parseStep(t);
    assert.deepEqual([s.kind, (s as { negate?: boolean }).negate], ['expectDialog', true], t);
  }
  const html = `<button onclick="alert('保存しました')">出す</button><button onclick="log.textContent='静かに保存'">出さない</button><button onclick="setTimeout(() => alert('遅れて出た'), 300)">遅れて出す</button><p id="log"></p>`;
  const { page, recs } = await site.run(html, ['「出さない」をクリック', 'ダイアログが出ない', '「出す」をクリック', '「保存しました」というダイアログが出ない', '「エラー」というダイアログが出ない', 'ダイアログが出ない', '「遅れて出す」をクリック', 'ダイアログが出ない'], { decider: picker('出') });
  assert.deepEqual(recs.map((r) => r.status), ['passed', 'passed', 'passed', 'failed', 'passed', 'failed', 'passed', 'failed'], recs.map((r) => r.error).join('\n'));
  assert.match(recs[3].error ?? '', /「保存しました」というダイアログが出た/);
  assert.match(recs[5].error ?? '', /ダイアログが出た（「保存しました」）/);
  await page.close();
  const rec = (text: string, index: number) => ({ index, text, kind: 'x', step: parseStep(text), status: 'passed', via: 'direct', modelCalls: 0, modelMs: 0, totalMs: 0, url: '' });
  const code = scenarioCode({ name: 't', file: 'a.yaml', url: '/', tags: [], status: 'passed', skipped: [], durationMs: 0, steps: ['「エラー」というダイアログが出ない', 'ダイアログが出ない'].map(rec) } as unknown as ScenarioResult);
  assert.match(code, /await noDialog\(page, dialogs\.seen, 'エラー'\);/);
  assert.match(code, /await noDialog\(page, dialogs\.seen\);/);
});

test('「確認: …」は、期限までに画面が変われば判定し直し、変わらなければ同じ問いを繰り返さない', async () => {
  let asked = 0;
  const decider = { ...picker('x'), async decide(req: { state: string; questions: Record<string, unknown> }) {
    asked++;
    return { answers: Object.fromEntries(Object.keys(req.questions).map((k) => [k, { type: 'noul', noul: req.state.includes('発送が済みました') ? 0.95 : 0.05 }])), ms: 1, model: 'stub' };
  } } as never;
  const late = await site.run(`<p id="s">準備しています</p><script>setTimeout(() => { s.textContent = '発送が済みました'; }, 2600)</script>`, ['確認: 発送が終わっている'], { decider, expectTimeout: 5000 });
  assert.equal(late.recs[0].status, 'passed', late.recs[0].error);
  assert.ok(asked <= 3, `${asked}回聞いた`);
  await late.page.close();
  asked = 0;
  const never = await site.run('<p>準備しています</p>', ['確認: 発送が終わっている'], { decider, expectTimeout: 2000 });
  assert.equal(never.recs[0].status, 'failed');
  assert.equal(asked, 1, '画面が同じなら、1回だけ聞く');
  await never.page.close();
});

test('Shadow DOM の中の入力欄を押して、カーソルが入れば、「変わらなかった」と知らせない', async () => {
  const { page, recs } = await site.run('<x-box></x-box><script>customElements.define("x-box", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = `<style>input{outline:none}</style><input aria-label="検索語">`; } })</script>', ['「検索語」をクリック']);
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.ok(!(recs[0].warnings ?? []).includes(NO_EFFECT), recs[0].warnings?.join());
  await page.close();
});
