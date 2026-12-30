// MCP で Claude に返す文から、手順に書いた環境変数の値と、伏せる指定（mask）に合う文字を隠す

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LexicalDecider } from '../src/decider.ts';
import { buildOutline, formatBrief, formatOutline } from '../src/outline.ts';
import { BrowserSession } from '../src/session.ts';
import type { SessionOptions } from '../src/session.ts';
import type { PageSnapshot } from '../src/snapshot.ts';
import { projectTmp } from './project-tmp.ts';

let server: Server;
let url = '';
const PAGE = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>会員</title></head><body><h1>会員</h1>
<label>合言葉 <input id="word" oninput="echo.textContent = 'あなたの合言葉は ' + this.value + ' です'"></label>
<p id="echo"></p><p>担当: tanaka@example.com ／ 電話 090-1234-5678</p></body></html>`;
const MAIL = 'yamada.hanako.longname@example.co.jp';
const COOKIE = 'sess-0123456789abcdef0123456789abcdef-END';
const PASS = 'dummy-Passw0rd-long-value-9913';
/** 前に送られた値（別のブラウザで送った値も、画面に出る） */
let saved = '';
const html = (body: string) => `<!doctype html><html lang="ja"><meta charset="utf-8"><title>会員</title><main>${body}</main></html>`;
const PAGES: Record<string, () => string> = {
  // 画面の説明の本文は140字で切る。その切れ目に、伏せる文字が来る
  '/brief': () => html(`<p>${'お知らせです。'.repeat(17)}連絡先は ${MAIL} です</p>`),
  '/brief-cookie': () => html(`<p>${'お知らせです。'.repeat(17)}合言葉は ${COOKIE} です</p>`),
  // 本文は3,000字ずつ返す。その切れ目に、伏せる文字が来る
  '/long': () => html(`<p>${'あ'.repeat(2985)}${MAIL} の${'い'.repeat(100)}</p>`),
  '/section': () => html(`<section><h2>${MAIL} の設定</h2><button>保存</button></section>`),
  // 画面が答えを返さないまま、伏せる文字の入った長い値の欄が残る
  '/input': () => html(`<label>連絡先 <input value="${MAIL}"></label><button aria-label="${'い'.repeat(20)}${MAIL}">送る</button>`),
  '/braces': () => html('<p>会員番号: 12345678 {{env.X}} 名前: 山田花子</p>'),
  '/profile': () => html(`<label>表示名 <input id="n"></label><button onclick="fetch('/save?v=' + encodeURIComponent(n.value)).then(() => location.reload())">保存</button><p>いまの表示名: ${saved}</p>`),
};
before(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://localhost');
    if (u.pathname === '/save') saved = u.searchParams.get('v') ?? '';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGES[u.pathname]?.() ?? PAGE);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => server.close());

test('手順に書いた環境変数の値は、手順の結果・画面の説明・本文の読み取りのどれにも出さず、{{env.NAME}} に戻す', async () => {
  process.env.MIKIWAME_T_SECRET = 'ひみつのことば9913';
  const session = new BrowserSession({ baseUrl: url, decider: new LexicalDecider(), agent: { minProbability: 0 }, envAllow: ['MIKIWAME_T_SECRET'] });
  try {
    await session.open('/');
    const out = await session.act(['合言葉に「{{env.MIKIWAME_T_SECRET}}」と入力']);
    assert.equal(out.steps[0].status, 'passed', out.steps[0].error);
    const all = [out.text, await session.look(), await session.look(true), await session.readText()].join('\n');
    assert.ok(!all.includes('ひみつのことば9913'), all);
    assert.match(out.text + (await session.readText()), /\{\{env\.MIKIWAME_T_SECRET\}\}/);
  } finally {
    await session.close();
    delete process.env.MIKIWAME_T_SECRET;
  }
});

test('伏せる指定（正規表現）に合う文字は、［伏せた値］にして返す', async () => {
  const session = new BrowserSession({ baseUrl: url, decider: new LexicalDecider(), agent: { minProbability: 0 }, mask: ['[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+', '0\\d{1,3}-\\d{2,4}-\\d{4}'] });
  try {
    const text = (await session.open('/')) + (await session.readText());
    assert.ok(!text.includes('tanaka@example.com'), text);
    assert.ok(!text.includes('090-1234-5678'), text);
    assert.match(text, /担当: ［伏せた値］ ／ 電話 ［伏せた値］/);
  } finally {
    await session.close();
  }
});

const MAIL_MASK = '[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+';
const withSession = async (opts: Partial<SessionOptions>, fn: (s: BrowserSession) => Promise<void>) => {
  const s = new BrowserSession({ baseUrl: url, decider: new LexicalDecider(), agent: { minProbability: 0 }, ...opts });
  try {
    await fn(s);
  } finally {
    await s.close();
  }
};

test('切り詰める長さや、本文を分けて返す所の切れ目に、伏せる文字が来ても、切れ残りを出さない', async () => {
  await withSession({ mask: [MAIL_MASK] }, async (s) => {
    const brief = await s.open('/brief');
    assert.ok(!/yamada|hanako/.test(brief), brief);
    await s.open('/long');
    const first = await s.readText();
    assert.ok(!/yamada|hanako/.test(first), first.slice(-120));
    const next = Number(first.match(/続きは offset: (\d+)/)?.[1]);
    // 値の途中から読ませても出さない
    for (const offset of [next, 2986, 2990, 3005]) {
      const part = await s.readText(offset);
      assert.ok(!/yamada|hanako|longname|example/.test(part), `offset ${offset}: ${part.slice(0, 200)}`);
    }
  });
  await withSession({ cookies: { sid: COOKIE } }, async (s) => {
    const brief = await s.open('/brief-cookie');
    assert.ok(!brief.includes('sess-0'), brief);
  });
});

test('長い値は、伏せてから切り詰める（入力欄の値・名前・周辺の文字）', () => {
  const c = { id: 'e1', role: 'textbox', tag: 'input', name: `${MAIL} の連絡先`, context: `担当 ${MAIL}`, section: `${MAIL} の設定`, region: 'メイン', states: [], value: MAIL, options: [], inModal: false, blocked: false, order: 1 };
  const snap = { url: '/', title: `${MAIL} の画面`, headings: [MAIL], alerts: [`${'あ'.repeat(100)}${MAIL}`], candidates: [c, { ...c, id: 'e2', name: `${'い'.repeat(20)}${MAIL}` }], text: `${'う'.repeat(390)}${MAIL}`, fullText: '' } as unknown as PageSnapshot;
  const outline = buildOutline(snap, 400, (t) => t.replaceAll(MAIL, '［伏せた値］'));
  for (const out of [JSON.stringify(outline), formatOutline(outline), formatBrief(outline).text]) assert.ok(!/yamada|hanako/.test(out), out);
  assert.match(formatBrief(outline).text, /入力済み: ［伏せた値］/);
});

test('入力欄の値は、30字で切った ［入力値］ の行ではなく、要素の行で出す（切れた値は、伏せる指定に合わない）', () => {
  const cut = MAIL.slice(0, 30);
  for (const text of [`［入力値］連絡先=${cut}\n会員の本文`, `［ダイアログ「確認」］よろしいですか\n［入力値］連絡先=${cut}\n会員の本文`]) {
    const outline = buildOutline({ url: '/', title: '会員', headings: [], alerts: [], candidates: [], text, fullText: '' }, 400, (t) => t.replaceAll(MAIL, '［伏せた値］'));
    for (const out of [formatOutline(outline), formatBrief(outline).text]) {
      assert.ok(!/yamada|入力値/.test(out), out);
      assert.match(out, /会員の本文/);
    }
  }
});

test('ない区画を読もうとしたときのエラーに出す、画面の区画の名前も伏せる', async () => {
  await withSession({ mask: [MAIL_MASK] }, async (s) => {
    await s.open('/section');
    await assert.rejects(s.readText(0, 'ない区画'), (e: Error) => /画面の区画: ［伏せた値］ の設定/.test(e.message));
  });
});

test('画面の文に {{env.…}} と書いてあっても、伏せる指定は効く', async () => {
  await withSession({ mask: ['会員番号: .*'] }, async (s) => {
    const out = await s.open('/braces');
    assert.ok(!/12345678|山田/.test(out), out);
    assert.match(out, /［伏せた値］\{\{env\.X\}\}［伏せた値］/);
  });
});

test('run_scenario で入れた環境変数の値が、あとでいまの画面に出ても、{{env.NAME}} に戻す', async () => {
  process.env.MIKIWAME_T_PASS = PASS;
  const file = join(projectTmp('mikiwame-mask-'), 'env.yaml');
  writeFileSync(file, 'name: 保存する\nurl: /profile\nsteps:\n  - 表示名に「{{env.MIKIWAME_T_PASS}}」と入力\n  - 「保存」をクリック\n');
  try {
    await withSession({ envAllow: ['MIKIWAME_T_PASS'] }, async (s) => {
      assert.match(await s.runScenario(file), /^✓ /);
      const out = await s.open('/profile');
      assert.equal(saved, PASS);
      assert.ok(!out.includes('dummy-Passw0rd'), out);
      assert.match(out, /いまの表示名: \{\{env\.MIKIWAME_T_PASS\}\}/);
    });
  } finally {
    delete process.env.MIKIWAME_T_PASS;
  }
});

test('30字を超える入力欄の値も、伏せる指定に合えば伏せる（画面から読むときに、先頭だけに切らない）', async () => {
  await withSession({ mask: [MAIL_MASK] }, async (s) => {
    const out = (await s.open('/input')) + (await s.look(true));
    assert.ok(!/yamada|hanako/.test(out), out);
    assert.match(out, /入力済み: ［伏せた値］/);
  });
});

test('run_scenario の失敗に添える画面の説明も、切り詰める前に伏せる', async () => {
  const file = join(projectTmp('mikiwame-mask-'), 'fail.yaml');
  writeFileSync(file, 'name: 失敗する\nurl: /input\nsteps:\n  - 「ない文字」と表示されている\n');
  await withSession({ mask: [MAIL_MASK], agent: { minProbability: 0, expectTimeout: 200 } }, async (s) => {
    const out = await s.runScenario(file);
    assert.match(out, /^✗ /);
    assert.match(out, /［伏せた値］/);
    assert.ok(!/yamada|hanako/.test(out), out);
  });
});
