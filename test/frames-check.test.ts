// 埋め込みの枠（iframe）の中の文字を、「表示されている」「表示されていない」で確かめる

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { HANG, startFrames, stopFrames, url, withFrames } from './helpers/frame-site.ts';

before(startFrames);
after(stopFrames);

const quick = { agent: { minProbability: 0, expectTimeout: 700 } };
const OUTER = `<main><h1>申し込み</h1><iframe src="OTHER/pay" title="お支払い" width="400" height="160"></iframe><iframe src="/x" width="400" height="60" style="display:none"></iframe></main>`;
const INNER = { '/pay': '<h2>カード</h2><p>合計 1,280円</p><label>名義<input value="YAMADA"></label><iframe src="/deep" width="300" height="60"></iframe>', '/deep': '<p>奥の文</p>', '/x': '<p>見えない枠の文</p>' };

test('枠の中（枠の中の枠も）に見えている文字は、「表示されている」で通り、「表示されていない」で落ちる', async () => {
  await withFrames(OUTER, INNER, quick, async (s) => {
    for (const word of ['合計 1,280円', '奥の文', '申し込み']) {
      assert.match((await s.act([`「${word}」と表示されている`])).text, /✓/, word);
      assert.match((await s.act([`「${word}」と表示されていない`])).text, /✗[\s\S]*表示されている/, word);
    }
    // 見えない枠と、数の一部にしか当たらないものは、あるとは数えない
    for (const word of ['見えない枠の文', '280円']) assert.match((await s.act([`「${word}」と表示されている`])).text, /✗/, word);
    assert.match((await s.act(['「見えない枠の文」と表示されていない'])).text, /✓/);
  });
});

test('区画と欄の指定は、枠の中も探す。枠の題も、区画の名前として使える', async () => {
  await withFrames(OUTER, INNER, quick, async (s) => {
    for (const step of ['「お支払い」の区画に「合計 1,280円」と表示されている', '「カード」の区画に「1,280円」と表示されている', '「名義」が「YAMADA」になっている', '「お支払い」の区画に「申し込み」と表示されていない']) {
      assert.match((await s.act([step])).text, /✓/, step);
    }
    assert.match(await s.readText(0, 'お支払い'), /合計 1,280円/);
    assert.match((await s.act(['「お支払い」の区画に「申し込み」と表示されている'])).text, /✗/);
  });
});

test('あとから枠の中に出る文字を待つ', async () => {
  await withFrames('<main><iframe src="/late" width="400" height="60"></iframe></main>', { '/late': '<p id="p">準備中</p><script>setTimeout(()=>{p.textContent="できました"},900)</script>' }, {}, async (s) => {
    assert.match((await s.act(['「できました」と表示されるまで待つ'])).text, /✓/);
    assert.match((await s.act(['「準備中」が表示されていない'])).text, /✓/);
  });
});

test('許可していないサイトの枠は見ない。「表示されていない」が通ったときは、見ていない枠があることを知らせる', async () => {
  await withFrames(OUTER, INNER, { agent: { minProbability: 0, expectTimeout: 500, allowOrigins: [url.site] } }, async (s) => {
    const absent = await s.act(['「合計 1,280円」と表示されていない']);
    assert.match(absent.text, /✓/);
    assert.match(absent.text, /中を見ていない埋め込みの枠が1個ある/);
    assert.match((await s.act(['「合計 1,280円」と表示されている'])).text, /✗[\s\S]*中を見ていない埋め込みの枠が1個ある/);
    assert.ok(!(await s.act(['「申し込み」と表示されている'])).text.includes('埋め込みの枠'));
  });
});

test('いつまでも読み込みが終わらない枠があっても、外側の文字の確かめは待たされない。「表示されていない」は時間切れまで待ってから、見ていない枠を知らせて通す', async () => {
  await withFrames('<main><p>外側の文</p><iframe src="/hang" width="400" height="60"></iframe></main>', { '/hang': HANG }, { agent: { minProbability: 0, expectTimeout: 1500 } }, async (s) => {
    const timed = async (step: string) => {
      const since = performance.now();
      const { text } = await s.act([step]);
      return { text, ms: performance.now() - since };
    };
    const seen = await timed('「外側の文」と表示されている');
    assert.match(seen.text, /✓/);
    assert.ok(seen.ms < 1000, `${seen.ms}ms`);
    const absent = await timed('「失敗しました」と表示されていない');
    assert.match(absent.text, /✓[\s\S]*中を見ていない埋め込みの枠が1個ある/);
    assert.ok(absent.ms < 4500, `${absent.ms}ms`);
  });
});
