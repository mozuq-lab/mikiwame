// 消す操作の止めは、クリックの手順だけでなく、押すことになる手順（チェック・選択・アップロード）すべてに当てる。
// 名前（aria-label）と見えている文字が違う要素も見る
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { Agent } from '../src/agent.ts';
import { LexicalDecider } from '../src/decider.ts';
import { parseStep } from '../src/steps.ts';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
});

const ACCOUNT = `<h1>アカウント</h1><p id="st">未</p><button onclick="document.getElementById('st').textContent='消した'">アカウント削除</button>`;
const ARIA = `<h1>編集</h1><p id="st">未</p><button aria-label="保存" onclick="document.getElementById('st').textContent='消した'">削除</button>`;

for (const [page, text] of [
  [ACCOUNT, '「アカウント」を選ぶ'],
  [ACCOUNT, 'アカウントで「A」を選択'],
  [ACCOUNT, 'アカウントにチェックを入れる'],
  [ACCOUNT, 'アカウントで「package.json」をアップロードする'],
  [ARIA, '「保存」をクリック'],
] as const) {
  test(`消す指示のない「${text}」で、消す操作に見える要素を押さない`, async () => {
    const p = await browser.newPage();
    await p.setContent(page);
    const agent = new Agent(p, { decider: new LexicalDecider(), minProbability: 0 });
    const r = await agent.run(parseStep(text), 'a', 0);
    assert.equal(await p.textContent('#st'), '未', `${text}: ${r.status} ${r.error ?? ''}`);
    assert.equal(r.status, 'failed');
    assert.equal(r.failure, 'unrequested-delete', r.error);
    await p.close();
  });
}

// 見えている文字を見るのは、名前を付け替えたボタンを見つけるため。選択肢を並べたプルダウンや、状態を書いたカードのリンクは、ふつうに操作する
const BULK = `<h1>一覧</h1><p id="st">未</p><label>一括操作 <select onchange="document.getElementById('st').textContent=this.value"><option>選択してください</option><option>アーカイブ</option><option>削除</option></select></label>`;
const SORT = `<h1>一覧</h1><p id="st">未</p><label>並び順 <select onchange="document.getElementById('st').textContent=this.value"><option>おすすめ順</option><option>新しい順</option><option>削除日が新しい順</option></select></label>`;
const CARD = `<h1>投稿</h1><p id="st">未</p><a href="#p1" aria-label="投稿1" onclick="document.getElementById('st').textContent='開いた'"><b>投稿1</b> 状態: 削除予定</a>`;
for (const [page, text, expected] of [
  [BULK, '一括操作で「アーカイブ」を選択', 'アーカイブ'],
  [SORT, '並び順で「新しい順」を選択', '新しい順'],
  [CARD, '「投稿1」をクリック', '開いた'],
] as const) {
  test(`消す操作でない「${text}」は、選択肢やカードの文に「削除」があっても操作する`, async () => {
    const p = await browser.newPage();
    await p.setContent(page);
    const agent = new Agent(p, { decider: new LexicalDecider(), minProbability: 0 });
    const r = await agent.run(parseStep(text), 'a', 0);
    assert.equal(r.status, 'passed', `${r.failure} ${r.error ?? ''}`);
    assert.equal(await p.textContent('#st'), expected);
    await p.close();
  });
}
