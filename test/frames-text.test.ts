// 埋め込みの枠（iframe）の中の文字を読む（look の text: true）

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readPageText } from '../src/page-text.ts';
import { pages, startFrames, stopFrames, url, withFrames } from './helpers/frame-site.ts';

before(startFrames);
after(stopFrames);

const lines = (t: string) => t.split('\n').filter((l) => l.startsWith('｜')).map((l) => l.slice(1));

test('枠の中の文字を、どの枠のものかを付けて、本文のあとに読む（同じサイト・別のサイト・srcdoc・枠の中の枠）', async () => {
  const body = `<main><h1>申し込み</h1><p>外側の文</p>
    <iframe src="/a" title="利用規約" width="400" height="120"></iframe>
    <iframe src="OTHER/b" width="400" height="120"></iframe>
    <iframe srcdoc="<p>じかに書いた文</p>" aria-label="お知らせ" width="400" height="120"></iframe></main>`;
  await withFrames(body, { '/a': '<p>規約の文</p><iframe src="/c" width="300" height="60"></iframe>', '/b': '<h2>お支払い</h2><p>カードの文</p>', '/c': '<p>奥の文</p>' }, {}, async (s) => {
    const t = await s.readText();
    assert.deepEqual(lines(t).filter(Boolean), [
      '申し込み', '外側の文',
      '［埋め込みの枠「利用規約」］', '規約の文', '［枠ここまで］',
      '［埋め込みの枠「中/c」］', '奥の文', '［枠ここまで］',
      '［埋め込みの枠「中/b」］', 'お支払い', 'カードの文', '［枠ここまで］',
      '［埋め込みの枠「お知らせ」］', 'じかに書いた文', '［枠ここまで］',
    ]);
    assert.ok(!t.includes('読んでいないもの'), t);
  });
});

test('見えない枠・小さな枠・文字のない枠・本文の外の枠は、読まない', async () => {
  const body = `<header><iframe src="/x" width="400" height="60"></iframe></header><main><p>外側の文がここにある</p>
    <iframe src="/x" width="1" height="1"></iframe><iframe src="/x" width="400" height="60" style="display:none"></iframe><iframe src="/x" width="400" height="60" style="visibility:hidden"></iframe>
    <div style="opacity:0"><iframe src="/x" width="400" height="60"></iframe></div><iframe src="/empty" width="400" height="60"></iframe></main>`;
  await withFrames(body, { '/x': '<p>読まない文</p>', '/empty': '' }, {}, async (s) => {
    const t = await s.readText();
    assert.deepEqual(lines(t), ['外側の文がここにある']);
    assert.ok(!t.includes('読んでいないもの'), t);
  });
});

test('広告の枠は、ないものとして扱う（要素にも、本文にも、読まなかった数にも出さない）', async () => {
  const ad = ['id="google_ads_iframe_/123/top_0"', 'title="3rd party ad content"', 'name="aswift_1"', 'title="Advertisement"'];
  const body = `<main><p>外側の文がここにある</p>${ad.map((a) => `<iframe ${a} src="/ad" width="400" height="60"></iframe>`).join('')}<iframe title="お知らせ" src="/a" width="400" height="60"></iframe></main>`;
  await withFrames(body, { '/ad': '<a href="/buy">広告の文</a>', '/a': '<button>読む</button>' }, {}, async (s) => {
    const t = `${await s.readText()}\n${await s.look()}`;
    assert.ok(!t.includes('広告の文') && !t.includes('読んでいないもの'), t);
    assert.match(t, /「読む」をクリック/);
  });
});

test('許可していないサイトの枠は読まず、読んでいないことを数で書く。伏せる設定は、枠の中の文字にも効く', async () => {
  const body = '<main><p>外側の文</p><iframe src="OTHER/b" width="400" height="120"></iframe><iframe src="/a" width="400" height="120"></iframe></main>';
  const inner = { '/a': '<p>連絡先 taro.yamada@example.com</p>', '/b': '<p>外のサイトの文</p>' };
  await withFrames(body, inner, { agent: { minProbability: 0, allowOrigins: [url.site] }, mask: ['[\\w.]+@[\\w.]+'] }, async (s) => {
    const t = await s.readText();
    assert.ok(!t.includes('外のサイトの文'), t);
    assert.match(t, /^読んでいないもの: 埋め込みの枠（iframe）1個（許可していないサイトか、答えない枠。中の文字は本文に入っていない）$/m);
    assert.match(t, /連絡先/);
    assert.ok(!t.includes('taro.yamada'), t);
  });
});

// Playwright のブラウザは、サイトの違う枠も同じプロセスで動かすので、枠が1つ止まると画面ごと止まる。枠だけが止まるのは、プロセスを分ける設定（ふだんの Chrome と同じ）のとき
test('答えない枠があっても、ほかを読んで返す（枠ごとにプロセスを分けるブラウザ）', async (t) => {
  const browser = await chromium.launch({ args: ['--site-per-process'] });
  t.after(() => browser.close());
  pages['/'] = `<main><p>外側の文</p><iframe src="${url.other}/stuck" width="400" height="120"></iframe><iframe src="/a" width="400" height="120"></iframe></main>`;
  pages['/a'] = '<meta charset="utf-8"><p>読める文</p>';
  pages['/stuck'] = '<p>x</p><script>setTimeout(()=>{for(;;);},300)</script>';
  const page = await browser.newPage();
  await page.goto(url.site);
  await new Promise((r) => setTimeout(r, 500));
  const since = performance.now();
  const got = await readPageText(page);
  assert.match(got.text, /読める文/);
  assert.equal(got.unread, 1);
  assert.ok(performance.now() - since < 6000, `${performance.now() - since}ms`);
});
