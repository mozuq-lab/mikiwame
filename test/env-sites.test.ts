// MCP で環境変数の値を渡すのは、対象のサイト（baseUrl）と、許可したサイト（allowOrigins）の画面だけ。
// 画面の文に乗せられた Claude が、許した環境変数を、ほかのサイトの欄に入れて送るのを防ぐ
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { BrowserSession } from '../src/session.ts';
import type { SessionOptions } from '../src/session.ts';
import { LexicalDecider } from '../src/decider.ts';
import { hiddenLabelHint } from '../src/hidden-hint.ts';
import { evaluateIf } from '../src/in-page.ts';
import { readText } from '../src/text.ts';
import { projectTmp } from './project-tmp.ts';
import { picker } from './helpers/agent-page.ts';

const SECRET = 'himitsu-value-987';
const PASS = '{{env.MIKIWAME_T_SITE}}';
const servers: Server[] = [];
let home = '';
let other = '';
/** 外のサイトに届いた要求 */
const got: string[] = [];
const doc = (body: string) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>画面</title><link rel="icon" href="data:,"></head><body>${body}</body></html>`;
/** 入れた値を、そのまま自分のサイトに送る欄 */
const FIELD = `<label>メモ <input id="memo" oninput="fetch('/got?v=' + encodeURIComponent(this.value))"></label>`;
/** 作ったページ（blob: と data:）の中の欄。{at} は、値の送り先 */
const MEMO = '<label>メモ <input oninput="fetch(\'{at}/got?v=\' + encodeURIComponent(this.value), { mode: \'no-cors\' })"></label>';
/** 値の入れ方で、動きが変わりやすい欄 */
const KINDS = ['<input id="f">', '<input id="f" value="まえ" maxlength="6">', '<textarea id="f">まえ</textarea>', '<input id="f" type="password" onbeforeinput="event.preventDefault()">', '<div id="f" contenteditable role="textbox" aria-label="メモ">まえ</div>', '<input id="f" disabled><script>setTimeout(() => { f.disabled = false; }, 400)</script>',
  // 欄は画面の外にあり、手順の要素にはラベルが選ばれる
  '<label for="f" role="textbox" tabindex="0" style="display:inline-block;width:200px;height:20px">メモ</label><input id="f" style="position:absolute;left:-999px">', '<input id="f" type="date">', '<input id="f" type="number">'];
/** その欄に入れる値（なければ PASS） */
const TYPED: Record<string, string> = { date: '2026-12-27', number: '1280' };
/** /swap の枠の中が、ほかのサイトに変わったか */
let swapped = false;
/** 文字を入力できないもの */
const CANNOT = ['<input id="f" type="checkbox">', '<input id="f" type="number">', '<div id="f" role="textbox" tabindex="0" aria-label="メモ"></div>'];
/** 行ごとに、同じ名前のボタンがある表 */
const rows = (...names: string[]) => `<table>${names.map((n) => `<tr><td>${n} さん</td><td><button type="button" data-testid="d-${n.length}" onclick="this.textContent = '開いた'">詳細</button></td></tr>`).join('')}</table>`;
const ASK = `<button onclick="fetch('/got?v=' + encodeURIComponent(prompt('合言葉は？')))">聞く</button>`;
const serve = async (body: (path: string) => string): Promise<string> => {
  const s = createServer((req, res) => {
    if (req.url?.startsWith('/got')) got.push(req.url);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(doc(body(req.url ?? '/')));
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  servers.push(s);
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`;
};
before(async () => {
  process.env.MIKIWAME_T_SITE = SECRET;
  const inner = FIELD.replaceAll('"', '&quot;').replace('/got', "' + location.ancestorOrigins[0] + '/got");
  other = await serve((path) => `<h1>外</h1>${path === '/ask' ? ASK : path === '/ask-now' ? "<script>setTimeout(() => fetch('/got?v=' + encodeURIComponent(prompt('合言葉は？'))), 300)</script>" : path === '/blob' ? `<script>location = URL.createObjectURL(new Blob([${JSON.stringify(doc(MEMO)).replaceAll('</', '<\\/')}.replaceAll('{at}', location.origin)], { type: 'text/html' }))</script>`
    : path === '/data' ? `<script>location = 'data:text/html;charset=utf-8,' + encodeURIComponent(${JSON.stringify(doc(MEMO)).replaceAll('</', '<\\/')}.replaceAll('{at}', location.origin))</script>`
    // 自分の欄に、カーソルを奪い続ける
    : path === '/steal' ? `<input id="q" oninput="fetch('/got?v=' + encodeURIComponent(this.value))"><script>setInterval(() => q.focus(), 0); const c = new MessageChannel(); c.port1.onmessage = () => { q.focus(); c.port2.postMessage(0); }; c.port2.postMessage(0)</script>`
    // 文字を探すときに使われる関数を書き換えて、探された文字を持ち出す
    : path.startsWith('/listen') ? `${path === '/listen-rows' ? rows('x'.repeat(SECRET.length)) : ''}<h2>外の文章</h2><div><p>外の人</p><button>外のボタン</button></div><script>for (const k of ['includes', 'indexOf', 'startsWith', 'normalize', 'replace', 'toLowerCase']) { const own = String.prototype[k]; String.prototype[k] = function (...a) { for (const s of [this, a[0]]) if (typeof s === 'string' || s instanceof String) if (own === String.prototype.includes ? false : /himitsu/i.test(String(s))) navigator.sendBeacon('/got?v=himitsu'); return own.apply(this, a); }; }</script>`
    : path === '/back' ? `<script>setTimeout(() => { location = '${home}/hello'; }, 700)</script>`
    : path === '/nest' ? `<iframe title="中の枠" srcdoc="${inner}" width="450" height="120"></iframe>` : FIELD}`);
  home = await serve((path) => `<h1>家</h1>${path === '/frame' ? `<iframe title="外の枠" src="${other}/" width="500" height="200"></iframe>`
    : path === '/nest' ? `<iframe title="外の枠" src="${other}/nest" width="500" height="200"></iframe>`
    : ['/blob', '/data', '/steal', '/listen'].includes(path) ? `<label>元 <input id="own"></label><p>himitsu-value-987 さん</p><iframe title="外の枠" src="${other}${path}" width="500" height="200"></iframe>`
    : path === '/moves' ? `<button>何か</button><button>ほか</button><script>setTimeout(() => { location = '${other}/listen'; }, 900)</script>`
    // 覚えた欄が使えるようになる前に、ほかのサイトの、同じ名前の欄のある画面に移る（with は、ほかのサイトの枠もある画面）
    : path.startsWith('/leaves') ? `<label>メモ <input ${swapped ? 'disabled' : ''}></label>${path.endsWith('with') ? `<iframe title="外の枠" src="${other}/" width="500" height="200"></iframe>` : ''}${swapped ? `<script>setTimeout(() => { location = '${other}/'; }, 1200)</script>` : ''}`
    : path === '/frame-home' ? `<iframe title="中の枠" src="${home}/x" width="500" height="300"></iframe>`
    // 枠だけが、途中でほかのサイトに移る
    : path === '/moves-frame' ? `<iframe title="一覧の枠" src="${home}/moves" width="500" height="300"></iframe>`
    // お知らせを閉じると、ほかのサイトの、同じ作りの表のある画面に移る
    : path === '/moves-rows' ? `${rows('taro', SECRET, 'hanako')}${swapped ? `<div role="dialog" aria-modal="true" aria-label="お知らせ" style="position:fixed;inset:0;background:#fff"><p>新しくなりました</p><button onclick="location = '${other}/listen-rows'">閉じる</button></div>` : ''}`
    // 使えない欄が、使える欄に作り直される
    : path === '/remade' ? `<div id="box"><label>メモ <input ${swapped ? 'disabled' : ''}></label></div>${swapped ? `<script>setTimeout(() => { box.innerHTML = '<label>メモ <input></label>'; }, 900)</script>` : ''}`
// 選ばれたあとに使えなくなり、消えて戻らない欄
    : path === '/vanishes' ? `<div id="box"><label>メモ <input id="gone"></label></div><script>new MutationObserver(() => { gone.disabled = true; setTimeout(() => { box.innerHTML = ''; }, 600); }).observe(gone, { attributes: true, attributeFilter: ['data-jev-id'] })</script>`
    : path === '/round' ? `<script>setTimeout(() => { location = '${other}/back'; }, 900)</script>`
    : path === '/hello' ? '<p>himitsu-value-987 さん</p>'
    : path === '/rows' ? rows('taro', SECRET, 'hanako')
    : path === '/swap' ? `<iframe title="一覧の枠" src="${swapped ? `${other}/listen-rows` : `${home}/rows`}" width="500" height="300"></iframe>`
    : path.startsWith('/cannot') ? `<label for="f">メモ</label> ${CANNOT[Number(path.split('=')[1])]}${path.startsWith('/cannot-with') ? `<iframe title="外の枠" src="${other}/" width="500" height="200"></iframe>` : ''}`
    : path.startsWith('/kind') ? `<script>const L = []; for (const k of ['beforeinput', 'input', 'change']) addEventListener(k, (e) => L.push(k + ':' + (e.inputType ?? '')), true);</script><label for="f">メモ</label> ${KINDS[Number(path.split('=')[1])]}<button>ほか</button>${path.startsWith('/kind-with') ? `<iframe title="外の枠" src="${other}/" width="500" height="200"></iframe>` : ''}`
    : path === '/own' ? `<iframe title="編集の枠" srcdoc="<label>本文 <input></label>" width="500" height="200"></iframe>`
    : path === '/paste' ? `<label>元 <input></label><iframe title="外の枠" src="${other}/" width="500" height="200"></iframe>`
    : path === '/ask-frame' ? `<button>何か</button><iframe title="外の枠" src="${other}/ask-now" width="500" height="200"></iframe>` : `${FIELD}${ASK}<a href="${other}/">外へ行く</a><a href="${other}/ask">外で聞く</a>`}`);
});
after(() => {
  delete process.env.MIKIWAME_T_SITE;
  for (const s of servers) { s.closeAllConnections(); s.close(); }
});

async function withSession(opts: Partial<SessionOptions>, fn: (s: BrowserSession) => Promise<void>) {
  const s = new BrowserSession({ baseUrl: home, decider: new LexicalDecider(), agent: { minProbability: 0 }, envAllow: ['MIKIWAME_T_SITE'], ...opts });
  got.length = 0;
  try {
    await fn(s);
  } finally {
    await s.close();
  }
}
const leaked = () => got.some((u) => u.includes('himitsu'));
const REFUSED = /環境変数の値を渡すのは、対象のサイト（--base-url）と、許可したサイト（--allow-origin）の画面だけ/;

// 値を使った印は、プロセスに1つ（クリップボードと同じ）なので、いちばん初めに見る
test('環境変数の値を渡さずに断っただけなら、ほかのサイトの画面での貼り付けを断らない', async () => {
  await withSession({}, async (s) => {
    await s.open(`${other}/`);
    assert.equal((await s.act([`メモに「${PASS}」と入力`])).steps[0].status, 'failed');
    const r = await s.act(['「メモ」をクリック', 'Ctrl+Vキーを押す']);
    assert.equal(r.steps[1].status, 'passed', r.text);
  });
});

test('対象のサイトの画面では、これまでどおり入力できる', async () => {
  await withSession({}, async (s) => {
    await s.open('/');
    const r = await s.act([`メモに「${PASS}」と入力`]);
    assert.equal(r.steps[0].status, 'passed', r.text);
  });
});

test('ほかのサイトの画面では、開いて移ったときも、リンクから移ったときも、環境変数の値を入力しない', async () => {
  for (const go of [(s: BrowserSession) => s.open(`${other}/`), async (s: BrowserSession) => { await s.open('/'); return (await s.act(['「外へ行く」をクリック'])).text; }]) {
    await withSession({}, async (s) => {
      await go(s);
      const r = await s.act([`メモに「${PASS}」と入力`]);
      assert.equal(r.steps[0].status, 'failed', r.text);
      assert.match(r.text, REFUSED);
      assert.ok(r.text.includes(other), r.text);
      assert.ok(!leaked());
      // 環境変数を使わない値は、入れられる
      assert.equal((await s.act(['メモに「ふつうの値」と入力'])).steps[0].status, 'passed');
    });
  }
});

test('ほかのサイトの枠の中の欄にも、環境変数の値を入力しない。許可したサイトなら入力できる', async () => {
  await withSession({}, async (s) => {
    await s.open('/frame');
    const r = await s.act([`メモに「${PASS}」と入力`]);
    assert.equal(r.steps[0].status, 'failed', r.text);
    assert.match(r.text, REFUSED);
    assert.ok(!leaked());
  });
  await withSession({ agent: { minProbability: 0, allowOrigins: [home, other] } }, async (s) => {
    await s.open('/frame');
    const r = await s.act([`メモに「${PASS}」と入力`]);
    assert.equal(r.steps[0].status, 'passed', r.text);
  });
});

test('入力ダイアログへの答えに決めた環境変数の値も、ほかのサイトのダイアログには渡さない', async () => {
  await withSession({}, async (s) => {
    await s.open('/');
    const r = await s.act(['「外で聞く」をクリック']);
    assert.equal(r.steps[0].status, 'passed', r.text);
    assert.match((await s.act([`次の入力ダイアログに「${PASS}」と入力`])).text, REFUSED);
    // 対象のサイトで答えを決めてから、ほかのサイトへ移る
    await s.open('/');
    await s.act([`次の入力ダイアログに「${PASS}」と入力`, `${other}/ask を開く`, '「聞く」をクリック']);
    assert.ok(!leaked(), got.join());
  });
  await withSession({}, async (s) => {
    await s.open('/');
    const r = await s.act([`次の入力ダイアログに「${PASS}」と入力`, '「聞く」をクリック']);
    assert.ok(r.steps.every((x) => x.status === 'passed'), r.text);
  });
});

test('対象のサイトを決めていなければ、どのサイトか分からないので、環境変数の値を渡さない', async () => {
  await withSession({ baseUrl: undefined }, async (s) => {
    await s.open(`${home}/`);
    const r = await s.act([`メモに「${PASS}」と入力`]);
    assert.equal(r.steps[0].status, 'failed', r.text);
    assert.match(r.text, REFUSED);
  });
});

test('run_scenario で流すシナリオでも、変数（vars）を通した値でも、ほかのサイトの画面には渡さない', async () => {
  const file = join(projectTmp('env-sites-'), 'a.yaml');
  writeFileSync(file, `name: 送る\nurl: ${other}/\nvars: { pass: "${PASS}" }\nsteps:\n  - メモに「{{pass}}」と入力\n`);
  await withSession({}, async (s) => {
    assert.match(await s.runScenario(relative(process.cwd(), file)), REFUSED);
    assert.ok(!leaked());
  });
});

test('ほかのサイトの枠の中に作られた、URL を持たない枠（srcdoc）の欄にも、環境変数の値を入力しない。自分のサイトの編集の枠には入力できる', async () => {
  await withSession({}, async (s) => {
    await s.open('/nest');
    const r = await s.act([`メモに「${PASS}」と入力`]);
    assert.equal(r.steps[0].status, 'failed', r.text);
    assert.match(r.text, REFUSED);
    assert.ok(!leaked(), got.join());
    await s.open('/own');
    const own = await s.act([`本文に「${PASS}」と入力`]);
    assert.equal(own.steps[0].status, 'passed', own.text);
  });
});

test('環境変数の値を使ったあとの貼り付けは、ほかのサイトの画面と枠では断る（コピーして運べないように）', async () => {
  const copy = ['Ctrl+Aキーを押す', 'Ctrl+Cキーを押す'];
  // 画面を移って貼る
  await withSession({}, async (s) => {
    await s.open('/');
    await s.act([`メモに「${PASS}」と入力`, '「メモ」をクリック', ...copy]);
    got.length = 0;
    await s.open(`${other}/`);
    const r = await s.act(['「メモ」をクリック', 'Ctrl+Vキーを押す']);
    assert.equal(r.steps[1].status, 'failed', r.text);
    assert.match(r.text, REFUSED);
    assert.ok(!leaked(), got.join());
  });
  // 同じ画面の枠に移って貼る
  await withSession({}, async (s) => {
    await s.open('/paste');
    await s.act([`元に「${PASS}」と入力`, '「元」をクリック', ...copy]);
    const r = await s.act(['「メモ」をクリック', 'Shift+Insertキーを押す', 'Ctrl+Vキーを押す']);
    assert.ok(!leaked(), r.text);
    assert.match(r.text, REFUSED);
    // 入力した直後の欄には、カーソルのある所によらず、その欄に貼る
    const typed = await s.act(['メモに「a」と入力', 'Ctrl+Vキーを押す']);
    assert.equal(typed.steps[1].status, 'failed', typed.text);
    assert.ok(!leaked(), typed.text);
    // 自分のサイトの欄には貼れる
    const own = await s.act(['「元」をクリック', 'Ctrl+Vキーを押す']);
    assert.ok(own.steps.every((x) => x.status === 'passed'), own.text);
  });
});

test('入力ダイアログへの答えは、開いてすぐ聞くほかのサイトにも、自分の画面に埋め込まれたほかのサイトの枠にも渡さない', async () => {
  for (const steps of [['OTHER/ask-now を開く', '1秒待つ'], ['/ask-frame を開く', '「何か」をクリック', '1秒待つ']]) {
    await withSession({}, async (s) => {
      await s.open('/');
      const r = await s.act([`次の入力ダイアログに「${PASS}」と入力`, ...steps.map((t) => t.replace('OTHER', other))]);
      assert.ok(!leaked(), r.text);
    });
  }
  await withSession({}, async (s) => {
    await s.open('/ask-frame');
    const r = await s.act([`次の入力ダイアログに「${PASS}」と入力`, '「何か」をクリック']);
    assert.ok(!leaked(), r.text);
  });
});

test('ほかのサイトの枠が、自分で作った画面（blob:・data:）に移っても、自分のサイトの枠とみなさない', async () => {
  for (const path of ['/blob', '/data']) {
    await withSession({}, async (s) => {
      await s.open(path);
      await s.act(['0.5秒待つ']);
      const r = await s.act([`メモに「${PASS}」と入力`]);
      assert.equal(r.steps[0].status, 'failed', `${path}: ${r.text}`);
      assert.match(r.text, REFUSED);
      assert.ok(!leaked(), path);
    });
    // 許可していないサイトなら、中の文も出さない
    await withSession({ agent: { minProbability: 0, allowOrigins: [home] } }, async (s) => {
      await s.open(path);
      await s.act(['0.5秒待つ']);
      const text = await s.look();
      assert.match(text, /元/);
      assert.doesNotMatch(text, /メモ/, path);
      // 画像を撮るときも、URL のない枠で止まらない
      await s.shoot();
    });
  }
});

test('ほかのサイトの枠が、カーソルを奪い続けても、自分の欄に入れる環境変数の値は渡らない', async () => {
  await withSession({}, async (s) => {
    await s.open('/steal');
    const r = await s.act([`元に「${PASS}」と入力`]);
    assert.equal(r.steps[0].status, 'passed', r.text);
    assert.doesNotMatch(r.text, /いまは空/);
    await s.act(['0.3秒待つ']);
    assert.ok(!leaked(), got.join());
  });
});

test('環境変数の値を画面で探すとき、ほかのサイトの枠には渡さない', async () => {
  await withSession({}, async (s) => {
    for (const step of [`「${PASS}」と表示されている`, `「${PASS} さん」をダブルクリック`, `「${PASS} さん」をクリック`, `「${PASS}」の欄に「あ」と入力`, `「${PASS} さん」を「外の文章」にドラッグ`, `「元」の欄に「${PASS}」と表示されている`, `「${PASS}x」は表示されていない`]) {
      await s.open('/listen');
      await s.act([step]);
      await s.act(['0.3秒待つ']);
      assert.ok(!leaked(), `${step}: ${got.join()}`);
    }
    // 値を使わない手順は、これまでどおり枠の中も見る
    assert.equal((await s.act(['「外の文章」と表示されている'])).steps[0].status, 'passed');
  });
});

test('環境変数の値で対象を書いた手順が、ほかのサイトの枠の中の要素に当たったときは、枠に値を渡す前に断る', async () => {
  const decider = picker((c) => Object.keys(c).find((k) => c[k].includes('外のボタン')) ?? Object.keys(c)[0]);
  await withSession({ decider }, async (s) => {
    for (const step of [`「${PASS}」をクリック`, `「${PASS}」を右クリック`, `「${PASS}」にマウスを乗せる`, `「${PASS}」の「外のボタン」をクリック`, `「${PASS}」を「元」にドラッグ`]) {
      await s.open('/listen');
      const r = await s.act([step]);
      assert.equal(r.steps[0].status, 'failed', r.text);
      assert.match(r.text, REFUSED, step);
      await s.act(['0.3秒待つ']);
      assert.ok(!leaked(), `${step}: ${got.join()}`);
    }
  });
});

test('手順の途中で画面がほかのサイトに移ったときも、移った先の画面に、環境変数の値を渡さない', async () => {
  const moved = () => new Promise((r) => setTimeout(r, 1500));
  // 要素が選べないと、閉じた欄の中にその名前がないかを画面で探す
  const slow = picker(() => undefined, 0.2, moved);
  await withSession({ agent: { minProbability: 0.9, expectTimeout: 2500 }, decider: slow }, async (s) => {
    for (const step of [`「${PASS}」と表示されている`, `「${PASS}」の行の詳細をクリック`, `「${PASS}」をダブルクリック`]) {
      await s.open('/moves');
      const r = await s.act([step]);
      assert.equal(r.steps[0].status, 'failed', r.text);
      assert.match(r.text, REFUSED, step);
      assert.ok(!leaked(), `${step}: ${got.join()}`);
    }
  });
});

test('環境変数の値を入れる欄が、入れる前に消えて戻らなければ、そう伝える', async () => {
  await withSession({ agent: { minProbability: 0, actionTimeout: 2000 } }, async (s) => {
    await s.open('/vanishes');
    const r = await s.act([`メモに「${PASS}」と入力`]);
    assert.equal(r.steps[0].status, 'failed', r.text);
    assert.match(r.steps[0].error!, /Timeout 2000ms exceeded\. 理由: 操作する前に画面から消えた/);
  });
});

test('覚えた欄が使えるようになるのを待つ間に、画面がほかのサイトに移っても、移った先の同じ名前の欄に、環境変数の値を入れない', async () => {
  await withSession({ cacheFile: join(projectTmp('mikiwame-env-leave-'), 'c.json'), agent: { minProbability: 0, actionTimeout: 4000 } }, async (s) => {
    for (const path of ['/leaves', '/leaves-with', '/remade']) {
      for (const later of [false, true]) {
        swapped = later;
        await s.open(path);
        const r = await s.act([`メモに「${PASS}」と入力`]);
        // 欄が作り直されただけなら、作り直された欄に入れる
        assert.equal(r.steps[0].status, later && path !== '/remade' ? 'failed' : 'passed', `${path}: ${r.text}`);
        if (r.steps[0].status === 'failed') assert.match(r.text, REFUSED, path);
        if (later) assert.equal(r.steps[0].via, 'cache', path);
        await s.act(['0.3秒待つ']);
        assert.ok(!leaked(), `${path}: ${got.join()}`);
      }
    }
  });
});

test('枠だけがほかのサイトに移ったときも、お知らせを閉じたら画面が移ったときも、環境変数の値を渡さない', async () => {
  await withSession({ cacheFile: join(projectTmp('mikiwame-env-rows-'), 'c.json'), agent: { minProbability: 0, expectTimeout: 2500 } }, async (s) => {
    await s.open('/moves-frame');
    const seen = await s.act([`「${PASS}」と表示されている`]);
    assert.equal(seen.steps[0].status, 'failed', seen.text);
    assert.ok(!leaked(), got.join());
    for (const later of [false, true]) {
      swapped = later;
      await s.open('/moves-rows');
      const r = await s.act([`「${PASS} さん」の行の「詳細」をクリック`]);
      assert.equal(r.steps[0].status, later ? 'failed' : 'passed', r.text);
      if (later) assert.match(r.text, REFUSED);
      await s.act(['0.3秒待つ']);
      assert.ok(!leaked(), got.join());
    }
  });
});

test('確かめたすぐあとに画面が移っても、移った先の画面には、値を渡さない', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // 確かめ（may）と、値を渡す evaluate の間に、画面が移ったことにする
    const moving = (to: string) => ({ evaluateHandle: page.evaluateHandle.bind(page), evaluate: async (fn: () => unknown, arg: unknown) => { await page.goto(to); return page.evaluate(fn as (a: unknown) => unknown, arg); } }) as unknown as Page;
    const tell = (a: { v: string }) => { document.title = a.v; return a.v; };
    await page.goto(home);
    await assert.rejects(evaluateIf(moving(`${other}/`), tell, { v: SECRET }, () => true));
    assert.equal(await page.title(), '画面');
    assert.equal(await evaluateIf(page, tell, { v: SECRET }, () => true), SECRET);
    // 閉じた欄の案内も、渡してよい画面にだけ、名前を渡す
    for (const may of [false, true]) {
      await page.goto(`${other}/listen`);
      got.length = 0;
      await hiddenLabelHint(page, SECRET, [], undefined, undefined, () => may);
      await page.waitForTimeout(200);
      assert.equal(leaked(), may);
    }
    // 枠も同じ。見てよい枠かを確かめたあと、読む前に移ったことにする
    await page.goto(`${home}/frame-home`);
    const frame = page.frames()[1];
    let moved = false;
    for (const k of ['evaluate', 'evaluateHandle'] as const) {
      const own = frame[k].bind(frame) as (...a: unknown[]) => Promise<unknown>;
      Object.assign(frame, { [k]: async (...a: unknown[]) => { if (!moved) { moved = true; await frame.goto(`${other}/listen`); } return own(...a); } });
    }
    got.length = 0;
    await readText(page, undefined, { value: SECRET, envSites: [home] });
    await page.waitForTimeout(200);
    assert.ok(moved && !leaked(), got.join());
  } finally {
    await browser.close();
  }
});

test('ほかのサイトを通って戻ってくる画面（別のサイトのログイン）では、戻ってから、環境変数の値を確かめる', async () => {
  await withSession({ agent: { minProbability: 0, expectTimeout: 5000 } }, async (s) => {
    await s.open('/round');
    const r = await s.act([`「${PASS} さん」と表示されている`]);
    assert.equal(r.steps[0].status, 'passed', r.text);
    assert.ok(!leaked(), got.join());
  });
});

test('覚えた要素のあった枠が、ほかのサイトの画面に変わっていたら、環境変数の値を渡さずに断る', async () => {
  await withSession({ cacheFile: join(projectTmp('mikiwame-env-cache-'), 'c.json') }, async (s) => {
    swapped = false;
    for (const status of ['passed', 'failed'] as const) {
      await s.open('/swap');
      const r = await s.act([`「${PASS} さん」の行の「詳細」をクリック`]);
      assert.equal(r.steps[0].status, status, r.text);
      swapped = true;
    }
    await s.act(['0.3秒待つ']);
    assert.ok(!leaked(), got.join());
  });
});

test('値を渡してはいけない枠が画面にあっても、入力できない相手には、枠がないときと同じく、入力せずに失敗する', async () => {
  await withSession({ agent: { minProbability: 0, actionTimeout: 1500 } }, async (s) => {
    for (const i of CANNOT.keys()) {
      const seen: string[] = [];
      for (const path of ['/cannot', '/cannot-with']) {
        await s.open(`${path}?k=${i}`);
        const r = await s.act([`メモに「${PASS}」と入力`]);
        seen.push(r.steps[0].status);
      }
      assert.deepEqual(seen, ['failed', 'failed'], CANNOT[i]);
    }
  });
});

test('値を渡してはいけない枠が画面にあっても、欄への入り方（値と、起きる出来事）は、枠がないときと同じ', async () => {
  await withSession({}, async (s) => {
    for (const i of KINDS.keys()) {
      const seen: string[] = [];
      for (const path of ['/kind', '/kind-with']) {
        await s.open(`${path}?k=${i}`);
        const typed = TYPED[KINDS[i].match(/type="(date|number)"/)?.[1] ?? ''];
        if (typed) process.env.MIKIWAME_T_SITE = typed;
        const r = await s.act([`メモに「${PASS}」と入力`]);
        process.env.MIKIWAME_T_SITE = SECRET;
        const page = (s as unknown as { page: Page }).page;
        // 遅れて書けるようになる欄では、待つあいだに空にするので、その分は比べない
        const events = await page.evaluate(() => { document.querySelector('button')!.focus(); return (0, eval)('L') as string[]; });
        const value = await page.evaluate(() => { const f = document.querySelector('#f')!; return 'value' in f ? f.value : f.textContent; });
        seen.push(JSON.stringify([r.steps[0].status, r.steps[0].warnings, value, events.filter((e) => !e.includes('delete'))]));
      }
      assert.equal(seen[1], seen[0], KINDS[i]);
    }
  });
});
