// 選んだあとで画面が変わったとき、取り消されたとき、別のサイトで始まるシナリオの動き
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { playSteps } from '../src/play.ts';
import { runScenarios } from '../src/runner.ts';
import type { RunOptions } from '../src/runner.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { BrowserSession } from '../src/session.ts';
import { parseStep } from '../src/steps.ts';
import type { Step } from '../src/steps.ts';
import { DeciderError } from '../src/decider.ts';
import type { Decider } from '../src/decider.ts';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { projectTmp } from './project-tmp.ts';

let site: Site;
let other: Site;
before(async () => { [site, other] = await Promise.all([openSite(), openSite()]); });
after(() => Promise.all([site.close(), other.close()]));

test('画面に入ってから中身が変わるカードでも、選び直して押す', async () => {
  const cards = Array.from({ length: 12 }, (_, i) => String.fromCharCode(65 + i)).map((n) => `<div class=card style="height:200px"><h3>商品${n}</h3><p class=stock>在庫を確認中</p><button onclick="x.textContent+='商品${n} '">カートに入れる</button></div>`).join('');
  for (const late of ['f()', 'setTimeout(f, 250)']) {
    const { page, recs } = await site.run(`<p id=x></p>${cards}<script>const io=new IntersectionObserver((es)=>es.forEach((e)=>{const f=()=>{e.target.querySelector('.stock').textContent='在庫あり'};if(e.isIntersecting)${late}}));document.querySelectorAll('.card').forEach((c)=>io.observe(c))</script>`,
      ['「商品J」の「カートに入れる」をクリック'], { decider: picker('商品J') });
    assert.equal(recs[0].status, 'passed', recs[0].error);
    assert.equal(await page.textContent('#x'), '商品J ');
    await page.close();
  }
});

test('選んだ要素がなくなったら、同じ名前の、違う商品のボタンを押さない', async () => {
  const add = (n: string) => `onclick="x.textContent+='${n} '"`;
  const once = (body: string) => `<script>const io=new IntersectionObserver((es)=>es.forEach((e)=>{if(!e.isIntersecting||window.done)return;window.done=1;${body}}));io.observe(document.querySelector('#t'))</script>`;
  const tall = '<p id=x></p><div style="height:1500px"></div>';
  const soldOut = `<h1>りんご</h1>${tall}<section id=t><p>在庫を確認中</p><button ${add('りんご')}>カートに入れる</button></section><section id=r></section>${once("t.innerHTML='<p>在庫なし</p>';r.innerHTML='<h2>おすすめ</h2><p>みかん</p><button onclick=\"x.textContent+=1\">カートに入れる</button>'")}`;
  const list = `<h1>商品</h1>${tall}<div id=t><h3>りんご</h3><button ${add('りんご')}>カートに入れる</button></div><div><h3>みかん</h3><button ${add('みかん')}>カートに入れる</button></div>${once("t.innerHTML='<h3>りんご</h3><p>売り切れ</p>'")}`;
  const apple = picker((c) => Object.keys(c).find((i) => /りんご/.test(c[i]) && /カートに入れる/.test(c[i])) ?? Object.keys(c).find((i) => /カートに入れる/.test(c[i])));
  for (const [html, step] of [[soldOut, '「カートに入れる」をクリック'], [list, 'りんごの「カートに入れる」をクリック'], [list, '「りんご」の「カートに入れる」をクリック']]) {
    const { page, recs } = await site.run(html, [step], { decider: apple });
    assert.equal(await page.textContent('#x'), '', step);
    assert.equal(recs[0].status, 'failed', step);
    assert.match(recs[0].error!, /選んだ要素がなくなった/);
    await page.close();
  }
});

test('画面に入ると中身を描き直すカードでも、同じ商品のボタンだと分かれば、選び直して押す', async () => {
  const once = (body: string) => `<script>const io=new IntersectionObserver((es)=>es.forEach((e)=>{if(!e.isIntersecting||window.done)return;window.done=1;${body}}));io.observe(document.querySelector('#t'))</script>`;
  const tall = '<p id=x></p><div style="height:1500px"></div>';
  const one = `<h1>りんご</h1>${tall}<section id=t><p>在庫を確認中</p><button onclick="x.textContent+=1">カートに入れる</button></section>${once("t.innerHTML='<p>在庫あり（残り 5 個）</p><button onclick=\"x.textContent+=1\">カートに入れる</button>'")}`;
  const list = `<h1>商品</h1>${tall}<div id=t><h3>りんご</h3><p>在庫を確認中</p><button onclick="x.textContent+=1">カートに入れる</button></div><div><h3>みかん</h3><p>在庫あり</p><button onclick="x.textContent+=2">カートに入れる</button></div>${once("t.innerHTML='<h3>りんご</h3><p>在庫あり</p><button onclick=\"x.textContent+=1\">カートに入れる</button>'")}`;
  const apple = picker((c) => Object.keys(c).find((i) => /りんご/.test(c[i]) && /カートに入れる/.test(c[i])) ?? Object.keys(c).find((i) => /カートに入れる/.test(c[i])));
  for (const [html, step] of [[one, '「カートに入れる」をクリック'], [list, 'りんごの「カートに入れる」をクリック'], [list, 'りんごをカートに入れる'], [list, '「りんご」の「カートに入れる」をクリック']]) {
    const { page, recs } = await site.run(html, [step], { decider: apple });
    assert.equal(recs[0].status, 'passed', `${step}: ${recs[0].error}`);
    assert.equal(await page.textContent('#x'), '1', step);
    await page.close();
  }
});

test('ポップアップを閉じるボタンをモデルに聞いている間に取り消されたら、閉じるボタンを押さない', async () => {
  const modal = `<button onclick="x.textContent+='注文 '">注文する</button><p id=x></p><div role=dialog aria-modal=true style="position:fixed;inset:0;background:#fff">お知らせ<button onclick="x.textContent+='閉じた '">閉じる</button></div>`;
  let asked = 0;
  const pick = picker((c) => Object.keys(c).find((i) => c[i].includes(asked > 1 ? '閉じる' : '注文する')) ?? Object.keys(c).find((i) => c[i].includes('閉じる')), 0.95, async () => { if (++asked > 1) await new Promise((r) => setTimeout(r, 900)); });
  const { page, rec } = await cancelled(modal, '注文を確定する', { decider: pick });
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(await page.textContent('#x'), '');
  assert.equal(rec.status, 'failed');
  await page.close();
});

test('押せるようになるのを待つ間に取り消されたら、押せるようになっても、押さない', async () => {
  for (const html of [
    `<button id=b disabled onclick="x.textContent+='注文 '">注文する</button><p id=x></p><script>setTimeout(()=>b.disabled=false,1200)</script>`,
    `<button onclick="x.textContent+='注文 '">注文する</button><p id=x></p><div id=c style="position:fixed;inset:0;background:#fff8">読み込み中</div><script>setTimeout(()=>c.remove(),1200)</script>`,
  ]) {
    const { page, rec, ms } = await cancelled(html, '「注文する」をクリック', { actionTimeout: 5000 });
    assert.match(rec.error!, /取り消された/);
    assert.ok(ms < 1500, `取り消しから ${Math.round(ms)}ms`);
    await new Promise((r) => setTimeout(r, 1300));
    assert.equal(await page.textContent('#x'), '');
    await page.close();
  }
});

test('「選択を外す」は、選んでいるかを読めない札やリンクなら、押して注意を付ける', async () => {
  for (const [html, step] of [
    [`<a href="#n" onclick="x.textContent='外れた'">すべての選択を外す</a><p id=x></p>`, 'すべての選択を外す'],
    [`<span>在庫あり <button aria-label="在庫ありを外す" onclick="x.textContent='外れた'">×</button></span><p id=x></p>`, '「在庫あり」の選択を外す'],
  ]) {
    const { page, recs } = await site.run(html, [step], { decider: picker('外す') });
    assert.equal(recs[0].status, 'passed', recs[0].error);
    assert.equal(await page.textContent('#x'), '外れた');
    assert.match(recs[0].warnings!.join(), /確かめていない/);
    await page.close();
  }
});

test('MCP で別のサイトから始めても、「/… を開く」は open_page と同じサイトを開き、保存したシナリオも同じ画面に行く', async () => {
  other.pages['/signin'] = '<h1>認証の入口</h1>';
  other.pages['/basket'] = '<h1>認証のかご</h1>';
  site.pages['/top'] = '<h1>店の入口</h1>';
  site.pages['/basket'] = '<h1>店のかご</h1>';
  const session = new BrowserSession({ baseUrl: site.base, decider: picker(''), agent: { expectTimeout: 300 } });
  await session.open(`${other.base}/signin`);
  await session.open('/top');
  assert.match((await session.act(['/basket を開く', '「店のかご」と表示されている'])).text, /2手順中2手順が通過/);
  const { yaml } = session.save('別のサイトから', join(projectTmp('mikiwame-from-other-'), 'a.yaml'));
  await session.close();
  const [sc] = parseScenarioDocs(yaml, 'a.yaml');
  const page = await site.browser.newPage();
  const { records } = await playSteps(page, sc, site.base, picker(''), { agent: { expectTimeout: 300 } });
  assert.deepEqual(records.map((r) => r.status), ['passed', 'passed', 'passed'], yaml);
  await page.close();
});

/** 途中で取り消して、戻るまでの長さと、結果を返す */
async function cancelled(html: string, step: string, opts: Parameters<Site['run']>[2] = {}) {
  const ac = new AbortController();
  const { page, agent } = await site.run(html, [], { ...opts, signal: ac.signal });
  let at = 0;
  setTimeout(() => { at = performance.now(); ac.abort(); }, 300);
  const rec = await agent.run(parseStep(step), step, 0);
  return { page, rec, ms: performance.now() - at };
}

test('モデルが考えている間に取り消されたら、押さない', async () => {
  const { page, rec } = await cancelled('<button onclick="x.textContent=+x.textContent+1">注文する</button><p id=x>0</p>', '購入を確定するボタンを押す', { decider: picker('注文', 0.95, () => new Promise((r) => setTimeout(r, 800))) });
  assert.equal(rec.status, 'failed');
  assert.match(rec.error!, /取り消された/);
  assert.equal(await page.textContent('#x'), '0');
  await page.close();
});

test('取り消されたら、応答しない画面や通信、状態の確かめを、待ち続けない', async () => {
  site.pages['/hang'] = () => {};
  const cases: [string, string][] = [
    ['<a href="/hang">次へ</a>', '「次へ」をクリック'],
    ['<h1>a</h1>', '/hang を開く'],
    ['<button onclick="fetch(\'/hang\')">保存</button>', '「保存」をクリック'],
    ['<button>保存</button>', '「保存」が押せない'],
  ];
  for (const [html, step] of cases) {
    const { page, ms } = await cancelled(html, step, { navTimeout: 9000, expectTimeout: 6000 });
    assert.ok(ms < 4000, `${step}: 取り消しから ${Math.round(ms)}ms`);
    await page.close();
  }
});

test('シナリオの url が別のサイトなら、「/… を開く」も、そのサイトで開く', async () => {
  other.pages['/login'] = '<h1>管理のログイン</h1>';
  other.pages['/orders'] = '<h1>管理の注文</h1>';
  site.pages['/orders'] = '<h1>店の注文</h1>';
  const scenarios = parseScenarioDocs(`name: a\nurl: ${other.base}/login\nsteps:\n  - /orders を開く\n  - 「管理の注文」と表示されている\n`, 'a.yaml');
  const page = await site.browser.newPage();
  const { records } = await playSteps(page, scenarios[0], site.base, picker(''), { agent: { expectTimeout: 300 } });
  assert.deepEqual(records.map((r) => r.status), ['passed', 'passed'], records[1]?.error);
  await page.close();
  const r = await runScenarios(scenarios, { baseUrl: site.base, decider: picker(''), workers: 1, reportDir: projectTmp('mikiwame-other-'), screenshots: false, agent: { expectTimeout: 300 } } as unknown as RunOptions);
  assert.equal(r.scenarios[0].status, 'passed', JSON.stringify(r.scenarios[0].steps.map((s) => s.error)));
});

test('続けて並んだ検証文の途中でモデルが答えなくなっても、先に確かめ終わったものは成功のまま残し、理由の値は伏せる', async () => {
  let calls = 0;
  const decider: Decider = {
    name: 'stub', vision: false,
    async decide(req) {
      if (++calls > 1) throw new DeciderError('モデルが答えない（himitsu-kotoba）');
      return { answers: Object.fromEntries(Object.keys(req.questions).map((k, i) => [k, { type: 'noul' as const, noul: i === 0 ? 0.9 : 0.1 }])), ms: 1, model: 'stub' };
    },
  };
  // 画面が変わり続けるので、満たしていない2つ目だけを聞き直す
  const { page, agent } = await site.run('<h1>受付</h1><p id=n>0</p><script>setInterval(() => { n.textContent = +n.textContent + 1; }, 50)</script>', [], { decider, expectTimeout: 5000, hide: (t) => t.replaceAll('himitsu-kotoba', '{{env.X}}') });
  const texts = ['確認: 受付の画面である', '確認: 完了している'];
  const recs = await agent.runExpectations(texts.map((t, index) => ({ step: parseStep(t) as Extract<Step, { kind: 'expect' }>, index })));
  assert.deepEqual(recs.map((r) => [r.status, r.verdict, r.error]), [['passed', 0.9, undefined], ['failed', 0.1, 'モデルが答えない（{{env.X}}）']]);
  await page.close();
});
