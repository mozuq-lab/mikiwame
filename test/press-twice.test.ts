// 押したあとの通信がまだ終わっていないのに、同じボタンをもう一度押さない（二重の送信になる）
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';

let site: Site;
before(async () => {
  site = await openSite();
  site.pages['/slow'] = (req, res) => void setTimeout(() => res.end('ok'), Number(new URL(req.url!, 'http://x').searchParams.get('ms'))).unref();
});
after(async () => { await site.close(); });

/** 押すと、ms かかる通信のあとで次の画面になる。remake なら、ボタンも作り直す。sent は、押した回数 */
const wizard = (ms: number, remake = false) => `<h1 id=h>入力</h1><p id=msg></p><div id=box><button onclick="go()">次へ</button></div><button onclick="other.textContent='押した'">ヘルプ</button><p id=other></p><p id=sent>0</p>
<script>const go=()=>{sent.textContent=+sent.textContent+1;if(h.textContent!='入力'){h.textContent='完了';return}msg.textContent='処理中…';fetch('/slow?ms=${ms}').then(()=>{h.textContent='確認';msg.textContent='';${remake ? `box.innerHTML='<button onclick="go()">次へ</button>'` : ''}})}</script>`;
const state = `h.textContent + ' ' + sent.textContent`;

test('同じボタンをもう一度押す手順は、前に押したときの通信が終わるのを待ってから押す', async () => {
  for (const [i, html] of [wizard(4000), wizard(4000, true)].entries()) {
    const { page, recs } = await site.run(html, ['「次へ」をクリック', '「次へ」をクリック'], { path: `/w${i}` });
    assert.equal(recs[1].status, 'passed', recs[1].error);
    assert.equal(await page.evaluate(state), '完了 2');
    await page.close();
  }
});

test('待っても終わらなければ、押さずに止まる', async () => {
  const { page, recs } = await site.run(wizard(60_000), ['「次へ」をクリック', '次へのボタンをクリック'], { path: '/never' });
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(recs[1].status, 'failed');
  assert.match(String(recs[1].error), /前に押したときの通信が、まだ終わっていない/);
  assert.equal(await page.evaluate(state), '入力 1');
  await page.close();
});

test('ほかのボタンと、押したあとに始まった別の通信があるだけのボタンは、待たずに押す', async () => {
  const { page, recs } = await site.run(wizard(60_000), ['「次へ」をクリック', '「ヘルプ」をクリック'], { path: '/other' });
  assert.equal(recs[1].status, 'passed', recs[1].error);
  assert.equal(await page.textContent('#other'), '押した');
  assert.ok(recs[1].totalMs < 5000, String(recs[1].totalMs));
  await page.close();
  // 画面が、押したこととは関係なく、答えの返らない通信を続けている
  const poll = `<h1>個数</h1><button onclick="n.textContent=+n.textContent+1">増やす</button><p id=n>0</p><script>setTimeout(()=>fetch('/slow?ms=60000'),900)</script>`;
  const two = await site.run(poll, ['「増やす」をクリック', '1.2秒待つ', '「増やす」をクリック'], { path: '/poll' });
  assert.equal(await two.page.textContent('#n'), '2', two.recs[2].error);
  assert.ok(two.recs[2].totalMs < 5000, String(two.recs[2].totalMs));
  await two.page.close();
});

test('同じ名前でも、別の行のボタンは、前の通信が終わるのを待たずに押す', async () => {
  let asked = 0;
  const rows = `<h1>棚おろし</h1><ul>${['手袋', '軍足'].map((n) => `<li>${n} <button onclick="fetch('/slow?ms=60000',{method:'POST'});log.textContent+='${n} '">保存</button></li>`).join('')}</ul><p id=log></p>`;
  const { page, recs } = await site.run(rows, ['「手袋」の「保存」をクリック', '「軍足」の「保存」をクリック'], { path: '/rows', decider: picker((c) => Object.keys(c).filter((k) => c[k].includes('「保存」'))[asked++], 0.99) });
  assert.equal(recs[1].status, 'passed', recs[1].error);
  assert.equal(await page.textContent('#log'), '手袋 軍足 ');
  await page.close();
});

test('画面の上と下にある同じ送信のボタンは、同じものとみなして、送っている間はもう一度押さない。別のカードのものは押す', async () => {
  const send = (n: string) => `<button onclick="fetch('/slow?ms=60000',{method:'POST'});log.textContent+='${n} '">予約する</button>`;
  const [one, two] = ['1つ目の予約ボタンをクリック', '2つ目の予約ボタンをクリック'];
  await Promise.all(([
    // 押すと、同じ形の次の段に替わる
    [`<section class=step><p>お名前 林</p>${send('上').replace('log.text', "document.querySelectorAll('section').forEach((x)=>x.hidden=!x.hidden);log.text")}</section><section class=step hidden><p>内容の確かめ</p>${send('下')}</section>`, '上 ', '「予約する」をクリック', '予約ボタンを押す'],
    [`<div class=bar>合計 2名 ${send('上')}</div><p>お名前 林</p><footer>規約をご覧ください ${send('下')}</footer>`, '上 '],
    [`<div class=act><nav>${send('上')}</nav></div><p>お名前 林</p><div class=act><footer>${send('下')}</footer></div>`, '上 '],
    [`<div class="card on"><h3>和室</h3>${send('和室')}</div><div class=card><h3>洋室</h3>${send('洋室')}</div>`, '和室 洋室 '],
    [`<ul>${['和室', '洋室'].map((n) => `<li><a href="#${n}">${n}</a> 定員${n === '和室' ? 2 : 4}名 ${send(n)}</li>`).join('')}</ul>`, '和室 洋室 '],
    [`<table><tr class=odd><td>和室<td>${send('和室')}<tr class=even><td>洋室<td>${send('洋室')}</table>`, '和室 洋室 '],
  ] as [string, string, string?, string?][]).map(async ([html, log, first = one, next = two], i) => {
    let asked = 0;
    const { page, recs } = await site.run(`<h1>予約</h1>${html}<p id=log></p>`, [first, next], { path: `/pair${i}`, actionTimeout: 600, decider: picker((c) => Object.keys(c).filter((k) => c[k].includes('「予約する」'))[asked++], 0.99) });
    assert.equal(await page.textContent('#log'), log, `${i} ${recs.map((r) => r.error)}`);
    await page.close();
  }));
});

/** 押すと run をして、/slow に送るボタン。clicks は、押した回数 */
const order = (run: string, more = '') => `<h1>注文</h1><p id=s></p><form id=f onsubmit="event.preventDefault()"><button id=b>注文する</button></form><button onclick="s.title='x'">ヘルプ</button><b id=clicks>0</b>${more}
<script>const pause=(ms)=>new Promise((r)=>setTimeout(r,ms));const send=(ms)=>fetch('/slow?ms='+ms,{method:'POST'});f.onclick=async(e)=>{if(e.target.localName!=='button')return;clicks.textContent=+clicks.textContent+1;s.textContent='確認中';${run}}</script>`;

test('確かめてから遅れて送るボタンや、作り直されるボタンも、送っている間は、もう一度押さない', async () => {
  const twice = ['「注文する」をクリック', '「注文する」をクリック'];
  const done = `f.innerHTML='受け付けました'`;
  const remade = `f.innerHTML='<button>注文する</button>'`;
  for (const [i, [html, steps]] of ([
    [order(`await pause(700);await send(1500);${done}`), twice],
    // 先に別の答えをもらってから送る
    [order(`await fetch('/slow?ms=2500');await pause(100);await send(1500);${done}`), twice],
    [order(`const p=send(5000);${remade};await p;${done}`), twice], [order(`const p=send(5000);${remade};await p;${done}`), ['「注文する」をクリック', '注文ボタンを押す']],
    // 押したボタンを隠して、同じ名前の別のボタンを出す
    [order(`const p=send(5000);b.style.display='none';f.insertAdjacentHTML('beforeend','<button>注文する</button>');await p;${done}`), ['「注文する」をクリック', '注文ボタンを押す']],
    // 間に、別のボタンを押す
    [order(`await send(7000);${done}`), ['「注文する」をクリック', '「ヘルプ」をクリック', '「注文する」をクリック']],
    // 押したボタンに、カーソルが残っている
    [order(`await send(5000);${done}`), ['「注文する」をクリック', 'Enterキーを押す']],
  ] as [string, string[]][]).entries()) {
    const { page, recs } = await site.run(html, steps, { path: `/o${i}`, actionTimeout: 600, decider: picker('注文する', 0.99) });
    assert.equal(await page.textContent('#clicks'), '1', `${steps.join(' → ')}（${i}） ${recs.at(-1)!.error}`);
    await page.close();
  }
});

test('遅れて送ったものの答えが返れば、もう一度押せる', async () => {
  const { page, recs } = await site.run(order(`o.textContent+='押';await pause(700);await send(2500);o.textContent+='答'`, '<p id=o></p>'), ['「注文する」をクリック', '「注文する」をクリック', '「押答押」と表示されている'], { path: '/late', actionTimeout: 600 });
  assert.deepEqual(recs.map((r) => r.status), ['passed', 'passed', 'passed'], recs.map((r) => r.error).join(' / '));
  await page.close();
});

test('終わったことを画面で確かめる手順をはさめば、終わらない通信（配信など）が残っていても、待ったあとで、もう一度押す', async () => {
  await Promise.all(([['「受信を始めました」と表示されるまで待つ', true], ['「受信中」と表示されている', false]] as const).map(async ([between, go], i) => {
    const html = `<h1>記録</h1><p id=msg></p><p id=mid></p><button onclick="n.textContent=+n.textContent+1;msg.textContent='受信を始めました';mid.textContent='受信中';fetch('/slow?ms=60000',{method:'POST'})">始める</button><p id=n>0</p>`;
    const { page, recs } = await site.run(html, ['「始める」をクリック', between, '「始める」をクリック'], { path: `/stream${i}` });
    assert.equal(recs[1].status, 'passed', recs[1].error);
    assert.equal(recs[2].status, go ? 'passed' : 'failed', recs[2].error);
    assert.equal(await page.textContent('#n'), go ? '2' : '1');
    await page.close();
  }));
});
