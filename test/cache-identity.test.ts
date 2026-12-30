// 覚えた要素（キャッシュ）を、変数の値や行の番号が違うときに、別の要素に使わない
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocatorCache, sameLabel } from '../src/cache.ts';
import type { Decider } from '../src/decider.ts';
import { runScenarios } from '../src/runner.ts';
import { loadScenarios } from '../src/scenario.ts';
import { openSite, picker } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';

let site: Site;
const dir = mkdtempSync(join(tmpdir(), 'mikiwame-identity-'));
before(async () => { site = await openSite(); });
after(async () => {
  await site.close();
  rmSync(dir, { recursive: true, force: true });
});

const NONE = '該当する要素がない';
let files = 0;
const newCache = () => new LocatorCache(join(dir, `c${files++}.json`));
const row = (n: string, verb = '削除') => `<tr><td>${n}</td><td><button onclick="out.textContent='${n} を${verb}した'">${verb}</button></td></tr>`;
const table = (rows: string[], verb?: string) => `<h1>商品</h1><table>${rows.map((n) => row(n, verb)).join('')}</table><p id=out>なし</p>`;

/** 同じ手順を、画面の行を変えて流す。押した結果の文字と、記録を返す */
async function press(cache: LocatorCache, html: string, step: string, pick: Parameters<typeof picker>[0]) {
  const { page, recs } = await site.run(html, [step], { cache, decider: picker(pick), actionTimeout: 1000 });
  const out = await page.textContent('#out');
  await page.close();
  return { out, rec: recs[0] };
}

/** シナリオを、いつもの流し方で1回流す */
async function play(yaml: string, decider: Decider, cacheFile: string) {
  const file = join(dir, `s${files++}.yaml`);
  writeFileSync(file, yaml);
  const r = await runScenarios(loadScenarios([file]), { baseUrl: site.base, decider, workers: 1, reportDir: join(dir, 'r'), cacheFile, screenshots: false, agent: { actionTimeout: 1000 } } as Parameters<typeof runScenarios>[1]);
  return r.scenarios[0];
}

for (const [name, first, later] of [['商品1', ['商品1', '商品2'], ['商品2', '商品10']], ['ORD-100', ['ORD-100', 'ORD-200'], ['ORD-1000', 'ORD-200']], ['商品 1', ['商品 1'], ['商品 2']]] as const) {
  test(`「${name}」の行がなくなったら、番号の似た行（${later.join('、')}）を押さない`, async () => {
    const cache = newCache();
    const step = `「${name}」の行の「削除」をクリック`;
    assert.equal((await press(cache, table([...first]), step, `周辺: ${name}`)).out, `${name} を削除した`);
    const { out, rec } = await press(cache, table([...later]), step, NONE);
    assert.equal(out, 'なし');
    assert.equal(rec.status, 'failed');
  });
}

test('番号の似た行が増えても、覚えた行を、モデルを呼ばずに押す', async () => {
  const cache = newCache();
  const step = '「商品1」の行の「削除」をクリック';
  await press(cache, table(['商品1', '商品2']), step, '周辺: 商品1');
  const { out, rec } = await press(cache, table(['商品10', '商品1', '商品2']), step, NONE);
  assert.equal(out, '商品1 を削除した', rec.error);
  assert.equal(rec.via, 'cache');
});

// 行の名前が、ほかの行の名前の一部（「梅の間」と「紅梅の間」）だと、名前では1つに絞れないとみて、状態の言葉（「利用中」）で覚えていた。
// 次の回に状態が入れ替わると、確率も注意も出さずに、別の行のボタンを押していた
for (const [name, [who, other], step] of [['「梅の間」と「紅梅の間」', ['梅の間', '紅梅の間'], '「梅の間」の「予約を取り消す」をクリック'], ['「」のない手順', ['本店', '日本店'], '本店の予約を取り消す']] as const) {
  test(`ほかの行の名前の一部になっている行は、状態の言葉では覚えない: ${name}`, async () => {
    const cache = newCache();
    const page = (rows: [string, string][]) => `<h1>一覧</h1><table>${rows.map(([n, s]) => `<tr><td>${n}</td><td>${s}</td><td><button onclick="out.textContent='${n}'">予約を取り消す</button></td></tr>`).join('')}</table><p id=out>なし</p>`;
    assert.equal((await press(cache, page([[who, '利用中'], [other, '空き']]), step, `周辺: ${who}`)).out, who);
    const { out, rec } = await press(cache, page([[other, '利用中'], [who, '空き']]), step, NONE);
    assert.equal(out, who, rec.error);
    assert.equal(rec.via, 'cache');
    // その行がなくなったら、残った行を押さない
    assert.equal((await press(cache, page([[other, '利用中']]), step, NONE)).out, 'なし');
  });
}

test('手順の言葉では1つに絞れない行は、ほかの言葉では覚えず、毎回選ぶ', async () => {
  const cache = newCache();
  const page = (rows: [string, string][]) => `<h1>一覧</h1><table>${rows.map(([n, s]) => `<tr><td>${n}</td><td>${s}</td><td><button onclick="out.textContent='${n} ${s}'">外す</button></td></tr>`).join('')}</table><p id=out>なし</p>`;
  const step = '「田中」の「外す」をクリック';
  await press(cache, page([['田中', '営業部'], ['田中', '総務部']]), step, '周辺: 田中 営業部');
  const { rec } = await press(cache, page([['田中', '総務部'], ['田中', '営業部']]), step, NONE);
  assert.notEqual(rec.via, 'cache');
});

test('1行だけのときに覚えたボタンを、行の中身が変わったら使わない（名前だけで1つに定まっても）', async () => {
  const cache = newCache();
  const step = 'りんごの「削除」をクリック';
  assert.equal((await press(cache, table(['青森りんご(1kg)']), step, '周辺: 青森りんご')).out, '青森りんご(1kg) を削除した');
  const { out, rec } = await press(cache, table(['愛媛みかん(1kg)']), step, NONE);
  assert.equal(out, 'なし');
  assert.equal(rec.status, 'failed');
});

test('手順が要素の名前だけを書いているなら、まわりの文字が変わっても、覚えた要素を使う', async () => {
  const cache = newCache();
  const page = (n: number) => `<section><p>お知らせが${n}件あります</p><button onclick="out.textContent='押した'">更新</button></section><p id=out>なし</p>`;
  for (const step of ['「更新」をクリック', '更新をクリック']) {
    await press(cache, page(1), step, '更新');
    const { out, rec } = await press(cache, page(2), step, NONE);
    assert.equal(out, '押した', rec.error);
    assert.equal(rec.via, 'cache');
  }
});

test('vars の値を変えたら、前の値で覚えた行を使わない', async () => {
  site.pages['/vars'] = table(['りんご', 'みかん', 'ぶどう'], '追加');
  const yaml = (item: string) => `name: 追加する\nurl: /vars\nvars: { item: ${item} }\nsteps:\n  - 「{{item}}」の行の「追加」をクリック\n  - 「${item} を追加した」と表示されている\n`;
  const file = join(dir, 'vars.json');
  for (const item of ['りんご', 'みかん', 'りんご']) {
    const r = await play(yaml(item), picker(`周辺: ${item}`), file);
    assert.equal(r.status, 'passed', r.error);
  }
  // 前と同じ値なら、覚えた行を使う
  const again = await play(yaml('みかん'), picker(NONE), file);
  assert.equal(again.status, 'passed', again.error);
  assert.equal(again.steps[0].via, 'cache');
});

test('入力する値だけが変わる手順は、値が変わっても、覚えた欄を使う', async () => {
  site.pages['/fill'] = '<label>お名前（全角） <input oninput="out.textContent=value"></label><p id=out>なし</p>';
  const yaml = (name: string) => `name: 入れる\nurl: /fill\nvars: { name: ${name} }\nsteps:\n  - 名前に「{{name}}」と入力\n  - 「${name}」と表示されている\n`;
  const file = join(dir, 'fill.json');
  await play(yaml('山田'), picker('お名前'), file);
  const r = await play(yaml('佐藤'), picker(NONE), file);
  assert.equal(r.status, 'passed', r.error);
  assert.equal(r.steps[0].via, 'cache');
});

test('{{random.id}} を使う行は、前の回の行が残っていても、今回の行を操作する。値の入ったロケータは覚えない', async () => {
  const names: string[] = [];
  const opened: string[] = [];
  const param = (url = '') => new URL(url, 'http://x').searchParams.get('n') ?? '';
  site.pages['/add'] = (q, r) => { names.push(param(q.url)); r.writeHead(302, { location: '/articles' }).end(); };
  site.pages['/open'] = (q, r) => { opened.push(param(q.url)); r.setHeader('content-type', 'text/html; charset=utf-8'); r.end('<h1>公開した</h1>'); };
  site.pages['/articles'] = (_q, r) => {
    r.setHeader('content-type', 'text/html; charset=utf-8');
    r.end(`<!doctype html><title>一覧</title><form action=/add><label>名前 <input name=n></label><button>登録</button></form><table>${names.map((n) => `<tr><td>${n}</td><td><button onclick="location='/open?n=${encodeURIComponent(n)}'">公開</button></td></tr>`).join('')}</table>`);
  };
  const file = join(dir, 'random.json');
  // 2つ目の公開は、文に変数がなくても、選んだ行のロケータに今回の値が入る
  for (const target of ['「記事-{{random.id}}」の行の「公開」', '最後に登録した記事の「公開」']) {
    const yaml = `name: 公開する\nurl: /articles\nsteps:\n  - 「名前」に「記事-{{random.id}}」と入力\n  - 「登録」をクリック\n  - ${target}をクリック\n  - 「公開した」と表示されている\n`;
    for (let i = 0; i < 2; i++) {
      const r = await play(yaml, picker((c) => Object.keys(c).findLast((k) => c[k].includes('公開'))), file);
      assert.equal(r.status, 'passed', r.error);
      assert.equal(opened.at(-1), names.at(-1), `${target} の ${i + 1} 回目`);
    }
  }
  const saved = readFileSync(file, 'utf8');
  for (const n of names) assert.ok(!saved.includes(n.replace('記事-', '')), `${n} がキャッシュに残っている`);
});

test('環境変数の値で行を選ぶ手順は、値が変わったら、前の値で覚えた行を使わない', async () => {
  site.pages['/env'] = table(['ひみつの行', 'ほかの行'], '追加');
  process.env.MIKIWAME_T_ROW = 'ひみつの行';
  try {
    const file = join(dir, 'env.json');
    const yaml = `name: 追加する\nurl: /env\nsteps:\n  - 「{{env.MIKIWAME_T_ROW}}」の行の「追加」をクリック\n  - 「を追加した」と表示されている\n`;
    assert.equal((await play(yaml, picker('周辺: ひみつ'), file)).status, 'passed');
    process.env.MIKIWAME_T_ROW = 'ほかの行';
    const r = await play(yaml.replace('「を追加した」', '「ほかの行 を追加した」'), picker('周辺: ほか'), file);
    assert.equal(r.status, 'passed', r.error);
    // 前と同じ値なら、覚えた行を使う
    assert.equal((await play(yaml, picker(NONE), file)).steps[0].via, 'cache');
  } finally {
    delete process.env.MIKIWAME_T_ROW;
  }
});

/** 名前を言わずに指せる印（testid・id・name）の付いたボタン */
const marked = (attr: string, name: string, extra = '') => `<h1>画面</h1><button ${attr} onclick="out.textContent='${name}を押した'">${name}</button>${extra}<a href="#x">戻る</a><p id=out>なし</p>`;

test('覚えた要素の名前が、覚えたときとも手順とも違っていたら、押さずに選び直す（同じ testid や id のまま、別のボタンに変わっている）', async () => {
  for (const attr of ['data-testid="main"', 'id="main"', 'data-test="main"', 'name="main"']) {
    for (const [step, was, now] of [['「確認」をクリック', '確認', '注文を確定する'], ['「保存」をクリック', '保存', '全員に送信'], ['確認へ進む', '確認へ進む', '注文を確定する'], ['「次へ」をクリック', '次へ', '次へ進んで購入する']]) {
      const cache = newCache();
      assert.equal((await press(cache, marked(attr, was), step, was)).out, `${was}を押した`);
      const { out, rec } = await press(cache, marked(attr, now), step, NONE);
      assert.equal(out, 'なし', `${attr} ${step}`);
      assert.equal(rec.status, 'failed');
      assert.match((rec.warnings ?? []).join(), new RegExp(`覚えていた要素の名前が「${was}」から「${now.slice(0, 6)}`));
    }
  }
});

test('前の版で覚えた、名前の欄のない項目でも、役割と名前の指し方が残っていれば、変わった名前に気づく', async () => {
  const cache = newCache();
  const step = '「確認」をクリック';
  await press(cache, marked('data-testid="main"', '確認'), step, '確認');
  const key = LocatorCache.key(`${site.base}/`, step);
  const entry = cache.get(key) as { name?: string };
  assert.equal(entry.name, '確認');
  delete entry.name;
  assert.equal((await press(cache, marked('data-testid="main"', '注文を確定する'), step, NONE)).out, 'なし');
});

test('件数だけが変わった名前と、手順の「」と同じ名前になったものは、モデルを呼ばずに、覚えた要素を使う', async () => {
  for (const [step, was, now] of [['カートを開く', 'カート（2）', 'カート（13）'], ['「カート」をクリック', 'カート 2', 'カート'], ['「送信」をクリック', '送信する', '送信'], ['「送信」をクリック', '送信する', '送信する']]) {
    const cache = newCache();
    await press(cache, marked('data-testid="main"', was), step, was);
    const { out, rec } = await press(cache, marked('data-testid="main"', now), step, NONE);
    assert.equal(out, `${now}を押した`, `${step} ${rec.error}`);
    assert.equal(rec.via, 'cache');
  }
  // 手順の番号が、覚えた名前の番号と関係なければ（「画面1」の「カート（2）」）、件数の違い
  const other = newCache();
  await press(other, marked('data-testid="main"', 'カート（2）'), '画面1のカートのボタンをクリック', 'カート');
  assert.equal((await press(other, marked('data-testid="main"', 'カート（3）'), '画面1のカートのボタンをクリック', NONE)).out, 'カート（3）を押した');
  // 手順が番号を書いているなら、番号の違いは別の要素
  const cache = newCache();
  await press(cache, marked('data-testid="main"', '商品1'), '商品1をクリック', '商品1');
  assert.equal((await press(cache, marked('data-testid="main"', '商品2'), '商品1をクリック', NONE)).out, 'なし');
});

test('状態の確かめも、覚えた要素の名前が変わっていたら、別の要素を見て通さない', async () => {
  const at = (name: string) => `<h1>画面</h1><button data-testid="main" disabled>${name}</button><p id=out>なし</p>`;
  const cache = newCache();
  const step = '「注文する」が押せない';
  assert.equal((await press(cache, at('注文する'), step, '注文する')).rec.status, 'passed');
  assert.equal((await press(cache, at('注文する'), step, NONE)).rec.via, 'cache');
  assert.equal((await press(cache, at('前へ'), step, NONE)).rec.status, 'failed');
  // 入力欄は、いまの値が名前になることがあるので、名前の違いを見ない
  const field = (value: string) => `<h1>画面</h1><input data-testid="main" value="${value}" disabled><p id=out>なし</p>`;
  const inputs = newCache();
  await press(inputs, field('10'), '数量の欄が押せない', '10');
  assert.equal((await press(inputs, field('20'), '数量の欄が押せない', NONE)).rec.via, 'cache');
});

test('名前のないボタン（アイコンだけ）を覚えたあとで、名前の付いた別のボタンになっていたら、選び直す', async () => {
  const icon = (label: string) => `<h1>画面</h1><button data-testid="main" onclick="out.textContent='押した'">${label || '<svg width=20 height=20></svg>'}</button><p id=out>なし</p>`;
  const cache = newCache();
  const step = 'アイコンのボタンをクリック';
  assert.equal((await press(cache, icon(''), step, 'ボタン')).out, '押した');
  assert.equal((await press(cache, icon(''), step, NONE)).out, '押した');
  assert.equal((await press(cache, icon('全員に送信'), step, NONE)).out, 'なし');
});

test('覚える名前に、環境変数の値を残さない', async () => {
  const cache = newCache();
  const { page } = await site.run(marked('data-testid="main"', 'himitsu-tarouさん'), ['利用者のボタンをクリック'], { cache, decider: picker('さん'), actionTimeout: 1000, hide: (s) => s.replaceAll('himitsu-tarou', '{{env.USER}}') });
  await page.close();
  const entry = cache.get(LocatorCache.key(`${site.base}/`, '利用者のボタンをクリック')) as { name?: string };
  assert.equal(entry.name, '{{env.USER}}さん');
});

test('要素の名前は、件数・時刻・曜日・新着の印だけの違いなら同じ、言葉や、手順に書いた番号が違えば別のもの', () => {
  const same: [now: string, was: string, step: string][] = [
    ['カート（3）', 'カート（2）', 'カートをクリック'], ['3', '', 'ベルのアイコンをクリック'], ['', '3', 'ベルのアイコンをクリック'], ['3', '2', 'カートのアイコンをクリック'], ['99+', '3', '通知をクリック'],
    ['受信箱 NEW', '受信箱', '「受信箱」をクリック'], ['受信箱 未読3件', '受信箱', '「受信箱」をクリック'], ['記事 2時間前', '記事 3分前', '「記事」をクリック'], ['記事 たった今', '記事 3分前', '「記事」をクリック'],
    ['今日 12/27(日)', '今日 12/26(土)', '今日をクリック'], ['12月27日 日曜日', '12月26日 土曜日', '先頭の日付をクリック'], ['午後1:05 の会議', '午前9:30 の会議', '先頭の会議をクリック'],
    ['保存（10:05）', '保存（9:58）', '「保存」をクリック'], ['再送する（あと1分5秒）', '再送する（あと30秒）', '再送するが押せない'], ['¥1,300', '¥1,200', '値段のボタンをクリック'], ['設定 ▾', '設定', '「設定」をクリック'],
    ['1,000円プラン', '1000円プラン', '1000円のプランをクリック'], ['商品1（3件）', '商品1', '「商品1」をクリック'], ['商品1（残り1点）', '商品1（残り2点）', '「商品1」をクリック'], ['注文1（1件）の詳細', '注文1（3件）の詳細', '注文1の行の詳細をクリック'],
    ['NEW 受信箱', '受信箱', '「受信箱」をクリック'], ['Notifications 3 new', 'Notifications', '「Notifications」をクリック'], ['Notifications 3 unread', 'Notifications', '「Notifications」をクリック'], ['お知らせ 3件の未読', 'お知らせ', '「お知らせ」をクリック'], ['カート 3点', 'カート', '「カート」をクリック'], ['記事 5分前', '記事 3分前', '3番目の記事をクリック'],
    // 「1番目」の1は、並びの順で、件数の1ではない
    ['りんご 残り3点', 'りんご 残り1点', '1番目のりんごをクリック'], ['りんご（残り5点）', 'りんご（残り2点）', '2行目の「りんご」をクリック'],
    // 「朝食」は、午前のことではない
    ['更新 10:15 PM', '更新 9:30 AM', '朝食プランの更新をクリック'],
    ['9:00（月）', '10:30（月）', '月曜の枠をクリック'], ['12/28(月) 午前', '12/21(月) 午前', '月曜の午前をクリック'], ['記事 Mon 12/28', '記事 Sun 12/27', '先頭の記事をクリック'],
    // 日付・時刻だけの名前（日が変わるたびに変わる）
    ...[['2026/12/27', '2026/12/26'], ['12/27(日)', '12/26(土)'], ['12/21〜12/27', '12/20〜12/26'], ['10:06', '10:05'], ['1時間前', '5分前'], ['たった今', '5分前'], ['1/4', '1/3'], ['Jan 2, 2027', 'Dec 26, 2026'], ['Sun 12/27', 'Sat 12/26'], ['Sunday, December 27', 'Saturday, December 26'], ['2 hours ago', '5 minutes ago'], ['2026年12月27日', '2026年12月26日']]
      .map(([now, was]): [string, string, string] => [now, was, '日付のボタンをクリック']),
  ];
  const differ: typeof same = [
    ['すべて削除', '保存', '「保存」をクリック'], ['削除', '', '編集アイコンをクリック'], ['新着', '', 'アイコンをクリック'], ['-', '+', '増やすボタンをクリック'], ['›', '‹', '前へのボタンをクリック'],
    ['3', '2', '2ページ目をクリック'], ['商品2', '商品1', '「商品1」をクリック'], ['日曜日', '月曜日', '「月曜日」をクリック'], ['午後', '午前', '「午前」をクリック'], ['1年プラン', '1か月プラン', '短いプランをクリック'],
    // 手順に書いてある所は、流すたびに変わるものとみなさない
    ['商品2（残り1点）', '商品1（残り2点）', '「商品1」をクリック'], ['商品2（残り1点）', '商品1', '「商品1」をクリック'], ['注文3（1件）の詳細', '注文1（3件）の詳細', '注文1の行の詳細をクリック'], ['1月2日の予約', '1月1日の予約', '「1月1日の予約」をクリック'], ['2月1日の予約', '1月2日の予約', '「1月2日の予約」をクリック'],
    ['10:20の回', '10:10の回', '「10:10の回」をクリック'], ['午後9:00の回', '午前9:00の回', '「午前9:00の回」をクリック'], ['9:00 PM show', '9:00 AM show', '「9:00 AM show」をクリック'], ['9:00（火）', '9:00（月）', '「9:00（月）」をクリック'], ['第1火曜日の枠', '第1月曜日の枠', '「第1月曜日の枠」をクリック'],
    // 名前にも「1枚目」とあれば、名前の数
    ...['枚', '番', 'つ', '件', '行', '段', '個'].map((u): [string, string, string] => [`2${u}目の写真を拡大`, `1${u}目の写真を拡大`, `「1${u}目の写真を拡大」をクリック`]), ['2枚目の写真', '1 枚目の写真', '1枚目の写真をクリック'],
    // 画面と違う書き方でも、曜日・午前午後・月は、手順が決めている
    ['9:00（火）', '9:00（月）', '月曜の9時の枠をクリック'], ['12/27(日) の予約', '12/26(土) の予約', '土曜日の予約をクリック'], ['第1火曜日の枠', '第1月曜日の枠', '第1月曜の枠をクリック'], ['Tue 9:00', 'Mon 9:00', '月曜の9時の枠をクリック'], ['9:00（火）', '9:00（月）', 'Click the Monday slot'],
    ['午後9:00の回', '午前9:00の回', '朝9時の回をクリック'], ['7:00 PM', '7:00 AM', '朝食の「7:00」をクリック'], ['午後7:00', '午前7:00', '「7:00」の朝食をクリック'], ['7:00 PM', '7:00 AM', '7時からの朝食を選ぶ'], ['午後7:00', '午前7:00', '朝食の7時の枠をクリック'], ['9:00 PM', '9:00 AM', '午前9時の回をクリック'], ['午後9:00の回', '午前9:00の回', 'Click the 9 am show'], ['Jan 26', 'Dec 26', '12月26日をクリック'], ['Jan 26', 'Dec 26', '12/26をクリック'],
    ['数量 −', '数量 +', '「数量」の＋をクリック'], ['数量 +', '数量 -', '「数量」の「-」をクリック'], ['数量 ➖', '数量 ➕', '数量の「➕」をクリック'],
    ['1週間前に通知', '1日前に通知', '「1日前に通知」をクリック'], ['1分プラン', '1時間プラン', '「1時間プラン」をクリック'], ['過去1分', '過去1時間', '「過去1時間」をクリック'], ['12/27', '12/26', '「12/26」をクリック'], ['Dec 27', 'Dec 26', '「Dec 26」をクリック'], ['Jan 5', 'Mar 5', '「Mar 5」をクリック'],
    ['New order', 'Order', '「Order」をクリック'], ['Order', 'New order', '「New order」をクリック'], ['受信箱', '受信箱 未読', '「受信箱 未読」をクリック'], ['-1', '+1', '「+1」をクリック'], ['-10', '+10', '増やすボタンをクリック'], ['A-', 'A+', '「A+」をクリック'], ['Market 1', 'March 1', '「March 1」をクリック'], ['12/26', '×', '閉じるボタンをクリック'], ['12/26', '', 'アイコンをクリック'],
    ['10,000円プラン', '1,000円プラン', '1000円のプランをクリック'], ['10,000円プラン', '1,000円プラン', '1,000円のプランをクリック'], ['注文 13 を取り消す', '注文 12 を取り消す', '注文0012を取り消す'],
  ];
  assert.deepEqual(same.filter(([now, was, step]) => !sameLabel(now, was, step)), []);
  assert.deepEqual(differ.filter(([now, was, step]) => sameLabel(now, was, step)), []);
});

test('「〜を選ぶ」でも、覚えた要素の名前が変わっていたら、選び直す。値を選ぶ欄（いまの値が名前になる）は、値が違っても覚えたものを使う', async () => {
  const kinds: Record<string, (names: string[]) => string> = {
    button: (names) => names.map((n, i) => `<button data-testid="plan-${i}" onclick="out.textContent='${n}'">${n}</button>`).join(''),
    option: (names) => `<div role=listbox aria-label=プラン>${names.map((n, i) => `<div role=option tabindex=0 data-testid="plan-${i}" onclick="out.textContent='${n}'">${n}</div>`).join('')}</div>`,
  };
  for (const [kind, draw] of Object.entries(kinds)) {
    const html = (names: string[]) => `<h1>プラン</h1>${draw(names)}<p id=out>なし</p>`;
    const step = '「プレミアム」を選ぶ';
    const cache = newCache();
    assert.equal((await press(cache, html(['プレミアム', 'ベーシック']), step, 'プレミアム')).out, 'プレミアム', kind);
    assert.equal((await press(cache, html(['プレミアム', 'ベーシック']), step, NONE)).rec.via, 'cache', kind);
    assert.equal((await press(cache, html(['ベーシック', 'プレミアム']), step, 'プレミアム')).out, 'プレミアム', kind);
    const gone = newCache();
    await press(gone, html(['プレミアム', 'ベーシック']), step, 'プレミアム');
    assert.equal((await press(gone, html(['ベーシック', '法人']), step, NONE)).out, 'なし', kind);
  }
  // 開いて選ぶ欄。名前は、いまの値
  const box = (now: string) => `<h1>色</h1><span>色</span><button data-testid="color" aria-haspopup="listbox" aria-expanded="false" onclick="list.hidden=!list.hidden">${now}</button><div id=list role=listbox hidden>${['赤', '青', '緑'].map((c) => `<div role=option onclick="document.querySelector('[data-testid]').textContent='${c}';list.hidden=true;out.textContent='${c}'">${c}</div>`).join('')}</div><p id=out>なし</p>`;
  const cache = newCache();
  assert.equal((await press(cache, box('赤'), '色で「青」を選ぶ', 'ボタン「赤」')).out, '青');
  const { out, rec } = await press(cache, box('緑'), '色で「青」を選ぶ', NONE);
  assert.equal(out, '青', rec.error);
  assert.equal(rec.via, 'cache');
});

test('覚えた要素を画面に入れたら別のボタンに変わった（描き直す一覧）とき、名前と、消す操作かを、もう一度確かめる', async () => {
  // 見えている行だけを描き、行の要素を使い回す一覧（testid は、行の置き場所の番号）
  const list = (name: string, extra = '') => `<h1>一覧</h1><div style="height:1600px">上の部分</div><button data-testid="slot-0" onclick="out.textContent='「'+this.textContent+'」を押した'">詳細</button>${extra}<div style="height:900px"></div><p id=out>なし</p>
<script>addEventListener('scroll', () => { document.querySelector('[data-testid]').textContent = '${name}'; });</script>`;
  for (const name of ['全員に送信', '削除']) {
    const cache = newCache();
    assert.equal((await press(cache, list('詳細'), '「詳細」をクリック', '詳細')).out, '「詳細」を押した');
    const { out, rec } = await press(cache, list(name), '「詳細」をクリック', NONE);
    assert.equal(out, 'なし', name);
    assert.equal(rec.status, 'failed');
  }
  const cache = newCache();
  await press(cache, list('詳細'), '「詳細」をクリック', '詳細');
  assert.equal((await press(cache, list('詳細'), '「詳細」をクリック', NONE)).rec.via, 'cache');
});

test('お知らせを閉じたら、裏の一覧が読み直されて、覚えた要素が別のボタンに変わったとき、名前と、消す操作かを、もう一度確かめる', async () => {
  const button = `<h1>一覧</h1><button data-testid="slot-0" onclick="out.textContent='「'+this.textContent+'」を押した'">詳細</button><p id=out>なし</p>`;
  const to = (name: string) => `document.querySelector('[data-testid]').textContent='${name}'`;
  const box = (js: string, hidden = '') => `<div id=m role=dialog aria-modal=true aria-label="お知らせ" ${hidden} style="position:fixed;inset:0;background:#fff"><p>新しい機能です</p><button onclick="m.remove();${js}">閉じる</button></div>`;
  const chosen = async (html: string) => {
    const cache = newCache();
    assert.equal((await press(cache, button, '「詳細」をクリック', '詳細')).out, '「詳細」を押した');
    return press(cache, html, '「詳細」をクリック', (c) => Object.keys(c).find((k) => c[k].includes('「閉じる」')) ?? Object.keys(c).find((k) => c[k].includes(NONE)));
  };
  for (const name of ['全員に送信', '削除']) {
    // 先に出ていたお知らせ、閉じた少しあとに変わるもの、押そうとしたときに出るお知らせ
    for (const html of [button + box(to(name)), button + box(`setTimeout(() => { ${to(name)} }, 100)`), `${button}${box(to(name), 'hidden')}<style>[hidden]{display:none}</style><script>document.querySelector('[data-testid]').addEventListener('mouseover', () => { m.hidden = false; }, { once: true });</script>`]) {
      const { out, rec } = await chosen(html);
      assert.equal(out, 'なし', `${name}: ${html}`);
      assert.equal(rec.status, 'failed', `${name}: ${html} ${JSON.stringify(rec)}`);
    }
  }
  // 変わっていなければ、そのまま使う
  const kept = await chosen(button + box(''));
  assert.equal(kept.out, '「詳細」を押した', kept.rec.error);
  assert.equal(kept.rec.via, 'cache');
  // 閉じたあと、覚えた印（data-testid）のない、同じ名前のボタンに描き直されたら、消えた要素を待たずに、選び直す
  const seen = newCache();
  await press(seen, button, '「詳細」をクリック', '詳細');
  const redraw = button + box("document.querySelector('[data-testid]').outerHTML = '<button onclick=out.textContent=1>詳細</button>'");
  const { page, recs: [redrawn] } = await site.run(redraw, ['「詳細」をクリック'], { cache: seen, decider: picker((c) => Object.keys(c).find((k) => c[k].includes('「閉じる」')) ?? Object.keys(c).find((k) => c[k].includes('詳細'))), actionTimeout: 9000 });
  assert.deepEqual([redrawn.status, await page.textContent('#out')], ['passed', '1'], redrawn.error);
  assert.ok(redrawn.totalMs! < 8000, `${redrawn.totalMs}ms`);
  await page.close();
  // お知らせの間だけ、裏が aria-hidden になる画面では、閉じる前と後で指し方が変わる（href と、役割と名前）。同じ要素なら、選び直さない
  const link = (hidden = '') => `<main id=main ${hidden}><a href="/contact" onclick="event.preventDefault(); out.textContent='「お問い合わせ」を押した'">お問い合わせ</a></main><p id=out>なし</p>`;
  const cache = newCache();
  await press(cache, link(), '「お問い合わせ」をクリック', 'お問い合わせ');
  const again = await press(cache, link('aria-hidden=true') + box("main.removeAttribute('aria-hidden')"), '「お問い合わせ」をクリック', '閉じる');
  assert.deepEqual([again.out, again.rec.via], ['「お問い合わせ」を押した', 'cache'], JSON.stringify(again.rec));
});

test('欄の名前も書いた「〜を選ぶ」でも、覚えたラジオボタンや選択肢の名前が変わっていたら、選び直す', async () => {
  const radios = (names: string[]) => names.map((n, i) => `<label><input type=radio name=plan data-testid="plan-${i}" onchange="out.textContent='${n}'">${n}</label>`).join('');
  const options = (names: string[]) => names.map((n, i) => `<div role=radio aria-checked=false tabindex=0 data-testid="plan-${i}" onclick="this.setAttribute('aria-checked','true');out.textContent='${n}'">${n}</div>`).join('');
  for (const draw of [radios, options]) {
    const html = (names: string[]) => `<h1>申し込み</h1><fieldset><legend>プラン</legend>${draw(names)}</fieldset><p id=out>なし</p>`;
    const step = '「プラン」で「プレミアム」を選ぶ';
    const cache = newCache();
    assert.equal((await press(cache, html(['プレミアム', 'ベーシック']), step, '「プレミアム」')).out, 'プレミアム');
    assert.equal((await press(cache, html(['プレミアム', 'ベーシック']), step, NONE)).rec.via, 'cache');
    assert.equal((await press(cache, html(['ベーシック', 'プレミアム']), step, '「プレミアム」')).out, 'プレミアム');
  }
});

test('マウスを載せる手順も、覚えた要素の名前が変わっていたら、選び直す', async () => {
  const html = (names: string[]) => `<h1>一覧</h1>${names.map((n, i) => `<button data-testid="b-${i}" onmouseover="out.textContent='${n}'">${n}</button>`).join('')}<p id=out>なし</p>`;
  const cache = newCache();
  const step = '「承認」にマウスを載せる';
  assert.equal((await press(cache, html(['承認', '却下']), step, '「承認」')).out, '承認');
  assert.equal((await press(cache, html(['承認', '却下']), step, NONE)).rec.via, 'cache');
  const { out, rec } = await press(cache, html(['却下', '保留']), step, NONE);
  assert.equal(out, 'なし');
  assert.equal(rec.status, 'failed');
});

test('押すと名前が変わるボタン（メニューを開く・閉じる）を、同じ文で2回押す流れは、次からモデルを呼ばない', async () => {
  const cache = newCache();
  const html = `<h1>画面</h1><button data-testid="menu" aria-label="メニューを開く" onclick="const o=this.ariaLabel==='メニューを開く';this.ariaLabel=o?'メニューを閉じる':'メニューを開く';nav.hidden=!o">≡</button><nav id=nav hidden>一覧</nav><p id=out>なし</p>`;
  const step = 'メニューのボタンをクリック';
  const run = async (decider: Decider) => {
    const { page, recs } = await site.run(html, [step, step], { cache, decider, actionTimeout: 1000 });
    await page.close();
    return recs;
  };
  await run(picker('メニュー'));
  for (const rec of await run(picker(NONE))) {
    assert.equal(rec.via, 'cache', rec.error);
    assert.equal(rec.warnings, undefined);
  }
});

test('順番や時で指す手順では、覚えた要素を使わず、いまの画面から選び直す', async () => {
  const list = (names: string[]) => `<h1>商品</h1><ul>${names.map((n) => `<li data-testid="${n}">${n} <button data-testid="b-${n}" onclick="out.textContent='${n}を押した'">かごへ</button></li>`).join('')}</ul><p id=out>なし</p>`;
  for (const step of ['最初の商品の「かごへ」をクリック', '一番安い商品の「かごへ」をクリック', '1行目の「かごへ」をクリック', '最新の商品の「かごへ」をクリック', 'Click "かごへ" of the first item']) {
    const cache = newCache();
    await press(cache, list(['りんご', 'みかん']), step, 'りんご');
    const { out, rec } = await press(cache, list(['ぶどう', 'りんご', 'みかん']), step, 'ぶどう');
    assert.equal(out, 'ぶどうを押した', `${step} ${rec.error}`);
  }
});
