// 書き出したテストが、mikiwame と同じ操作をして、同じ結果になるか。
// 正しい画面で流した結果を書き出し、正しい画面と変わった画面の両方で、mikiwame と書き出したテストを動かし、結果と、サイトに届いた操作を見比べる
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { LexicalDecider } from '../src/decider.ts';
import { exportRun } from '../src/export.ts';
import { runScenarios } from '../src/runner.ts';
import type { RunResult } from '../src/runner.ts';
import { parseScenarioDocs } from '../src/scenario.ts';
import { playwright } from './helpers/playwright-run.ts';
import { projectTmp } from './project-tmp.ts';

const dir = projectTmp('export-same-');
type Answer = string | ((req: IncomingMessage, res: ServerResponse) => void);
type Case = {
  steps: string[];
  /** 記録する画面。{at} は、この問題の画面の場所 */
  page: string;
  /** 変わった画面（書かなければ、変わった画面では動かさない） */
  changed?: string;
  /** 変わった画面での結果。書かなければ、mikiwame も書き出したテストも失敗する */
  then?: 'passed';
  /** ほかの場所（{at} の後ろ）の答え */
  more?: Record<string, Answer>;
  /** サイトに届く操作（log?… の後ろ）。[記録する画面, 変わった画面] */
  log?: [string[], string[]?];
  /** 届いた操作を、書き出したテストだけで見る（mikiwame は、閉じるのが遅いダイアログの「閉じる」を、もう一度押すことがある） */
  exportedOnly?: true;
};

const COVER = 'position:fixed;inset:0;background:#fff';
const T = `<h1>申し込み</h1><button onclick="this.after('受け付けました')">申し込む</button>`;
const APPLY = ['「申し込む」をクリック', '「受け付けました」と表示されている'];
const dialog = (title: string, body: string, close: string, label = '閉じる') => `<div role="dialog" aria-modal="true" aria-label="${title}" style="${COVER}"><p>${body}</p><button onclick="${close}">${label}</button></div>`;
const gone = "this.closest('[role=dialog]').remove()";
const li = (n: string) => `<li>${n} 在庫あり <button onclick="fetch('{at}/log?del=${encodeURIComponent(n)}');o.textContent='消した: ${n}'">削除</button></li>`;
const confirms = (del: boolean) => `<h1>一覧</h1><button onclick="o.textContent=confirm('送りますか')?'送った':'やめた'">送る</button><button onclick="${del ? "fetch('{at}/log?del='+confirm('3件を削除しますか？'));" : ''}o.textContent='整理した'">整理する</button><p id="o"></p>`;
const balance = (after: string, ms = 250) => `<p id="b">残高 1,000円</p><button onclick="setTimeout(()=>b.textContent='${after}',${ms})">更新する</button>`;
const toggle = (works: boolean) => `<button role="switch" aria-checked="false" onclick="${works ? "this.ariaChecked='true';" : ''}o.textContent='押した'">通知</button><p id="o"></p>`;
const later = (ms: number, what: string) => `<h1>一覧</h1><button onclick="o.textContent='整理した';${ms ? `setTimeout(()=>{${what}},${ms})` : ''}">整理する</button><p id="o"></p><div id="d" role="dialog" aria-modal="true" hidden style="position:fixed;inset:20%;background:#fff">失敗しました</div>`;

/** 応答に ms ミリ秒かかる通信 */
const slow: Record<string, Answer> = { '/slow': (req, res) => void setTimeout(() => res.end('ok'), Number(new URL(req.url!, 'http://x').searchParams.get('ms'))) };
const asking = (ms: number) => `<h1>お知らせ</h1><button onclick="this.disabled=true;fetch('{at}/slow?ms=${ms}').then(()=>fetch('{at}/log?send='+confirm('全員に送信しますか')))">送る</button><button onclick="o.textContent='見た'">見る</button><p id="o"></p>`;
/** 押すと js を動かす切り替え。on は状態、draw は描き直し */
const redrawn = (js: string) => `<h1>設定</h1><div id="h"></div><script>let on=false;const draw=()=>{h.innerHTML='<button role="switch" aria-checked="'+on+'">通知</button>';h.firstChild.onclick=()=>{${js}}};draw()</script>`;
const checkbox = (js: string) => `<h1>設定</h1><label><input id="c" type="checkbox" onchange="fetch('{at}/slow?ms=600').then(()=>{${js}})">通知</label>`;
const ICON = '<svg width="20" height="20"><circle cx="10" cy="10" r="8"/></svg>';
const bell = (count: string) => `<h1>店</h1><button data-testid="bell" class="bell" onclick="o.textContent='開いた'">${ICON}${count && `<span>${count}</span>`}</button><p id="o"></p>`;
const icons = (inner: string, what: string) => `<h1>一覧</h1><ul>${['りんご', 'みかん'].map((n) => `<li>${n} <button class="${inner ? '' : 'icon-edit'}" onclick="fetch('{at}/log?${what}');o.textContent='済み'">${inner || ICON}</button></li>`).join('')}</ul><p id="o"></p>`;
/** 開いたときに「確認: メールを確認してください［OK］」が出て、「注文する」を押すと、同じ題の別の確認が出る */
const ordering = (style: string, cancel: string) => `<h1>注文</h1><button id="b" onclick="d.hidden=false;this.disabled=true">注文する</button><button onclick="o.textContent='戻った'">カートに戻る</button><p id="o"></p><div id="d" hidden role="dialog" aria-modal="true" aria-label="確認" style="${style}"><p>注文を確定しますか？</p>${cancel}<button onclick="fetch('{at}/log?order');d.hidden=true">OK</button></div>${dialog('確認', 'メールを確認してください', gone, 'OK')}`;
const CORNER = 'position:fixed;right:0;bottom:0;background:#fff';
/** 開いたときに first が出て、「申請する」を押すと、同じ題「ご確認」の、裏を覆わない別の確認が出る。mikiwame は、どちらのボタンも押さない */
const second = (first: string, body: string, buttons: string) => `<h1>申請</h1><button onclick="d.hidden=false;this.disabled=true">申請する</button><div id="d" hidden role="dialog" aria-modal="true" aria-label="ご確認" style="${CORNER}"><p>${body}</p>${buttons}</div>${first}`;
const goes = (name: string) => `<button onclick="fetch('{at}/log?go');d.hidden=true">${name}</button>`;
const SECOND = ['「申請する」をクリック', '「申請する」が押せない'];
/** 閉じるボタン（close）と、進めるボタンのあるお知らせ */
const notice = (title: string, body: string, close: string) => `${T}<div role="dialog" aria-modal="true" aria-label="${title}" style="${COVER}"><p>${body}</p>${close}<button onclick="fetch('{at}/log?go');${gone}">試してみる</button></div>`;

const CASES: Record<string, Case> = {
  断った確認: {
    page: `<h1>下書き</h1><button onclick="const a=confirm('変更を保存しますか？'),b=confirm('古い下書きを3件削除しますか？');fetch('{at}/log?save='+a+'&del='+b);o.textContent='保存した'">保存する</button><p id="o"></p>`,
    steps: ['「保存する」をクリック', '「保存した」と表示されている'],
    log: [['save=true&del=false']],
  },
  記録になかった確認: { page: confirms(false), changed: confirms(true), then: 'passed', steps: ['「送る」をクリック', '「送った」と表示されている', '「整理する」をクリック', '「整理した」と表示されている'], log: [[], ['del=false']] },
  もう選んであった選択肢: {
    // いくつも選べる一覧では、選んである選択肢を押すと外れる
    page: `<h1>検索</h1><span id="l">タグ</span><div role="combobox" tabindex="0" aria-labelledby="l" aria-expanded="false" aria-controls="lb" onclick="lb.hidden=!lb.hidden;this.setAttribute('aria-expanded',!lb.hidden)">重要</div><ul role="listbox" id="lb" aria-multiselectable="true" hidden>${['重要', '至急'].map((x) => `<li role="option" aria-selected="${x === '重要'}" onclick="fetch('{at}/log?tag='+this.textContent);this.setAttribute('aria-selected',this.getAttribute('aria-selected')!=='true')">${x}</li>`).join('')}</ul><p>2件</p>`,
    steps: ['「タグ」で「重要」を選ぶ', '「2件」と表示されている'],
    log: [[]],
  },
  記録のあとで選ばれた選択肢: {
    // 記録したときは選んでいなくても、流すときに選んであれば、押さない
    page: `<h1>検索</h1><span id="l">タグ</span><div role="combobox" tabindex="0" aria-labelledby="l" aria-expanded="false" aria-controls="lb" onclick="lb.hidden=!lb.hidden;this.setAttribute('aria-expanded',!lb.hidden)">重要</div><ul role="listbox" id="lb" aria-multiselectable="true" hidden>${['重要', '至急'].map((x) => `<li role="option" aria-selected="${false}" onclick="fetch('{at}/log?tag='+this.textContent);this.setAttribute('aria-selected',this.getAttribute('aria-selected')!=='true')">${x}</li>`).join('')}</ul><p>2件</p>`,
    changed: `<h1>検索</h1><span id="l">タグ</span><div role="combobox" tabindex="0" aria-labelledby="l" aria-expanded="false" aria-controls="lb" onclick="lb.hidden=!lb.hidden;this.setAttribute('aria-expanded',!lb.hidden)">重要</div><ul role="listbox" id="lb" aria-multiselectable="true" hidden>${['重要', '至急'].map((x) => `<li role="option" aria-selected="${x === '重要'}" onclick="fetch('{at}/log?tag='+this.textContent);this.setAttribute('aria-selected',this.getAttribute('aria-selected')!=='true')">${x}</li>`).join('')}</ul><p>2件</p>`,
    then: 'passed',
    steps: ['「タグ」で「重要」を選ぶ', '「2件」と表示されている'],
    log: [['tag=重要'], []],
  },
  // 一部だけ選ばれた「すべて選択」を1回押すと、全部入る。外すには、もう1回押す
  一部だけ選ばれた欄: {
    page: `<h1>一覧</h1><label><input type="checkbox" id="x"> すべて選択</label><label><input type="checkbox" class="c" checked> A</label><label><input type="checkbox" class="c"> B</label><p id="n"></p><script>const c=[...document.querySelectorAll('.c')],show=()=>n.textContent='選んだ数 '+c.filter((i)=>i.checked).length;x.indeterminate=true;x.onclick=()=>{const on=x.dataset.on!=='1';x.dataset.on=on?'1':'0';x.checked=on;c.forEach((i)=>{i.checked=on});show()};show()</script>`,
    steps: ['「すべて選択」のチェックを外す', '「選んだ数 0」と表示されている'],
  },
  一部だけ選ばれた切り替え: {
    page: `<h1>一覧</h1><button role="switch" aria-checked="mixed" onclick="this.ariaChecked=this.ariaChecked!=='true';o.textContent='いま '+this.ariaChecked">すべての通知</button><p id="o"></p>`,
    steps: ['「すべての通知」をオフにする', '「いま false」と表示されている'],
  },
  頼んだ削除の確認: {
    page: `<h1>一覧</h1><button onclick="if(confirm('削除しますか？'))fetch('{at}/log?del=1');o.textContent='済み'">削除</button><p id="o"></p>`,
    steps: ['「削除」をクリック', '「済み」と表示されている'],
    log: [['del=1']],
  },
  使わなかった答え: {
    // 答えを決めた操作では確認が出ず、次の操作で出る。決めた答えは、次の操作には使わない
    page: `<h1>一覧</h1><button onclick="o.textContent='見た'">見る</button><button onclick="o.textContent=confirm('送りますか')?'送った':'やめた'">送る</button><p id="o"></p>`,
    steps: ['次の確認ダイアログでキャンセルを押す', '「見る」をクリック', '「送る」をクリック', '「送った」と表示されている'],
  },
  遅れて出る確認に決めた答え: {
    // サーバーに聞いてから、0.9秒後に確認を出す画面。次の手順に進んでしまうと、決めた「キャンセル」が使われず、OK と答えて送ってしまう
    page: `<h1>お知らせ</h1><button onclick="setTimeout(()=>fetch('{at}/log?send='+confirm('全員に送信しますか')),900)">送る</button><button onclick="o.textContent='見た'">見る</button><p id="o"></p>`,
    steps: ['次の確認ダイアログでキャンセルを押す', '「送る」をクリック', '「見る」をクリック', '「見た」と表示されている'],
    log: [['send=false']],
  },
  応答の遅い確認に決めた答え: {
    // サーバーに聞いてから出す確認が、2秒より遅い。決めた「キャンセル」を捨ててしまうと、OK と答えて送ってしまう
    page: asking(300), changed: asking(2600), then: 'passed', more: slow,
    steps: ['次の確認ダイアログでキャンセルを押す', '「送る」をクリック', '「見る」をクリック', '「見た」と表示されている'],
    log: [['send=false'], ['send=false']],
  },
  続けて決めた2つの答え: {
    page: `<h1>お知らせ</h1><button onclick="const a=confirm('下書きを保存しますか'),b=confirm('全員に送信しますか');fetch('{at}/log?save='+a+'&send='+b);o.textContent='済み'">送る</button><p id="o"></p>`,
    steps: ['次の確認ダイアログでOKを押す', '次の確認ダイアログでキャンセルを押す', '「送る」をクリック', '「済み」と表示されている'],
    log: [['save=true&send=false']],
  },
  待つ間に出る確認に決めた答え: {
    // 通信をしないので、いつ出るのか分からない。次の操作の前なら、決めた答えを使う
    page: `<h1>お知らせ</h1><button onclick="setTimeout(()=>fetch('{at}/log?send='+confirm('全員に送信しますか')),3300)">送る</button><p id="o"></p>`,
    steps: ['次の確認ダイアログでキャンセルを押す', '「送る」をクリック', '3秒待つ'],
    log: [['send=false']],
  },
  遅れて出る消す確かめ: {
    // 次の手順が消すことを頼んでいても、前の操作で出た確かめには使わない
    page: `<h1>一覧</h1><button onclick="setTimeout(()=>fetch('{at}/log?all='+confirm('全部を削除しますか')),900)">整理</button><button onclick="fetch('{at}/log?one='+confirm('1件を削除しますか'));o.textContent='済み'">1件を削除</button><p id="o"></p>`,
    steps: ['「整理」をクリック', '「1件を削除」をクリック', '「済み」と表示されている'],
    log: [['all=false', 'one=true']],
  },
  開いたときの確認: { page: `<h1 id="h"></h1><script>h.textContent=confirm('18歳以上ですか')?'ようこそ':'入れません'</script>`, steps: ['「ようこそ」と表示されている'] },
  同じ名前のボタン: {
    page: `<div id="v"></div><script>let n=1;const draw=()=>{v.innerHTML=n<3?'<h1>'+n+'つ目の画面</h1><button>次へ</button>':'<h1>完了</h1>';const b=v.querySelector('button');if(b)b.onclick=async()=>{await fetch('{at}/log?step='+n);n++;draw()}};draw()</script>`,
    steps: ['「次へ」をクリック', '「次へ」をクリック', '「完了」と表示されている'],
    log: [['step=1', 'step=2']],
  },
  変わる前の文字: { page: balance('残高 1,000円'), changed: balance('残高 0円'), steps: ['「更新する」をクリック', '「残高 1,000円」と表示されている'] },
  遅れて変わる文字: { page: balance('残高 1,000円', 600), changed: balance('残高 0円', 600), steps: ['「更新する」をクリック', '「残高 1,000円」と表示されている'] },
  遅れて次の画面になるボタン: {
    page: `<div id="v"></div><script>let n=1;const draw=()=>{v.innerHTML=n<3?'<h1>'+n+'件目</h1><button>承認</button>':'<h1>完了</h1>';const b=v.querySelector('button');if(b)b.onclick=()=>{const m=n;setTimeout(async()=>{await fetch('{at}/log?ok='+m);n=m+1;draw()},900)}};draw()</script>`,
    steps: ['「承認」をクリック', '「承認」をクリック', '「完了」と表示されている'],
    log: [['ok=1', 'ok=2']],
  },
  同じ印の別のボタン: {
    page: `<h1>編集</h1><button data-testid="primary" onclick="fetch('{at}/log?save')">保存</button>`, changed: `<h1>編集</h1><button data-testid="primary" onclick="fetch('{at}/log?deleteall')">すべて削除</button>`,
    steps: ['「保存」をクリック'], log: [['save'], []],
  },
  同じ印の別のボタンの状態: { page: `<h1>注文</h1><button data-testid="primary" disabled>注文する</button>`, changed: `<h1>注文</h1><button data-testid="primary" disabled>前へ</button>`, steps: ['「注文する」が押せない'] },
  件数だけが名前のボタン: { page: bell(''), changed: bell('3'), then: 'passed', steps: ['ベルのアイコンをクリック', '「開いた」と表示されている'] },
  手順の言葉どおりの名前になるボタン: { page: `<h1>店</h1><button data-testid="cart" onclick="o.textContent='開いた'">カートを見る</button><p id="o"></p>`, changed: `<h1>店</h1><button data-testid="cart" onclick="o.textContent='開いた'">カート</button><p id="o"></p>`, then: 'passed', steps: ['「カート」をクリック', '「開いた」と表示されている'] },
  行の中の名前のないボタン: { page: icons('', 'edit'), changed: icons('削除', 'delete'), steps: ['「りんご」の行の編集アイコンをクリック', '「済み」と表示されている'], log: [['edit'], []] },
  乱数の入った名前: {
    // 手順に名前を書いていないので、覚えた名前だけで確かめる
    page: `<h1>登録</h1><label>名前<input oninput="b.textContent=this.value+' で登録'"></label><button id="b" data-testid="go" onclick="o.textContent='登録した'">登録</button><p id="o"></p>`,
    steps: ['「名前」に「user-{{random.id}}」と入力', '登録のボタンをクリック', '「登録した」と表示されている'],
  },
  件数の変わる印のボタン: { page: `<h1>店</h1><button data-testid="cart" onclick="o.textContent='開いた'">カート（2）</button><p id="o"></p>`, changed: `<h1>店</h1><button data-testid="cart" onclick="o.textContent='開いた'">カート（13）</button><p id="o"></p>`, then: 'passed', steps: ['「カート」をクリック', '「開いた」と表示されている'] },
  変わる前のURL: {
    page: `<form action="{at}/2"><button>進む</button></form>`,
    changed: `<button onclick="fetch('{at}/x').finally(()=>setTimeout(()=>location.href='/error',150))">進む</button>`,
    steps: ['「進む」をクリック', 'URLが「変わる前のURL」を含む'],
  },
  切り替わらない: { page: toggle(true), changed: toggle(false), steps: ['「通知」にチェックを入れる'] },
  押すと名前の変わる切り替え: { page: `<h1>設定</h1><button aria-pressed="false" onclick="this.ariaPressed='true';this.textContent='通知 オン'">通知 オフ</button>`, steps: ['「通知 オフ」にチェックを入れる', '「通知 オン」と表示されている'] },
  押すと消える切り替え: { page: `<h1>設定</h1><button role="switch" aria-checked="false" onclick="o.textContent='入れた';this.remove()">通知</button><p id="o"></p>`, steps: ['「通知」にチェックを入れる', '「入れた」と表示されている'] },
  名前だけ変わる切り替え: { page: `<h1>設定</h1><button aria-pressed="false" onclick="this.ariaPressed='true';this.textContent='通知 オン'">通知 オフ</button>`, changed: `<h1>設定</h1><button aria-pressed="false" onclick="this.textContent='通知 オン'">通知 オフ</button>`, steps: ['「通知 オフ」にチェックを入れる'] },
  // 押すと「保存中…」に置き換わり、オフのまま描き直される
  保存中に消える切り替え: { page: redrawn("h.innerHTML='保存中…';setTimeout(()=>{on=true;draw()},500)"), changed: redrawn("h.innerHTML='保存中…';setTimeout(draw,500)"), steps: ['「通知」にチェックを入れる'] },
  // 先に入れて見せ、通信が失敗すると元に戻す
  元に戻る切り替え: { page: redrawn("on=true;draw();fetch('{at}/slow?ms=600')"), changed: redrawn("on=true;draw();fetch('{at}/slow?ms=600').then(()=>{on=false;draw()})"), more: slow, steps: ['「通知」にチェックを入れる'] },
  元に戻るチェック: { page: checkbox(''), changed: checkbox('c.checked=false'), more: slow, steps: ['「通知」にチェックを入れる'] },
  チェックすると消える項目: { page: `<h1>やること</h1><ul><li><label><input type="checkbox" onchange="this.closest('li').remove();o.textContent='片付けた'">掃除</label></li></ul><p id="o"></p>`, steps: ['「掃除」にチェックを入れる', '「片付けた」と表示されている'] },
  環境変数の区切り: {
    page: `<a href="{at}/tokyo/list">一覧</a>`, changed: `<a href="{at}/error?from=tokyo">一覧</a>`,
    steps: ['「一覧」をクリック', 'URLが「/{{env.MIKIWAME_SAME_SHOP}}/」を含む'],
  },
  似た名前の行: {
    page: `<h1>一覧</h1><ul>${li('商品1')}${li('部品A')}</ul><p id="o"></p>`, changed: `<h1>一覧</h1><ul>${li('商品10')}${li('部品A')}</ul><p id="o"></p>`,
    steps: ['「商品1」の「削除」をクリック', '「消した: 商品1」と表示されている'],
    log: [['del=商品1']],
  },
  似た言葉の行: {
    page: `<h1>一覧</h1><ul>${li('りんご')}${li('部品A')}</ul><p id="o"></p>`, changed: `<h1>一覧</h1><ul>${li('青森りんご')}${li('部品A')}</ul><p id="o"></p>`,
    steps: ['「りんご」の「削除」をクリック', '「消した: りんご」と表示されている'],
    log: [['del=りんご']],
  },
  遅れて出るダイアログ: { page: later(0, ''), changed: later(550, 'd.hidden=false'), steps: ['「整理する」をクリック', 'ダイアログが出ない'] },
  遅れて出る確認: { page: later(0, ''), changed: later(550, "alert('失敗しました')"), steps: ['「整理する」をクリック', 'ダイアログが出ない'] },
  戻る先がない: {
    page: `<a href="{at}/b">先へ</a>`, changed: `<a href="{at}/b" onclick="location.replace('{at}/b');return false">先へ</a>`,
    more: { '/b': '<h1>B</h1>' },
    steps: ['「先へ」をクリック', '前の画面に戻る', '「エラー」が表示されていない'],
  },
  戻る先がないタブ: {
    // 新しいタブは、戻る先がなくても空の画面にはならず、同じ画面のまま
    page: `<a href="{at}/b" target="_blank">別のタブ</a>`, changed: `<a href="{at}/c" target="_blank">別のタブ</a>`,
    more: { '/b': `<h1>入口</h1><script>if(!location.hash)history.pushState(0,'','#x')</script>`, '/c': '<h1>入口</h1>' },
    steps: ['「別のタブ」をクリック', '前の画面に戻る', '「入口」と表示されている'],
  },
  役割のない押せない要素: {
    page: `<div aria-disabled="false" onclick="1" style="cursor:pointer" tabindex="0">購入する</div>`, changed: `<div aria-disabled="true" onclick="1" style="cursor:pointer" tabindex="0">購入する</div>`,
    steps: ['「購入する」が押せる'],
  },
  役割のない押せない要素の確かめ: { page: `<div aria-disabled="true" onclick="1" style="cursor:pointer" tabindex="0">購入する</div>`, steps: ['「購入する」が押せない'] },
  待つ間に閉じる窓: {
    page: `<h1>入口</h1><button onclick="window.open('{at}/login','_blank','width=400,height=400')">ログイン</button><p id="who">未ログイン</p><script>addEventListener('message',(e)=>{who.textContent=e.data})</script>`,
    more: { '/login': `<h1>認証</h1><button onclick="document.querySelector('h1').textContent='完了';setTimeout(()=>{opener.postMessage('ログイン済み','*');window.close()},1500)">許可する</button>` },
    steps: ['「ログイン」をクリック', '「許可する」をクリック', '「完了」と表示されている', '3秒待つ', '「ログイン済み」と表示されている'],
  },
  // 値を入力するシナリオと、同じ値が画面に出るだけのシナリオ（下で、書き出したファイルに値が残っていないかを見る）
  環境変数を使う: { page: `<h1>入口</h1><label>メール<input></label>`, steps: ['「メール」に「{{env.MIKIWAME_SAME_MAIL}}」と入力'] },
  環境変数の値が出るだけ: {
    page: `<h1>入口</h1><button data-testid="u" onclick="o.textContent='開いた'">himitsu.taro@example.com</button><p id="o"></p>${dialog('お帰りなさい', '前回は himitsu.taro@example.com で入りました', gone)}`,
    steps: ['利用者のメニューをクリック', '「開いた」と表示されている'],
  },
  終わらない画像: { page: `<h1>入口</h1><img src="{at}/hang"><a href="{at}/b">先へ</a>`, more: { '/hang': () => {}, '/b': '<h1>B</h1><img src="{at}/hang">' }, steps: ['「先へ」をクリック', '前の画面に戻る', '画面を再読み込みする', '「入口」と表示されている'] },
  選択肢の名前: { page: `<label>数<select onchange="o.textContent=this.value"><option value="a">1</option><option label="ふたつ" value="b">2</option></select></label><p id="o"></p>`, steps: ['「数」で「2」を選択', '「b」と表示されている'] },

  高さのない箱: {
    page: `${T}<div role="dialog" aria-modal="true" aria-labelledby="t" style="position:relative;z-index:10"><div style="position:fixed;inset:0;background:rgba(0,0,0,.5)"></div><div style="position:fixed;inset:0"><div style="background:#fff;margin:80px auto;width:400px;padding:20px"><h3 id="t">キャンペーンのお知らせ</h3><p>送料が無料です</p><button onclick="${gone}">閉じる</button></div></div></div>`,
    steps: APPLY,
  },
  続けて出るお知らせ: { page: `${T}<div id="h"></div><script>const items=['送料が無料です','新機能です'];const next=()=>{h.innerHTML=items.length?\`${dialog('お知らせ', '${items.shift()}', 'next()')}\`:''};next()</script>`, steps: APPLY },
  次へから閉じる: { page: `${T}<div role="dialog" aria-modal="true" aria-label="使い方" style="${COVER}"><p id="p">1枚目</p><button onclick="p.textContent='2枚目';this.textContent='閉じる';this.onclick=()=>this.parentElement.remove()">次へ</button></div>`, steps: APPLY },
  重なった同じ題: { page: `${T}${dialog('お知らせ', '1つ目', gone)}${dialog('お知らせ', '2つ目', gone, 'とじる')}`, steps: APPLY },
  閉じるボタンが2つ: { page: `${T}<div role="dialog" aria-modal="true" aria-label="お知らせ" style="${COVER}"><button aria-label="閉じる" onclick="${gone}">×</button><p>新機能です</p><button onclick="${gone}">閉じる</button></div>`, steps: APPLY },
  ほかにもある閉じる: {
    page: `${T}${dialog('お知らせ', '新機能です', gone)}`, changed: `${T}<details open><summary>絞り込み</summary><button onclick="fetch('{at}/log?wrong')">閉じる</button></details>${dialog('お知らせ', '新機能です', gone)}`, then: 'passed',
    steps: APPLY, log: [[], []],
  },
  // 書き出したテストは mikiwame より速いことがあり、記録では出なかったお知らせが出る。同じ回のほかのシナリオで閉じていれば、閉じ方は分かる
  ほかのシナリオで閉じたお知らせ: { page: T, changed: `${T}${dialog('お知らせ', '新機能です', gone)}`, then: 'passed', steps: APPLY },
  お知らせを閉じるボタンが別のものに: {
    // 同じ testid のまま、「閉じる」が「退会する」に変わったお知らせ
    page: `${T}<div role="dialog" aria-modal="true" aria-label="お知らせ" style="${COVER}"><p>新機能です</p><button data-testid="primary" onclick="${gone}">閉じる</button></div>`,
    changed: `${T}<div role="dialog" aria-modal="true" aria-label="お知らせ" style="${COVER}"><p>新機能です</p><button data-testid="primary" onclick="fetch('{at}/log?quit');${gone}">退会する</button></div>`,
    steps: APPLY, log: [[], []],
  },
  お知らせを閉じる印のボタンに名前が付く: {
    // 記録では「×」の絵だけで名前がなかったボタンが、同じ testid のまま「退会する」に変わる
    page: `${T}<div role="dialog" aria-modal="true" aria-label="お知らせ" style="${COVER}"><p>新機能です</p><button data-testid="primary" onclick="${gone}">${ICON}</button></div>`,
    changed: `${T}<div role="dialog" aria-modal="true" aria-label="お知らせ" style="${COVER}"><p>新機能です</p><button data-testid="primary" onclick="fetch('{at}/log?quit');${gone}">退会する</button></div>`,
    steps: APPLY, log: [[], []],
  },
  文の変わったお知らせ: { page: `${T}${dialog('お知らせ', '送料が無料です', gone)}`, changed: `${T}${dialog('お知らせ', '新機能です', gone)}`, then: 'passed', steps: APPLY },
  日付の変わったお知らせ: { page: `${T}${dialog('お知らせ', '12月26日の休業のご案内', gone, 'OK')}`, changed: `${T}${dialog('お知らせ', '1月5日の休業のご案内', gone, 'OK')}`, then: 'passed', steps: APPLY },
  // 1つ目（OK）と同じ題の、2つ目の確認。手順で開いたものなので、手順で答える。書き出したテストが、1つ目と取り違えて OK を押さない
  題が同じ2つの確認: { page: ordering(COVER, '<button onclick="d.hidden=true">キャンセル</button>'), steps: ['「注文する」をクリック', '「キャンセル」をクリック', '「カートに戻る」をクリック', '「戻った」と表示されている'], log: [[]] },
  // 2つ目は、裏を覆わないので、mikiwame は何も押さない
  覆わない同じ題の確認: { page: ordering(CORNER, ''), steps: ['「注文する」をクリック', '「注文を確定しますか」と表示されている', '「注文する」が押せない'], log: [[]] },
  お知らせを閉じてから遅れて次の画面になるボタン: {
    page: `${dialog('お知らせ', '新機能です', gone)}<div id="v"></div><script>let n=1;const draw=()=>{v.innerHTML=n<3?'<h1>'+n+'件目</h1><button>承認</button>':'<h1>完了</h1>';const b=v.querySelector('button');if(b)b.onclick=()=>{const m=n;setTimeout(()=>{navigator.sendBeacon('{at}/log?ok='+m);n=m+1;draw()},900)}};draw()</script>`,
    steps: ['「承認」をクリック', '「承認」をクリック', '「完了」と表示されている'],
    log: [['ok=1', 'ok=2']],
  },
  お知らせの裏の見えないチェック: {
    page: `<div id="bg" aria-hidden="true"><h1>申し込み</h1><label><input type="checkbox" style="position:absolute;opacity:0;width:0;height:0" onchange="o.textContent='済み'"><span>進む</span></label><p id="o"></p></div><div role="dialog" aria-modal="true" aria-label="お知らせ" style="${COVER}"><p>新機能です</p><button onclick="this.parentElement.remove();bg.removeAttribute('aria-hidden')">閉じる</button></div>`,
    steps: ['「進む」にチェックを入れる', '「済み」と表示されている'],
  },
  // 聞いている言葉（「…しますか」）がなくても、同じ題の別の確認の、進めるボタンは押さない
  聞いていない文の確認: { page: second(dialog('ご確認', 'メールを確認してください', gone, 'OK'), 'この内容で注文を確定します。', '<button onclick="d.hidden=true">戻る</button>' + goes('OK')), steps: SECOND, log: [[]] },
  英語の確認: { page: second(dialog('ご確認', 'Please check your email.', gone, 'Continue'), 'Your card will be charged $20.', '<button onclick="d.hidden=true">Go back</button>' + goes('Continue')), steps: SECOND, log: [[]] },
  // 閉じるだけに見える名前が、進めるボタンのことがある
  キャンセルを進める確認: { page: second(dialog('ご確認', 'アンケートに答えますか？', gone, 'キャンセル'), 'この予約を取り消しますか？', '<button onclick="d.hidden=true">戻る</button>' + goes('キャンセル')), steps: SECOND, log: [[]] },
  絵だけの閉じるボタン: { page: `${T}<div role="dialog" aria-modal="true" aria-label="季節のお知らせ" style="${COVER}"><p>新機能です</p><button onclick="${gone}">${ICON}</button></div>`, steps: APPLY },
  曜日の変わったお知らせ: { page: `${T}${dialog('画面の案内', '12/26(土)に新しくなります。もう試しましたか？', gone, 'OK')}`, changed: `${T}${dialog('画面の案内', '12/27(日)に新しくなります。もう試しましたか？', gone, 'OK')}`, then: 'passed', steps: APPLY },
  文の変わった案内の閉じる: { page: notice('使い方の案内', '並べ替えをご存じですか？', `<button aria-label="ダイアログを閉じる" onclick="${gone}">×</button>`), changed: notice('使い方の案内', '検索をご存じですか？', `<button aria-label="ダイアログを閉じる" onclick="${gone}">×</button>`), then: 'passed', steps: APPLY, log: [[], []] },
  文の変わった案内のあとで: { page: notice('ひと言', '並べ替えをご存じですか？', `<button onclick="${gone}">また今度</button>`), changed: notice('ひと言', '検索をご存じですか？', `<button onclick="${gone}">また今度</button>`), then: 'passed', steps: APPLY, log: [[], []] },
  自動で閉じる確認: { page: `${T}${dialog('確認', 'メールを確認してください', gone, 'OK')}`, steps: APPLY },
  ほかのシナリオで閉じたものと題が同じ確認: {
    // 裏を覆わない確認。題が同じでも、中の文が違えば、手順が開いた別のもの（OK を押すと、注文が届く）
    page: `<h1>注文</h1><button onclick="d.hidden=false;this.disabled=true">注文する</button><div id="d" hidden role="dialog" aria-modal="true" aria-label="確認" style="position:fixed;right:0;bottom:0;background:#fff"><p>注文を確定しますか？</p><button onclick="fetch('{at}/log?order')">OK</button></div>`,
    steps: ['「注文する」をクリック', '「注文する」が押せない'],
    log: [[]],
  },
  ほかのシナリオで閉じたダイアログを使う: {
    page: `<h1>設定</h1><button onclick="d.hidden=false">お知らせを読む</button><p id="o"></p><div id="d" role="dialog" aria-modal="true" aria-label="お知らせ" hidden style="${COVER}"><button onclick="o.textContent='既読にした';d.hidden=true">既読にする</button><button onclick="d.hidden=true">閉じる</button></div>`,
    steps: ['「お知らせを読む」をクリック', '「既読にする」をクリック', '「既読にした」と表示されている'],
  },
  ゆっくり閉じる: { page: `${T}${dialog('お知らせ', '新機能です', "const d=this.parentElement;fetch('{at}/log?close');setTimeout(()=>d.remove(),2600)")}`, steps: APPLY, log: [['close']], exportedOnly: true },
  出たあとに操作したダイアログ: {
    // ひとりでに出て、中を操作し、そのあと自動で閉じたもの。出た直後に閉じると、中を操作できない
    page: `${T}<div id="d" role="dialog" aria-modal="true" aria-label="条件" style="${COVER}"><label>数<input oninput="o.textContent='数は'+this.value"></label><p id="o"></p><button onclick="d.hidden=true">閉じる</button></div>`,
    steps: ['「数」に「3」と入力', '「数は3」と表示されている', ...APPLY],
  },
  乱数の入った題: {
    page: `<label>名前<input id="n"></label><button onclick="document.body.insertAdjacentHTML('beforeend', '<div role=dialog aria-modal=true aria-label=&quot;ようこそ、'+n.value+'さん&quot; style=&quot;${COVER}&quot;><p>登録しました</p><button onclick=this.parentElement.remove()>閉じる</button></div>')">登録する</button>${T}`,
    steps: ['「名前」に「user-{{random.id}}」と入力', '「登録する」をクリック', ...APPLY],
  },
};

/** 届いた操作。場所（問題の番号）ごと */
type Logs = Record<string, string[]>;
const names = Object.keys(CASES);
const at = (name: string) => `/${encodeURIComponent(name)}`;
function site(changed: boolean, logs: Logs): Server {
  return createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    const [, first, ...rest] = u.pathname.split('/');
    const name = decodeURIComponent(first);
    const c = CASES[name];
    const path = rest.length ? `/${rest.join('/')}` : '';
    if (path === '/log') {
      (logs[name] ??= []).push(decodeURIComponent(u.search.slice(1)));
      // 続けて押すボタンが、画面が変わる前に2回押されないかを見るので、少し遅らせる
      return void setTimeout(() => res.end('ok'), 200);
    }
    const answer = path ? (c?.more?.[path] ?? '<h1>ほかの画面</h1>') : changed ? (c?.changed ?? c?.page) : c?.page;
    if (typeof answer === 'function') return answer(req, res);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><html lang="ja"><link rel="icon" href="data:,"><title>t</title><body>${(answer ?? '<h1>ない画面</h1>').replaceAll('{at}', at(name))}`);
  });
}

const kinds = ['good', 'bad'] as const;
const sent = { mikiwame: { good: {} as Logs, bad: {} as Logs }, exported: { good: {} as Logs, bad: {} as Logs } };
const servers: Server[] = [];
const listen = async (changed: boolean, logs: Logs): Promise<string> => {
  const s = site(changed, logs);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};
after(() => { for (const s of servers) { s.closeAllConnections(); s.close(); } });

const specs = join(dir, 'specs');
type Outcome = { good: Record<string, string>; bad: Record<string, string>; errors: Record<string, string>; output: string };
const env = { MIKIWAME_SAME_SHOP: 'tokyo', MIKIWAME_SAME_MAIL: 'himitsu.taro@example.com' };
let own: Outcome;
let exported: Outcome;
before(async () => {
  Object.assign(process.env, env);
  const yaml = (list: string[]) => list.map((n) => `name: "${n}"\nurl: ${at(n)}\nsteps:\n${CASES[n].steps.map((s) => `  - ${s}\n`).join('')}`).join('---\n');
  const run = async (k: 'good' | 'bad', list: string[]) => runScenarios(parseScenarioDocs(yaml(list), 'scenarios/same.yaml'), { baseUrl: await listen(k === 'bad', sent.mikiwame[k]), decider: new LexicalDecider(), workers: 5, headed: false, cookies: {}, reportDir: join(dir, k), screenshots: false, trace: false, agent: { minProbability: 0 } });
  const changed = names.filter((n) => CASES[n].changed);
  const [good, bad] = await Promise.all([run('good', names), run('bad', changed)]);
  const of = (r: RunResult) => Object.fromEntries(r.scenarios.map((s) => [s.name, s.status]));
  own = { good: of(good), bad: of(bad), errors: Object.fromEntries([...good.scenarios, ...bad.scenarios].flatMap((s) => (s.error ? [[s.name, s.error]] : []))), output: '' };
  exportRun(JSON.parse(JSON.stringify(good)) as RunResult, specs);
  const play = async (k: 'good' | 'bad') => playwright(specs, await listen(k === 'bad', sent.exported[k]), { work: join(dir, `w-${k}`), env, workers: 5 });
  const [onGood, onBad] = await Promise.all([play('good'), play('bad')]);
  exported = { good: onGood.results, bad: onBad.results, errors: onGood.errors, output: onGood.output };
}, { timeout: 110_000 });

for (const n of names) {
  const c = CASES[n];
  test(`書き出したテストは、mikiwame と同じに動く: ${n}`, () => {
    assert.equal(own.good[n], 'passed', own.errors[n]);
    assert.equal(exported.good[n], 'passed', exported.errors[n] ?? exported.output.slice(0, 2000));
    if (c.changed) {
      const want = c.then ?? 'failed';
      assert.equal(own.bad[n], want, `変わった画面の mikiwame: ${own.errors[n]}`);
      assert.equal(exported.bad[n], want, '変わった画面の書き出したテスト');
    }
    if (!c.log) return;
    for (const [i, k] of kinds.entries()) {
      if (k === 'bad' && !c.changed) continue;
      assert.deepEqual(sent.exported[k][n] ?? [], c.log[i] ?? [], `${k} の書き出したテストから届いた操作`);
      if (c.log[i] && !c.exportedOnly) assert.deepEqual(sent.mikiwame[k][n] ?? [], c.log[i], `${k} の mikiwame から届いた操作`);
    }
  });
}

test('ほかのシナリオで使った環境変数の値も、書き出したファイルに残らない', () => {
  const code = readdirSync(specs, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(join(specs, f), 'utf8')).join('\n');
  assert.match(code, /MIKIWAME_SAME_MAIL/);
  assert.deepEqual(code.split('\n').filter((l) => l.includes('himitsu')), []);
});
