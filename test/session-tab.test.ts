// 操作していたタブが、手順のあとで遅れて自分で閉じても（ログインや選択の窓など）、開いた元のタブで続けられること
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { LexicalDecider } from '../src/decider.ts';
import { BrowserSession } from '../src/session.ts';

const PARENT = '<h1>親の画面</h1><a href="/child" target="_blank" rel="opener">子を開く</a>';
const CHILD = '<h1>子の画面</h1><button onclick="this.after(\'選んだ\'); setTimeout(() => window.close(), 1200)">これにする</button>';

test('手順のあとで遅れて閉じたタブからも、look と open_page は元のタブに戻り、記録も続く', async () => {
  const srv = createServer((req, res) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>窓</title>${req.url === '/child' ? CHILD : PARENT}`));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const s = new BrowserSession({ baseUrl: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, decider: new LexicalDecider(), agent: { minProbability: 0 } });
  try {
    for (const next of [() => s.look(), () => s.readText(), () => s.open('/')]) {
      await s.open('/', true);
      const r = await s.act(['「子を開く」をクリック', '「これにする」をクリック']);
      assert.deepEqual(r.steps.map((x) => x.status), ['passed', 'passed'], r.text);
      const child = s.page!;
      if (!child.isClosed()) await child.waitForEvent('close');
      const out = await next();
      assert.match(out, /親の画面/);
      assert.doesNotMatch(out, /閉じていた/);
      assert.ok(s.steps >= 2, `記録が残る: ${s.steps}`);
    }
  } finally {
    await s.close();
    srv.close();
  }
});
