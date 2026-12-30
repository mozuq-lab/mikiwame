// 巡回（triage）と、手順1つの確認（inspect）。小さなサイトと偽の意思決定モデルで確かめるので Ollama は不要

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { LexicalDecider } from '../src/decider.ts';
import type { DecisionRequest, DecisionResult } from '../src/decider.ts';
import { DEFAULT_GROUND } from '../src/ground.ts';
import { inspect } from '../src/inspect.ts';
import { formatTriage, triage } from '../src/triage.ts';
import type { TriageOptions } from '../src/triage.ts';
import { projectTmp } from './project-tmp.ts';

/** 画面の文に ANGRY があれば、最初の質問（エラーが出ているか）だけに「はい」、BOOM があれば答えずにエラーにする */
class FakeDecider extends LexicalDecider {
  override readonly name = 'fake';
  override async decide(req: DecisionRequest): Promise<DecisionResult> {
    if (req.state.includes('BOOM')) throw new Error('モデルが答えなかった');
    const answers = Object.fromEntries(Object.keys(req.questions).map((k, i) => [k, { type: 'noul' as const, noul: i === 0 && req.state.includes('ANGRY') ? 0.9 : 0.1 }]));
    return { answers, ms: 1, model: this.name };
  }
}

const servers: Server[] = [];
async function listen(handler: (req: IncomingMessage, res: ServerResponse) => void, port = 0): Promise<{ url: string; port: number; server: Server }> {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    handler(req, res);
  });
  await new Promise<void>((ok, no) => {
    server.once('error', no);
    server.listen(port, '127.0.0.1', ok);
  });
  servers.push(server);
  const p = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${p}`, port: p, server };
}

const page = (title: string, body = '') => `<!doctype html><html lang="ja"><head><title>${title}</title><link rel="icon" href="data:,"></head><body><h1>${title}</h1><p>ふつうの文</p>${body}</body></html>`;
const PAGES: Record<string, string> = {
  '/': page('入口', ['/ok', '/angry', '/template', '/nan', '/missing', '/broken', '/throws', '/boom', '/hang', '/file', '/logout', '/manual.pdf', '/ok#hash'].map((p) => `<a href="${p}">${p}</a>`).join('') + '<a href="mailto:a@example.com">メール</a><a href="http://[">壊れたリンク</a>'),
  '/ok': page('よい画面'),
  '/angry': page('ANGRY'),
  '/template': page('差し込み', '<p>こんにちは、{{name}} さん</p>'),
  '/nan': page('合計', '<p>合計: NaN 円</p>'),
  '/broken': page('こわれた'),
  '/throws': page('スクリプト', '<script>throw new Error("こわれた部品")</script>'),
  '/boom': page('BOOM {{x}}', '<button>BOOM</button><button>ほか</button>'),
};

let base: string;
const asked: string[] = [];
const cookiesSeen: string[] = [];
const dir = projectTmp('triage-');
before(async () => {
  ({ url: base } = await listen((req, res) => {
    asked.push(req.url!);
    cookiesSeen.push(req.headers.cookie ?? '');
    if (req.url === '/hang') return;
    if (req.url === '/file') {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', 'attachment; filename="a.bin"');
      return void res.end('x');
    }
    const body = PAGES[req.url!];
    res.statusCode = body ? (req.url === '/broken' ? 500 : 200) : 404;
    res.end(body ?? page('ありません'));
  }));
});
after(async () => {
  for (const s of servers) {
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

const go = (url: string, opts: Partial<TriageOptions> = {}) => triage(url, { decider: new FakeDecider(), maxPages: 40, cookies: {}, workers: 3, reportDir: dir, openTimeout: 700, ...opts });

/** 開いたブラウザを覚えておき、すべて閉じたかを確かめる */
async function openedBrowsers(run: () => Promise<unknown>): Promise<Browser[]> {
  const launch = chromium.launch;
  const opened: Browser[] = [];
  chromium.launch = async function (...args) {
    const b = await launch.apply(chromium, args);
    opened.push(b);
    return b;
  };
  try {
    await run();
  } finally {
    chromium.launch = launch;
  }
  return opened;
}

test('巡回は、モデルの判定と規則の両方で異常の画面を挙げ、1つの画面が開けなくても、答えが返らなくても、ほかの画面の結果を残す', { timeout: 60_000 }, async () => {
  const r = await go(base);
  const flags = Object.fromEntries(r.pages.map((p) => [p.url.slice(base.length), p.flags.map((f) => `${f.source}:${f.key}`)]));
  assert.deepEqual(flags, {
    '/': [], '/ok': [],
    '/angry': ['model:error'],
    '/template': ['rule:rule'],
    '/nan': ['rule:rule'],
    '/missing': ['rule:console', 'rule:http'],
    '/broken': ['rule:console', 'rule:http'],
    '/throws': ['rule:console'],
    // モデルが答えなくても、規則で分かったことは残す
    '/boom': ['rule:unjudged', 'rule:rule'],
    '/hang': ['rule:unreachable'],
  });
  const text = formatTriage(r);
  assert.match(text, /10 画面を巡回.*要確認 8 画面/);
  assert.match(text, /問題なし: \/, \/ok$/m);
  assert.match(text, /開けない: .*Timeout 700ms/);
  assert.match(text, /モデルで確かめられない: モデルが答えなかった/);
  // ダウンロードは画面ではないので、異常にも「問題なし」にも数えず、分けて知らせる
  assert.match(text, /画面ではない（ダウンロードなど）: \/file/);
  // ログアウトや PDF のリンクは開かない
  assert.deepEqual(asked.filter((u) => /logout|pdf/.test(u)), []);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'triage.json'), 'utf8')).pages.length, 10);
});

test('応答のないサイトを「問題なし」と言わない', async () => {
  const gone = await listen(() => {});
  await new Promise<void>((r) => gone.server.close(() => r()));
  const r = await go(gone.url);
  assert.deepEqual(r.pages.map((p) => p.flags.map((f) => f.key)), [['unreachable']]);
  assert.match(formatTriage(r), /開けない: つながらない（サーバーが動いているか/);
  assert.doesNotMatch(formatTriage(r), /問題なし/);
});

test('巡回は、番号の先頭が同じだけの別のポートへは出ない', async (t) => {
  // 4桁のポートと、そのあとに数字を足した5桁のポートの組を探す
  for (let p = 4700; p < 6500; p++) {
    let other;
    try {
      other = await listen((_req, res) => res.end(page('よそのサイト')), p * 10 + 1);
    } catch {
      continue;
    }
    const seen: string[] = [];
    other.server.on('request', (req) => seen.push(req.url!));
    let top;
    try {
      top = await listen((_req, res) => res.end(page('入口', `<a href="${other.url}/pay">支払う</a>`)), p);
    } catch {
      continue;
    }
    const r = await go(top.url);
    assert.deepEqual(r.pages.map((x) => x.url), [`${top.url}/`]);
    assert.deepEqual(seen, []);
    return;
  }
  t.skip('空いているポートの組がない');
});

test('渡していない Cookie は付けない（デモサイト用の consent=all を、ほかのサイトに送らない）', async () => {
  cookiesSeen.length = 0;
  await go(`${base}/ok`);
  assert.deepEqual([...new Set(cookiesSeen)], ['']);
  await go(`${base}/ok`, { cookies: { consent: 'all' } });
  assert.equal(cookiesSeen.at(-1), 'consent=all');
});

test('準備のシナリオが失敗しても、手順の要素を選ぶモデルが失敗しても、ブラウザを閉じる', async () => {
  const a = await openedBrowsers(() => assert.rejects(go(base, { prepare: async () => { throw new Error('ログインできない'); } }), /ログインできない/));
  const b = await openedBrowsers(() => assert.rejects(inspect(`${base}/boom`, '送信ボタンを押す', { decider: new FakeDecider(), cookies: {}, ground: DEFAULT_GROUND, headed: false })));
  assert.deepEqual([...a, ...b].map((x) => x.isConnected()), [false, false]);
});

test('ほかのサイトへ転送された画面は、判定せずに、転送された先と一緒に知らせる', async () => {
  const other = await listen((_req, res) => res.end(page('外の画面 {{name}}', '<a href="/2">次</a>')));
  const here = await listen((req, res) => {
    if (req.url !== '/') return void res.writeHead(302, { Location: `${other.url}/top` }).end();
    res.end(page('入口', '<a href="/out">外へ</a>'));
  });
  const r = await go(`${here.url}/`);
  assert.deepEqual(r.pages.map((p) => p.url), [`${here.url}/`]);
  assert.deepEqual(r.offsite, [{ url: `${here.url}/out`, to: other.url }]);
  assert.match(formatTriage(r), new RegExp(`ほかのサイトへ転送された（判定していない）: /out → ${other.url}`));
  // 始めの画面が転送されたら、確かめた画面は1つもない
  const none = await go(`${here.url}/out`);
  assert.deepEqual(none.pages, []);
});

test('読んでいる途中でスクリプトが止まらなくなる画面があっても、待ち続けずに、読めない画面として残す', { timeout: 60_000 }, async () => {
  // 要素の一覧を取り終えた（要素に印が付いた）あとで止まる
  const stuck = '<script>new MutationObserver(() => setTimeout(() => { for (;;); }, 0)).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-jev-id"] })</script>';
  const late = await listen((req, res) => res.end(page('入口', req.url === '/late' ? `<a href="/">戻る</a>${stuck}` : '<a href="/late">止まる画面</a>')));
  const r = await Promise.race([go(`${late.url}/`, { pageTimeout: 1000 }), new Promise<undefined>((ok) => setTimeout(() => ok(undefined), 15_000).unref())]);
  assert.ok(r, '15秒たっても終わらない');
  assert.deepEqual(r.pages.map((p) => p.flags.map((f) => f.key)), [[], ['unjudged']]);
  assert.match(r.pages[1].flags[0].text, /画面を読めない: .*応答しない/);
});

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const cli = (...args: string[]) => cliWith({}, ...args);
const cliWith = (env: Record<string, string>, ...args: string[]) => new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
  execFile(process.execPath, [CLI, ...args, '--model', 'lexical', '--report', dir], { cwd: dir, timeout: 60_000, env: { ...process.env, MIKIWAME_EMBED: 'none', MIKIWAME_USAGE: 'off', ...env } }, (err, stdout, stderr) => resolve({ code: err ? Number(err.code ?? 1) : 0, stdout, stderr }));
});

test('triage の終了コードは、要確認の画面があれば1、なければ0', async () => {
  const good = await cli('triage', `${base}/ok`);
  assert.equal(good.code, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /要確認 0 画面/);
  const bad = await cli('triage', `${base}/template`);
  assert.equal(bad.code, 1, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /テンプレートの変数がそのまま出ている/);
  // 画面を1つも確かめていないのに、0で終わらない
  const none = await cli('triage', `${base}/file`);
  assert.equal(none.code, 1, none.stdout + none.stderr);
});

test('triage --demo は、デモサイトの Cookie の確認を先に済ませて巡回する', async () => {
  const r = await cli('triage', '--demo', '--max-pages', '1');
  assert.match(r.stdout, /1 画面を巡回/, r.stderr);
  const [top] = JSON.parse(readFileSync(join(dir, 'triage.json'), 'utf8')).pages;
  assert.equal(top.status, 200);
});

test('triage --setup で使った環境変数の値を、端末にも triage.json にも出さない', async () => {
  const value = "dummy'Word(77)!";
  const { url } = await listen((req, res) => {
    const u = decodeURIComponent(/u=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '');
    res.end(page(u ? `${u} さんの画面` : '入口', `<a href="/me?u=${encodeURIComponent(u)}">自分</a><label>名前<input id="n"></label><button onclick="document.cookie = 'u=' + encodeURIComponent(n.value); location.reload()">入る</button>${u ? `<script>throw new Error(${JSON.stringify(`${'あ'.repeat(70)}${u}`)})</script>` : ''}`));
  });
  writeFileSync(join(dir, 'login.yaml'), `name: 入る\nsteps:\n  - 名前に「{{env.MIKIWAME_T_NAME}}」と入力\n  - '「入る」をクリック'\n`);
  const r = await cliWith({ MIKIWAME_T_NAME: value }, 'triage', url, '--setup', 'login.yaml');
  const all = r.stdout + r.stderr + readFileSync(join(dir, 'triage.json'), 'utf8');
  assert.match(r.stdout, /2 画面を巡回/, r.stderr);
  assert.match(all, /\{\{env\.MIKIWAME_T_NAME\}\} さんの画面/);
  // 77 だけを探すと、triage.json の時間の数字に当たることがある
  assert.doesNotMatch(all, /dummy|Word|\(77\)|%2877%29/);
});

test('triage --setup と outline --after の手順でも、許可していないサイトへの移動を止める', async () => {
  let hits = 0;
  const other = await listen((_req, res) => {
    hits++;
    res.end(page('外の決済', '<button>支払う</button>'));
  });
  const shop = await listen((_req, res) => res.end(page('店', `<a href="${other.url}/">決済へ</a>`)));
  writeFileSync(join(dir, 'pay.yaml'), `name: 払う\nsteps:\n  - '「決済へ」をクリック'\n`);
  writeFileSync(join(dir, 'allow.config.yaml'), `baseUrl: ${shop.url}\nallowOrigins: ['${shop.url}']\n`);
  for (const args of [['outline', '--after', 'pay.yaml'], ['triage', '--setup', 'pay.yaml']]) {
    const r = await cli(...args, '--config', 'allow.config.yaml');
    assert.equal(r.code, 1, args[0]);
    assert.match(r.stdout + r.stderr, /許可していないサイトへの移動を止めた/, args[0]);
    assert.doesNotMatch(r.stdout, /外の決済/, args[0]);
  }
  assert.equal(hits, 0);
});

test('巡回は、同じ行き先を指すリンクのどれかが消す操作なら開かない。あとの画面で消す操作と分かったものも、まだなら開かない', async () => {
  const hit: string[] = [];
  const list = (body: string) => page('一覧', body);
  const trash = '<i class="fa fa-trash">◯</i>';
  const SITE: Record<string, string> = {
    '/': list(`<a href="/m?x=1&n=1">${trash}</a> <a href="/m?x=1&n=1">削除</a> <a href="/m?x=1&n=2">削除</a> <a href="/m?x=1&n=2">記事その2</a> <a href="/m?x=1&n=3">${trash}</a> <a href="/next">次の画面</a> <a href="/m?x=1&n=4">記事その4</a> <a href="/m?x=1&n=5">記事その5</a>`),
    // n=2 は、ふつうの名前だけで、もう一度出る。n=4 は、ここで消す操作と分かる
    '/next': list('<a href="/m?x=1&n=2">記事その2</a> <a href="/m?x=1&n=4" title="削除">◯</a>'),
  };
  const site = await listen((req, res) => {
    hit.push(req.url!);
    res.end(SITE[req.url!] ?? page('記事'));
  });
  const r = await go(`${site.url}/`, { workers: 1 });
  assert.deepEqual(hit.filter((u) => u.startsWith('/m')), ['/m?x=1&n=5']);
  assert.deepEqual(r.skipped.map((u) => u.replace(/.*n=/, '')), ['1', '2', '3', '4']);
  assert.ok(!r.pages.some((p) => r.skipped.includes(p.url)), '開いた画面と、踏まなかったリンクの両方には出ない');
});

test('巡回は、開くのではなく送るリンク（data-method="delete"）と同じ URL の画面も開く。離れるときに「破棄」と聞くだけのリンクと、似たクラス名のリンクも開く', async () => {
  const hit: string[] = [];
  const site = await listen((req, res) => {
    hit.push(req.url!);
    res.end(req.url === '/' ? page('投稿', `<a href="/posts/1">Show</a> <a href="/posts/1" data-method="delete" data-confirm="Are you sure?">Destroy</a> <a href="/posts/2">見る</a> <a href="/posts/2" data-turbo-method="delete">削除</a> <a href="/posts/3" data-method="patch">公開</a> <a href="/posts/3" data-method="delete">削除</a> <a href="/posts/4" data-method="delete">削除</a> <a href="/posts/4">見る</a>
<a href="/list" onclick="return confirm('入力内容は破棄されます。よろしいですか？')">戻る</a> <a href="/about" class="remove-underline">詳細</a> <a href="/m?n=1" class="btn-delete">×</a> <a href="/m?n=2" onclick="return confirm('削除しますか？')">◯</a> <a href="/m?n=3" data-confirm="削除しますか？">◯</a> <a href="/m?n=4" data-turbo-confirm="削除しますか？">◯</a>`) : page('画面'));
  });
  const r = await go(`${site.url}/`, { workers: 1 });
  assert.deepEqual(hit.filter((u) => u !== '/' && !u.includes('favicon')).sort(), ['/about', '/list', '/posts/1', '/posts/2', '/posts/4']);
  // 送るリンクだけが指す画面は、開いてよいか分からない
  assert.deepEqual(r.skipped.map((u) => u.slice(site.url.length)).sort(), ['/m?n=1', '/m?n=2', '/m?n=3', '/m?n=4', '/posts/3']);
});

test('巡回は、JavaScript が別に送る「削除」（Laravel・Alpine・Livewire・htmx の書き方）と同じ URL の詳細を開く。止めるのが条件つきのものや、行き先に移るものは、開かない', async () => {
  const sends = [`onclick="event.preventDefault(); document.getElementById('d').submit();"`, `onclick="event.preventDefault(); if (confirm('削除しますか？')) document.getElementById('d').submit();"`, '@click.prevent="destroy(1)"', 'wire:click.prevent="delete(1)"', 'hx-delete="/x"'];
  // 聞き返して「はい」なら、そのまま開いて消すもの
  const opens = [`onclick="if (!confirm('削除しますか？')) event.preventDefault()"`, `onclick="event.preventDefault(); if (confirm('削除しますか？')) location.href = this.href"`, '@click.prevent="if (ask()) window.location = $el.href"'];
  const hit: string[] = [];
  const site = await listen((req, res) => {
    hit.push(req.url!);
    const rows = (all: string[], at: string) => all.map((a, i) => `<p><a href="/${at}/${i}">◯</a> <a href="/${at}/${i}" ${a}>削除</a></p>`).join('');
    res.end(req.url === '/' ? page('一覧', `${rows(sends, 's')}${rows(opens, 'o')}<a href="/bye" onclick="event.preventDefault(); document.getElementById('d').submit();">ログアウト</a><form id="d"></form>`) : page('画面'));
  });
  const r = await go(`${site.url}/`, { workers: 1, maxPages: 20 });
  assert.deepEqual(hit.filter((u) => u !== '/' && !u.includes('favicon')).sort(), sends.map((_, i) => `/s/${i}`));
  assert.deepEqual(r.skipped.map((u) => u.slice(site.url.length)).sort(), ['/bye', ...opens.map((_, i) => `/o/${i}`)]);
});

test('巡回は、「破棄」と聞くリンクのうち、書きかけのものが消えると知らせるだけのものを開き、作ったものを消すものは開かない', async () => {
  const leaves = ['入力内容は破棄されます。よろしいですか？', '入力中の内容を破棄して戻りますか？', '編集内容を破棄しますか？', '編集中のデータは消去されます', '変更を破棄して戻りますか？', '未保存の変更はすべて破棄されます', '入力した内容は削除されます。よろしいですか？', '書きかけの記事は破棄されます'];
  const deletes = ['作成した見積もりを破棄します。よろしいですか？', '変更申請を破棄しますか？', '入力済みの日報を破棄しますか？', 'この入力データを削除しますか？', '予約変更を破棄しますか？', '編集内容を破棄して、この記事を削除しますか？', '作成したデータを削除しますか？', '変更履歴を削除しますか？'];
  const hit: string[] = [];
  const site = await listen((req, res) => {
    hit.push(req.url!);
    const rows = (all: string[], at: string) => all.map((a, i) => `<a href="/${at}/${i}" onclick="return confirm('${a}')">◯</a>`).join(' ');
    res.end(req.url === '/' ? page('一覧', rows(leaves, 'l') + rows(deletes, 'd')) : page('画面'));
  });
  const r = await go(`${site.url}/`, { workers: 1, maxPages: 30 });
  assert.deepEqual(hit.filter((u) => u !== '/' && !u.includes('favicon')).sort(), leaves.map((_, i) => `/l/${i}`));
  assert.deepEqual(r.skipped.map((u) => u.slice(site.url.length)).sort(), deletes.map((_, i) => `/d/${i}`));
});

test('outline・inspect・triage の --allow-origin は、命令の行からも効く（外のサイトの枠の中と、転送された先の画面を出さない）', async () => {
  const other = await listen((_req, res) => res.end(page('外', '<h1>外のサイト</h1><button>外のボタン</button><p>値: undefined</p>')));
  const home = await listen((req, res) => {
    if (req.url === '/go') return void res.writeHead(302, { Location: `${other.url}/` }).end();
    res.end(page('家', `<h1>家</h1><button>家のボタン</button><a href="/go">次へ</a><iframe title="外の枠" src="${other.url}/" width="600" height="300"></iframe>`));
  });
  for (const args of [['outline', `${home.url}/`], ['inspect', `${home.url}/`, '「次へ」をクリック'], ['triage', `${home.url}/`]]) {
    const r = await cli(...args, '--allow-origin', home.url);
    assert.doesNotMatch(r.stdout, /外のボタン|外のサイト/, `${args[0]}: ${r.stdout}`);
    assert.match(r.stdout + r.stderr, /家|画面を巡回/, args[0]);
  }
  // triage の出力には枠の中の文字が出ないので、枠の中の壊れた表示（値: undefined）を数えたかで見分ける
  const [only, both] = await Promise.all([[home.url], [home.url, other.url]].map((ok) => cli('triage', `${home.url}/`, ...ok.flatMap((u) => ['--allow-origin', u]))));
  assert.deepEqual([only.code, both.code], [0, 1], only.stdout + both.stdout);
});
