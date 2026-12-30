// 長い文字を切り詰めてから伏せると、伏せる文字の切れ残り（「taro.yamada@exam…」）が、指定に合わなくなって外に出る。
// 画面を読む段の切り詰め（名前80字・見出し40字など）と、手順の結果や注意の文の切り詰めの、どちらでも残さない

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LexicalDecider } from '../src/decider.ts';
import { writeReports } from '../src/report.ts';
import { runScenarios } from '../src/runner.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { BrowserSession } from '../src/session.ts';
import { openSite } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { projectTmp } from './project-tmp.ts';

const MAIL = 'taro.yamada@example.com';
const MASK = '[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+';
const pad = (n: number) => 'あ'.repeat(n);

let site: Site;
before(async () => {
  site = await openSite();
});
after(() => site.close());

/** 画面を開いて手順を流し、返した文をつなげて返す */
async function shown(html: string, steps: string[] = [], minProbability = 0): Promise<string> {
  site.pages['/'] = html;
  const s = new BrowserSession({ baseUrl: site.base, decider: new LexicalDecider(), mask: [MASK], agent: { minProbability, expectTimeout: 200, actionTimeout: 1000 } });
  try {
    const out = [await s.open('/')];
    if (steps.length) {
      const r = await s.act(steps);
      out.push(r.text, JSON.stringify(r.steps));
    }
    out.push(await s.look(true));
    return out.join('\n');
  } finally {
    await s.close();
  }
}

const READ: [string, string][] = [
  ['要素の名前（80字）', `<button>${pad(65)} ${MAIL} の設定</button>`],
  ['名前の代わりの題（80字）', `<button title="${pad(65)} ${MAIL}"></button>`],
  ['区画の見出し（40字）', `<section><h2>${pad(28)} ${MAIL} の設定</h2><button>保存</button></section>`],
  ['ダイアログの見出し（40字）', `<div role="dialog" aria-modal="true"><h2>${pad(28)} ${MAIL} に送りました</h2><button>閉じる</button></div>`],
  ['見出しのないダイアログの文（40字）', `<div role="dialog" aria-modal="true"><p>${pad(28)} ${MAIL} に送りました</p><button>閉じる</button></div>`],
  ['まわりの文字（70字）', `<div><p>${pad(58)} ${MAIL} さん</p><button>編集</button></div>`],
  ['リンクの行き先（40字）', `<a href="/users/detail/of/the/member/${MAIL}/edit">見る</a>`],
];
for (const [what, html] of READ) {
  test(`画面を読む段で切り詰める所に伏せる文字が来ても、切れ残りを出さない: ${what}`, async () => {
    const text = await shown(html);
    assert.doesNotMatch(text, /taro/);
    assert.match(text, /［伏せた値］/);
  });
}

const STEPS: [what: string, html: string, steps: string[], want: RegExp, minProbability?: number][] = [
  ['選んだ要素', `<p id="o">-</p><button onclick="o.textContent='済'">お知らせの送り先は次のとおりで変えられます ${MAIL} です</button>`, ['お知らせの送り先のボタンをクリック'], /→ ボタン「お知らせの送り先は次のとおりで変えられます ［伏せた値］/],
  ['次の候補', `<p id="o">-</p><button onclick="o.textContent='済'">お知らせを送る</button><button>お知らせの送り先は次のとおりで変えられます ${MAIL} です</button>`, ['お知らせを送るところをクリック'], /次点: ボタン「お知らせの送り先は次のとおりで変えられます ［伏せた値］/, 0.99],
  ['選択肢の注意', `<label>状態<select><option>選ぶ</option><option>担当者の連絡先（長い説明の付いた選択肢）です ${MAIL} 様</option></select></label>`, ['状態で「担当者の連絡先」を選択'], /それを含む「担当者の連絡先（長い説明の付いた選択肢）です ［伏せた値］/],
  ['欄の中身', `<dl><dt>連絡先</dt><dd>${pad(44)} ${MAIL} です</dd></dl>`, ['「連絡先」の欄に「花子」と表示されている'], /中身: 「あ+ ［伏せた値］/],
  ['欄の値', `<dl><dt>連絡先</dt><dd>${pad(24)} ${MAIL} です</dd></dl>`, ['「連絡先」が「花子」になっている'], /欄は「あ+ ［伏せた値］/],
  ['短い文字が当たった所', `<p>完了のお知らせ ${MAIL} あて</p>`, ['「完了」と表示されている'], /一部にしか当たっていない（「完了のお知らせ ［伏せた値］/],
  ['出たダイアログ', `<button onclick="alert('${pad(28)} ${MAIL} に送りました')">送る</button>`, ['「送る」をクリック', '「保存しました」というダイアログが出る'], /直前の操作で出たダイアログ: 「あ+ ［伏せた値］/],
  ['ページの異常', `<p id="o">-</p><button onclick="o.textContent='済'; throw new Error('${pad(165)} ${MAIL} がない')">送る</button>`, ['「送る」をクリック'], /JavaScript のエラー: .*［伏せた値］/],
  ['表示されない画像', `<img src="/nai.png" width="50" height="50" alt="${pad(18)} ${MAIL}"><p id="o">-</p><button onclick="o.textContent='済'">送る</button>`, ['「送る」をクリック'], /画像が表示されていない: 「あ+ ［伏せた値］/],
  ['横にはみ出した要素', `<div style="width:3000px">${pad(8)} ${MAIL}</div><p id="o">-</p><button onclick="o.textContent='済'">送る</button>`, ['「送る」をクリック'], /横にはみ出している.*「あ+ ［伏せた値］/],
  ['閉じた欄の項目', `<button>ひらく</button><div hidden><button>登録</button><button>${pad(18)} ${MAIL}</button></div>`, ['「登録」をクリック'], /同じ欄に「あ+ ［伏せた値］/],
  ['押せない理由', `<div role="note" title="${pad(28)} ${MAIL}" style="position:fixed;inset:0;z-index:9"></div><button>送る</button>`, ['「送る」をクリック'], /上に重なっている.*［伏せた値］/],
];
for (const [what, html, steps, want, minProbability] of STEPS) {
  test(`手順の結果の文を切り詰める所に伏せる文字が来ても、切れ残りを出さない: ${what}`, async () => {
    const text = await shown(html, steps, minProbability);
    assert.match(text, want);
    assert.doesNotMatch(text, /taro/);
  });
}

test('環境変数の値は、画面を読む段で切り詰められても、run の結果とキャッシュの説明に残らない', async () => {
  process.env.MIKIWAME_T_CUT = 'Kj8-dummy-77';
  const dir = projectTmp('mikiwame-cut-');
  const cacheFile = join(dir, 'cache.json');
  const v = process.env.MIKIWAME_T_CUT;
  site.pages['/env'] = `<label>合言葉<input id="i"></label><p id="o">-</p>
    <button onclick="b.textContent='${pad(29)}'+i.value+'です'; c.textContent='${pad(73)}'+i.value+'です'">送る</button>
    <button id="b" onclick="o.textContent='済'">まだ</button><button id="c">まだまだ</button>`;
  writeFileSync(join(dir, 'a.yaml'), '');
  const scenarios = parseScenarioDocs(`name: a\nurl: /env\nsteps:\n  - 合言葉に「{{env.MIKIWAME_T_CUT}}」と入力\n  - '「送る」をクリック'\n  - ${pad(12)}のボタンをクリック\n  - '「済」と表示されている'\n---\nname: b\nurl: /env\nsteps:\n  - 合言葉に「{{env.MIKIWAME_T_CUT}}」と入力\n  - '「送る」をクリック'\n  - '「ない」と表示されている'\n`, 'a.yaml');
  try {
    const run = await runScenarios(scenarios, { baseUrl: site.base, decider: new LexicalDecider(), workers: 1, headed: false, agent: { minProbability: 0, expectTimeout: 200 }, cookies: {}, cacheFile, reportDir: dir, screenshots: false, trace: false });
    assert.deepEqual(run.scenarios.map((s) => s.status), ['passed', 'failed'], run.scenarios[0].error);
    writeReports(run, dir);
    assert.match(run.scenarios[0].steps[2].chosen ?? '', /\{\{env\.MIKIWAME_T_CUT\}\}/);
    for (const f of ['results.json', 'summary.json', 'index.html']) assert.doesNotMatch(readFileSync(join(dir, f), 'utf8'), /Kj8-/, f);
    const saved = Object.values(JSON.parse(readFileSync(cacheFile, 'utf8')) as Record<string, { description: string }>).map((e) => e.description);
    assert.ok(saved.some((d) => d.includes('{{env.MIKIWAME_T_CUT}}')), saved.join('\n'));
    assert.ok(!saved.some((d) => d.includes('Kj8-')), saved.join('\n'));
    assert.ok(v);
  } finally {
    delete process.env.MIKIWAME_T_CUT;
  }
});
