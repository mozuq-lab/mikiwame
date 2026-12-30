// 手順の操作で開いたダイアログ（確認や編集の画面）には、手順に答えを書いてもらう。自動で閉じるのは、ひとりでに出たものと、知らせるだけのもの
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocatorCache } from '../src/cache.ts';
import { OwnDialogs, isNotice } from '../src/own-dialog.ts';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import type { Decider, DecisionRequest } from '../src/decider.ts';

let site: Site;
let dir: string;
before(async () => {
  site = await openSite();
  dir = mkdtempSync(join(tmpdir(), 'own-dialog-'));
});
after(async () => {
  await site.close();
  rmSync(dir, { recursive: true, force: true });
});

/** 裏に「ヘルプ」、前に opener で開くダイアログ（body）がある画面 */
const page = (open: string, body: string, script = '') => `<main><h1>店</h1><button onclick="nav.textContent='ヘルプへ'">ヘルプ</button><button onclick="${script || 'd.showModal()'}">${open}</button><p id=nav></p><p id=out>そのまま</p></main><dialog id=d aria-labelledby=t>${body}</dialog>`;
const ask = (title: string, text: string, yes: string, no: string) => `<h2 id=t>${title}</h2><p>${text}</p><button onclick="out.textContent='実行';d.close()">${yes}</button><button onclick="d.close()">${no}</button>`;
/** 裏の「ヘルプ」があればそれを、なければ（ダイアログを閉じるボタンを聞かれたら）name を選ぶモデル */
const model = (name: string) => picker((c) => Object.keys(c).find((k) => c[k].includes('「ヘルプ」')) ?? Object.keys(c).find((k) => c[k].includes(name)), 0.99);
/** 入力の手順では「覚え書き」の欄を、「明細」をクリックする手順では「明細」を、ほかの手順では model(name) と同じに選ぶモデル */
const writer = (name: string): Decider => {
  const [field, list, rest] = [picker('「覚え書き」', 0.99), picker('「明細」', 0.99), model(name)];
  const asked = (req: DecisionRequest, step: string) => JSON.stringify(req.questions).includes(step);
  return { ...rest, decide: (req) => (asked(req, 'と入力') ? field : asked(req, '「明細」をクリック') ? list : rest).decide(req) };
};
const both = `out.textContent + '|' + nav.textContent`;

test('手順で開いた確認は、次の手順が裏の要素を指していても、どのボタンも押さずに止まり、ボタンの名前を知らせる', async () => {
  for (const [open, title, text, yes, no] of [
    ['申し込みをキャンセル', '見学の申し込み', '見学の申し込みをキャンセルしますか？', 'キャンセルする', '申し込みを続ける'],
    ['会費を支払う', '会費の支払い', '会費 5,000円を支払います。よろしいですか？', '支払う', '戻る'],
    ['記事を公開', '記事の公開', 'この記事を全員に公開します。', '公開する', 'あとにする'],
  ]) for (const pick of [yes, no]) {
    const { recs, page: p } = await site.run(page(open, ask(title, text, yes, no)), [`「${open}」をクリック`, '「ヘルプ」をクリック'], { decider: model(`「${pick}」`), actionTimeout: 500 });
    assert.equal(recs[0].status, 'passed', recs[0].error);
    assert.equal(recs[1].status, 'failed', `${open} ${pick}`);
    assert.match(String(recs[1].error), new RegExp(`手順で開いたダイアログ「${title}」.*「${yes}」「${no}」`));
    assert.equal(await p.evaluate(both), 'そのまま|');
    assert.equal(await p.evaluate(`d.open`), true);
    await p.close();
  }
});

test('ひとりでに出たお知らせは、前と同じに閉じて進む', async () => {
  const popup = `<h2 id=t>メルマガ登録で10%オフ</h2><input placeholder="メールアドレス"><button onclick="out.textContent='登録';d.close()">登録する</button><button aria-label="閉じる" onclick="d.close()">×</button>`;
  for (const [ms, steps] of [[0, []], [150, ['400ミリ秒待つ']], [150, ['「ヘルプ」が表示されている', '400ミリ秒待つ']]] as const) {
    const { recs, page: p } = await site.run(`${page('開く', popup)}<script>setTimeout(()=>d.showModal(),${ms})</script>`, [...steps, '「ヘルプ」をクリック'], { decider: model('「閉じる」'), actionTimeout: 1000 });
    assert.equal(recs.at(-1)!.status, 'passed', recs.at(-1)!.error);
    assert.equal(await p.evaluate(both), 'そのまま|ヘルプへ');
    await p.close();
  }
});

test('手順で開いたものでも、閉じるボタンしかない、知らせるだけのものは閉じる', async () => {
  for (const [body, pick] of [[`<h2 id=t>完了</h2><p>保存しました。</p><button onclick="d.close()">OK</button>`, 'OK'], [`<h2 id=t>ご案内</h2><p>1月5日は休みです。</p><button aria-label="閉じる" onclick="d.close()">×</button><button onclick="d.close()">閉じる</button>`, '閉じる']]) {
    const { recs, page: p } = await site.run(page('保存', body), ['「保存」をクリック', '「ヘルプ」をクリック'], { decider: model(`「${pick}」`), actionTimeout: 1000 });
    assert.equal(recs[1].status, 'passed', recs[1].error);
    assert.equal(await p.evaluate(both), 'そのまま|ヘルプへ');
    await p.close();
  }
});

test('閉じるボタンしかなくても、答えを聞いているもの・欄のあるもの・中身を読み込んでいるものは、閉じずに止まる', async () => {
  for (const [name, body] of [
    ['聞いている', `<h2 id=t>予約の取り消し</h2><p>予約を取り消します。よろしいですか？</p><button onclick="out.textContent='実行';d.close()">OK</button>`],
    ['欄がある', `<h2 id=t>住所の変更</h2><label>住所 <input></label><button onclick="d.close()">閉じる</button>`],
    ['読み込み中', `<h2 id=t>会員の編集</h2><p>読み込み中</p><button onclick="d.close()">閉じる</button>`],
    ['中身がまだない', `<h2 id=t>会員の編集</h2><div aria-busy=true></div><button onclick="d.close()">閉じる</button>`],
    ['ほかの動きがある', `<h2 id=t>確認</h2><p>内容を確かめてください。</p><button onclick="out.textContent='実行';d.close()">次へ</button><button onclick="d.close()">閉じる</button>`],
  ]) {
    const { recs, page: p } = await site.run(page('開く', body), ['「開く」をクリック', '「ヘルプ」をクリック'], { decider: model('「閉じる」'), actionTimeout: 500 });
    assert.equal(recs[1].status, 'failed', name);
    assert.match(String(recs[1].error), /手順で開いたダイアログ/, name);
    assert.equal(await p.evaluate(both), 'そのまま|', name);
    await p.close();
  }
});

/** 開いてから late ミリ秒で、欄が出る編集画面。裏にも同じ名前の欄がある */
const edit = (late: number) => `<main><h1>会員</h1><label>氏名 <input id=back></label><button onclick="d.showModal();setTimeout(()=>{inner.innerHTML='<label>氏名 <input id=front></label><button>保存</button>'},${late})">編集</button></main><dialog id=d aria-label="会員の編集"><h2>会員の編集</h2><div id=inner>読み込み中</div><button onclick="d.close()">閉じる</button></dialog>`;

test('手順で開いた画面の中身が遅れて出るときは、裏の同じ名前の欄を使わずに、出るのを待つ', async () => {
  const cache = new LocatorCache(join(dir, 'late.json'));
  for (const [late, seed] of [[1500, false], [1500, true], [0, true], [3600, false]] as const) {
    // 前に、裏の欄を覚えていても同じ
    if (seed) await site.run(edit(0), ['「氏名」に「山田」と入力'], { decider: picker('氏名', 0.99), cache, useCache: true });
    const { recs, page: p } = await site.run(edit(late), ['「編集」をクリック', '「氏名」に「山田」と入力'], { decider: picker('氏名', 0.99), actionTimeout: 6000, ...(seed ? { cache, useCache: true } : {}) });
    assert.equal(recs[1].status, 'passed', recs[1].error);
    assert.equal(await p.evaluate(`back.value + '|' + front.value`), '|山田');
    await p.close();
  }
});

test('手順で開いた画面の中の、描き直す一覧でも、覚えた要素を画面に入れてから、もう一度名前を確かめる', async () => {
  const html = (name: string, late: number) => `<main><h1>会員</h1><button onclick="d.showModal()">一覧を開く</button><p id=out>-</p></main><dialog id=d aria-label="一覧" style="height:300px;overflow:auto" onscroll="setTimeout(()=>{slot.textContent='${name}'},${late})"><h2>一覧</h2><input aria-label="検索"><div style="height:1600px">上の部分</div><button id=slot data-testid="slot-0" onclick="out.textContent='「'+this.textContent+'」を押した'">詳細</button><div style="height:500px"></div></dialog>`;
  for (const [name, late] of [['削除', 0], ['全員に送信', 0], ['全員に送信', 60]] as const) {
    const cache = new LocatorCache(join(dir, `slot-${name}-${late}.json`));
    const steps = ['「一覧を開く」をクリック', '「詳細」をクリック'];
    const seen = await site.run(html('詳細', 0), steps, { decider: picker('「詳細」', 0.99), cache, actionTimeout: 1500 });
    assert.equal(await seen.page.textContent('#out'), '「詳細」を押した', seen.recs[1].error);
    const { recs, page: p } = await site.run(html(name, late), steps, { decider: picker((c) => Object.keys(c).find((k) => c[k].includes('該当する要素がない')), 0.99), cache, actionTimeout: 1500 });
    assert.equal(await p.textContent('#out'), '-', name);
    assert.equal(recs[1].status, 'failed');
    await Promise.all([seen.page.close(), p.close()]);
  }
});

test('手順で開いた画面が前にあれば、裏にしかない名前のボタンは押さない', async () => {
  const html = `<main><h1>設定</h1><button onclick="out.textContent='裏の保存'">保存</button><button onclick="d.showModal()">住所を変える</button><p id=out>-</p></main><dialog id=d aria-label="住所の変更"><label>住所 <input></label><button onclick="out.textContent='登録';d.close()">住所を登録</button><button onclick="d.close()">閉じる</button></dialog>`;
  const { recs, page: p } = await site.run(html, ['「住所を変える」をクリック', '「保存」をクリック'], { decider: picker('「保存」', 0.99), actionTimeout: 500 });
  assert.equal(recs[1].status, 'failed');
  assert.match(String(recs[1].error), /手順で開いたダイアログ「住所の変更」/);
  assert.equal(await p.textContent('#out'), '-');
});

test('押したあと、サーバーの返事を待ってから出た確認や入力の画面も、手順で開いたものとみなす', async () => {
  const form = '<h2 id=t>連絡先</h2><label>内線 <input></label><button onclick="out.textContent=\'実行\';d.close()">登録</button><button onclick="d.close()">閉じる</button>';
  const said = '<h2 id=t>年会費のお支払い</h2><p>会員 80名に請求書を配ります。</p><button onclick="out.textContent=\'実行\';d.close()">配る</button><button onclick="d.close()">閉じる</button>';
  const reply = (ms: number) => new Promise((r) => setTimeout(r, ms));
  site.pages['/check'] = async (_, res) => { await reply(1100); res.end('{}'); };
  site.pages['/then'] = async (_, res) => { await reply(300); res.end('{}'); };
  // 返事を待ってから出す。返事を見て、もう一度聞いてから出す
  for (const [body, open] of [[form, `fetch('/check').then((r)=>r.json()).then(()=>d.showModal())`], [said, `fetch('/check').then(()=>fetch('/then')).then(()=>d.showModal())`], [said, `setTimeout(()=>d.showModal(),200)`]]) {
    const { recs, page: p } = await site.run(page('進める', body, `out.title='確かめています';${open}`), ['「進める」をクリック', '1800ミリ秒待つ', '「ヘルプ」をクリック'], { decider: model('「閉じる」'), actionTimeout: 500 });
    assert.match(String(recs[2].error), /手順で開いたダイアログ/, open);
    assert.equal(await p.evaluate(both), 'そのまま|');
    await p.close();
  }
});

test('広告やメールの言葉があっても、押してすぐ出た確認は、手順で開いたものとみなす', async () => {
  // 覆いを薄く出してから中身を出す部品は、0.15秒ほど遅れる
  for (const [open, body, ms] of [
    ['次へ', ask('割引の設定', '全商品を20%OFFにします。よろしいですか？', '割り引く', '戻る'), 0],
    ['次へ', ask('アンケート', '会員 300名にアンケートを配ります。', '配る', '戻る'), 160],
    ['クーポンを選ぶ', ask('クーポン', '使うクーポンを選んでください。', '使う', '戻る'), 0],
    ['Continue', ask('Send the newsletter?', 'It goes to 40 subscribers.', 'Send', '戻る'), 0],
  ] as const) {
    const { recs, page: p } = await site.run(page(open, body, ms ? `setTimeout(()=>d.showModal(),${ms})` : ''), [`「${open}」をクリック`, '300ミリ秒待つ', '「ヘルプ」をクリック'], { decider: model('「戻る」'), actionTimeout: 500 });
    assert.match(String(recs[2].error), /手順で開いたダイアログ/, open);
    assert.equal(await p.evaluate(both), 'そのまま|', open);
    await p.close();
  }
});

test('画面が固まって見るのが遅れても、押してすぐ出た確認は、手順で開いたものとみなす', async () => {
  const body = ask('棚おろしの締め', '締めたあとは、数を直せません。', '締める', '戻る');
  const heavy = (ms: number) => `const t=performance.now();while(performance.now()-t<${ms});`;
  site.pages['/count'] = (_, res) => void setTimeout(() => res.end('{}'), 200);
  for (const [i, open] of [`d.showModal();${heavy(450)}`, `${heavy(700)}d.showModal()`, `fetch('/count').then(()=>{d.showModal();${heavy(500)}})`].entries()) {
    const { recs, page: p } = await site.run(page('締める画面へ', body, open), ['「締める画面へ」をクリック', '900ミリ秒待つ', '「ヘルプ」をクリック'], { decider: model('「戻る」'), actionTimeout: 500 });
    assert.match(String(recs[2].error), /手順で開いたダイアログ/, `${i} ${recs[2].error}`);
    assert.equal(await p.evaluate(both), 'そのまま|', open);
    await p.close();
  }
});

test('処理中の箱が消えてから出た確認や、間に別の手順をはさんで返事が来た確認も、手順で開いたものとみなす', async () => {
  const body = ask('振り込みの内容', '3件、合計 48,000円', '振り込む', '戻る');
  site.pages['/soon'] = (_, res) => void setTimeout(() => res.end('{}'), 600);
  // 操作のあと、画面が落ち着くのを待つ長さ（3秒ほど）より遅い返事
  site.pages['/bank'] = (_, res) => void setTimeout(() => res.end('{}'), 5000);
  const busy = `w.showModal();setTimeout(()=>w.close(),900);setTimeout(()=>d.showModal(),1000)`;
  for (const [open, steps] of [
    [busy, ['1300ミリ秒待つ']],
    [`st.textContent='確かめています';fetch('/bank').then(()=>d.showModal())`, ['「覚え書き」に「月末」と入力', '「戻る」と表示されるまで待つ']],
    // 返事を見て、もう一度聞く間に、別のボタンを押す
    [`st.textContent='確かめています';fetch('/soon').then(()=>fetch('/bank')).then(()=>d.showModal())`, ['700ミリ秒待つ', '「明細」をクリック', '「戻る」と表示されるまで待つ']],
  ] as const) {
    // 入力をはさむと、たずねる文があるものだけ
    const html = `${page('振り込みへ', steps[0].includes('入力') ? body.replace('48,000円', '48,000円を振り込みますか？') : body, open).replace('<p id=nav>', '<p id=st></p><label>覚え書き <input></label><button onclick="st.textContent=\'3件\'">明細</button><p id=nav>')}<dialog id=w><p>処理中です…</p></dialog>`;
    const { recs, page: p } = await site.run(html, ['「振り込みへ」をクリック', ...steps, '「ヘルプ」をクリック'], { decider: writer('「戻る」'), actionTimeout: 500 });
    assert.deepEqual(recs.slice(0, -1).map((r) => r.error), recs.slice(1).map(() => undefined));
    assert.match(String(recs.at(-1)!.error), /手順で開いたダイアログ/, `${open} ${recs.map((r) => r.error)}`);
    assert.equal(await p.evaluate(both), 'そのまま|', open);
    await p.close();
  }
});

test('前に閉じたお知らせと同じ要素を使い回した確認も、手順で開いたものとみなす', async () => {
  const html = `<main><h1>店</h1><button onclick="nav.textContent='ヘルプへ'">ヘルプ</button><button onclick="t.textContent='会費の支払い';msg.textContent='支払いますか？';yes.hidden=false;d.showModal()">会費を支払う</button><p id=nav></p><p id=out>そのまま</p></main><dialog id=d aria-labelledby=t><h2 id=t>お知らせ</h2><p id=msg>冬季休業のお知らせです。</p><button id=yes hidden onclick="out.textContent='実行';d.close()">支払う</button><button onclick="d.close()">閉じる</button></dialog><script>d.showModal()</script>`;
  let first = true;
  const decider = picker((c) => {
    const id = (name: string) => Object.keys(c).find((k) => c[k].includes(`「${name}」`));
    if (!id('ヘルプ')) return id('閉じる');
    const at = id(first ? '会費を支払う' : 'ヘルプ');
    first = false;
    return at;
  }, 0.99);
  const { recs, page: p } = await site.run(html, ['「会費を支払う」をクリック', '「ヘルプ」をクリック'], { decider, actionTimeout: 800 });
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.equal(recs[0].dismissed?.length, 1);
  assert.equal(recs[1].status, 'failed');
  assert.match(String(recs[1].error), /手順で開いたダイアログ「会費の支払い」/);
  assert.equal(await p.evaluate(both), 'そのまま|');
});

test('押して移った先の画面に出たお知らせは、ひとりでに出たものとみなして閉じる（読み込み直さずに画面を替えるサイトも）', async () => {
  const popup = `<dialog id=d aria-labelledby=t><h2 id=t>キャンペーン</h2><p>ポイント5倍です。</p><button onclick="out.textContent='実行';d.close()">くわしく見る</button><button onclick="d.close()">閉じる</button></dialog>`;
  site.pages['/next'] = `<main><h1>次の画面</h1><button onclick="nav.textContent='ヘルプへ'">ヘルプ</button><p id=nav></p><p id=out>そのまま</p></main>${popup}<script>d.showModal()</script>`;
  const spa = `<main id=m><h1>トップ</h1><button onclick="history.pushState(0,'','/list');m.innerHTML='<h1>一覧</h1><button onclick=&quot;nav.textContent=\\'ヘルプへ\\'&quot;>ヘルプ</button><p id=nav></p><p id=out>そのまま</p>';d.showModal()">進む</button></main>${popup}`;
  for (const html of [`<h1>トップ</h1><a href="/next">進む</a>`, spa]) {
    const { recs, page: p } = await site.run(html, ['「進む」をクリック', '「ヘルプ」をクリック'], { decider: model('「閉じる」'), actionTimeout: 1000 });
    assert.equal(recs[1].status, 'passed', recs[1].error);
    assert.equal(await p.evaluate(both), 'そのまま|ヘルプへ');
    await p.close();
  }
});

test('押したあと、画面が落ち着くのを待つ間に、時間で出た案内は、マウスの下に出ても、手順で開いたものとみなさない', async () => {
  site.pages['/slow'] = async (_, res) => { await new Promise((r) => setTimeout(r, 1500)); res.end('{}'); };
  const { recs, page: p } = await site.run(page('並べ替え', '<h2 id=t>お困りですか？</h2><p>担当者と話しますか？</p><button onclick="out.textContent=\'実行\';d.close()">話す</button><button onclick="d.close()">閉じる</button>', `out.title='並べた';fetch('/slow');setTimeout(()=>d.showModal(),800)`), ['「並べ替え」をクリック', '「ヘルプ」をクリック'], { decider: model('「閉じる」'), actionTimeout: 1000 });
  assert.equal(recs[1].status, 'passed', recs[1].error);
  assert.equal(await p.evaluate(both), 'そのまま|ヘルプへ');
  await p.close();
});

test('手順で開いたダイアログから、次の画面に移ったあとに出たお知らせは、ひとりでに出たもの', async () => {
  const p = await site.browser.newPage();
  site.pages['/apply'] = '<h1>申し込み</h1>';
  await p.goto(`${site.base}/apply`);
  const box = (name: string) => `<div role=dialog aria-modal=true aria-label="${name}"><button>閉じる</button></div>`;
  const put = (h: string, html: string, path: string) => p.evaluate(([a, b, c]) => { history.pushState(0, '', c); document.body.innerHTML = `<h1>${a}</h1>${b}`; }, [h, html, path]);
  await put('申し込み', '', '/a');
  const own = new OwnDialogs(1000);
  await own.before(p);
  await put('申し込み', box('内容の確認'), '/a');
  await own.after(p);
  assert.equal((await own.front(p))?.title, '内容の確認');
  await put('受付の結果', box('春の催し'), '/b');
  assert.equal(await own.front(p), undefined);
  // 前の画面で押したときの返事が、移ったあとに来たのと同時でも
  site.pages['/late'] = (_, res) => void setTimeout(() => res.end('{}'), 900);
  await put('申し込み', '', '/a');
  await own.sort(p);
  await own.before(p);
  const reply = p.evaluate(() => fetch('/late').then((r) => r.text()));
  await own.after(p);
  for (const name of ['棚', '']) {
    await own.before(p);
    if (name) await put(name, '', '/c');
    await own.after(p);
  }
  await reply;
  await put('棚', box('夏の催し'), '/c');
  assert.equal(await own.front(p), undefined);
  // お知らせが出た直後に操作して、確認に替わったとき
  await p.waitForTimeout(400);
  await put('棚', box('秋の催し'), '/c');
  await own.before(p);
  await put('棚', box('注文の確認'), '/c');
  await own.after(p);
  assert.equal((await own.front(p))?.title, '注文の確認');
  await p.close();
});

test('手順に答えを書いてあれば、前と同じに進む', async () => {
  const { recs, page: p } = await site.run(page('会費を支払う', ask('会費の支払い', '支払いますか？', '支払う', '戻る')), ['「会費を支払う」をクリック', '「戻る」をクリック', '「ヘルプ」をクリック']);
  assert.deepEqual(recs.map((r) => r.status), ['passed', 'passed', 'passed'], recs.map((r) => r.error).join(' / '));
  assert.equal(await p.evaluate(both), 'そのまま|ヘルプへ');
});

test('手順で開いたダイアログの要素が、中身を読み込んで作り直されても、手順で開いたものとみなす', async () => {
  const p = await site.browser.newPage();
  const box = (id: string) => `<div role=dialog aria-modal=true aria-label="会員の編集" id=${id}><label>氏名 <input></label><button>保存</button></div>`;
  await p.setContent('<h1>会員</h1><div id=root></div>');
  const own = new OwnDialogs(1000);
  await own.before(p);
  await p.evaluate((html) => { document.querySelector('#root')!.innerHTML = html; }, box('a'));
  await own.after(p);
  assert.equal((await own.front(p))?.title, '会員の編集');
  await p.evaluate((html) => { document.querySelector('#root')!.innerHTML = html; }, box('b'));
  assert.equal((await own.front(p))?.title, '会員の編集');
  await p.waitForTimeout(400);
  await p.evaluate((html) => { document.querySelector('#root')!.innerHTML = html; }, box('b2'));
  assert.equal((await own.front(p))?.title, '会員の編集');
  // 閉じたあとに、ひとりでに出たものは違う
  await p.evaluate(() => { document.querySelector('#root')!.innerHTML = ''; });
  await own.sort(p);
  await p.waitForTimeout(400);
  await p.evaluate((html) => { document.querySelector('#root')!.innerHTML = html; }, box('c'));
  assert.equal(await own.front(p), undefined);
  await p.close();
});

test('入力やマウスを乗せて開いた確認も、たずねる文があれば、手順で開いたものとみなす', async () => {
  const body = ask('自動更新', '自動更新を申し込みますか？', '申し込む', 'やめる');
  const field = (attr: string) => page('開く', body).replace('<p id=nav>', `<label>数量 <input ${attr}></label><button onmouseenter="d.showModal()">自動更新</button><p id=nav>`);
  for (const [html, steps] of [
    [field(`oninput="d.showModal()"`), ['「数量」に「50」と入力', '「ヘルプ」をクリック']], [field(''), ['「自動更新」にマウスを乗せる', '「ヘルプ」をクリック']],
  ] as [string, string[]][]) {
    const { recs, page: p } = await site.run(html, steps, { decider: model('「申し込む」'), actionTimeout: 500 });
    assert.match(String(recs.at(-1)!.error), /手順で開いたダイアログ/, steps.join(' → '));
    assert.equal(await p.evaluate(both), 'そのまま|');
    await p.close();
  }
});

test('キーを押して開いた確認も、手順で開いたものとみなす', async () => {
  const body = ask('会費の支払い', '会費 5,000円を支払います。よろしいですか？', '支払う', '戻る');
  const { recs, page: p } = await site.run(`${page('開く', body)}<script>onkeydown=(e)=>{if(e.key==='F2')d.showModal()}</script>`, ['F2キーを押す', '「ヘルプ」をクリック'], { decider: model('「支払う」'), actionTimeout: 500 });
  assert.equal(recs[0].status, 'passed', recs[0].error);
  assert.match(String(recs[1].error), /手順で開いたダイアログ/);
  assert.equal(await p.evaluate(both), 'そのまま|');
  await p.close();
});

test('知らせるだけのダイアログかを、ボタンの名前と文で決める', () => {
  const f = (said: string, buttons: string[], more = {}) => isNotice({ title: '', said, buttons, fields: false, busy: false, ...more });
  for (const [said, buttons] of [['保存しました', ['OK']], ['1月5日は休みです', ['×', '閉じる']], ['お知らせします。明日から冬季営業です', ['OK']], ['予約を取り消します', ['閉じる']], ['Saved', ['Close', 'close-icon']],
    // 済んだことを言っていれば、このあとのことが書いてあってもよい
    ['受付完了。確認のメールをお送りします', ['OK']], ['登録しました。担当者よりご連絡いたします', ['OK']], ['Thank you. A receipt will be sent', ['OK']], ['該当する商品がありません', ['OK']],
    // いまの様子を言うもの
    ['ただいま混み合っています', ['OK']], ['この番号は使われております', ['OK']], ['形が正しくありません', ['OK']], ['ファイルが大きすぎます', ['OK']], ['暗証番号が違います', ['OK']], ['5分後に届きます。受け付けました', ['OK']], ['半角で入れてください', ['OK']],
    ['保存しました', ['Close this dialog']], ['保存しました', ['ダイアログを閉じる', 'OK']], ['保存しました', ['詳しくはこちら', '閉じる']]] as const) assert.equal(f(said, [...buttons]), true, said);
  // 題だけのもの
  for (const title of ['保存しました', '送信が完了しました', 'Saved!']) assert.equal(f('', ['OK'], { title }), true, title);
  for (const title of ['削除', '確認', '保存しますか？', '読み込み中']) assert.equal(f('', ['OK'], { title }), false, title);
  for (const [said, buttons, more] of [
    ['お知らせを送信します', ['OK']], ['よろしいですか？', ['OK', '×']], ['内容を確かめてください', ['次へ', '閉じる']], ['保存しました', []], ['', ['閉じる']],
    // これからすることや、元に戻せないことを言う文は、「OK」も「×」も答え
    ...['この操作は取り消せません。', '変更は、すぐにサイトに反映されます。', '入力中の内容は失われます。', 'ログインできなくなります。', '月額 5,000円（税込）', '対象の300名に、メールでご案内します。', '全会員にお知らせします。', '確認すると、承認済みになります。', '入力が完了しました。OKで送信します。', '口座から引き落としを行います。', '下書きが消えます。', '配信を止めます。', '夜間の設定に切り替えます。', '書類を先方へ渡します。',
      'You are about to close the shop.', 'We will email 300 people.', 'We’ll charge your card.',
      'This action cannot be undone.', 'Your card is charged $20 today.', 'Importing replaces all existing contacts.'].flatMap((said): [string, string[]][] => [[said, ['OK', '×']], [said, ['了解しました']]]),
    ['保存しました', ['詳しくはこちら']], ['Loading…', ['Close']],
    ['保存しました', ['閉じる'], { fields: true }], ['保存しました', ['閉じる'], { busy: true }],
  ] as [string, string[], object?][]) assert.equal(f(said, buttons, more), false, said);
});

test('［OK］だけの箱は、済んだことか、いまの様子を言っていると分かるときだけ、知らせとみなす', () => {
  const f = (title: string, said: string) => isNotice({ title, said, buttons: ['OK'], fields: false, busy: false });
  for (const [title, said] of [
    // お礼や、途中まで済んだことを言ってから、これからすることを言う
    ['お申し込み', 'ご記入ありがとうございます。この内容で契約を結びます。'], ['', '宛先を読み取りました。続けて 80名に案内状を発送します。'], ['', '点検が完了しました。古い記録を消去します。'], ['', '見積を確認しました。月額 900円になります。'],
    ['', '照合が完了しました。確定後は取り消せません。'], ['', 'エラーのある列を飛ばして取り込みます。'], ['', '失敗した分をやり直します。'], ['', 'この審査を完了します。'], ['', '重なりはありません。取引先をまとめます。'],
    ['Renew', 'Thank you for choosing us. We will bill your card.'], ['', 'Draft saved. It will go live for everyone.'], ['', 'ありがとうございます。明日から有料の会員になります。'], ['', '点検が完了しました。確定後は変更できません。'], ['', 'Post updated. Notify all followers'], ['', '宛先を保存しましたので、全文を発送します。'], ['', 'Pay with the saved card'],
    // することの名前だけ
    ['', '古い記録 40件の消去'], ['', '契約を結ぶ'], ['契約の更新', '契約の更新'], ['', '内容をご確認ください。'], ['', 'Archive all messages'], ['', 'まもなく全員に公開しようとしています。'],
  ]) assert.equal(f(title, said), false, `${title}｜${said}`);
  for (const [title, said] of [
    ['', '下書きを保存しました。一覧に戻ります。'], ['', '申請を受け付けました。結果はメールでお送りします。'], ['受付', '受付が完了しました。受付番号 K-77'], ['', '名前を変更しました。反映まで少し時間がかかります。'],
    ['通信エラー', 'サーバーにつながりません。'], ['', 'お問い合わせありがとうございます。確認のメールをお送りします。'], ['', '貸し出し中です。'], ['', '品名を入力してください。'], ['', 'ご来店ありがとうございます。'], ['', 'ほかの人が開いています。'], ['', '読み取れるのは 20枚までです。'],
    ['', 'Your booking was updated. You will receive a confirmation by email.'], ['', 'This name is already taken.'], ['', 'Please choose a date.'],
  ]) assert.equal(f(title, said), true, `${title}｜${said}`);
});

test('済んだと言っている［OK］だけの箱は、残りの文に、これから手をくだすことがなければ、知らせとみなす', () => {
  const f = (title: string, said: string) => isNotice({ title, said, buttons: ['OK'], fields: false, busy: false });
  for (const [title, said] of [
    ['', '写真を取り込みました。アルバムから見られます。'], ['', '席を確保しました。料金は 2,400円です。'], ['', 'お支払いを受け付けました。金額：5,600円'],
    ['', '在庫を更新しました。店舗の画面には翌朝から表示されます。'], ['', '招待を送りました。届いていないときは、宛先をご確認ください。'], ['', '貸し出しを延長しました 返却日は1月20日です'],
    ['', '履歴を消しました。元に戻せません。'], ['', '問い合わせを受け付けました。担当よりお電話を差し上げます。'], ['', 'この内容で登録しました。'], ['', '下書きを保存しました。この内容では申請できません。'], ['', '記録を保存しました 一覧に戻ります'], ['', '申請を受け付けました。よろしくお願いいたします。'], ['', '2,400円を払い戻しました。'], ['', '設定を保存しました。料金表は来月から改定されます。'],
    ['返却の確認', '返却を登録しました。'], ['入力の確認', '電話番号は半角で入力してください。'], ['読み取り結果', '成功 41件 失敗 3件'], ['検索', '該当 0件'], ['', '期限切れ'],
    ['', 'Photo uploaded.'], ['', 'Reservation cancelled. Your refund is on its way.'], ['', 'Bag updated. Total: $48.00'], ['', 'Payment declined. Try another card.'], ['', "Invite sent. We'll let you know when they join."],
  ]) assert.equal(f(title, said), true, `${title}｜${said}`);
  for (const [title, said] of [
    // 題が、これからすること
    ['棚卸しを締めます', 'ご協力ありがとうございます。'], ['延長の確定', '返却日は1月20日です。'], ['Remove member', 'Kim is an editor.'],
    // ボタンを押すように、この内容で進めるように、頼む文
    ['', '貸し出しを確定するには、「OK」を押してください。'], ['', 'Click OK to start the transfer.'], ['', '以下の内容で申し込んでください。'],
    // 済んだのは、準備だけ
    ['', '送料を計算しました。注文が確定になります。'], ['', '名簿を確認しました。案内が全員に届きます。'], ['', '点検が完了しました。案内が全員に届きます。'], ['', 'ご登録ありがとうございます。来月から課金されます。'], ['', 'Your booking is ready to be sent.'], ['', '4 photos selected. They will be deleted.'], ['Delete', '4 photos selected.'],
    // 済んだことのあとに、これから手をくだすこと
    ['', '下書きを保存しました。続けて公開します。'], ['', '変更を保存しました この内容で公開します'], ['', '履歴を保存しました。古い記録を削除'], ['', '残高を照会しました。引き落としを行います。'], ['', 'Draft saved. It will be published to all members.'],
    ['', 'Draft saved. This sends it to all members.'], ['', 'Checks passed. Sending to all members.'], ['', '見積を保存しました。確定後は直せません。'], ['', 'Payment required.'], ['', 'Files to be deleted'], ['会員をやめます', '長い間ありがとうございました。'],
  ]) assert.equal(f(title, said), false, `${title}｜${said}`);
});

test('読み込み直さずに移った先に出たお知らせや、入力の控えを送ったあとに出たお知らせは、前の操作で開いたものとみなさない', async () => {
  site.pages['/news'] = (_, res) => void setTimeout(() => res.end('{}'), 5000);
  const news = ask('春の売り出し', '新しい上着が入りました。', '見る', '閉じる');
  const more = (html: string, input = '') => html.replace('<p id=nav>', `<label>覚え書き <input ${input}></label><button onclick="st.textContent='3件'">明細</button><p id=st></p><p id=nav>`);
  const load = `fetch('/news').then(()=>d.showModal())`;
  await Promise.all(([
    [more(page('棚を見る', news, `history.pushState(0,'','?tana');document.querySelector('h1').textContent='棚';${load}`)), '「棚を見る」をクリック'],
    [more(page('棚を見る', news), `oninput="${load}"`), '「覚え書き」に「紺」と入力'],
  ] as const).map(async ([html, first], i) => {
    const { recs, page: p } = await site.run(html, [first, '「明細」をクリック', '「春の売り出し」と表示されるまで待つ', '「ヘルプ」をクリック'], { path: `/news${i}`, decider: writer('「閉じる」'), actionTimeout: 1000 });
    assert.deepEqual(recs.map((r) => r.error), [undefined, undefined, undefined, undefined], first);
    assert.equal(await p.evaluate(both), 'そのまま|ヘルプへ');
    await p.close();
  }));
});

test('定期的に通信している画面で、入力のあとに時間で出た案内は、前のクリックで開いたものとみなさない', async () => {
  site.pages['/tick'] = (_, res) => void setTimeout(() => res.end('{}'), 60);
  const body = ask('春の売り出し', '新しい上着が入りました。', '見る', '閉じる');
  const html = page('棚を見る', body, `setInterval(()=>fetch('/tick'),150)`).replace('<p id=nav>', '<label>覚え書き <input oninput="setTimeout(()=>d.showModal(),900)"></label><p id=nav>');
  const { recs, page: p } = await site.run(html, ['「棚を見る」をクリック', '100ミリ秒待つ', '「覚え書き」に「紺」と入力', '1500ミリ秒待つ', '「ヘルプ」をクリック'], { decider: writer('「閉じる」'), actionTimeout: 1000 });
  assert.equal(recs[4].status, 'passed', recs.map((r) => r.error).join(' / '));
  assert.equal(await p.evaluate(both), 'そのまま|ヘルプへ');
  await p.close();
});

/** 押したあと ms ミリ秒で、時間で出る案内（body）が出る画面 */
const timed = (ms: number, body: string) => page('買い物かごに入れる', body, `n.textContent='1点';setTimeout(()=>d.showModal(),${ms})`).replace('<p id=nav>', '<p id=n>0点</p><p id=nav>');

test('操作のあとに、時間で出た案内は、たずねる文や入力の欄があっても、手順で開いたものとみなさずに閉じて進む', async () => {
  const mail = '<h2 id=t>新着を毎週お送りします</h2><label>メール <input></label><button onclick="out.textContent=\'実行\';d.close()">申し込む</button><button onclick="d.close()">とじる</button>';
  for (const [ms, body, no] of [
    [500, ask('お手伝いしましょうか？', '係の者が、文字でお答えします。', '話す', 'あとで'), 'あとで'],
    [700, ask('Cookie の利用', '当サイトは、使いやすさのために Cookie を使います。', 'すべて許可', '拒否する'), '拒否する'],
    [1000, mail, 'とじる'],
    [900, ask('この画面は分かりやすかったですか？', '1つ選んでください。', 'はい', '答えない'), '答えない'],
  ] as const) {
    // 押したときの、ほかの通信は、すぐ終わる
    site.pages['/seen'] = (_, res) => res.end('{}');
    const html = timed(ms, body).replace('setTimeout(', `fetch('/seen');setTimeout(`);
    const { recs, page: p } = await site.run(html, ['「買い物かごに入れる」をクリック', `${ms}ミリ秒待つ`, '「ヘルプ」をクリック'], { decider: model(`「${no}」`), actionTimeout: 1000 });
    assert.equal(recs[2].status, 'passed', `${no}: ${recs[2].error}`);
    assert.equal(await p.evaluate(both), 'そのまま|ヘルプへ', no);
    await p.close();
  }
});

test('チェックや選択のあとに出たものは、たずねる文があるときだけ、手順で開いたものとみなす', async () => {
  const body = (text: string) => ask('会員の特典', text, '見る', '閉じる');
  for (const [text, stops] of [['会員は、送料がかかりません。', false], ['会員の登録に進みますか？', true]] as const) {
    const html = page('開く', body(text)).replace('<p id=nav>', `<label><input type=checkbox onchange="d.showModal()">贈り物</label><p id=nav>`);
    const { recs, page: p } = await site.run(html, ['「贈り物」にチェックを入れる', '「ヘルプ」をクリック'], { decider: model('「閉じる」'), actionTimeout: 1000 });
    assert.equal(recs[1].status, stops ? 'failed' : 'passed', `${text} ${recs[1].error}`);
    await p.close();
  }
});

test('処理中の箱が出ている間は、消えるまで待つ（覆いと箱が別々の要素でも）。答えるボタンがなければ、消えるのを待つ書き方を示す', async () => {
  const html = (ms: number, modal = '') => `<main><h1>取込</h1><button onclick="box.hidden=false;setTimeout(()=>box.hidden=true,${ms})">取り込む</button><button onclick="nav.textContent='戻った'">一覧へ</button><p id=nav></p></main><div id=box hidden><div style="position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:5"></div><div role=dialog ${modal} aria-label="取り込み" style="position:fixed;top:200px;left:400px;z-index:6;background:#fff"><p>ファイルを取り込んでいます</p></div></div>`;
  const opts = { decider: picker('「一覧へ」', 0.99), actionTimeout: 3000 };
  for (const modal of ['', 'aria-modal=true']) {
    const short = await site.run(html(1200, modal), ['「取り込む」をクリック', '「一覧へ」をクリック'], opts);
    assert.equal(short.recs[1].status, 'passed', `${modal} ${short.recs[1].error}`);
    assert.equal(await short.page.textContent('#nav'), '戻った');
    await short.page.close();
  }
  const long = await site.run(html(60_000, 'aria-modal=true'), ['「取り込む」をクリック', '「一覧へ」をクリック'], { ...opts, actionTimeout: 500 });
  assert.match(String(long.recs[1].error), /「…」が消えるまで待つ/);
  await long.page.close();
});
