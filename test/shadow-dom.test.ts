// Web コンポーネント（開いた Shadow DOM）の中の要素も、候補にして操作する

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';
import { takeSnapshot } from '../src/snapshot.ts';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

const PAGE = `<!doctype html><html lang="ja"><head><title>部品</title></head><body><h1>設定</h1>
<my-form></my-form><p id="out"></p>
<script>
customElements.define('my-field', class extends HTMLElement {
  constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<label>表示名 <input id="name"></label>'; }
  get value() { return this.shadowRoot.getElementById('name').value; }
});
customElements.define('my-form', class extends HTMLElement {
  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = '<section><h2>プロフィール</h2><my-field></my-field><button>保存</button></section>';
    root.querySelector('button').addEventListener('click', () => { document.getElementById('out').textContent = '保存しました: ' + root.querySelector('my-field').value; });
  }
});
customElements.define('closed-box', class extends HTMLElement {
  constructor() { super(); this.attachShadow({ mode: 'closed' }).innerHTML = '<button>見えない</button>'; }
});
</script><closed-box></closed-box></body></html>`;

test('開いた Shadow DOM の中の要素（入れ子も）を候補にし、閉じたものは読めないので入れない', async () => {
  const page = await browser.newPage();
  await page.setContent(PAGE);
  const names = (await takeSnapshot(page)).candidates.map((c) => `${c.role}:${c.name}`);
  assert.ok(names.includes('button:保存'), names.join(' | '));
  assert.ok(names.includes('textbox:表示名'), names.join(' | '));
  assert.ok(!names.some((n) => n.endsWith('見えない')));
  await page.close();
});

test('Shadow DOM の中の欄に入力し、ボタンを押す', async () => {
  const page = await browser.newPage();
  await page.setContent(PAGE);
  const agent = new Agent(page, { decider: new LexicalDecider(), minProbability: 0 });
  const a = await agent.run(parseStep('表示名に「花子」と入力'), 'a', 0);
  assert.equal(a.status, 'passed', a.error);
  const b = await agent.run(parseStep('「保存」をクリック'), 'b', 1);
  assert.equal(b.status, 'passed', b.error);
  assert.equal(await page.textContent('#out'), '保存しました: 花子');
  // 書き出しとキャッシュに使うロケータも、Shadow DOM の中の要素を1つだけ指す
  const { toLocator } = await import('../src/cache.ts');
  for (const r of [a, b]) assert.equal(await toLocator(page, r.strategy!).count(), 1, r.locator);
  await page.close();
});

const MODALS = `<!doctype html><html lang="ja"><head><title>ダイアログ</title></head><body><h1>裏の画面</h1><button>裏のボタン</button>
<div role="dialog" aria-modal="true" aria-label="クーポン" style="position:fixed;inset:20% 20%;background:#fff;border:1px solid">
  <h2>クーポン</h2><my-btn></my-btn><button onclick="this.closest('[role=dialog]').remove()">閉じる</button>
</div>
<sl-dialog><button id="ok" onclick="out.textContent = 'はい を押した'">はい</button></sl-dialog><p id="out"></p>
<script>
customElements.define('my-btn', class extends HTMLElement {
  constructor() { super(); const r = this.attachShadow({ mode: 'open' }); r.innerHTML = '<button>適用する</button>'; r.querySelector('button').onclick = () => { out.textContent = '適用した'; }; }
});
// Shoelace のダイアログの形：aria-modal の枠は Shadow DOM の中にあり、ボタンは外から差し込む（slot）
customElements.define('sl-dialog', class extends HTMLElement {
  constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<div role="dialog" aria-modal="true" aria-label="確認" style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#eee"><slot></slot></div>'; }
});
</script></body></html>`;

test('ダイアログの中の Shadow DOM の要素と、Shadow DOM のダイアログに差し込まれた要素は、ダイアログの中の要素として扱う', async () => {
  const page = await browser.newPage();
  await page.setContent(MODALS);
  const snap = await takeSnapshot(page);
  const of = (name: string) => snap.candidates.find((c) => c.name === name)!;
  // 最後に現れたダイアログ（Shoelace の形）が最前面
  assert.equal(of('はい').blocked, false, 'Shadow DOM のダイアログに差し込まれたボタン');
  assert.equal(of('裏のボタン').blocked, true);
  await page.close();

  const page2 = await browser.newPage();
  await page2.setContent(MODALS.replace(/<sl-dialog>.*<\/sl-dialog>/, ''));
  const snap2 = await takeSnapshot(page2);
  assert.equal(snap2.candidates.find((c) => c.name === '適用する')!.blocked, false, 'ダイアログの中の部品の Shadow DOM のボタン');
  const agent = new Agent(page2, { decider: new LexicalDecider(), minProbability: 0 });
  const r = await agent.run(parseStep('「適用する」をクリック'), 'a', 0);
  assert.equal(r.status, 'passed', r.error);
  assert.equal(await page2.textContent('#out'), '適用した');
  await page2.close();
});
