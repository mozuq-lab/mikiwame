// 押す直前の照合。モデルが高い確率で選んでも、手順に書いた名前と違う要素は、押さずに止まる
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { LocatorCache } from '../src/cache.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';

let site: Site;
const dir = mkdtempSync(join(tmpdir(), 'mikiwame-named-'));
before(async () => { site = await openSite(); });
after(async () => { await site.close(); rmSync(dir, { recursive: true, force: true }); });

const buttons = (...names: string[]) => `<h1>記事</h1>${names.map((n) => `<button onclick="out.textContent='${n}'">${n}</button>`).join(' ')}<p id=out>なし</p>`;
async function run(html: string, step: string, pick: string, more: object = {}) {
  const { page, recs } = await site.run(html, [step], { decider: picker(pick, 0.99), actionTimeout: 600, ...more });
  const out = await page.textContent('#out');
  await page.close();
  return { out, rec: recs[0] };
}

test('頼んだ名前のボタンがなく、反対の名前のボタンを選んだら、押さずに、違う名前を挙げて止まる', async () => {
  const { out, rec } = await run(buttons('共有する', '戻る'), '「共有しない」をクリック', '共有する');
  assert.equal(out, 'なし');
  assert.equal(rec.status, 'failed');
  assert.equal(rec.failure, 'no-element');
  assert.match(String(rec.error), /「共有する」.*「共有しない」という名前ではない/);
});

test('ラジオボタンに、頼んだ値がなければ、近い意味のものを選ばずに止まる', async () => {
  const html = `<h1>申し込み</h1><fieldset onchange="out.textContent=event.target.value"><legend>コース</legend>${['初級', '中級'].map((n) => `<label><input type=radio name=c value="${n}">${n}</label>`).join('')}</fieldset><p id=out>なし</p>`;
  for (const step of ['「入門」を選ぶ', '「コース」で「入門」を選ぶ']) {
    const { out, rec } = await run(html, step, '初級');
    assert.equal(out, 'なし', step);
    assert.match(String(rec.error), /「入門」という選択肢ではない/);
  }
  assert.equal((await run(html, '「コース」で「中級」を選ぶ', 'ラジオボタン「中級」')).out, '中級');
});

test('同じ名前のボタンが、書いた行のほうにあれば、ほかの行のものを押さない', async () => {
  const html = `<h1>会員</h1><table>${['田中丸', '田中'].map((n) => `<tr><td>${n}</td><td><button onclick="out.textContent='${n}'">編集</button></td></tr>`).join('')}</table><p id=out>なし</p>`;
  const { out, rec } = await run(html, '「田中」の「編集」をクリック', '周辺: 田中丸');
  assert.equal(out, 'なし');
  assert.match(String(rec.error), /「田中」の所にある要素ではない/);
  assert.equal((await run(html, '「田中」の「編集」をクリック', '周辺: 田中')).rec.status, 'failed', '「周辺: 田中」で始まる先頭は、田中丸');
});

test('前の版で覚えた、別の行のボタンも、使わずに選び直す', async () => {
  const cache = new LocatorCache(join(dir, 'old.json'));
  const html = (rows: [string, string][]) => `<h1>一覧</h1><table>${rows.map(([n, s]) => `<tr><td>${n}</td><td>${s}</td><td><button onclick="out.textContent='${n}'">編集</button></td></tr>`).join('')}</table><p id=out>なし</p>`;
  const step = '「梅の間」の「編集」をクリック';
  cache.set(LocatorCache.key(`${site.base}/`, step), { strategies: [{ by: 'roleIn', container: 'tr', hasText: '利用中', cell: true, role: 'button', name: '編集' }], name: '編集', description: 'ボタン「編集」', model: 'x' });
  const { out, rec } = await run(html([['紅梅の間', '利用中'], ['梅の間', '空き']]), step, '周辺: 梅の間', { cache });
  assert.equal(out, '梅の間', rec.error);
  assert.equal(rec.healed, true);
});

test('頼んだ名前の要素が遅れて出るときは、名前の違うものを選んでも、すぐには止まらずに待つ', async () => {
  const html = `<h1>記事</h1><button onclick="out.textContent='共有した'">共有する</button><span id=late></span><p id=out>-</p><script>setTimeout(()=>{late.innerHTML='<button onclick="out.textContent=\\'しない\\'">共有しない</button>'},700)</script>`;
  const decider = picker((c) => Object.keys(c).find((k) => c[k].includes('共有しない')) ?? Object.keys(c).find((k) => c[k].includes('共有する')), 0.99);
  const { page, recs } = await site.run(html, ['「共有しない」をクリック'], { decider, actionTimeout: 4000 });
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(await page.textContent('#out'), 'しない');
  await page.close();
});

test('行の名前がボタンから離れている一覧でも、ほかの行のボタンを押さない', async () => {
  const press = (n: string) => `<button onclick="out.textContent='${n}'">かごへ</button>`;
  const lists: Record<string, (r: [string, boolean][]) => string> = {
    li: (r) => `<ul>${r.map(([n, on]) => `<li><strong>${n}</strong><span class=ops><em>在庫</em>${on ? press(n) : '売り切れ'}</span></li>`).join('')}</ul>`,
    div: (r) => r.map(([n, on]) => `<div class=card><div>${n}</div><div class=ops><p>在庫</p><div>${on ? press(n) : '売り切れ'}</div></div></div>`).join(''),
    tr: (r) => `<table>${r.map(([n, on]) => `<tr><td>${n}</td><td>在庫</td><td><span>${on ? press(n) : '-'}</span></td></tr>`).join('')}</table>`,
  };
  for (const [name, list] of Object.entries(lists)) for (const [rows, pick, want] of [
    [[['みかん', true], ['りんご', true]], 0, '-'], [[['みかん', true], ['りんご', true]], 1, 'りんご'],
    // 頼んだ名前の行が、いくつもある
    [[['りんご', true], ['りんご', true]], 1, 'りんご'],
    // 頼んだ行には、ボタンがない（div の並びでは、名前の欄と区別が付かないので見ない）
    ...(name === 'div' ? [] : [[[['みかん', true], ['りんご', false]], 0, '-']]),
  ] as [[string, boolean][], number, string][]) {
    const { page, recs } = await site.run(`<h1>くだもの</h1>${list(rows)}<p id=out>-</p>`, ['「りんご」の「かごへ」をクリック'], { decider: picker((c) => Object.keys(c).filter((k) => c[k].includes('かごへ'))[pick], 0.99), actionTimeout: 500 });
    assert.equal(await page.textContent('#out'), want, `${name} ${JSON.stringify(rows)}`);
    assert.equal(recs[0].status, want === '-' ? 'failed' : 'passed', recs[0].error);
    await page.close();
  }
  // 名前とボタンの間に長い文があると、2つのボタンの説明が同じになり、モデルには先頭しか見せない。頼んだほうではないので、止まる
  const far = ['みかん', 'りんご'].map((n) => `<div class=card><header><h3>${n}</h3><p>${'畑でとれた、あまい実。'.repeat(12)}</p></header><div><p>${'送料は、別にかかる。'.repeat(12)}</p><div class=ops><p>在庫</p><p>残り</p><div>${press(n)}</div></div></div></div>`).join('');
  const apart = await site.run(`<h1>くだもの</h1>${far}<p id=out>-</p>`, ['「りんご」の「かごへ」をクリック'], { decider: picker('かごへ', 0.99), actionTimeout: 500 });
  assert.equal(await apart.page.textContent('#out'), '-');
  assert.match(String(apart.recs[0].error), /「りんご」の所にある要素ではない/);
  await apart.page.close();
  // 名前の欄と値の欄が並んだ div は、行の並びではない
  const { page, recs } = await site.run(`<h1>確認</h1><div><div>お届け先</div><div><button onclick="out.textContent='押した'">編集</button></div></div><p id=out>-</p>`, ['「お届け先」の「編集」をクリック'], { decider: picker('「編集」', 0.99), actionTimeout: 500 });
  assert.equal(await page.textContent('#out'), '押した', recs[0].error);
  await page.close();
});
