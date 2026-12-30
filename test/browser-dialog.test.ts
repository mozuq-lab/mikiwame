// ブラウザのダイアログ（confirm・prompt・alert）：既定で OK を押して記録し、手順で次の答えを決め、出たことを確かめる

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';
import { scenarioCode } from '../src/export.ts';
import { openSite, picker } from './helpers/agent-page.ts';
import type { ScenarioResult } from '../src/runner.ts';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

const PAGE = `<!doctype html><html lang="ja"><head><title>ダイアログ</title></head><body><main>
<button onclick="out.textContent = confirm('本当に削除しますか？') ? '削除しました' : '取り消しました'">削除</button>
<button onclick="const v = prompt('新しい名前', '太郎'); out.textContent = v === null ? '変更なし' : '名前: ' + v">名前を変える</button>
<button onclick="alert('保存しました'); out.textContent = '知らせたあと'">知らせる</button>
<button>何もしない</button>
<button onclick="out.textContent = confirm('本当に削除しますか？') ? '片づけて削除しました' : '片づけを取り消しました'">片づける</button>
<p id="out">まだ</p></main></body></html>`;

async function page(): Promise<Page> {
  const p = await browser.newPage();
  await p.setContent(PAGE);
  return p;
}

const agentOn = (p: Page) => new Agent(p, { decider: new LexicalDecider(), minProbability: 0, expectTimeout: 300, actionTimeout: 800 });
const run = (agent: Agent, text: string, i = 0) => agent.run(parseStep(text), text, i);

test('ダイアログの手順を読む', () => {
  assert.deepEqual(parseStep('次の確認ダイアログでキャンセルを押す'), { kind: 'dialog', text: '次の確認ダイアログでキャンセルを押す', accept: false });
  assert.deepEqual(parseStep('次のダイアログでOKを押す'), { kind: 'dialog', text: '次のダイアログでOKを押す', accept: true });
  assert.deepEqual(parseStep('次の入力ダイアログに「花子」と入力する'), { kind: 'dialog', text: '次の入力ダイアログに「花子」と入力する', accept: true, value: '花子' });
  assert.deepEqual(parseStep('dismiss the next dialog'), { kind: 'dialog', text: 'dismiss the next dialog', accept: false });
  assert.deepEqual(parseStep('answer the next prompt with "Hanako"'), { kind: 'dialog', text: 'answer the next prompt with "Hanako"', accept: true, value: 'Hanako' });
  assert.deepEqual(parseStep('「本当に削除しますか？」というダイアログが出る'), { kind: 'expectDialog', text: '「本当に削除しますか？」というダイアログが出る', value: '本当に削除しますか？' });
  assert.deepEqual(parseStep('「保存しました」と知らせが出た'), { kind: 'expectDialog', text: '「保存しました」と知らせが出た', value: '保存しました' });
});

test('ブラウザのダイアログは、既定で OK を押して進み、出たことを手順の記録に残す', async () => {
  const p = await page();
  const agent = agentOn(p);
  const r = await run(agent, '「削除」をクリック');
  assert.equal(r.status, 'passed', r.error);
  assert.deepEqual(r.browserDialogs, [{ type: 'confirm', message: '本当に削除しますか？', answer: 'OK' }]);
  assert.equal(await p.textContent('#out'), '削除しました');
  const a = await run(agent, '「知らせる」をクリック', 1);
  assert.deepEqual(a.browserDialogs, [{ type: 'alert', message: '保存しました', answer: 'OK' }]);
  assert.equal(await p.textContent('#out'), '知らせたあと');
  await p.close();
});

test('ダイアログへの答えを、操作のあとに書いたら、もう答えたことを伝えて止める（画面の別のボタンを押して通さない）', async () => {
  const p = await page();
  await p.evaluate(() => document.querySelector('main')!.insertAdjacentHTML('beforeend', '<button onclick="document.title = 1">キャンセル</button>'));
  const agent = agentOn(p);
  await run(agent, '「削除」をクリック');
  for (const text of ['確認ダイアログでキャンセルを押す', '確認ダイアログの「キャンセル」をクリック', 'ブラウザの確認ダイアログでOKを押す', '「本当に削除しますか？」のダイアログでキャンセルを押す', '「本当に削除しますか？」という確認ダイアログでキャンセルを押す',
    '確認ダイアログをキャンセルする', 'ダイアログを閉じる', '表示されたダイアログでキャンセルを押す', '確認ダイアログが出たらキャンセルを押す', 'もし確認が出たらキャンセルする', '確認でキャンセルを押す', '確認メッセージで「いいえ」を押す', 'ポップアップでキャンセルを押す', 'ダイアログの中の「キャンセル」をクリック', '「本当に削除しますか？」でキャンセルを押す']) {
    const late = await run(agent, text, 1);
    assert.equal(late.status, 'failed', text);
    assert.match(late.error!, /「本当に削除しますか？」には、もうOKと答えた.*操作の前の行に「次の確認ダイアログでキャンセルを押す」/, text);
    await run(agent, '「削除」をクリック', 2);
  }
  assert.equal(await p.title(), 'ダイアログ');
  // 画面の中のダイアログのボタンは、これまでどおり押す
  await p.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-modal="true" aria-label="確認" style="position:fixed;inset:0;background:#fff"><button onclick="this.parentElement.remove(); document.title = 2">キャンセル</button></div>'));
  assert.equal((await run(agent, '確認ダイアログの「キャンセル」をクリック', 3)).status, 'passed');
  assert.equal(await p.title(), '2');
  await p.close();
});

test('ブラウザの確認に答えたあとの、画面の中のダイアログは、作りや出る早さが違っても操作できる', async () => {
  const site = await openSite();
  try {
    const box = (attrs: string, button = '閉じる') => `<div id=m ${attrs} style="display:none;position:fixed;inset:0;background:#0008"><div style="background:#fff;margin:100px"><h2>完了</h2><button onclick="m.style.display='none';out.textContent='閉じた'">${button}</button></div></div><p id=out></p>`;
    const ask = (then: string) => `<h1>注文</h1><a href="#c">キャンセル</a><button onclick="if(confirm('注文を確定しますか？')){${then}}">確定</button>`;
    const show = "m.style.display='block'";
    site.pages['/slow'] = (_q, res) => void setTimeout(() => res.end('ok'), 2500);
    site.pages['/framed'] = `<p>完了</p><button onclick="parent.m.style.display='none';parent.out.textContent='閉じた'">OK</button>`;
    site.pages['/nest'] = '<iframe src="/deep" width=300 height=100></iframe>';
    site.pages['/deep'] = `<p>完了</p><button onclick="top.m.style.display='none';top.out.textContent='閉じた'">OK</button>`;
    site.pages['/inner'] = `${ask(show)}${box('role=dialog aria-modal=true aria-label=完了', 'OK').replace("out.textContent='閉じた'", "parent.out.textContent='閉じた'")}`;
    for (const [html, last] of [
      [ask(show) + box('class=modal', 'OK'), 'ダイアログの「OK」をクリック'],
      [ask(show) + box('id=m2'), 'ダイアログの「閉じる」をクリック'],
      [ask(show) + box('class="ReactModal__Overlay"', 'キャンセル'), 'ダイアログの「キャンセル」をクリック'],
      // 役割も、名前の手がかりもない箱
      [ask(show) + box('class="fixed inset-0 z-50"', 'OK'), 'ダイアログの「OK」をクリック'],
      [ask(show) + box('class="MuiBackdrop-root"', 'OK'), '確認ダイアログの「OK」をクリック'],
      // 中のボタンが、href のない a や div で作ってあるもの。位置の付け方が違うもの
      ...['a class=btn', 'div class=btn', 'span'].map((tag): [string, string] => [ask(show) + `<div id=m class=modal style="display:none;position:fixed;inset:0;background:#fff"><p>完了</p><${tag} onclick="m.style.display='none';out.textContent='閉じた'">OK</${tag.split(' ')[0]}></div><p id=out></p>`, 'ダイアログの「OK」をクリック']),
      ...['class=modal style="display:none;position:sticky;top:0;background:#fff"', 'class=dialog style="display:none;border:1px solid"', 'style="display:none;position:absolute;top:100px;left:100px;background:#fff"'].map((attrs): [string, string] => [ask(show) + `<div id=m ${attrs}><div class="popup-body"><p>完了</p><button onclick="m.style.display='none';out.textContent='閉じた'">OK</button></div></div><p id=out></p>`, 'ダイアログの「OK」をクリック']),
      // 画面全体を固定の箱で包んだ画面の上に出る箱
      [`<div style="position:fixed;inset:0;overflow:auto">${ask(show)}</div>${box('', 'OK')}`, '確認ダイアログでOKを押す'],
      // 真ん中に浮かべた、覆いのない箱
      [ask(show) + `<div id=m style="display:none;position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);width:240px;background:#fff"><p>完了</p><button onclick="m.style.display='none';out.textContent='閉じた'">OK</button></div><p id=out></p>`, '確認ダイアログでOKを押す'],
      [ask(`setTimeout(()=>${show},700)`) + box('role=dialog', 'OK'), '確認ダイアログでOKを押す'],
      [ask(`fetch('/slow').then(()=>${show})`) + box('role=dialog', 'OK'), '確認ダイアログでOKを押す'],
      ['<iframe src="/inner" title="本体" width=600 height=400></iframe><p id=out></p>', 'ダイアログの「OK」をクリック'],
      // 答えのボタンが、箱の中の枠にあるもの。長い名前、絵の alt、後ろの画面を消して出すもの
      [ask(show) + '<div id=m class="fancybox-overlay" style="display:none;position:fixed;inset:0;background:#0006"><iframe src="/framed" width=400 height=200></iframe></div><p id=out></p>', 'ダイアログの「OK」をクリック'],
      [ask(show) + '<div id=m class="fancybox-overlay" style="display:none;position:fixed;inset:0;background:#0006"><iframe src="/nest" width=400 height=200></iframe></div><p id=out></p>', 'ダイアログの「OK」をクリック'],
      [ask(show) + box('class=modal', 'はい、続けてほかの日時の予約の手続きに進みます'), '確認ダイアログで「はい、続けてほかの日時の予約の手続きに進みます」を押す'],
      [ask(show) + box('class=popup', '<img alt="OK" width=60 height=24 src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">'), 'ダイアログの「OK」をクリック'],
      [`<div id=app>${ask(`app.style.display='none';${show}`)}</div>${box('class=fullscreen', 'OK')}`, 'ダイアログの「OK」をクリック'],
      // 答えの名前に、飾りの記号や続きが付いたもの、英語のもの
      [ask(show) + box('class=modal', '✓ OK'), 'ダイアログのOKを押す'],
      [ask(show) + box('class=modal', 'はい、続ける'), '確認ダイアログではいを押す'],
      [ask(show) + box('class=modal', 'No'), '確認ダイアログでいいえを押す'],
      [ask(show) + box('class=modal', '承認する'), '確認ダイアログで承認を押す'],
      // 画面の外から滑り込むもの、URL だけが変わるもの、Shadow DOM の中のもの
      [`<style>.sheet{position:fixed;left:0;right:0;bottom:0;height:200px;background:#fff;transform:translateY(100%)}.open .sheet{transform:none}</style>${ask("document.body.className='open'")}<div id=m class=sheet>完了 <button onclick="m.style.display='none';out.textContent='閉じた'">OK</button></div><p id=out></p>`, 'ダイアログの「OK」をクリック'],
      [ask(`history.pushState(0,'','/orders/1');${show}`) + box('class=modal', 'OK'), 'ダイアログの「OK」をクリック'],
      [`${ask('x.show()')}<x-box id=x></x-box><p id=out></p><script>customElements.define('x-box',class extends HTMLElement{constructor(){super();this.attachShadow({mode:'open'})}show(){this.shadowRoot.innerHTML='<div style="position:fixed;inset:80px;background:#fff">完了 <button>OK</button></div>';this.shadowRoot.querySelector('button').onclick=()=>{this.shadowRoot.innerHTML='';out.textContent='閉じた'}}})</script>`, 'ダイアログの「OK」をクリック'],
    ]) {
      const word = last.match(/「(.+)」/)?.[1] ?? html.match(/✓ OK|はい、続ける|(?<=>)No(?=<)|承認する/)?.[0] ?? 'OK';
      const { page: p, recs } = await site.run(html, ['「確定」をクリック', last], { decider: picker((c) => Object.keys(c).find((k) => c[k].startsWith(`ボタン「${word}」`)) ?? Object.keys(c).find((k) => c[k].split(' ／ ')[0].includes(`「${word}」`)) ?? Object.keys(c).find((k) => c[k].includes('確定'))) });
      assert.equal(recs.at(-1)?.error, undefined, html);
      assert.equal(await p.textContent('#out'), '閉じた', html);
      await p.close();
    }
  } finally {
    await site.close();
  }
});

test('class の名前に modal や popup が入っているだけの、ダイアログではないものを、出ているダイアログとみなさない', async () => {
  const site = await openSite();
  try {
    const html = (extra: string) => `${extra}<button onclick="out.textContent=confirm('注文を確定しますか？')?'注文した':'やめた'">確定</button><button onclick="out.textContent+='／別のキャンセル'">キャンセル</button><p id=out></p>`;
    for (const extra of ['<button class="js-modal-open">設定</button>', '<a class="popup-link" href="#x">ヘルプ</a>', '<div style="position:relative"><img alt=""><div class="card-overlay" style="position:absolute;inset:0">おすすめ</div></div>', '<div class="dialog-page"><button>戻る</button></div>', '<div class="table-overlay-scroll"><table><tr><th>No.</th><th>キャンセル料</th></tr></table></div>', '<header style="position:fixed;top:0;left:0;right:0"><button>メニュー</button></header><div style="height:60px"></div>']) {
      const { page: p, recs } = await site.run(html(extra), ['「確定」をクリック', '確認ダイアログでキャンセルを押す'], { decider: picker('「キャンセル」'), actionTimeout: 1000 });
      assert.match(recs[1].error ?? '', /もうOKと答えた/, extra);
      assert.equal(await p.textContent('#out'), '注文した', extra);
      await p.close();
    }
    // 確認のあとに出た箱でも、答えのボタンがなければ、ダイアログではない（「キャンセル料」、「No」で始まる「Notes」）
    const note = '<div id=n class=popup style="display:none;position:fixed;right:0;bottom:0">キャンセル料 1,000円 <button>Notes</button></div>';
    const { page: q, recs: noted } = await site.run(html(note).replace("?'注文した'", "?(n.style.display='block','注文した')"), ['「確定」をクリック', '確認ダイアログでキャンセルを押す'], { decider: picker('「キャンセル」'), actionTimeout: 1000 });
    assert.match(noted[1].error ?? '', /もうOKと答えた/);
    assert.equal(await q.textContent('#out'), '注文した');
    await q.close();
    // 画面そのものの作り。body の class、全体を包む箱、固定の左の欄と本文
    const header = '<header style="position:fixed;top:0;left:0;right:0"><button>メニュー</button></header><div style="height:60px"></div>';
    for (const [name, page] of [
      ['body class=no-modal', `<!doctype html><html lang=ja><meta charset=utf-8><body class="no-modal">${html(header)}</body></html>`],
      ['body class=popup-enabled', `<!doctype html><html lang=ja><meta charset=utf-8><body class="popup-enabled">${html(header)}</body></html>`],
      ['全体を固定の箱で包む', `<div id=app style="position:fixed;inset:0;overflow:auto">${html('')}</div>`],
      ['全体を class の付いた箱で包む', `<div class="modal-root" style="position:absolute;inset:0">${html('')}</div>`],
      ['「キャンセル」のある、固定の見出し', `<header style="position:fixed;top:0;left:0;right:0;background:#fff"><button onclick="out.textContent+='／入力をやめた'">キャンセル</button></header><h1>注文の入力</h1><p>品物を選ぶ</p><div style="height:40px"></div><button onclick="out.textContent=confirm('注文を確定しますか？')?'注文した':'やめた'">確定</button><p id=out></p>`],
      ['class が js-modal-form の入力欄', `<form class="js-modal-form" onsubmit="return false">${html('').replaceAll('<button', '<button type=button')}</form>`],
      ['class が popup-content の本文', `<div class="popup-header">注文</div><div class="popup-content">${html('')}</div>`],
      ['固定の左の欄と本文', `<nav style="position:fixed;left:0;top:0;bottom:0;width:200px"><button>一覧</button></nav><main style="position:fixed;left:200px;top:0;right:0;bottom:0;overflow:auto">${html('')}</main>`],
      ['固定の見出しの下の、固定の本文', `<header style="position:fixed;top:0;left:0;right:0;height:60px;z-index:2;background:#fff"><button>一覧</button></header><div style="position:fixed;inset:0;overflow:auto;padding-top:80px">${html('')}</div>`],
    ]) {
      const { page: p, recs } = await site.run(page, ['「確定」をクリック', '確認ダイアログでキャンセルを押す'], { decider: picker('「キャンセル」'), actionTimeout: 1000 });
      assert.match(recs[1].error ?? '', /もうOKと答えた/, name);
      assert.equal(await p.textContent('#out'), '注文した', name);
      await p.close();
    }
  } finally {
    await site.close();
  }
});

test('確認に答えたあとに現れても、ダイアログと決められない箱では、画面のボタンを押さずに止まる', async () => {
  const site = await openSite();
  const other = createServer((_q, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end('<p>広告</p><button>閉じる</button>'); }).listen(0, '127.0.0.1');
  try {
    await once(other, 'listening');
    const ad = `http://localhost:${(other.address() as AddressInfo).port}/`;
    const press = (name: string) => `<button onclick="out.textContent='押した'">${name}</button>`;
    const ask = (then: string) => `<h1>注文</h1><button onclick="if(confirm('確定しますか？')){${then}}">確定</button>`;
    const out = '<p id=out>なし</p>';
    const bar = (attrs: string, inside: string) => `<div id=b ${attrs}>${inside}</div>`;
    const show = "b.style.display='block'";
    const CANCEL = '確認ダイアログでキャンセルを押す';
    site.pages['/side'] = `<button onclick="parent.out.textContent='押した'">キャンセル</button>`;
    site.pages['/movie'] = '<p>動画</p>';
    for (const [name, html, steps, options] of [
      ['入力すると出る「保存」の帯', `<label>氏名 <input oninput="${show}"></label>${ask('')}${bar('style="display:none;position:fixed;bottom:0;left:0;right:0"', `変更があります <button>保存</button>${press('キャンセル')}`)}${out}`, ['「氏名」に「山田」と入力', '「確定」をクリック', CANCEL]],
      ['確認のあとに出る下の帯', `${ask(show)}${bar('style="display:none;position:fixed;bottom:0;left:0;right:0"', `1件を選択中 ${press('キャンセル')}`)}${out}`, ['「確定」をクリック', CANCEL]],
      ['固定の帯の class が変わる', `${bar('class=bar style="position:fixed;top:0;left:0;right:0"', press('キャンセル'))}<div style="height:60px"></div>${ask("b.className='bar scrolled'")}${out}`, ['「確定」をクリック', CANCEL]],
      ['画面を包む固定の箱の class が変わる', `<div id=b class=app style="position:fixed;inset:0;overflow:auto">${ask("b.className='app is-busy'")}${press('キャンセル')}${out}</div>`, ['「確定」をクリック', CANCEL]],
      ['URL を変えずに、固定の箱の別の画面に替わる', `<div id=app>${ask("app.innerHTML=next.innerHTML")}</div><template id=next><div style="position:fixed;inset:0;background:#fff"><h1>お支払い</h1>${press('キャンセル')}${out}</div></template>`, ['「確定」をクリック', CANCEL]],
      ['行（absolute）が増える', `${ask("l.insertAdjacentHTML('beforeend',row.innerHTML)")}<div id=l style="position:relative;height:200px"><div style="position:absolute;top:0">予約A ${press('キャンセル')}</div></div><template id=row><div style="position:absolute;top:40px">予約B ${press('キャンセル')}</div></template>${out}`, ['「確定」をクリック', CANCEL]],
      ['完了のトーストの「一覧に戻る」', `${ask(show)}${press('キャンセル')}${bar('class=toast style="display:none;position:fixed;top:0;right:0"', '登録しました <a href="#">一覧に戻る</a>')}${out}`, ['「確定」をクリック', CANCEL]],
      ['真ん中に出たお知らせに、答えのボタンがない', `${ask(show)}${press('キャンセル')}${bar('style="display:none;position:fixed;inset:200px;background:#fff"', '登録しました <a href="#">一覧に戻る</a> <button>キャンセル待ちに登録</button>')}${out}`, ['「確定」をクリック', CANCEL]],
      ['画面を下へ動かすと出る「トップへ戻る」', `<div style="height:1600px">長い本文</div>${ask('')}${press('キャンセル')}${bar('style="display:none;position:fixed;right:9px;bottom:9px"', '<a href="#">トップへ戻る</a>')}${out}<script>addEventListener('scroll',()=>${show})</script>`, ['「確定」をクリック', CANCEL]],
      ['許可していないサイトの広告の枠の「閉じる」', `${ask(`b.innerHTML='<iframe src=${ad} width=300 height=100></iframe>';${show}`)}${press('閉じる')}${bar('class=modal style="display:none;position:fixed;inset:200px 0 0 0"', '')}${out}`, ['「確定」をクリック', '確認ダイアログを閉じる'], { allowOrigins: [site.base] }],
      ['答えのボタンは、現れた箱とは別の枠の中', `<iframe src="/side" width=300 height=60></iframe>${ask(show)}${bar('class=modal style="display:none;position:fixed;inset:200px 0 0 0;background:#fff"', '<iframe src="/movie" width=300 height=100></iframe>')}${out}`, ['「確定」をクリック', CANCEL]],
      ['見出しが替わり、上の欄のボタンは残る', `<button>一覧</button><button>設定</button><button>検索</button><div id=app>${ask('app.innerHTML=next.innerHTML')}</div><template id=next><div style="position:fixed;inset:60px 0 0 0;background:#fff"><h1>お支払い</h1>${press('キャンセル')}${out}</div></template>`, ['「確定」をクリック', CANCEL]],
      // 前の手順で開いて、開いたままの箱。ブラウザの確認と、箱のどちらを指すかは決められない
      ['開いたままの箱', `<button onclick="${show}">編集</button>${bar('class=modal style="display:none;position:fixed;inset:60px;background:#fff"', `<button onclick="confirm('確定しますか？')">確定</button>${press('キャンセル')}`)}${out}`, ['「編集」をクリック', '「確定」をクリック', CANCEL]],
      // 頼まれた「OK」と、現れた箱の「確定」は、同じ答えとは限らない
      ['真ん中の箱に、別の名前のボタン', `${ask(show)}${bar('class=modal style="display:none;position:fixed;inset:100px;background:#fff"', `お支払いに進みます ${press('確定')}`)}${out}`, ['「確定」をクリック', '確認ダイアログでOKを押す']],
    ] as [string, string, string[], object?][]) {
      const want = steps.at(-1)!.includes('OK') ? '確定' : steps.at(-1)!.includes('閉じる') ? '閉じる' : 'キャンセル';
      const { page: p, recs } = await site.run(html, steps, { decider: picker(`「${want}」`), actionTimeout: 1000, ...options });
      assert.match(recs.at(-1)?.error ?? '', /もうOKと答えた/, name);
      assert.equal(await p.textContent('#out'), 'なし', name);
      await p.close();
    }
  } finally {
    other.close();
    await site.close();
  }
});

test('確認に答えたあとで別の画面に移ったら、移った先の作りを、出ているダイアログとみなさない', async () => {
  const site = await openSite();
  try {
    const next = `<div class="popup-content" style="position:fixed;inset:0;overflow:auto"><button onclick="out.textContent='別のキャンセル'">キャンセル</button><p id=out>結果</p></div>`;
    site.pages['/next'] = `<!doctype html><html lang=ja><meta charset=utf-8><body>${next}</body></html>`;
    site.pages['/spa'] = `<!doctype html><html lang=ja><meta charset=utf-8><body><button onclick="if(confirm('確定しますか？')){history.pushState(0,'','/moved');document.body.innerHTML=next.innerHTML}">確定</button><template id=next>${next}</template></body></html>`;
    site.pages['/role'] = `<!doctype html><html lang=ja><meta charset=utf-8><body><div role=dialog aria-label=完了><button onclick="out.textContent='閉じた'">キャンセル</button></div><p id=out>結果</p></body></html>`;
    const go = (to: string) => `<button onclick="if(confirm('確定しますか？'))location.href='${to}'">確定</button>`;
    // 移った先の画面で、はじめから見えている箱の中のボタンが、確認を出したもの
    site.pages['/form'] = `<!doctype html><html lang=ja><meta charset=utf-8><body><div class="popup-content"><button onclick="confirm('確定しますか？')">確定</button><button onclick="out.textContent='別のキャンセル'">キャンセル</button><p id=out>結果</p></div></body></html>`;
    for (const [html, steps, want] of [[go('/next'), [], '結果'], ['<a href="/form">開始</a>', ['「開始」をクリック'], '結果'], ['<a href="/spa">開始</a>', ['「開始」をクリック'], '結果'], [go('/role'), [], '閉じた']] as [string, string[], string][]) {
      const { page: p, recs } = await site.run(html, [...steps, '「確定」をクリック', '確認ダイアログでキャンセルを押す'], { decider: picker('「キャンセル」'), actionTimeout: 1000 });
      assert.equal(await p.textContent('#out'), want, html);
      if (want === '結果') assert.match(recs.at(-1)?.error ?? '', /もうOKと答えた.*ボタンの名前だけを書く/, html);
      await p.close();
    }
  } finally {
    await site.close();
  }
});

test('「次の確認ダイアログでキャンセルを押す」と書くと、次に出たダイアログだけキャンセルする', async () => {
  const p = await page();
  const agent = agentOn(p);
  assert.equal((await run(agent, '次の確認ダイアログでキャンセルを押す')).status, 'passed');
  const r = await run(agent, '「削除」をクリック', 1);
  assert.deepEqual(r.browserDialogs, [{ type: 'confirm', message: '本当に削除しますか？', answer: 'キャンセル' }]);
  assert.equal(await p.textContent('#out'), '取り消しました');
  await run(agent, '「削除」をクリック', 2);
  assert.equal(await p.textContent('#out'), '削除しました', '次の1回だけ');
  await p.close();
});

test('入力ダイアログには、書いた値を入れて OK を押す。何も決めなければ、出ている値のまま OK を押す', async () => {
  const p = await page();
  const agent = agentOn(p);
  await run(agent, '次の入力ダイアログに「花子」と入力する');
  const r = await run(agent, '「名前を変える」をクリック', 1);
  assert.deepEqual(r.browserDialogs, [{ type: 'prompt', message: '新しい名前', answer: 'OK（花子）' }]);
  assert.equal(await p.textContent('#out'), '名前: 花子');
  await run(agent, '「名前を変える」をクリック', 2);
  assert.equal(await p.textContent('#out'), '名前: 太郎');
  await p.close();
});

test('決めた答えを使うダイアログが、次の操作で出なかったときは、注意を付ける', async () => {
  const p = await page();
  const agent = agentOn(p);
  await run(agent, '次の確認ダイアログでキャンセルを押す');
  const r = await run(agent, '「何もしない」をクリック', 1);
  assert.equal(r.status, 'passed');
  assert.ok(r.warnings?.some((w) => /ダイアログが出なかった（決めた答え: キャンセル）/.test(w)), JSON.stringify(r.warnings));
  await run(agent, '「削除」をクリック', 2);
  assert.equal(await p.textContent('#out'), '削除しました', '使われなかった答えは、次の操作のあとで捨てる');
  await p.close();
});

test('「…」というダイアログが出る、は直前の操作で出たダイアログを確かめる', async () => {
  const p = await page();
  const agent = agentOn(p);
  await run(agent, '「削除」をクリック');
  assert.equal((await run(agent, '「本当に削除しますか？」というダイアログが出る', 1)).status, 'passed');
  const ng = await run(agent, '「保存しました」というダイアログが出る', 2);
  assert.equal(ng.status, 'failed');
  assert.match(ng.error ?? '', /「保存しました」というダイアログは出ていない（直前の操作で出たダイアログ: 「本当に削除しますか？」）/);
  await run(agent, '「何もしない」をクリック', 3);
  const none = await run(agent, '「本当に削除しますか？」というダイアログが出る', 4);
  assert.match(none.error ?? '', /直前の操作で出たダイアログ: なし/);
  await p.close();
});

test('書き出したテストは、mikiwame と同じように、ダイアログに答える', async () => {
  const p = await page();
  const agent = agentOn(p);
  const steps = [await run(agent, '次の確認ダイアログでキャンセルを押す'), await run(agent, '「削除」をクリック', 1), await run(agent, '「本当に削除しますか？」というダイアログが出る', 2), await run(agent, '「知らせる」をクリック', 3)];
  await p.close();
  const sc: ScenarioResult = { name: 'ダイアログ', file: 'x.yaml', url: '/', tags: [], status: 'passed', steps, skipped: [], durationMs: 0 };
  const code = scenarioCode(sc);
  assert.match(code, /const dialogs = answerDialogs\(page\);/);
  assert.match(code, /dialogs\.plan\(\{ accept: false \}\);/);
  assert.match(code, /await expect\.poll\(\(\) => norm\(dialogs\.seen\.join\('\\n'\)\)\)\.toContain\(norm\('本当に削除しますか？'\)\);/);
});

test('MCP の結果の行に、出たダイアログと押した答えを出す', async () => {
  const { BrowserSession } = await import('../src/session.ts');
  const { createServer } = await import('node:http');
  const server = createServer((_, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(PAGE);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const s = new BrowserSession({ baseUrl: `http://127.0.0.1:${port}`, decider: new LexicalDecider(), agent: { minProbability: 0 } });
  try {
    await s.open('/');
    const r = await s.act(['次の確認ダイアログでキャンセルを押す', '「削除」をクリック']);
    assert.match(r.text, /^✓ 2\. 「削除」をクリック → [^\n]*（ダイアログ「本当に削除しますか？」→ キャンセル）$/m, r.text);
  } finally {
    await s.close();
    server.close();
  }
});

test('消す操作の確かめは、手順の文に消す指示がなければキャンセルして注意を付ける。答えを決めてあれば、それに従う', async () => {
  const p = await page();
  const agent = agentOn(p);
  const r = await run(agent, '「片づける」をクリック');
  assert.equal(r.status, 'passed', r.error);
  assert.deepEqual(r.browserDialogs, [{ type: 'confirm', message: '本当に削除しますか？', answer: 'キャンセル' }]);
  assert.equal(await p.textContent('#out'), '片づけを取り消しました');
  assert.ok(r.warnings?.some((w) => /消す操作に見えますが、手順の文に消す指示がないのでキャンセルしました/.test(w)), JSON.stringify(r.warnings));
  await run(agent, '次の確認ダイアログでOKを押す', 1);
  const ok = await run(agent, '「片づける」をクリック', 2);
  assert.equal(await p.textContent('#out'), '片づけて削除しました');
  assert.equal(ok.warnings, undefined);
  await p.close();
});

test('mikiwame が消す確かめをキャンセルした手順は、書き出したテストでもキャンセルする', async () => {
  const p = await page();
  const agent = agentOn(p);
  const steps = [await run(agent, '「片づける」をクリック')];
  await p.close();
  assert.equal(steps[0].browserDialogs?.[0].answer, 'キャンセル');
  const sc: ScenarioResult = { name: '片づけ', file: 'x.yaml', url: '/', tags: [], status: 'passed', steps, skipped: [], durationMs: 0 };
  const code = scenarioCode(sc);
  // 押す前に、消すことを頼んでいない操作だと伝える（消す確かめをキャンセルするのは、添えた関数。動きは export-same.test.ts で見る）
  assert.match(code, /dialogs\.begin\(\);\n\s*await page\.[^\n]*片づける/, code);
});

test('ダイアログへの答えと、ダイアログの文に入った環境変数の値は、実行結果に残さない', async () => {
  const { createServer } = await import('node:http');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { runScenarios } = await import('../src/runner.ts');
  const { parseScenarioDocs } = await import('../src/scenario.ts');
  const page = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>暗証</title></head><body><h1>暗証</h1>
<button onclick="const v = prompt('暗証番号を入れてください'); alert('入力した番号は ' + v + ' です'); out.textContent = '確かめました'">確かめる</button><p id="out"></p></body></html>`;
  const server = createServer((_, res) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const dir = mkdtempSync(join(tmpdir(), 'mikiwame-dialog-redact-'));
  process.env.MIKIWAME_T_PIN = '7429-1185';
  try {
    const yaml = 'name: 暗証を入れる\nurl: /\nsteps:\n  - 次のダイアログで「{{env.MIKIWAME_T_PIN}}」と答える\n  - 「確かめる」をクリック\n  - 「確かめました」と表示されている\n';
    const run = await runScenarios(parseScenarioDocs(yaml, 'inline.yaml'), {
      baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`, decider: new LexicalDecider(), workers: 1, headed: false,
      cookies: {}, reportDir: dir, screenshots: false, trace: false, agent: { minProbability: 0 },
    });
    assert.equal(run.scenarios[0].status, 'passed', run.scenarios[0].error);
    const json = JSON.stringify(run);
    assert.ok(json.includes('browserDialogs'), 'ダイアログを記録している');
    assert.ok(!json.includes('7429-1185'), json.match(/.{60}7429-1185.{20}/)?.[0]);
  } finally {
    delete process.env.MIKIWAME_T_PIN;
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
