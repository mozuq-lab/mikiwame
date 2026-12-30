// 画面の文字の確かめ: 見えているものを「ない」と、見えていないものや選んでいないものを「ある」と数えない
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(() => site.close());

/** 手順を流し、手順ごとに、通ったか（true）を want と比べる */
async function check(html: string, want: [string, boolean][], opts: Parameters<Site['run']>[2] = {}) {
  const { page, recs } = await site.run(html, want.map(([s]) => s), { expectTimeout: 300, decider: picker('', 0.1), ...opts });
  await page.close();
  assert.deepEqual(recs.map((r) => [r.text, r.status === 'passed']), want, recs.map((r) => r.error ?? '通った').join('\n'));
}

const rows = Array.from({ length: 60 }, (_, i) => `<li>行${i + 1} <button onclick="msg.textContent='済み${i + 1}'">選択${i + 1}</button></li>`).join('');

test('中だけがスクロールする画面で、上に流れた文字も、画面にあると数える', async () => {
  await check(`<style>body{margin:0}main{height:100vh;overflow:auto}</style><main><h1>注文の一覧</h1><p id=msg>未選択</p><ul>${rows}</ul></main>`,
    [['「選択60」をクリック', true], ['「注文の一覧」と表示されている', true], ['「済み60」と表示されている', true], ['「注文の一覧」が表示されていない', false]]);
  await check(`<style>html{overflow:hidden;height:100%}body{margin:0;height:100%;overflow:auto}</style><h1>注文の一覧</h1><p id=msg>未選択</p><ul>${rows}</ul>`,
    [['「選択60」をクリック', true], ['「注文の一覧」と表示されている', true]]);
  // スクロールしても届かない所は、これまでどおり数えない
  await check('<style>main{height:200px;overflow:auto}</style><main><h1 style="position:absolute;left:-9999px">飾り</h1><p>本文</p></main>', [['「飾り」と表示されている', false]]);
});

test('本文と子の要素に同じ語があっても、本文のほうを見落とさない', async () => {
  await check('<p>残り 5個<span>（全15個）</span></p><div>280円 <small>（100gあたり 1,280円）</small></div>', [['「5個」と表示されている', true], ['「280円」と表示されている', true]]);
  await check('<button>削除<span style="opacity:0;position:absolute">削除する</span></button>', [['「削除」と表示されている', true], ['「削除」が表示されていない', false], ['「削除する」と表示されている', false]]);
  // 本文のほうにも、数の一部にしかないなら、あるとは数えない
  await check('<p>残り 25個<span>（全15個）</span></p>', [['「5個」と表示されている', false]]);
});

test('大きさを持たない包み（display:contents）の中でも、見えない文字を数えない', async () => {
  await check('<div style="display:contents"><h1>編集</h1><div style="opacity:0">保存しました</div><p>合計 11,280円</p><div style="display:contents">下書き</div></div>',
    [['「保存しました」と表示されている', false], ['「1,280円」と表示されている', false], ['「保存しました」が表示されていない', true], ['「編集」と表示されている', true], ['「下書き」と表示されている', true]]);
});

test('プルダウンは、選んでいるものだけを、表示されていると数える', async () => {
  const options = '<option>赤<option selected>青<option>緑';
  for (const html of [`<label for=s>色</label><select id=s>${options}</select>`, `<label>色 <select>${options}</select></label>`, `<div><span>色</span><select>${options}</select></div>`]) {
    await check(html, [['「色」が「青」になっている', true], ['「色」が「赤」になっている', false], ['「色」が「赤」ではない', true], ['「色」の欄に「緑」と表示されている', false], ['「緑」と表示されている', false], ['「緑」が表示されていない', true], ['「青」と表示されている', true], ['「色」と表示されている', true]]);
  }
  // 開いたまま並ぶ欄（multiple・size）は、選んでいないものも見えている
  await check(`<label for=s>色</label><select id=s multiple>${options}</select>`, [['「緑」と表示されている', true], ['「色」が「緑」になっている', false], ['「色」が「青」になっている', true]]);
  // プルダウンのある画面でも、ほかの文字は、これまでどおりに読む
  await check(`<h1>一覧</h1><select>${options}</select><details><summary>詳細</summary><p>閉じた説明</p></details><svg><text y=10>図の字</text></svg><table><tr><td>1</td><td>280円</td></tr></table>`,
    [['「一覧」と表示されている', true], ['「閉じた説明」と表示されている', false], ['「図の字」と表示されている', true], ['「280円」と表示されている', true]]);
});

test('透明な欄を重ねて作った選択欄でも、欄の値を確かめられる', async () => {
  await check('<label for=s>色</label><div style="position:relative"><select id=s style="opacity:0;position:absolute;inset:0"><option>赤<option selected>青</select><i>▼</i></div>', [['「色」が「青」になっている', true], ['「色」が「赤」になっている', false]]);
});

test('項目名と値が、同じ選択肢やタブ、行の中にあるときは、選んでいなくても、その値を読む', async () => {
  await check('<label><input type=radio name=p checked><span>ライト</span><span>480円</span></label><label><input type=radio name=p><span>プロ</span><span>980円</span></label>', [['「プロ」が「980円」になっている', true], ['「プロ」が「980円」ではない', false], ['「ライト」が「480円」になっている', true]]);
  await check('<div role=tablist><div role=tab aria-selected=true><span>すべて</span> <span>12</span></div><div role=tab aria-selected=false><span>未読</span> <span>3</span></div></div>', [['「未読」が「3」になっている', true], ['「未読」が「3」になっていない', false]]);
  await check('<ul><li><label><input type=checkbox><span>状態</span><span>完了</span></label></ul>', [['「状態」が「完了」になっている', true]]);
  await check('<div role=listbox><div role=option aria-selected=false><b>状態</b><span>完了</span></div></div>', [['「状態」が「完了」になっている', true]]);
  await check('<div><span>通知</span><label><input type=checkbox><span>オフ</span></label></div>', [['「通知」が「オフ」になっている', true], ['「通知」が「オフ」になっていない', false]]);
});

test('開いたまま並ぶ欄、分かれた数、空の値、画面の外の欄を、値と取り違えない', async () => {
  await check('<label for=s>数量</label><select id=s size=4><option>1<option>2<option selected>12</select>', [['「数量」が「2」になっている', false], ['「数量」が「12」になっている', true], ['「2」と表示されている', true]]);
  await check('<table><tr><td>合計</td><td>1<small>,180円</small></td></tr></table>', [['「合計」が「1」になっている', false], ['「1,180円」と表示されている', true]]);
  await check('<div><b>状態</b><span>処理中</span><b>完了</b><span></span></div>', [['「状態」が「完了」になっている', false], ['「状態」が「処理中」になっている', true]]);
  await check('<p>本文</p><div><select style="position:absolute;left:-9999px"><option>青</select>x</div>', [['「青」と表示されている', false]]);
  await check('<details><summary>絞り込み</summary>並び替え <select><option>青</select></details>', [['「並び替え」と表示されている', false], ['「絞り込み」と表示されている', true]]);
  const long = '<p style="height:3000px">長い</p>';
  await check(`<style>body{margin:0}main{height:100vh;overflow:auto}a{position:absolute;top:-40px}</style><main><a href="#a">本文へ移動</a><h1>一覧</h1>${long}</main>`, [['「本文へ移動」と表示されている', false], ['「一覧」と表示されている', true]], { prepare: (p) => p.evaluate(() => void (document.querySelector('main')!.scrollTop = 1000)) });
});

test('値の前後の絵文字や補足で、値を読み違えない', async () => {
  await check('<table><tr><th>API</th><td><span>🟢</span>稼働中</td></tr><tr><th>残高</th><td>💰1,000円💰</td></tr><tr><th>国</th><td>🇯🇵日本</td></tr><tr><th>状態</th><td>承認<small>承認者: 佐藤</small></td></tr></table>',
    [['「API」が「稼働中」になっている', true], ['「残高」が「1,000円」ではない', false], ['「残高」が「1,000円」になっている', true], ['「国」が「日本」になっている', true], ['「状態」が「承認 承認者: 佐藤」になっている', true], ['「状態」が「承認」になっている', false], ['「状態」が「承認」ではない', false], ['「状態」の欄に「承認」と表示されている', true]]);
});

test('チェックボックスが1つだけの項目でも、入っていなければ、その名前を値と数えない', async () => {
  for (const [on, want] of [['', false], [' checked', true]] as const) {
    await check(`<table><tr><th>お知らせメール</th><td><label><input type=checkbox${on}>受け取る</label></td></tr></table>`, [['「お知らせメール」が「受け取る」になっている', want], ['「お知らせメール」が「受け取る」ではない', !want]]);
  }
});

test('ラジオボタンの組は、選んでいるものだけを、値と数える', async () => {
  await check('<fieldset><legend>支払い</legend><label><input type=radio name=p>代金引換</label><label><input type=radio name=p checked>カード</label></fieldset>',
    [['「支払い」が「カード」になっている', true], ['「支払い」が「代金引換」になっている', false], ['［支払い］に「代金引換」と表示されている', true]]);
});

test('項目名と値の間に補足があっても、補足を値と読まない', async () => {
  await check('<div><div>状態</div><small>自動で更新</small><div>完了</div></div>', [['「状態」が「完了」になっている', true], ['「状態」が「処理中」になっている', false]]);
  // となりの項目の値は、これまでどおり、値に入れない
  await check('<div><b>状態</b><span>完了</span><b>支払い</b><span>未払い</span></div>', [['「状態」が「完了」になっている', true], ['「状態」が「未払い」になっている', false]]);
});

test('# だけで画面を分けるサイトの入口は、/ の画面', async () => {
  await check('<h1>入口</h1>', [['URLが「/」になっている', true], ['URLが「/items」になっている', false]], { path: '/#/' });
  await check('<h1>入口</h1>', [['URLが「/app」になっている', true]], { path: '/app#/' });
  await check('<h1>一覧</h1>', [['URLが「/」になっている', false], ['URLが「/#/items」になっている', true]], { path: '/#/items' });
});

test('「ダイアログが出ない」は、見えていないダイアログや、画面の端の帯では失敗しない', async () => {
  const save = '<h1>編集</h1><button onclick="x.textContent=1">保存</button><p id=x></p>';
  for (const quiet of [
    '<div role=dialog aria-modal=true style="opacity:0;pointer-events:none;position:fixed;inset:0">本当に削除しますか<button>はい</button></div>',
    '<div role=dialog aria-label="Cookie の設定" style="position:fixed;bottom:0">Cookie を使います<button>同意</button></div>',
    '<div role=dialog aria-label="メニュー" style="position:fixed;top:0;bottom:0;right:0;width:200px;transform:translateX(100%)">設定<button>ログアウト</button></div>',
  ]) await check(save + quiet, [['「保存」をクリック', true], ['確認ダイアログが表示されていない', true], ['「削除」というダイアログが出ない', true]], { autoDismiss: false });
  const open = (attrs: string) => `<h1>編集</h1><button onclick="d.style.display='block'">削除</button><div id=d ${attrs} style="display:none;position:fixed;top:30%;left:30%;width:40%;height:40%;background:#fff">本当に削除しますか<button>はい</button></div>`;
  for (const attrs of ['role=dialog aria-modal=true', 'role=alertdialog', 'role=dialog']) {
    await check(open(attrs), [['「削除」をクリック', true], ['確認ダイアログが出ないことを確認する', false], ['「本当に削除しますか」というダイアログが出ない', false], ['「保存しました」というダイアログが出ない', true]], { autoDismiss: false });
  }
});
