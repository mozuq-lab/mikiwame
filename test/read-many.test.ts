// look の pages と find：たくさんの画面を、まとめて読む

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { LexicalDecider } from '../src/decider.ts';
import { createMcpServer } from '../src/mcp.ts';
import { formatMany, pagesToRead } from '../src/read-many.ts';
import { BrowserSession } from '../src/session.ts';
import type { SessionOptions } from '../src/session.ts';
import { C } from './fakes.ts';

let server: Server;
let base = '';
/** 届いた要求（方法とパス） */
let asked: string[] = [];
const doc = (title: string, body: string) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const COUNT = 60;
before(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    asked.push(`${req.method} ${req.url}`);
    const send = (body: string, code = 200) => void res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8' }).end(body);
    const n = Number(path.match(/^\/articles\/(\d+)$/)?.[1]);
    if (path === '/') return send(doc('一覧', `<main><h1>記事</h1><ul>${Array.from({ length: COUNT }, (_, i) => `<li><a href="/articles/${i + 1}">記事${i + 1}</a> <a href="/articles/${i + 1}/edit">編集</a></li>`).join('')}</ul>
      <a href="/articles/new">新規作成</a><a href="/users/1">担当者</a><a href="/users/logout">ログアウト</a><a href="/users/9">利用者を削除</a><a href="http://localhost:1/articles/99">外のサイト</a></main>`));
    if (n === 7) return void res.writeHead(302, { Location: '/login' }).end();
    if (n === 8) return send(doc('ない', '<main>記事が見つかりません</main>'), 404);
    // 本文は、読み込みのあとにスクリプトで描く
    if (n) return send(doc(`記事${n}`, `<header>児童の案内（ヘッダー）</header><main></main><script>setTimeout(()=>{document.querySelector('main').innerHTML='<h1>記事${n}</h1><p>${n === 5 || n === 50 ? '放課後の児童クラブの申し込みについて。連絡先 taro@example.com' : 'お祭りのお知らせ。'}</p>'},50)</script>`));
    // 遅れて届くスクリプトが、また通信をして、枠の中に本文を作る（業務ソフトの編集欄に多い）
    if (path === '/late') return send(doc('遅れて出る', '<main><p>基本情報</p><div id="e"></div></main><script src="/late.js"></script>'.replace('<script', '<script async')));
    if (path === '/late.js') return void setTimeout(() => res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(`fetch('/late.json').then((r) => r.text()).then((t) => setTimeout(() => { document.querySelector('#e').innerHTML = '<iframe title="本文" width="400" height="80" srcdoc="<p>' + t + '</p>"></iframe>'; }, 100))`), 400);
    if (path === '/late.json') return void setTimeout(() => res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('児童の発達相談'), 400);
    // いつまでも終わらない通信と、読まない枠（許可していないサイト）
    if (path === '/stuck') return send(doc('終わらない', "<main>読み込み中です</main><script>fetch('/never')</script>"));
    if (path === '/never') return;
    // 1回目だけ答えない画面と、1回目だけスクリプトの通信が終わらない画面。いつも答えない画面と、いつも500を返す画面
    const times = asked.filter((a) => a === `${req.method} ${req.url}`).length;
    if (path === '/slow-once') return times > 1 ? send(doc('遅い', '<main>児童の案内</main>')) : undefined;
    if (path === '/half-once') return send(doc('途中', "<main>基本情報</main><script>fetch('/half.json').then((r) => r.text()).then((t) => { document.querySelector('main').textContent = t; })</script>"));
    if (path === '/half.json') return times > 1 ? send('児童の相談') : undefined;
    if (path === '/down') return;
    if (path === '/broken') return send(doc('失敗', '<main>失敗</main>'), 500);
    if (path === '/hop') return send(doc('移る', "<main>確かめています</main><script>setTimeout(() => location.replace('/login'), 250)</script>"));
    if (path === '/framed') return send(doc('枠つき', `<main>外側の文<iframe title="別のサイト" src="${base.replace('127.0.0.1', 'localhost')}/articles/5" width="400" height="80"></iframe></main>`));
    if (path === '/rails') return send(doc('投稿', `<main><a href="/articles/1">Show</a> <a href="/articles/1" data-method="delete">Destroy</a> <a href="/articles/2">見る</a> <a href="/articles/2" data-turbo-method="delete">削除</a> <a href="/articles/3" data-method="delete">削除</a></main>`));
    if (path === '/tricky2') return send(doc('一覧その2', `<main>${TRICKY2}</main>`));
    if (path === '/tricky') return send(doc('一覧', `<main>${TRICKY}</main>`));
    if (path === '/login') return send(doc('ログイン', '<main>ログインしてください</main>'));
    return send(doc(path, `<main>${path} の画面</main>`));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

async function withList(opts: Partial<SessionOptions>, fn: (s: BrowserSession) => Promise<void>) {
  const s = new BrowserSession({ baseUrl: base, decider: new LexicalDecider(), agent: { minProbability: 0 }, ...opts });
  try {
    await s.open('/');
    asked = [];
    await fn(s);
  } finally {
    await s.close();
  }
}

test('* を含むパスに合うリンクの画面を全部開き、本文に言葉があるものを、前後の文字つきで返す', async () => {
  await withList({}, async (s) => {
    const t = await s.readMany(['/articles/*'], '児童');
    // /articles/new も合う。/articles/1/edit は合わない
    assert.match(t, /50件を読んだ（全61件/);
    assert.match(t, /「児童」がある: 2件/);
    assert.match(t, /^- \/articles\/5 「記事5」: .*放課後の児童クラブの申し込み/m);
    assert.match(t, /^- \/articles\/50 /m);
    // ないものは、件数と、初めの10件のパスだけ
    assert.match(t, /ない: 46件（\/articles\/1、.*\/articles\/13 ほか36件）/);
    // 読めなかったものを「ない」に数えない
    assert.match(t, /読めない: 2件[\s\S]*\/articles\/7（\/login に移った）[\s\S]*\/articles\/8（HTTP 404）/);
    assert.match(t, /続きは offset: 50/);
    assert.ok(!asked.some((a) => a.includes('/edit')), asked.join());
    const rest = await s.readMany(['/articles/*'], '児童', 50);
    assert.match(rest, /11件を読んだ（全61件の、51件目から/);
    assert.match(rest, /「児童」がある: 0件/);
    // 操作中の画面は、そのまま
    assert.equal(s.page!.url(), `${base}/`);
    assert.equal(s.page!.context().pages().length, 1);
    assert.match((await s.act(['「記事60」をクリック', '「お祭りのお知らせ」と表示されている'])).text, /2手順中2手順が通過/);
  });
});

test('言葉を渡さなければ、本文の冒頭を返す。* のないパスは、画面にリンクがなくても読む', async () => {
  await withList({}, async (s) => {
    const t = await s.readMany(['/articles/3', '/ほか?x=1']);
    assert.match(t, /^- \/articles\/3 「記事3」: 記事3 お祭りのお知らせ。/m);
    assert.match(t, /^- \/ほか\?x=1 .*の画面/m);
  });
});

test('ログアウトや削除に見えるリンクと、ほかのサイトは開かない', async () => {
  await withList({}, async (s) => {
    const t = await s.readMany(['/users/*']);
    assert.match(t, /1件を読んだ/);
    assert.match(t, /開かなかった: 2件/);
    assert.deepEqual(asked, ['GET /users/1']);
    await assert.rejects(s.readMany(['/users/logout']), /開くだけで何かが変わりそう/);
    await assert.rejects(s.readMany(['http://localhost:1/x']), /いまの画面と同じサイト/);
    await assert.rejects(s.readMany(['/ない/*']), /合うリンクが、いまの画面にない/);
  });
});

test('MCP の look から、pages と find で呼べる。画像や区画とは一緒に使えない', async () => {
  await withList({}, async (s) => {
    const client = new Client({ name: 'test', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createMcpServer(s).connect(a);
    await client.connect(b);
    const call = async (args: Record<string, unknown>) => (await client.callTool({ name: 'look', arguments: args })) as { isError?: boolean; content: { text: string }[] };
    assert.match((await call({ pages: ['/articles/5', '/articles/6'], find: '児童' })).content[0].text, /「児童」がある: 1件/);
    for (const other of [{ image: true }, { section: '記事' }, { text: true }, { full: true }]) assert.ok((await call({ pages: ['/articles/5'], ...other })).isError, JSON.stringify(other));
    // find だけでは、どの画面を探すのか分からない
    assert.match((await call({ find: '児童' })).content[0].text, /pages/);
    await client.close();
  });
});

test('伏せる設定は、まとめて読んだ文にも効く', async () => {
  await withList({ mask: ['[\\w.]+@[\\w.]+'] }, async (s) => {
    const t = await s.readMany(['/articles/5'], '連絡先');
    assert.match(t, /連絡先/);
    assert.ok(!t.includes('taro'), t);
  });
});

test('全角と半角、大文字と小文字の違いはならして探し、返す文は画面の表記のまま。空の言葉は、渡さなかったのと同じ', () => {
  const page = { path: '/a', title: '補助金（結婚）', text: '１２３　ガイド（ＡＢＣ補助金）の\n申し込み' };
  const say = (find?: string) => formatMany({ reads: [page], total: 1, skipped: [], offset: 0 }, find, (t) => t);
  for (const find of ['abc補助金', '(ABC', 'ｶﾞｲﾄﾞ', '123 ガイド']) {
    assert.match(say(find), /「[^」]+」がある: 1件/, find);
    assert.match(say(find), /- \/a 「補助金（結婚）」: １２３ ガイド（ＡＢＣ補助金）の 申し込み/, find);
  }
  assert.match(say(' '), /^- \/a 「補助金（結婚）」: １２３/m);
  assert.ok(!say(' ').includes('がある'));
});

test('遅れて届くスクリプトが作る枠の中の文も、出るのを待ってから探す', async () => {
  await withList({}, async (s) => {
    assert.match(await s.readMany(['/late'], '児童'), /「児童」がある: 1件/);
  });
});

test('読み込みが終わらない画面と、読んでいない枠のある画面は、「ない」と言い切らずに分けて書く', async () => {
  await withList({ agent: { minProbability: 0, allowOrigins: [base] } }, async (s) => {
    const t = await s.readMany(['/articles/1', '/stuck', '/framed'], '児童');
    assert.match(t, /「児童」がある: 0件/);
    assert.match(t, /^ない: 1件（\/articles\/1）$/m);
    assert.match(t, /見つからないが、全部は読めていない: 2件/);
    assert.match(t, /- \/stuck（読み込みが終わらない）/);
    assert.match(t, /- \/framed（読んでいない埋め込みの枠が1個）/);
    // 少し待ってから、スクリプトでログインの画面へ移すもの
    assert.match(await s.readMany(['/hop'], '児童'), /読めない: 1件[\s\S]*\/hop（\/login に移った）/);
    // 言葉を渡さないときも、全部は読めていないことを添える
    assert.match(await s.readMany(['/framed']), /外側の文.*（読んでいない埋め込みの枠が1個）/);
  });
});

test('開かなかった画面と、読み込みの途中だった画面は、1回だけ自動で読み直す。サーバーが答えた失敗は、読み直さない', async () => {
  await withList({ agent: { minProbability: 0, navTimeout: 1000 } }, async (s) => {
    const t = await s.readMany(['/slow-once', '/half-once', '/down', '/broken', '/articles/7', '/articles/1'], '児童');
    assert.match(t, /「児童」がある: 2件/);
    assert.match(t, /^- \/slow-once /m);
    assert.match(t, /^- \/half-once /m);
    assert.match(t, /^ない: 1件（\/articles\/1）$/m);
    assert.match(t, /- \/down（2回とも、1秒たっても開かない）/);
    assert.match(t, /- \/broken（HTTP 500）/);
    const times = (path: string) => asked.filter((a) => a === `GET ${path}`).length;
    assert.deepEqual(['/slow-once', '/half-once', '/down', '/broken', '/articles/7', '/articles/1'].map(times), [2, 2, 2, 1, 1, 1]);
  });
});

test('まとめて読むとき、取り消し・配信停止・無効化など、開くだけで何かが変わりそうな URL は開かない（巡回と同じ見分け方）', () => {
  const here = 'http://x.test/';
  const link = (path: string, name = '詳細') => C({ role: 'link', name, dest: `http://x.test${path}` });
  for (const path of ['/items/deleteItem?id=1', '/orders/5/cancel', '/unsubscribe', '/account/deactivate', '/tokens/3/revoke', '/cart/clear']) {
    assert.throws(() => pagesToRead([path], here, [], new Map()), /開くだけで何かが変わりそう/, path);
    const wild = path.replace(/[^/]+$/, '*');
    assert.deepEqual(pagesToRead([wild], here, [link(path)], new Map()), { urls: [], skipped: [`http://x.test${path}`] }, wild);
  }
  // 案内の画面と、名前が消す操作のリンク
  assert.equal(pagesToRead(['/help/cancel-policy'], here, [], new Map()).urls.length, 1);
  assert.equal(pagesToRead(['/orders?status=cancel'], here, [], new Map()).urls.length, 1);
  assert.deepEqual(pagesToRead(['/a/*'], here, [link('/a/1', '退会する')], new Map()), { urls: [], skipped: ['http://x.test/a/1'] });
  // 開かなかった画面は、パスを挙げて知らせる（読めたつもりで抜けないように）
  const many = Array.from({ length: 12 }, (_, i) => `http://x.test/a/${i}/delete`);
  const said = formatMany({ reads: [], total: 0, skipped: many, offset: 0 }, undefined, (t) => t.replace('/a/3/', '/a/■/'));
  assert.match(said, /開かなかった: 12件（.*）: \/a\/0\/delete、\/a\/1\/delete、.*\/a\/■\/delete、.* ほか2件/);
});

/** 行き先からは分からないリンク。/m?x=1&n=1 は、アイコンだけのリンクと「削除」のリンクの2つが指す */
const TRICKY = `<a href="/m?x=1&n=1"><i class="fa fa-trash">◯</i></a> <a href="/m?x=1&n=1">削除</a> <a href="/m?x=1&n=2" title="削除">記事その2</a> <a href="/m?x=1&n=3"><i class="fa fa-trash">◯</i></a> <a href="/m?x=1&n=4">記事その4</a>`;
/** クラス名・説明の参照・聞き返す文からだけ、消す操作と分かるリンクと、似ているだけのふつうのリンク */
const TRICKY2 = `<b id="lb">この行を削除</b> <a class="delete" href="/m?y=1">×</a> <a class="removeBtn" href="/m?y=2">×</a> <a href="/m?y=3" aria-labelledby="lb"><b>×</b></a> <a href="/m?y=4"><img src="/img/trash.png" alt="アイコン"></a>
<a href="/m?y=5" onclick="return confirm('本当に削除しますか？')"><img src="/img/x.gif"></a> <a class="remove-underline" href="/m?y=6">会社概要</a> <a href="/m?y=7"><img src="/img/list.png" alt="アイコン"></a>
<a href="#">ログアウト</a> <a href="#">削除</a> <iframe title="枠" srcdoc="<a href='/m?y=8'>削除</a>"></iframe>`;
test('まとめて読むとき、同じ行き先を指すリンクの名前・title・アイコンを全部見て、消すリンクは開かない。直に渡したパスも同じ', async () => {
  await withList({}, async (s) => {
    await s.open('/tricky');
    asked = [];
    assert.match(await s.readMany(['/m?x=1&n=*']), /1件を読んだ/);
    for (const n of [1, 2, 3]) await assert.rejects(() => s.readMany([`/m?x=1&n=${n}`]), /開くだけで何かが変わりそう/, String(n));
    assert.deepEqual(asked.filter((a) => a.startsWith('GET /m')), ['GET /m?x=1&n=4']);
  });
});

test('まとめて読むとき、開くのではなく送るリンク（data-method="delete"）の名前は、同じ URL を開いたときの名前とみなさない', async () => {
  await withList({}, async (s) => {
    await s.open('/rails');
    asked = [];
    assert.match(await s.readMany(['/articles/*']), /2件を読んだ/);
    assert.match(await s.readMany(['/articles/1']), /1件を読んだ/);
    // 送るリンクしかなければ、開いてよい画面か分からない
    await assert.rejects(() => s.readMany(['/articles/3']), /開くだけで何かが変わりそう/);
  });
});

test('消す操作と分かるリンクは、クラス名・参照した名前・聞き返す文からも見分ける。「#」のリンクの名前は、いまの画面の行き先とみなさない', async () => {
  await withList({}, async (s) => {
    await s.open('/tricky2');
    asked = [];
    assert.match(await s.readMany(['/m?y=*']), /2件を読んだ/);
    assert.deepEqual(asked.filter((a) => a.startsWith('GET /m')).sort(), ['GET /m?y=6', 'GET /m?y=7']);
    for (const n of [1, 2, 3, 4, 5, 8]) await assert.rejects(() => s.readMany([`/m?y=${n}`]), /開くだけで何かが変わりそう/, String(n));
    // 「#」の「ログアウト」がある画面そのものも、読める
    assert.match(await s.readMany(['/tricky2', '/articles/1']), /2件を読んだ/);
  });
});
