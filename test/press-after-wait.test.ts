// 前に押したときの通信を待つ間に、一覧が描き直されても、選んだものと違う行を押さない。
//
// 行の部品を使い回す画面（key のない一覧）では、同じ要素が、待つ間に次の行のものになる。
// 待ったあとに、選んだ要素がいまも同じものかを確かめ、変わっていれば選び直す。

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { parseStep } from '../src/steps.ts';

let site: Site;
const got: string[] = [];
before(async () => {
  site = await openSite();
  site.pages['/do'] = (req, res) => { got.push(decodeURIComponent(req.url!.split('?')[1])); setTimeout(() => res.end('{}'), 5000).unref(); };
});
after(async () => { await site.close(); });

/** 申請の一覧。登録している間は busy のとおりに変わり、済んだ行はなくなる。reuse なら、行の要素を前から使い回す */
const list = (busy: 'hide' | 'swap', reuse = true) => `<h1>登録待ち</h1><div id=l></div><script>
let rows=['出張費の申請','備品の申請','休暇の申請','研修の申請'];const doing=new Set();
const draw=()=>{${reuse ? '' : 'l.replaceChildren();'}while(l.children.length>rows.length)l.lastChild.remove();while(l.children.length<rows.length){const d=document.createElement('div');d.innerHTML='<b></b> <span></span>';l.append(d)}
rows.forEach((r,i)=>{const d=l.children[i],s=d.lastChild;d.firstChild.textContent=r;const b=s.querySelector('button')??Object.assign(document.createElement('button'),{textContent:'登録する'});
b.onclick=()=>go(r);${busy === 'hide' ? "b.style.display=doing.has(r)?'none':'';if(!b.parentNode)s.append(b)" : "s.replaceChildren(doing.has(r)?'送信中':b)"}})};
const go=async(r)=>{doing.add(r);draw();await fetch('/do?'+r,{method:'POST'});doing.delete(r);rows=rows.filter((x)=>x!==r);draw()};draw();</script>`;

test('待つ間に、選んだボタンが次の行のものになっても、手順に書いた行だけを押す', async () => {
  await Promise.all([list('hide'), list('swap'), list('hide', false)].map(async (html, i) => {
    const steps = ['出張費の申請を登録するボタンを押す', '備品の申請を登録するボタンを押す'];
    let step = 0;
    const model = picker((c) => Object.keys(c).find((k) => c[k].includes('登録する') && c[k].includes(['出張費', '備品'][step])), 0.97);
    const { page, agent, recs } = await site.run(html.replaceAll('/do?', `/do?${i}`), [steps[0]], { path: `/l${i}`, decider: model });
    step = 1;
    recs.push(await agent.run(parseStep(steps[1]), steps[1], 1));
    assert.deepEqual(got.filter((x) => x.startsWith(String(i))), [`${i}出張費の申請`, `${i}備品の申請`], `${recs.map((r) => r.error ?? r.status).join(' / ')}`);
    assert.equal(recs[1].status, 'passed', recs[1].error);
    await page.close();
  }));
});

test('待つ間に、同じボタンの名前が別の動作に変わったら、押さない', async () => {
  const { page, recs } = await site.run(`<h1>会議室</h1><button id=b>予約する</button><p id=out></p><script>b.onclick=async()=>{const n=b.textContent;out.textContent+=n+'・';if(n!=='予約する')return;await fetch('/do?予約',{method:'POST'});b.textContent='予約を取り消す'}</script>`, ['「予約する」をクリック', '予約するボタンを押す'], { path: '/room', decider: picker('予約', 0.97) });
  assert.equal(await page.textContent('#out'), '予約する・');
  assert.equal(recs[1].status, 'failed');
  await page.close();
});
