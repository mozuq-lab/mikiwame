// --cookie で渡した値は、対象のサイト（baseUrl のホスト）にだけ付け、Claude に返す文と保存するシナリオには書かない
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { BrowserSession } from '../src/session.ts';
import { LexicalDecider } from '../src/decider.ts';
import { projectTmp } from './project-tmp.ts';

const servers: Server[] = [];
const got: Record<string, string[]> = { home: [], other: [] };
const serve = async (name: string): Promise<number> => {
  const s = createServer((req, res) => {
    got[name].push(req.headers.cookie ?? '');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>${name}</title><h1>${name}</h1><p id="c"></p><button onclick="document.getElementById('c').textContent = 'Cookie: ' + document.cookie">見せる</button>`);
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  servers.push(s);
  return (s.address() as { port: number }).port;
};
let home = '';
let other = '';
before(async () => {
  home = `http://127.0.0.1:${await serve('home')}`;
  // ホストの名前が違うサイト（Cookie はポートでなくホストで分かれる）
  other = `http://localhost:${await serve('other')}`;
});
after(() => {
  for (const s of servers) s.close();
});

test('Cookie は baseUrl のホストにだけ付ける（最初に開いたのが別のサイトでも、そこには送らない）', async () => {
  const s = new BrowserSession({ baseUrl: home, decider: new LexicalDecider(), agent: { minProbability: 0 }, cookies: { session: 'DEV-COOKIE-SECRET' } });
  try {
    await s.open(`${other}/`);
    assert.deepEqual(got.other.filter((c) => c.includes('DEV-COOKIE-SECRET')), []);
    await s.open('/');
    assert.ok(got.home.some((c) => c.includes('session=DEV-COOKIE-SECRET')), JSON.stringify(got.home));
  } finally {
    await s.close();
  }
});

test('Cookie の値は、Claude に返す文と、保存するシナリオに書かない', async () => {
  const s = new BrowserSession({ baseUrl: home, decider: new LexicalDecider(), agent: { minProbability: 0 }, cookies: { session: 'DEV-COOKIE-SECRET' } });
  const file = join(projectTmp('mikiwame-cookie-'), 'saved.yaml');
  try {
    await s.open('/');
    const r = await s.act(['「見せる」をクリック']);
    assert.ok(!r.text.includes('DEV-COOKIE-SECRET'), r.text);
    assert.ok(!(await s.readText()).includes('DEV-COOKIE-SECRET'));
    const saved = s.save('見せる', file);
    assert.ok(!saved.yaml.includes('DEV-COOKIE-SECRET'), saved.yaml);
    const written = readFileSync(file, 'utf8');
    assert.ok(!written.includes('DEV-COOKIE-SECRET'), written);
    // 流し直すときに Cookie が要ることは、名前で残す
    assert.match(written, /--cookie で渡す Cookie: session/);
  } finally {
    await s.close();
  }
});

test('baseUrl がないときは、Cookie を付けるサイトが決まらないので、Cookie を使わずに断る', async () => {
  const s = new BrowserSession({ decider: new LexicalDecider(), agent: { minProbability: 0 }, cookies: { session: 'DEV-COOKIE-SECRET' } });
  try {
    got.other.length = 0;
    await assert.rejects(s.open(`${other}/`), /--cookie を使うときは、--base-url（または設定の baseUrl）も指定する/);
    assert.deepEqual(got.other.filter((c) => c.includes('DEV-COOKIE-SECRET')), []);
  } finally {
    await s.close();
  }
});

test('伏せるのは、秘密らしい長さ（8字以上）の Cookie の値だけ。dark・true のような短い値は、画面の文字を消さない', async () => {
  const s = new BrowserSession({ baseUrl: home, decider: new LexicalDecider(), agent: { minProbability: 0 }, cookies: { theme: 'home', session: 'DEV-COOKIE-SECRET' } });
  try {
    // 画面の題と見出しは「home」（Cookie の値と同じ短い語）
    const out = await s.open('/');
    assert.match(out, /home/, out);
    const r = await s.act(['「見せる」をクリック']);
    assert.ok(!r.text.includes('DEV-COOKIE-SECRET'), r.text);
  } finally {
    await s.close();
  }
});
