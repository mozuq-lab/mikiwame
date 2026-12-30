// 「「削除」ボタンをチェックする」は、✓を入れる文にも、見て確かめる文にも読める。
//
// ✓を入れる文と決めて読み、当たったのがただのボタンでも押していたので、確かめるつもりの1行で、データを消していた。
// 「「お知らせ」の状態をチェックする」は、お知らせをオンにしていた。

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { parseStep } from '../src/steps.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(async () => { await site.close(); });

const did = (what: string) => `onclick="event.preventDefault();out.textContent='${what}'"`;
async function run(body: string, step: string | object, pick: string) {
  const { page, recs } = await site.run(`<h1>取引先</h1>${body}<p id=out>なし</p>`, [step], { decider: picker(pick, 0.99), actionTimeout: 600 });
  const out = await page.textContent('#out');
  await page.close();
  return { out, rec: recs[0] };
}

/** 押すと何かが起きるだけで、チェックの状態を持たない要素 */
const PLAIN: Record<string, string> = {
  'button': `<button ${did('消した')}>取引先を消す</button>`,
  '送信ボタン': `<form><input type=submit value="取引先を消す" ${did('消した')}></form>`,
  'リンク': `<a href="/gone" ${did('消した')}>取引先を消す</a>`,
  'role=button': `<div role=button tabindex=0 ${did('消した')}>取引先を消す</div>`,
  '役割のない箱': `<div style="cursor:pointer" ${did('消した')}>取引先を消す</div>`,
};

test('「チェックする」が、チェックの状態を持たないものに当たったら、押さずに、書き方を示して止める', async () => {
  for (const [kind, body] of Object.entries(PLAIN)) {
    for (const step of ['「取引先を消す」をチェックする', '「取引先を消す」をチェックしておいてください', 'Check "取引先を消す"', { check: '「取引先を消す」' }]) {
      const { out, rec } = await run(body, step, '取引先を消す');
      const at = `${kind} ${JSON.stringify(step)}`;
      assert.equal(out, 'なし', at);
      assert.equal(rec.status, 'failed', at);
      assert.match(String(rec.error), /押さずに止めた.*「…が押せる」.*「…をクリック」.*文で「…にチェックを入れる」/, at);
    }
  }
  assert.equal((await run(PLAIN.button, '「取引先を消す」ボタンをチェックする', '取引先を消す')).out, 'なし');
  assert.equal((await run(PLAIN.button, 'Check the "取引先を消す" button', '取引先を消す')).out, 'なし');
});

test('チェックの状態を読めるものは、「チェックする」でも、これまでどおり✓を入れる', async () => {
  const on = 'onclick="out.textContent=\'入れた\'"';
  const flip = (attr: string) => `onclick="this.setAttribute('${attr}','true');out.textContent='入れた'"`;
  const bodies: Record<string, string> = {
    'チェックボックス': `<label><input type=checkbox ${on}>休日も受け取る</label>`,
    '見た目だけの箱': `<label style="position:relative"><input type=checkbox style="position:absolute;opacity:0" ${on}><i style="display:inline-block;width:14px;height:14px;border:1px solid"></i>休日も受け取る</label>`,
    'switch': `<button role=switch aria-checked=false aria-label="休日も受け取る" ${flip('aria-checked')}>○</button>`,
    '押すと入るボタン': `<button aria-pressed=false ${flip('aria-pressed')}>休日も受け取る</button>`,
  };
  for (const [kind, body] of Object.entries(bodies)) {
    for (const step of ['「休日も受け取る」をチェックする', 'Check "休日も受け取る"', { check: '「休日も受け取る」' }]) {
      const { out, rec } = await run(body, step, '休日も受け取る');
      assert.equal(rec.status, 'passed', `${kind} ${JSON.stringify(step)} ${rec.error}`);
      assert.equal(out, '入れた', `${kind} ${JSON.stringify(step)}`);
    }
  }
});

test('✓を入れるとはっきり書いた文は、状態を読めない作りの箱にも、これまでどおり、押して注意を付ける', async () => {
  const box = `<div style="cursor:pointer" ${did('入れた')}>休日も受け取る</div>`;
  for (const step of ['「休日も受け取る」にチェックを入れる', '「休日も受け取る」にチェックする', '「休日も受け取る」のチェックボックスをチェックする', '「休日も受け取る」をオンにする', 'Check the "休日も受け取る" checkbox', 'Check the box "休日も受け取る"', 'Check off "休日も受け取る"', '休日も受け取るのチェックボックスをチェックする']) {
    const { out, rec } = await run(box, step, '休日も受け取る');
    assert.equal(rec.status, 'passed', `${step} ${rec.error}`);
    assert.equal(out, '入れた', step);
    assert.match(JSON.stringify(rec), /チェックの状態を読めない要素/, step);
  }
});

const error = (t: string): string => {
  try {
    return `読めた: ${JSON.stringify(parseStep(t))}`;
  } catch (e) {
    return (e as Error).message;
  }
};

test('状態や文言や件数を「チェックする」文は、✓を入れる文と読まずに、書き方を示して止める', () => {
  for (const t of [
    '「お知らせ」の状態をチェックする', '「お知らせ」のオンオフをチェックする', '「お知らせ」スイッチの状態をチェックしてください', '「取引先を消す」ボタンの有無をチェックする', '「取引先を消す」ボタンの文言もチェックする',
    '「請求」の件数をチェックする', '「登録しました」の表示をチェックする', '「備考」の内容を目視でチェックする', '「お知らせ」の初期値をチェックする', '「お知らせ」の見え方をチェックする', 'お知らせの設定状態をチェックする', '「取引先を消す」ボタンをダブルチェックする', 'お知らせの状態をチェックする', '取引先の件数をチェックする',
    'Check the status of "Digest"', 'Check the state of the "Digest" switch', 'Check for "Digest"', 'Check for the "Digest" checkbox', 'Check on "Digest"', 'Check out "Digest"', 'Check the "Digest" switch\'s label', 'Check "Digest" exists', 'Check "Digest" visible', 'Check the "Digest" switch state', 'Check the label on the "Digest" switch', 'Check the default for "Digest"', 'Check the presence of "Digest"',
  ]) assert.match(error(t), /操作なのか、確かめなのか、読めません|何をする手順か読めません/, t);
});

test('✓を入れる相手を書いた「チェックする」は、これまでどおり読む', () => {
  for (const t of [
    '「お知らせ」をチェックする', '「お知らせ」はチェックする', '「お知らせ」のチェックボックスをチェックする', '「お知らせ」欄をチェックする', '「お知らせ」トグルボタンをチェックする', '「渡辺商店」の行をチェックする', '「渡辺商店」の行のチェックボックスをチェックする', '「渡辺商店」の左のチェックボックスをチェックする',
    '「配送」の「置き配」をチェックする', '見出しの「請求」をチェックする', '「状態」のチェックボックスをチェックする', '「件数を表示」をチェックする', '利用規約をチェックする', '重複チェックをチェックする', '「渡辺商店」（1行目）をチェックする',
    'Check "Digest"', 'Check the "Digest" checkbox', 'Check the box for "Digest"', 'Check off "Digest"', 'Check "Digest" in the "Mail" section', 'Check the checkbox next to "Digest"', 'Check "Digest" if it is not checked', 'Check the "Digest" row', 'Check the first box of the "Mail" section', 'Check I agree to the terms',
  ]) {
    const step = parseStep(t);
    assert.ok(step.kind === 'check' && step.checked, `${t} ${JSON.stringify(step)}`);
  }
});

test('✓を入れる相手を、種類の言葉で言い足した文は、読む所で止めない', () => {
  for (const t of [
    '「資料を送る」の作業をチェックする', '「資料を送る」作業をチェックする', '「単三電池」という商品をチェックする', '「第2倉庫」の拠点をチェックする', '「B-07」の納品書をチェックする', '「夜間は止める」の設定をチェックする', '「夜間は止める」の左にある箱をチェックする', '「夜間は止める」の左の丸をチェックする',
    'Check the "On sale" filter', 'Check the "On sale" filter in the side menu', 'Check the "Pack bags" task', 'Check the "Pack bags" chore', 'Check "Pack bags" off', 'Check the checkbox in front of "Pack bags"', 'Check the box to the left of "Pack bags"', 'Check the "Green" color option', 'Check "Digest" please', 'Check the "Digest" subscription',
  ]) {
    const step = parseStep(t);
    assert.ok(step.kind === 'check' && step.checked, `${t} ${JSON.stringify(step)}`);
  }
  // 「…に…チェックする」は、✓を入れる文としか読めない
  for (const t of ['「お知らせ」の欄に必ずチェックする', '「お知らせ」のチェックボックスにもう一度チェックする', 'お知らせに忘れずチェックする', '「お知らせ」のチェックボックスを再度チェックする', '「お知らせ」の□をチェックする']) {
    const step = parseStep(t);
    assert.ok(step.kind === 'check' && !step.maybeLook, `${t} ${JSON.stringify(step)}`);
  }
  assert.ok(!('maybeLook' in parseStep({ check: '「お知らせ」のチェックボックス' })));
});

test('部品を見る・調べる・探すだけの文で、その部品を押さない', () => {
  for (const t of ['「取引先を消す」ボタンを調べる', '「取引先を消す」ボタンを点検する', '「取引先を消す」リンクを探す', '「取引先を消す」のアイコンを見つける', '「取引先を消す」ボタンを目視する', '「取引先を消す」ボタンを見ておく', '「取引先を消す」ボタンを検査してください']) assert.match(error(t), /操作なのか、確かめなのか、読めません/, t);
  for (const t of ['Look at the "Remove" button', 'Look at "Remove"', 'Inspect the "Remove" button', 'Double-check the "Remove" button', 'Double check "Remove"', 'Examine "Remove"', 'See the "Remove" link', 'View the "Remove" button', 'Review the "Remove" button', 'Confirm the "Remove" button', 'Find the "Remove" button', 'Locate the "Remove" icon']) assert.match(error(t), /何をする手順か読めません/, t);
});

test('前に言葉が付いたり、体言で止めたりした確かめの文でも、その部品を押さない', () => {
  for (const t of [
    '「取引先を消す」ボタンの確認', '「取引先を消す」ボタンの表示確認', '「取引先を消す」ボタンの存在確認', '「登録しました」の表示を見る', '「取引先を消す」リンク確認', '「取引先を消す」ボタンをもう一度確認する', '「取引先を消す」を再確認する', '「取引先を消す」を念のため確認してください', '「取引先を消す」ボタンを画面で確認する', '「取引先を消す」ボタンについて確認する', '「取引先を消す」ボタンをきちんと確かめる',
    '「取引先を消す」ボタンを見ます', '「取引先を消す」ボタンを見て！', '「取引先を消す」ボタンの色を見る', '「取引先を消す」の位置を調べる', '「取引先を消す」ボタンの文字を読む', '「取引先を消す」ボタンを観察する',
  ]) assert.match(error(t), /操作なのか、確かめなのか、読めません|何を確かめるのか分かりません/, t);
  assert.ok((parseStep('「取引先を消す」ボタンをチェック！') as { maybeLook?: true }).maybeLook);
  for (const t of ['Take a look at the "Remove" button', 'Have a quick look at "Remove"', 'Look closely at the "Remove" button', 'Look for "Remove"', 'Look at the grey "Remove" button', 'Find the grey "Remove" button', 'Find the button "Remove"', 'Find the "Remove" option', 'Watch the "Remove" button', 'Please verify the "Remove" button', 'Please look at the "Remove" button', 'Confirm the presence of "Remove"', 'See whether the "Remove" button works']) assert.match(error(t), /何をする手順か読めません/, t);
  assert.ok((parseStep('Please check the "Remove" button') as { maybeLook?: true }).maybeLook);
});

test('見つけて押す文と、もう一度✓を入れる文は、これまでどおり操作と読む', () => {
  for (const t of ['Find the "Add coupon" button and click it', 'Locate the "Add coupon" button and press it', 'Look for the "Add coupon" link and click it', 'View the "Receipts" link', 'Re-check "Digest"', 'Please click "Digest"', '「まとめて送信」を押し確認', 'Please check your inbox', '一覧をまとめて直せるようになりました！', 'できた！', '今すぐ登録！', '「渡辺商店」の「確認」', '「渡辺商店」の詳細を見る', '「請求書」タブを見る']) assert.equal(parseStep(t).kind, 'click', t);
});

test('文の終わり方をそろえても、止まっていた文を動かさず、「…のを」を確かめと読んで素通りさせない', () => {
  for (const t of ['「お知らせ」をチェックしてね', '「お知らせ」はチェックして', '「お知らせ」はチェックしろ', '次の確認ダイアログをチェックして', 'URLはチェックしておいて', '「検索」に「みかん」と入力して、結果を確認しましょう']) assert.match(error(t), /読めません|2つ以上|書く/, t);
  assert.match(error('「検索」に「みかん」と入力して、結果を確認しましょう'), /1手順に1つずつ/);
  for (const t of ['一番安いのをチェックして', '「渡辺」が書いたのをチェックしましょう']) assert.match(error(t), /操作なのか、確かめなのか、読めません/, t);
});

test('止めたときの案内は、書いたとおりの名前と、✓を入れる書き方を示す', () => {
  assert.match(error('残高を確認しましょう'), /「「残高を確認しましょう」をクリック」/);
  assert.match(error('「お知らせ」の状態をチェックする'), /「「…」にチェックを入れる」.*「「…」にチェックが入っている」/);
  assert.match(error('Check the status of "Digest"'), /「Check the "…" checkbox」.*「Verify that "…" is checked」/);
  // 案内どおりに書けば、読める
  assert.equal(parseStep('Check the "Digest" checkbox').kind, 'check');
  assert.match(parseStep('Verify that "Digest" is checked').kind, /^expect/);
  assert.equal(parseStep('「お知らせ」にチェックが入っている').kind, 'expectState');
});

test('見る・確かめる言葉は、文の終わり方が違っても、押す手順と読まない', () => {
  const ends = ['して', 'しておいてください', 'してみる', 'してみてください', 'しましょう', 'しなさい', 'しろ', 'しておきます'];
  for (const end of ends) {
    const step = parseStep(`「取引先を消す」ボタンをチェック${end}`);
    assert.ok(step.kind === 'check' && step.maybeLook, `チェック${end} ${JSON.stringify(step)}`);
    assert.match(error(`「取引先を消す」ボタンを確認${end}`), /何を確かめるのか分かりません/, end);
    assert.match(error(`「取引先を消す」ボタンを点検${end}`), /読めません/, end);
  }
  for (const end of ['て', 'ておいてください', 'てみる', 'ましょう', 'なさい']) {
    assert.match(error(`「取引先を消す」を確かめ${end}`), /何を確かめるのか分かりません/, end);
    assert.match(error(`「取引先を消す」リンクを見${end}`), /読めません/, end);
    assert.match(error(`「取引先を消す」ボタンをよく調べ${end}`), /読めません/, end);
  }
  assert.match(error('「取引先を消す」ボタンを探してください'), /読めません/);
  assert.deepEqual(parseStep('「登録しました」と表示されていることを確認しておいてください'), { ...parseStep('「登録しました」と表示されていることを確認する'), text: '「登録しました」と表示されていることを確認しておいてください' });
  assert.match(error('「登録しました」と表示されているかを見てください'), /読めません/);
  // 「…のを確かめて」は、言い切りの「…のを確かめる」と同じ、確かめ
  assert.match(parseStep('合計が500円になっているのを確かめておいてください').kind, /^expect/);
});

test('画面のボタンの名前が「チェック」なら、「チェックする」で、これまでどおり押す', async () => {
  const row = (name: string) => `<table><tr><td>冷蔵庫</td><td><button ${did('点検した')}>${name}</button></td></tr></table>`;
  assert.equal((await run(row('在庫をチェックする'), '在庫をチェックする', '在庫を')).out, '点検した');
  assert.equal((await run(row('チェック'), '冷蔵庫をチェックする', 'チェック')).out, '点検した');
  for (const [name, step] of [['在庫をチェック', '在庫をチェックします'], ['在庫をチェックする ›', '在庫をチェックする（右上）'], ['在庫をチェックする', '「在庫」をチェックする'], ['Check in', 'Check in'], ['チェックアウト', 'チェックアウト'], ['ストレスチェック', 'メニューのストレスチェック'], ['Check stock', 'Check the stock'], ['✓', '「冷蔵庫」をチェックする'], ['チェックを付ける', '「冷蔵庫」をチェックする']]) assert.equal((await run(row(name), step, name)).out, '点検した', `${name} ${step}`);
  for (const [name, step] of [['チェックアウト', '冷蔵庫をチェックする'], ['すべてのチェックを外す', 'すべてのチェックをチェックする'], ['チェック済みを削除', 'チェック済みをチェックする'], ['Check out', 'Check the fridge'], ['Check and remove', 'Check the fridge']]) assert.equal((await run(row(name), step, name)).out, 'なし', `${name} ${step}`);
});

test('名前としての「見る」「調べる」「探す」は、これまでどおり押す', () => {
  for (const t of ['「空きを調べる」ボタンを押す', '「空きを調べる」をクリック', '空きを調べる', 'ほかの人の書いたことを見る', '読まれたかを調べる', '「物件」を探す', '「注文履歴」を見る', 'View "Order history"', 'Find "Order history"', 'Click "Find the "Remove" button"', 'Review order', 'Confirm "Remove"', 'See details']) assert.equal(parseStep(t).kind, 'click', t);
  // 名前だけの文は、書いたとおりの名前で探す
  for (const t of ['確認して', 'チェックしてみる', '在庫確認して', '空きを確認']) {
    const step = parseStep.bind(null, t);
    if (t === '空きを確認') assert.throws(step, /何を確かめるのか分かりません/);
    else assert.equal((step() as { target: string }).target, t);
  }
});

test('「…が…の品だけチェックして」と頼む文を、確かめと読んで、何もせずに通さない', async () => {
  const html = `<h1>備品</h1><ul><li><label><input type=checkbox>延長コード</label> 返却済み</li><li><label><input type=checkbox>三脚</label> 貸出中</li></ul>`;
  for (const step of ['期限が過ぎた備品だけチェックして', '返却が済んだ備品はチェックしておいて', '返却が済んだ備品もチェックしてね', '返却が済んだ備品のみチェックして', '状態が「返却済み」の備品だけチェックして', '返却が済んだ備品をチェックして', '期限が過ぎた備品だけチェックする', '返却が済んだ備品はチェックしてください', '返却が済んだ備品のみチェックします']) {
    const { page, recs } = await site.run(html, [step], { decider: picker('延長コード', 0.97), expectTimeout: 300 });
    assert.equal(recs[0].status, 'passed', `${step} ${recs[0].error}`);
    assert.equal(await page.locator('input:checked').count(), 1, step);
    await page.close();
  }
  // 状態を持たないものに当たれば、これまでどおり、押さずに止める
  const { page, recs } = await site.run('<h1>備品</h1><button onclick="this.textContent=\'消した\'">期限が過ぎた備品を消す</button>', ['期限が過ぎた備品だけチェックして'], { decider: picker('備品', 0.97), expectTimeout: 300 });
  assert.equal(recs[0].status, 'failed');
  assert.equal(await page.locator('button').textContent(), '期限が過ぎた備品を消す');
  await page.close();
});

test('「…か」とチェックの間に言葉があっても、確かめのまま。✓を入れるのは、「だけ」「は」「も」で品物を指したときだけ', () => {
  for (const t of ['返却が済んだかもう一度チェックして', '返却が済んだか再チェックして', '返却が済んだかどうか念のためチェックして', '汚れが残っていないかしっかりチェックして', '汚れが残っていないかはっきりチェックして', '汚れが残っていないかだけもう一度チェックして', '「貸出数」が三件かだけチェックして', '「貸出数」が三件であることだけチェックして', '返却が済んだかもチェックして', '「貸出数」が三件かもチェックして', '汚れが残っていないこともチェックして', '「貸出数」が「3 件」か改めてチェックする']) assert.match(parseStep(t).kind, /^expect/, t);
  for (const t of ['傷が多かった備品だけチェックして', '赤か青の札が付いた備品だけチェックして', '貸したことがある備品だけチェックして', '返却が済んだ備品だけもう一度チェックして', '状態が「返却済み」の備品だけチェックしておいてください', '「状態」が「返却済み」の行だけチェックして', '返却が済んだのだけチェックして']) assert.equal(parseStep(t).kind, 'check', t);
});

test('「…かチェックして」「…ことをチェックして」は、確かめのまま。もののことか、読めない「の」は止める', () => {
  for (const t of ['返却が済んだかチェックして', '返却が済んだかどうかチェックしておいて', '返却が済んだかだけチェックして', '延長コードが返却済みになっていることをチェックして', '「貸出数」が「3 件」かチェックする', '「貸出数」が「3 件」かどうかチェックして', '件数が合っているのをチェックする']) assert.match(parseStep(t).kind, /^expect/, t);
  for (const t of ['期限が過ぎたのはチェックして', '期限が過ぎたのはチェックしてください']) assert.throws(() => parseStep(t), /操作なのか、確かめなのか/, t);
});
