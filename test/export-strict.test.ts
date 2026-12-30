// 書き出したテストが、mikiwame が失敗にする画面で、通ってしまわないか。
// 正しい画面で流した結果を書き出し、正しい画面と壊れた画面の両方で、mikiwame と書き出したテストの結果が同じになることを見る
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LexicalDecider } from '../src/decider.ts';
import { exportRun, scenarioCode } from '../src/export.ts';
import { runScenarios } from '../src/runner.ts';
import type { RunResult, ScenarioResult } from '../src/runner.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { parseStep } from '../src/steps.ts';
import { runCli } from './helpers/cli.ts';
import { playwright } from './helpers/playwright-run.ts';
import { projectTmp } from './project-tmp.ts';

const dir = projectTmp('export-strict-');

/** 同じ作りのサイト。bad は、壊れた画面を返す */
function site(bad: boolean): Server {
  const items: string[] = [];
  const visits: Record<string, number> = {};
  return createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    const later = (ms: number, fn: () => void) => void setTimeout(fn, ms);
    const h = (b: string) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`<!doctype html><html lang="ja"><link rel="icon" href="data:,"><title>t</title>${b}`);
    };
    const go = (to: string) => void res.writeHead(302, { Location: to }).end();
    const cookie = req.headers.cookie ?? '';
    switch (u.pathname) {
      case '/api/save': return later(600, () => { res.statusCode = bad ? 400 : 200; res.end('{}'); });
      case '/scope': return h(bad ? '<h1>申請</h1><p>別の画面</p>' : '<h1>申請</h1><dl><dt>状態</dt><dd>完了</dd></dl>');
      case '/late': return h(`<h1>編集</h1><button onclick="fetch('/api/save').then(r => { m.textContent = r.ok ? '' : '保存に失敗しました'; fix.disabled = r.ok; })">保存</button><button id="fix" disabled>やり直す</button><p id="m"></p>`);
      case '/later': return h(`<h1>編集</h1><button onclick="setTimeout(() => fetch('/api/slow?a').then(() => { m.textContent = '${bad ? '保存に失敗しました' : '保存した'}'; }), 200)">保存</button><p id="m"></p>`);
      case '/chain': return h(`<h1>編集</h1><button onclick="fetch('/api/quick').then(() => fetch('/api/slow?b')).then(() => { m.textContent = '${bad ? '保存に失敗しました' : '保存した'}'; })">保存</button><p id="m"></p>`);
      case '/three': return h(`<h1>編集</h1><button onclick="[200, 400, 3600].forEach((ms) => fetch('/api/same?ms=' + ms).then(() => { if (ms === 3600) m.textContent = '${bad ? '保存に失敗しました' : '保存した'}'; }))">保存</button><p id="m"></p>`);
      case '/api/same': return later(Number(u.searchParams.get('ms')), () => void res.end('{}'));
      case '/gone': return h(`<h1>編集</h1><button onclick="${bad ? "d.hidden = false; setTimeout(() => { d.hidden = true; }, 3000)" : 'd.title = 1'}">保存</button><div id="d" role="alertdialog" aria-modal="true" hidden style="position:fixed;inset:20%;background:#fdd">保存に失敗しました</div>`);
      case '/api/slow': return later(3200, () => void res.end('{}'));
      case '/api/long': return later(6000, () => void res.end('{}'));
      case '/api/quick': return later(800, () => void res.end('{}'));
      case '/fade': return h(`<h1>編集</h1><div id="d" role="dialog" aria-modal="true" style="position:fixed;inset:20%;background:#fff;transition:opacity .8s">保存しますか<button onclick="d.style.opacity = .02; setTimeout(() => d.remove(), 800)">はい</button></div>`);
      case '/nav': return h('<h1>入口</h1><a href="/slow">次へ</a>');
      case '/slow': return later(700, () => (bad ? go('/error/slow') : h('<h1>次の画面</h1>')));
      case '/error/slow': return h('<h1>次の画面</h1><p>在庫切れです</p>');
      case '/dialogs': return h(`<h1>一覧</h1><button onclick="alert('保存しました')">下書きを残す</button><button onclick="${bad ? '' : "alert('保存しました');"}log.textContent += '押した '">公開する</button><p id="log"></p>`);
      case '/price': return h(`<h1>合計</h1><p>${bad ? '11,280円' : '1,280円'}</p>`);
      case '/toast': return h(`<h1>編集</h1><p style="opacity:${bad ? 0 : 1}">変更を反映しました</p>`);
      case '/spaces': return h(bad ? '<h1>品</h1><p>在庫<br>なし</p>' : '<h1>品</h1>');
      case '/part': return h(`<h1>申請</h1><dl><dt>状態</dt><dd>${bad ? '完了（一部エラー）' : '完了'}</dd></dl><div><div><h3>履歴</h3><a href="#">すべて見る</a></div><div>${bad ? '差し戻し' : '承認'}</div></div><p style="${bad ? 'position:absolute;width:1px;height:1px;overflow:hidden' : ''}">送りました</p>`);
      case '/count': return h(`<h1>一覧</h1><dl><dt>件数</dt><dd>${bad ? 0 : 3}</dd></dl>`);
      case '/cart/': return bad ? go('/cart/old') : h('<h1>かご</h1>');
      case '/cart/old': return h('<h1>かご</h1>');
      case '/cookie': return h(`<h1>${/sid=[a-z0-9]+/.test(cookie) ? '会員' : 'ゲスト'}</h1><form action="/match"><label>番号<input name="n"></label><button>照合</button></form>`);
      case '/match': return h(`<h1>${new RegExp(`sid=${u.searchParams.get('n')}(;|$)`).test(cookie) ? '同じ番号' : '違う番号'}</h1>`);
      case '/items': {
        const [n, d] = [u.searchParams.get('n'), u.searchParams.get('d')];
        if (n) items.push(n);
        if (d) items.splice(items.indexOf(d), 1);
        return h(`<h1>品目</h1><form><label>名前<input name="n"></label><button>追加</button></form><table>${['見本', ...items].map((x) => `<tr class="item"><td>${x}</td><td><a role="button" href="/items?d=${encodeURIComponent(x)}">削除</a></td></tr>`).join('')}</table>`);
      }
      case '/rows': {
        const row = (x: string) => `<tr class="row"><td>${x}</td><td><button onclick="log.textContent = '${x}を選んだ'">選ぶ</button></td></tr>`;
        return h(`<h1>商品</h1><table>${(bad ? ['商品甲10', '商品乙2'] : ['商品甲1', '商品乙2']).map(row).join('')}</table><p id="log"></p>`);
      }
      // 操作で始まった長い通信のあとに、確認が出る
      case '/ask': return h(`<h1>送信</h1><button onclick="fetch('/api/long').then(() => { log.textContent = confirm('全員に送信しますか') ? '送った' : 'やめた'; })">送る</button><button onclick="seen.textContent = '見た'">見る</button><p id="log"></p><p id="seen"></p>`);
      // 開くたびに、文と、横のボタンが変わるお知らせ
      case '/news': case '/duty': {
        const first = (visits[u.pathname] = (visits[u.pathname] ?? 0) + 1) === 1;
        const [text, buttons] = u.pathname === '/news' ? [first ? '冬の催しです' : '春の催しです', ['閉じる', first ? '詳しく' : '応募する']] : [`本日の担当は${first ? '田中' : '佐藤'}です`, ['OK']];
        return h(`<h1>入口</h1><button onclick="log.textContent = '申し込んだ'">申し込む</button><p id="log"></p><div role="dialog" aria-modal="true" aria-label="お知らせ" style="position:fixed;inset:0;background:#fff"><p>${text}</p>${buttons.map((b) => `<button onclick="this.parentElement.remove()">${b}</button>`).join('')}</div>`);
      }
      case '/tabs': return h('<h1>元</h1><a href="/tab2" target="_blank">詳細を開く</a>');
      case '/tab2': return h(`<h1>詳細</h1><button onclick="log.textContent='申し込んだ'">申し込む</button><p id="log"></p><div role="dialog" aria-modal="true" aria-label="お知らせ" style="position:fixed;inset:0;background:#fff"><p>メルマガの案内です</p><button onclick="this.parentElement.remove()">閉じる</button></div>`);
    }
    h(`<h1>入口</h1><p>${bad ? '' : 'yamada-taro'} さん</p>`);
  });
}

const sites = { good: site(false), bad: site(true) };
const urls = { good: '', bad: '' };
before(async () => {
  for (const k of ['good', 'bad'] as const) {
    await new Promise<void>((r) => sites[k].listen(0, '127.0.0.1', r));
    urls[k] = `http://127.0.0.1:${(sites[k].address() as AddressInfo).port}`;
  }
});
after(() => {
  for (const s of Object.values(sites)) {
    s.closeAllConnections();
    s.close();
  }
});

/** 題 → 手順。壊れた画面では、どれも失敗する */
const CHECKS: Record<string, [url: string, ...steps: string[]]> = {
  欄のない否定: ['/scope', '「状態」の欄に「エラー」が表示されていない'],
  遅れて出る失敗の文字: ['/late', '「保存」をクリック', '「保存に失敗しました」が表示されていない'],
  遅れて始まる通信: ['/later', '「保存」をクリック', '「保存に失敗しました」が表示されていない'],
  続けて2回の通信: ['/chain', '「保存」をクリック', '「保存に失敗しました」が表示されていない'],
  同じ窓口への3つの通信: ['/three', '「保存」をクリック', '「保存に失敗しました」が表示されていない'],
  自分で消えるダイアログ: ['/gone', '「保存」をクリック', '「保存に失敗しました」というダイアログが出ない'],
  遅れて変わるボタン: ['/late', '「保存」をクリック', '「やり直す」が押せない'],
  移った先の否定: ['/nav', '「次へ」をクリック', '「在庫切れ」が表示されていない'],
  移った先のURLの否定: ['/nav', '「次へ」をクリック', 'URLが「/error/」を含まない'],
  '2回目のダイアログ': ['/dialogs', '「下書きを残す」をクリック', '「保存しました」というダイアログが出る', '「公開する」をクリック', '「保存しました」というダイアログが出る'],
  数の一部: ['/price', '「1,280円」と表示されている'],
  透明な文字: ['/toast', '「変更を反映しました」と表示されている'],
  改行をまたぐ否定: ['/spaces', '「在庫なし」が表示されていない'],
  値の一部: ['/part', '「状態」が「完了」になっている'],
  値の一部の否定: ['/part', '「状態」が「エラー」になっていない', '［履歴］に「差し戻し」が表示されていない'],
  読み上げのための文字: ['/part', '「送りました」と表示されている'],
  値の否定: ['/count', '「件数」が「0」になっていない'],
  URLの全体: ['/cart/', 'URLが「/cart/」になっている'],
  番号の似た行: ['/rows', '「商品甲1」の「選ぶ」をクリック', '「商品甲1を選んだ」と表示されている'],
  環境変数の文字: ['/', '「{{env.MIKIWAME_STRICT_USER}}」と表示されている'],
};
/** 正しい画面で通ればよいもの */
const WORKS = `name: 乱数の Cookie
url: /cookie
cookies: { sid: "{{random.id}}" }
steps:
  - 「会員」と表示されている
  - 番号に「{{random.id}}」と入力
  - 「照合」をクリック
  - 「同じ番号」と表示されている
---
name: 乱数の行を消す
url: /items
steps:
  - 名前に「品{{random.id}}」と入力
  - 「追加」をクリック
  - 「品{{random.id}}」の「削除」をクリック
  - 「品{{random.id}}」が表示されていない
---
name: ゆっくり消えるダイアログ
url: /fade
steps:
  - 「はい」をクリック
  - ダイアログが出ない
---
name: 新しいタブのポップアップ
url: /tabs
steps:
  - 「詳細を開く」をクリック
  - 「申し込む」をクリック
  - 「申し込んだ」と表示されている
---
name: 長い通信のあとの確認
url: /ask
steps:
  - 次の確認ダイアログでキャンセルを押す
  - 「送る」をクリック
  - 「見る」をクリック
  - 「やめた」と表示されている
---
name: 横のボタンの変わるお知らせ
url: /news
steps:
  - 「申し込む」をクリック
  - 「申し込んだ」と表示されている
---
name: 文だけ変わる OK のお知らせ
url: /duty
steps:
  - 「申し込む」をクリック
  - 「申し込んだ」と表示されている
`;
const yaml = [...Object.entries(CHECKS).map(([name, [url, ...steps]]) => `name: "${name}"\nurl: ${url}\nsteps:\n${steps.map((s) => `  - ${s}\n`).join('')}`), WORKS].join('---\n');

test('書き出したテストは、mikiwame が失敗にする画面で失敗し、通す画面で通る', { timeout: 110_000 }, async () => {
  process.env.MIKIWAME_STRICT_USER = 'yamada-taro';
  const run = (base: string, name: string, text: string) => runScenarios(parseScenarioDocs(text, 'scenarios/strict.yaml'), { baseUrl: base, decider: new LexicalDecider(), workers: 5, headed: false, cookies: {}, reportDir: join(dir, name), screenshots: false, trace: false, agent: { minProbability: 0, expectTimeout: 1500 } });
  const onlyChecks = yaml.split('---\n').slice(0, Object.keys(CHECKS).length).join('---\n');
  const [good, bad] = await Promise.all([run(urls.good, 'good', yaml), run(urls.bad, 'bad', onlyChecks)]);
  assert.deepEqual(good.scenarios.filter((s) => s.status !== 'passed').map((s) => `${s.name}: ${s.error}`), []);
  assert.deepEqual(bad.scenarios.filter((s) => s.status !== 'failed').map((s) => s.name), [], '壊れた画面では、mikiwame は失敗にする');
  const specs = join(dir, 'specs');
  exportRun(JSON.parse(JSON.stringify(good)) as RunResult, specs);
  const code = readFileSync(join(specs, 'strict.spec.ts'), 'utf8');
  assert.ok(!code.includes('yamada-taro'), '環境変数の値を書かない');
  const env = { MIKIWAME_STRICT_USER: 'yamada-taro' };
  const [onGood, onBad] = await Promise.all([playwright(specs, urls.good, { work: join(dir, 'w-good'), env }), playwright(specs, urls.bad, { work: join(dir, 'w-bad'), env, workers: 5 })]);
  const names = Object.keys(CHECKS);
  assert.deepEqual(Object.entries(onGood.results).filter(([, r]) => r !== 'passed'), [], onGood.output);
  assert.equal(Object.keys(onGood.results).length, names.length + 7, onGood.output);
  assert.deepEqual(names.filter((n) => onBad.results[n] !== 'failed'), [], '壊れた画面で、失敗しなかった');
});

test('環境変数がないと、書き出したテストは、何も確かめずに通るのではなく、名前を挙げて失敗する', { timeout: 60_000 }, async () => {
  const specs = join(dir, 'noenv');
  const steps = ['「{{env.MIKIWAME_NOT_SET}}」と表示されている', '「{{env.MIKIWAME_NOT_SET}}」が表示されていない', 'URLが「{{env.MIKIWAME_NOT_SET}}」を含む'];
  exportRun({ scenarios: steps.map((s) => result(s, [s])), model: 'm', startedAt: 't', baseUrl: urls.good } as unknown as RunResult, specs);
  const r = await playwright(specs, urls.good, { work: join(dir, 'w-noenv') });
  assert.deepEqual(Object.values(r.results), ['failed', 'failed', 'failed'], r.output);
  assert.match(r.output, /環境変数 MIKIWAME_NOT_SET が設定されていない/);
});

test('動き続ける画面でも、書き出したテストは時間切れにならない', { timeout: 100_000 }, async () => {
  const buttons = `<h1>編集</h1><button onclick="m.textContent='保存した'">保存</button><button onclick="m.textContent='戻した'">戻す</button><button disabled>送る</button><p id="m"></p>`;
  const moving: Record<string, string> = {
    '/tick': '<p id="c"></p><script>setInterval(() => { c.textContent = performance.now(); }, 100)</script>',
    '/iframe': "<script>onload = () => setTimeout(() => { const f = document.createElement('iframe'); f.src = '/hang'; document.body.append(f); })</script>",
    '/seg': '<p id="c"></p><script>let n = 0; setInterval(() => { c.textContent = performance.now(); }, 100); setInterval(() => fetch(`/part/${n++}`), 500)</script>',
    '/poll': "<script>(async () => { for (;;) await fetch('/lp').catch(() => {}); })()</script>",
  };
  const server = createServer((req, res) => {
    if (req.url === '/hang') return;
    if (req.url!.startsWith('/part/')) return void setTimeout(() => res.end('x'), 300);
    if (req.url === '/lp') return void setTimeout(() => res.end('x'), 1500);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><html lang="ja"><link rel="icon" href="data:,"><title>t</title>${buttons}${moving[req.url!] ?? ''}`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const steps = ['「保存」をクリック', '「失敗しました」が表示されていない', '「戻す」をクリック', '「失敗しました」が表示されていない', '「送る」が押せない'];
  const specs = join(dir, 'moving');
  exportRun({ scenarios: Object.keys(moving).map((u) => ({ ...result(u, steps), url: u, steps: steps.map((t, i) => ({ ...rec(i, t), ...(/「(保存|戻す|送る)」/.test(t) ? { strategy: { by: 'role', role: 'button', name: t.match(/「(.+?)」/)![1] } } : {}) })) })), model: 'm', startedAt: 't', baseUrl: base } as unknown as RunResult, specs);
  const t0 = performance.now();
  const r = await playwright(specs, base, { work: join(dir, 'w-moving'), workers: 4 });
  server.closeAllConnections();
  server.close();
  assert.deepEqual(r.results, { '/tick': 'passed', '/iframe': 'passed', '/seg': 'passed', '/poll': 'passed' }, r.output);
  assert.ok(performance.now() - t0 < 25_000, `${performance.now() - t0}ms`);
});

const rec = (index: number, text: string): ScenarioResult['steps'][number] => ({ index, text, kind: parseStep(text).kind, step: parseStep(text), source: parseStep(text), status: 'passed', via: 'direct', modelCalls: 0, modelMs: 0, totalMs: 1, url: '' });
const result = (name: string, steps: string[], extra: Partial<ScenarioResult> = {}): ScenarioResult => ({ name, file: 'scenarios/a.yaml', url: '/', tags: [], status: 'passed', skipped: [], durationMs: 1, steps: steps.map((t, i) => rec(i, t)), ...extra });

test('失敗したシナリオと、流していないシナリオは、通るテストとして書き出さない', () => {
  const failed = scenarioCode(result('途中で失敗', ['「入口」と表示されている'], { status: 'failed', error: '2. 「押す」をクリック: 見つからない\nreturn', skipped: ['「済」と表示されている'] }));
  assert.match(failed, /^\/\/ 記録時に失敗したので、動かさない（直して流し直してから、書き出し直す）: 2\. 「押す」をクリック: 見つからない return\ntest\.fixme\('途中で失敗', /);
  assert.match(scenarioCode(result('通った', ['「入口」と表示されている'])), /^test\('通った', /);
});

test('export は、失敗したシナリオの数を知らせ、自分が書き出していないファイルには上書きしない', async () => {
  const work = join(dir, 'cli');
  mkdirSync(join(work, 'exported'), { recursive: true });
  writeFileSync(join(work, 'results.json'), JSON.stringify({ scenarios: [result('通った', ['「入口」と表示されている']), result('落ちた', [], { status: 'failed', error: 'だめ' })], model: 'm', startedAt: 't', baseUrl: urls.good }));
  const run = () => runCli(work, ['export', 'results.json', '--out', 'exported']);
  const first = await run();
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stdout + first.stderr, /通っていないシナリオが1件ある（落ちた）。test\.fixme にして、動かないようにした/);
  // 自分が書き出したものは、書き出し直せる
  assert.equal((await run()).code, 0);
  writeFileSync(join(work, 'exported', 'a.spec.ts'), "import { test } from '@playwright/test';\n// 手で書いた\n");
  const refused = await run();
  assert.equal(refused.code, 2);
  assert.match(refused.stderr, /exported\/a\.spec\.ts は、mikiwame が書き出したファイルではないので、上書きしない/);
  assert.match(readFileSync(join(work, 'exported', 'a.spec.ts'), 'utf8'), /手で書いた/);
  writeFileSync(join(work, 'results.json'), '{"ok":true}');
  const wrong = await run();
  assert.equal(wrong.code, 2);
  assert.match(wrong.stderr, /results\.json は、mikiwame run の結果（results\.json）ではない/);
});
