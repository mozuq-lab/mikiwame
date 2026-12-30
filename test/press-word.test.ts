// 「「削除」ボタンを把握する」のように、押す意味のない動詞で部品を名指しした文で、その部品を押さない。
//
// 見る・確かめる言い方を1つずつ止めても、隣の言い方（吟味する・見届ける・Monitor …）が漏れる。
// 押す意味の動詞のほうを決めておき、それ以外の動詞は、押そうとしている要素の名前にあるときだけ押す。

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { parseStep } from '../src/steps.ts';
import { isActionOf } from '../src/wording.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(async () => { await site.close(); });

async function run(name: string, step: string) {
  const { page, recs } = await site.run(`<h1>契約</h1><p>渡辺 請求書 Team</p><button onclick="out.textContent='押した'">${name}</button><button>戻る</button><p id=out>なし</p>`, [step], { decider: picker(name, 0.99), actionTimeout: 600 });
  const out = await page.textContent('#out');
  await page.close();
  return { out, rec: recs[0] };
}

test('部品を名指しした文に、押す意味の動詞がなければ、押さずに、書き方を示して止める', async () => {
  for (const step of [
    '「契約を終える」ボタンを把握する', '「契約を終える」ボタンを吟味してください', '「契約を終える」ボタンに注目する', '「契約を終える」リンクを見届ける', '「契約を終える」のアイコンについて考える', '「契約を終える」ボタンも照合する', '契約を終えるボタンを精査する', '「契約を終える」ボタンをじっくり眺め回す', '「契約を終える」ボタンを把握する（画面の下）',
    'Read the "契約を終える" link', 'Go over the "契約を終える" button', 'Compare the "契約を終える" button with the design', 'Memorize the big "契約を終える" button', 'Please memorize the "契約を終える" button', '「契約を終える」ボタンを把握',
  ]) {
    const { out, rec } = await run('契約を終える', step);
    assert.equal(out, 'なし', step);
    assert.equal(rec.status, 'failed', step);
    assert.match(String(rec.error), /押す意味の言葉がない.*押さずに止めた.*「…をクリック」.*「…が押せる」/, step);
  }
});

test('押す意味の動詞がある文と、部品の名前だけの文は、これまでどおり押す', async () => {
  for (const step of [
    '「契約を終える」ボタンを押す', '「契約を終える」ボタンをクリックしてください', '「契約を終える」リンクを開く', '「契約を終える」リンクに進む', '「契約を終える」リンクをたどる', '「契約を終える」ボタンを選択する', '「契約を終える」アイコンに触れる', '「契約を終える」ボタンを使う', '「契約を終える」ボタンを試す', '「契約を終える」ボタンで手続きを済ませる',
    '「契約を終える」ボタン', '画面の下の「契約を終える」ボタン', '契約を終えるボタン', '「契約を終える」ボタンをぽちっと押す',
    '「契約を終える」ボタンをもう1回', '「契約を終える」ボタンを２回だけ', '「契約を終える」ボタンを必ず', '「契約を終える」ボタンをもう一度', '「契約を終える」ボタンを最後に',
    'Find the "契約を終える" button and click it', 'Look for the "契約を終える" link and tap it', 'View the "契約を終える" link', 'Please press the "契約を終える" button',
    'Use the "契約を終える" button', 'Try the "契約を終える" button', 'Follow the "契約を終える" link', 'Push the "契約を終える" button', 'the "契約を終える" button', 'Big red "契約を終える" button', 'Finish the contract with the "契約を終える" button', 'In the footer, the "契約を終える" link',
  ]) {
    const { out, rec } = await run('契約を終える', step);
    assert.equal(out, '押した', `${step} ${rec.error}`);
  }
});

test('知らない動詞でも、押す要素の名前にあれば、これまでどおり押す', async () => {
  for (const [name, step] of [
    ['リンクを印刷', '「請求書」のリンクを印刷する'], ['Embed Team', 'Embed the "Team" link'], ['リンクをコピー', '招待リンクをコピーする'], ['招待リンクを発行', '招待リンクを発行する'], ['アイコンを変更', '「渡辺」のアイコンを変更する'], ['リンクをコピー', '「請求書」のリンクをコピーしてください'], ['ボタンを追加', 'ボタンを追加する'], ['Share link', 'Share the link'], ['Copy link', 'Copy link'], ['Edit icon', 'Edit the "Team" icon'], ['Share Team', 'Please share the "Team" link'], ['リンクをコピー', '「請求書」のリンクをコピーして！'],
  ]) {
    const { out, rec } = await run(name, step);
    assert.equal(out, '押した', `${step} ${rec.error}`);
  }
  // 名指ししたものが「リンク」「アイコン」で、「」がなければ、部品ではなく中身のことがあるので、モデルに任せる
  assert.equal((await run('Get invite URL', '共有リンクを取得する')).out, '押した');
});

/** 画面を開かずに、読み方だけを見る。押すかどうかは、当たった要素の名前（name）で決まる */
const presses = (step: string, name = '契約を終える') => {
  const read = parseStep(step) as { kind: string; verb?: string };
  assert.equal(read.kind, 'click', step);
  return read.verb === undefined || isActionOf(name, read.verb);
};

test('ていねいな形や、くだけた形、英語の三人称や進行形でも、押す意味の動詞なら押す', () => {
  for (const step of [
    '「契約を終える」ボタンを使いましょうか', '「契約を終える」リンクに進もう', '「契約を終える」リンクへ飛ぼう', '「契約を終える」ボタンを選びなさい', '「契約を終える」リンクに移りましょう', '「契約を終える」リンクへいきましょう', '「契約を終える」ボタンをおしてね', '「契約を終える」ボタンを使って手続きを進める', '「契約を終える」ボタンを押して結果を受ける', '「契約を終える」ボタンを今すぐ１回お願いします', '「契約を終える」ボタンを押し直す', '「契約を終える」ボタンを押下し控えの画面を閉じる', '「契約を終える」ボタンをタップし案内を読む', '「契約を終える」ボタンをタップすることで案内を出す', '「契約を終える」ボタンを押したら案内を読む', '「契約を終える」ボタンをタップ後に案内を読む', '「契約を終える」ボタンのタップをする', '「契約を終える」ボタンの押下を実施する', '「契約を終える」ボタンに対してタップを行う', '「契約を終える」ボタンの操作を行う', '「契約を終える」ボタンをタップのうえ案内を読む', '「契約を終える」ボタンをタップ(軽く)する', '「契約を終える」ボタンを押す？',
    'Presses the "契約を終える" button', 'Using the "契約を終える" button', 'Follows the "契約を終える" link', 'Tapped the "契約を終える" icon', 'Lastly, use the "契約を終える" button', 'Carefully open the "契約を終える" link', 'Go back to the "契約を終える" link', 'Try pressing the "契約を終える" button', 'Log in with the "契約を終える" button', 'After you tap the "契約を終える" button', 'When the customer presses the "契約を終える" button', 'And a member opens the "契約を終える" link', 'Given the admin quickly tapped the "契約を終える" icon', 'When tapping the "契約を終える" button', 'As a member, I press the "契約を終える" button', 'After signing in, press the "契約を終える" button', 'Left click the "契約を終える" button', 'The user icon next to the "契約を終える" button', 'Bob taps the "契約を終える" button', 'Could you press the "契約を終える" icon', 'Then we tap the "契約を終える" button', 'Give the "契約を終える" button a tap', 'Cancel everything with the "契約を終える" button', 'Finish with the "契約を終える" link', 'Sign out from the "契約を終える" icon', 'Turn on the "契約を終える" button',
  ]) assert.ok(presses(step), step);
});

test('変える・取り込む・始めるなど、動かす意味の動詞は、要素の名前と言い方が違っても押す', () => {
  for (const [name, step] of [
    ['Remove', '「議事録」のリンクを削除する'], ['Modify', '「議事録」リンクを編集します'], ['Get URL', '「議事録」のリンクを共有してください'], ['適用中', '「新着順」ボタンに変更する'], ['新着順', '「新着順」ボタンにする'], ['星', '「星」アイコンを付ける'], ['星', '「星」アイコンを外す'], ['録画', '「録画」ボタンを開始する'], ['録画', '「録画」ボタンを止める'], ['請求書', '「請求書」リンクをダウンロードする'], ['くわしく', '「くわしく」リンクを表示する'], ['メニュー', '「メニュー」ボタンを広げる'], ['女性', '「女性」ラジオボタンを指定する'],
    ['Copy', '「議事録」のリンクをCopyする'], ['×', 'Delete the "議事録" link'], ['Start', 'Create a report from the "Start" button'], ['OK', 'Accept the "OK" button'], ['Home', 'Return to the "Home" link'], ['PDF', 'Saves the "PDF" link'], ['Details', 'Show the "Details" link'],
  ]) assert.ok(presses(step, name), `${step} → ${name}`);
});

test('押す意味の言葉があっても、文の最後の動詞が見る・確かめるものなら、押さない', () => {
  for (const step of [
    '「契約を終える」ボタンを押せるか吟味する', '「契約を終える」ボタンを押す前に吟味する', '「契約を終える」ボタンを使用者目線で吟味する', '「契約を終える」ボタンを探しに行く', '「契約を終える」ボタンを見つけ出す', '「契約を終える」ボタンを読み直す', '「契約を終える」ボタンに視線を移動する', '「契約を終える」ボタンに注意を向ける',
    '「契約を終える」ボタンの挙動を吟味する', '「契約を終える」リンクの中身を読む', '「契約を終える」ボタン（赤）を吟味する', '「契約を終える」ボタン自体を吟味する', '「契約を終える」ボタンへ注目する', '「契約を終える」ボタンだけを吟味する',
    'Study the "契約を終える" button before you press it', 'Study the open "契約を終える" button', 'Now study the "契約を終える" button', 'First, study the "契約を終える" link', 'Studies the "契約を終える" button', 'Take a photo of the "契約を終える" button', 'Go through the "契約を終える" button', 'Pay attention to the "契約を終える" button', 'Get familiar with the "契約を終える" button', 'Get the color of the "契約を終える" button', 'Log the "契約を終える" button', 'Hold off on the "契約を終える" button', 'Study all the "契約を終える" buttons', 'Then the customer notices the "契約を終える" button', 'The admin sees the "契約を終える" link', 'Save a photo of the "契約を終える" button',
    '「契約を終える」ボタンの表示確認を行う', '「契約を終える」ボタンの点検を行っておいてください', '「契約を終える」ボタンの目視点検を実施する', '「契約を終える」ボタンの動作テストを実行する', '「契約を終える」ボタンの点検をする', '「契約を終える」ボタンを押す前に中止する', '「契約を終える」ボタンを押す直前に戻る', '「契約を終える」ボタンの手前で止まる', '「契約を終える」ボタンの直前まで進む', '「契約を終える」ボタンをスキップする', '「契約を終える」ボタンの押下をスキップする', '「契約を終える」ボタンの場所をおしえて', '「契約を終える」ボタンをみつけて', '「契約を終える」ボタンを見なおす', '「契約を終える」ボタンを押した後の画面を吟味する',
  ]) assert.ok(!presses(step), step);
});

test('要素の名前の途中に、たまたま同じ字や言葉があっても、押さない', () => {
  for (const [name, step] of [
    ['履歴を抹消', '「履歴を抹消」ボタンに歴を感じる'], ['通話を終える', '「通話を終える」ボタンに目を通す'], ['受け取る', '「受け取る」ボタンを読み取る'], ['分析を終える', '「分析を終える」ボタンを分析する'], ['感想を書かない', '「感想を書かない」ボタンの感想を述べる'],
    ['Leave thread', 'Read the "Leave thread" button'], ['Drop study', 'Study the "Drop study" button'], ['Mark as read', 'Read the "Mark as read" link'], ['Take lunch', 'Take a photo of the "Take lunch" button'], ['解約する', '「解約する」ボタンの点検をする'],
  ]) assert.ok(!presses(step, name), `${step} → ${name}`);
  for (const [name, step] of [['結果を分析', '結果を分析ボタンを分析する'], ['分析する（β）', '「分析する」ボタンを分析する'], ['くわしく見る', '「くわしく見る」リンクの続きを見る'], ['→ Study now', 'Study the "Study now" link']]) assert.ok(presses(step, name), `${step} → ${name}`);
});

test('回数の言葉を並べた文でも、読むのに時間がかからない', () => {
  const at = performance.now();
  for (const gap of [' ', ' もう ']) parseStep(`「契約を終える」ボタンをよく${`${gap}2回`.repeat(24)}吟味する`);
  assert.ok(performance.now() - at < 500, `${performance.now() - at}ms`);
});

test('止めた案内は、当たった要素の名前を示す（「「議事録」リンクを吟味する」で、別の要素に当たったと分かる）', async () => {
  const { rec } = await run('契約を終える', '「契約を終える」ボタンを吟味する');
  assert.match(String(rec.error), /当たったのは「契約を終える」/);
});

test('押さずに止めた手順を、押したと覚えない（ほかの通信が続いていても、次の「クリック」を待たせない）', async () => {
  site.pages['/slow'] = () => {};
  const { page, recs } = await site.run(`<button onclick="out.textContent='押した'">申請</button><p id=out>なし</p><script>setTimeout(() => fetch('/slow', { method: 'POST' }), 600)</script>`, ['「申請」ボタンを吟味する', '1秒待つ', '「申請」ボタンをクリック'], { decider: picker('申請', 0.99), actionTimeout: 600 });
  assert.deepEqual([recs[0].status, await page.textContent('#out')], ['failed', '押した'], String(recs[2].error));
  await page.close();
});

test('部品の言葉のない文は、動詞を見ない', () => {
  for (const t of ['「出張プラン」で予約する', '「渡辺」の詳細を読む', 'お知らせを受け取る', '「請求書」メニューを見る', 'Read more', 'Compare plans']) {
    const step = parseStep(t) as { kind: string; verb?: string };
    assert.equal(step.kind, 'click', t);
    assert.equal(step.verb, undefined, t);
  }
});

test('「…に出ている」「…で設定されている」のような、いまの様子の「〜ている」「〜てある」を、押す意味の動詞と読まない', async () => {
  for (const step of [
    '「契約を終える」ボタンの右に出ている解約金を書き留める', '「契約を終える」ボタンに設定されている色を把握する', '「契約を終える」ボタンの上に出ていた注意書きを書き写す', '「契約を終える」ボタンの横に追加してある説明を吟味する', '「契約を終える」ボタンの隣に登録されている名義を照合する',
  ]) {
    const { out, rec } = await run('契約を終える', step);
    assert.equal(out, 'なし', step);
    assert.match(String(rec.error), /押す意味の言葉がない/, step);
  }
  // 「〜て」のあとに、別の動作が続く文は、これまでどおり押す
  for (const step of ['「契約を終える」ボタンを押して手続きを進める', '「契約を終える」ボタンを使って解約を済ませる', '「契約を終える」リンクを開いて中身を読む', '右に出ている「契約を終える」ボタンを押す', '「契約を終える」アイコンの下に出ているメニューを開く', '有効になっている「契約を終える」ボタンをクリックする']) assert.equal((await run('契約を終える', step)).out, '押した', step);
});
