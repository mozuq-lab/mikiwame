// 欄の値の所の決まり（src/field.ts）: 値は、名前のあとから、次の名前の前まで。
// 1つの作りに合わせて直すと、別の作りが壊れることを繰り返したので、作りの組み合わせを自動で作った画面でも確かめる
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { SCOPED_TEXT_SOURCE, readText } from '../src/text.ts';

let browser: Browser;
let page: Page;
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});
after(() => browser.close());

const show = (html: string) => page.setContent(`<!doctype html><html lang="ja"><title>t</title><main><h1>画面</h1>${html}</main></html>`);
/** 「…の欄に「v」と表示されている」が通るか */
const has = async (field: string, v: string) => Boolean((await readText(page, field, { value: v }))?.hits?.length);
/** 「…が「v」になっている」が通るか */
const is = async (field: string, v: string) => Boolean((await readText(page, field, { value: v, whole: true }))?.hits?.some((h) => h.bounded));

/** 名前とボタンの箱の下に、中身の箱がある組 */
const titled = (n: string, b: string, v: string) => `<div class=s><div class=hd><span>${n}</span><button>${b}</button></div><div class=bd>${v}</div></div>`;
const li = (n: string, b: string) => `<li><span>${n}</span><button>${b}</button></li>`;
const card = (n: string, left: string, q: string) => `<div class=card><h3>${n}</h3><p>残り <b>${left}</b> 点</p><div class=q><span>数量</span><input type=number value=${q}></div></div>`;
const cart = (table: string, row: string, cell: string) => `<${table}>${[['1', '帆布トート', 'あと 2 点', '7,600円', '1'], ['2', '革財布', 'あと 5 点', '9,800円', '3']]
  .map(([no, n, left, price, q]) => `<${row}>${[no, n, left, price, `<span>数量</span> <input type=number value=${q}>`].map((c) => `<${cell}>${c}</${cell}>`).join('')}</${row.split(' ')[0]}>`).join('')}</${table}>`;
const select = (inner: string) => `<div class=f>${inner}</div>`;

const zebra = (cls: (i: number) => string) => `<div>${[['備考', ''], ['担当', '山田'], ['状態', '完了']].map(([n, v], i) => `<div class="${cls(i)}"><span>${n}</span><span>${v}</span></div>`).join('')}</div>`;

/** 作り、画面、欄の名前、その欄の値（「なっている」も「表示されている」も通る）、その欄にない文字（どちらも通らない）、欄に出ているが値そのものではない文字 */
type Layout = [form: string, html: string, field: string, values: string[], not: string[], near?: string[]];
const LAYOUTS: Layout[] = [
  // 名前と値の組が横に並ぶとき、いちばん右の組も、その組だけを見る
  ['4列の表の右', '<table><tr><th>開始日</th><td>2026/01/05</td><th>終了日</th><td>2026/01/10</td></tr></table>', '終了日', ['2026/01/10'], ['2026/01/05']],
  ['4列の表の右が空', '<table><tr><th>担当</th><td>山田</td><th>備考</th><td></td></tr></table>', '備考', [], ['山田']],
  ['4列の表の右に、変更ボタン', '<table><tr><th>担当</th><td>山田</td><th>状態</th><td>未処理</td><td><button>変更</button></td></tr></table>', '状態', ['未処理'], ['山田']],
  ['6列の表の真ん中', '<table><tr><th>氏名</th><td>佐藤</td><th>担当</th><td>山田</td><th>状態</th><td>未処理</td></tr></table>', '担当', ['山田'], ['佐藤', '未処理']],
  ['入力欄が横に並ぶ', '<div><span>開始</span><input value=09:00><span>終了</span><input value=18:00></div>', '終了', ['18:00'], ['09:00']],
  ['平らな grid の最後が空', '<div><div class=k>担当</div><div class=v>山田</div><div class=k>備考</div><div class=v></div></div>', '備考', [], ['山田']],
  ['平らな grid の最後の2つが空', '<div><div class=k>担当</div><div class=v>山田</div><div class=k>備考</div><div class=v></div><div class=k>特記</div><div class=v></div></div>', '備考', [], ['山田']],
  ['平らな grid の最後に、値の要素がない', '<div><div class=k>担当</div><div class=v>山田</div><div class=k>備考</div></div>', '備考', [], ['山田']],
  ['dt の中に span、最後の項目', '<dl><dt><span>担当</span></dt><dd>山田</dd><dt><span>承認者</span></dt><dd>佐藤</dd></dl>', '承認者', ['佐藤'], ['山田']],
  ['数が名前の前にある並び', '<div><b>12</b><span>未読</span><b>3</b><span>下書き</span></div>', '下書き', ['3'], ['12']],
  // 値が要素に包まれていない
  ['<b>名前:</b> 値<br>', '<p><b>状態:</b> 完了<br><b>担当:</b> 山田</p>', '状態', ['完了'], ['山田']],
  ['<b>名前:</b> 値<br> の最後', '<p><b>状態:</b> 完了<br><b>担当:</b> 山田</p>', '担当', ['山田'], ['完了']],
  ['<b>名前:</b> 値<br> の、値が空', '<p><b>備考:</b> <br><b>担当:</b> 山田</p>', '備考', [], ['山田']],
  ['セルの中の <b>名前:</b> 値<br>', '<table><tr><td>1</td><td><b>状態:</b> 完了<br><b>担当:</b> 山田</td></tr></table>', '状態', ['完了'], ['山田', '1']],
  ['文の途中の強調は、次の名前ではない', '<p><b>状態</b>は<b>完了</b>です</p>', '状態', [], ['未処理'], ['完了']],
  // 行やカードの、欄のほかの文字
  ['カードの「数量」', `<div>${card('帆布トート', '2', '1')}${card('革財布', '5', '1')}</div>`, '数量', ['1'], ['2']],
  ['カートの行の「数量」（表）', cart('table', 'tr', 'td'), '数量', ['1', '3'], ['2']],
  ['カートの行の「数量」（リスト）', cart('ul', 'li', 'div'), '数量', ['1', '3'], ['2']],
  ['カートの行の「数量」（div）', cart('section', 'div class=ci', 'div'), '数量', ['1', '3'], ['2']],
  ['欄が1つずつのカード', '<div><div class=card><p>担当: <b>山田</b></p><div class=f><span>会社名</span><input value=青空></div></div><div class=card><p>担当: <b>佐藤</b></p><div class=f><span>部署</span><input value=営業></div></div></div>', '会社名', ['青空'], ['営業', '山田']],
  // 似た名前
  ['メニューに同じ名前、欄は必須の印付き', '<nav><ul><li><a href=#m><span>メールアドレス</span></a></li><li><a href=#p><span>パスワード</span></a></li></ul></nav><form><p><label for=m>メールアドレス <span class=req>必須</span></label><input id=m value=old@example.com></p><p><label for=p>部署</label><input id=p value=営業></p></form>', 'メールアドレス', ['old@example.com'], ['営業']],
  ['手順の案内と、必須の印付きの欄', '<div class=steps><span>氏名</span><span>確認</span></div><form><div class=f><label>氏名 <em>必須</em></label><input value=佐藤></div><div class=f><label>部署 <em>必須</em></label><input value=営業></div></form>', '氏名', ['佐藤'], ['営業']],
  // 名前に付いた札や、見出しの段落は、空の項目ではない
  ['必須の印の所が、任意の欄では空', '<div><div class=k><span>備考</span><span class=req></span></div><div class=v>至急</div><div class=k><span>担当</span><span class=req>必須</span></div><div class=v>山田</div></div>', '備考', ['至急'], ['山田']],
  ['件数の札が、片方だけ空', '<div><div class=k><span>申請</span><span class=badge></span></div><div class=v>受付中</div><div class=k><span>通知</span><span class=badge>3</span></div><div class=v>オン</div></div>', '申請', ['受付中'], ['オン']],
  ['件数の札が、片方だけある', '<div><div class=k><span>申請</span></div><div class=v>受付中</div><div class=k><span>通知</span><span class=badge>3</span></div><div class=v>オン</div></div>', '申請', ['受付中'], ['オン']],
  ['段落の見出しと、値の付いた段落', '<div><p><strong>お届け先</strong></p><p>東京都港区</p><p><strong>お支払い</strong> 代金引換</p></div>', 'お届け先', ['東京都港区'], ['代金引換']],
  ['空の行のあとの注意書き', '<div><div class=r><span>担当</span><span>山田</span></div><div class=r><span>備考</span><span></span></div><p class=note>至急の方は電話で</p></div>', '備考', [], ['山田', '至急']],
  // 見出しが上にある表
  ['見出しの行の先頭が td', '<table><tr><td></td><th>4月</th><th>5月</th></tr><tr><th>売上</th><td>100</td><td>200</td></tr></table>', '4月', ['100'], ['200']],
  ['見出しの行の先頭が、全部選ぶ欄', '<table><thead><tr><td class=cb><input type=checkbox></td><th scope=col>注文番号</th><th scope=col>状態</th></tr></thead><tbody><tr><th scope=row class=cb><input type=checkbox></th><td>1001</td><td>完了</td></tr></tbody></table>', '状態', ['完了'], ['1001']],
  ['行にも見出しがある表の、先頭の列', '<table><thead><tr><th scope=col>品名</th><th scope=col>状態</th></tr></thead><tbody><tr><th scope=row>机</th><td>完了</td></tr><tr><th scope=row>椅子</th><td>未処理</td></tr></tbody></table>', '品名', ['机', '椅子'], ['完了']],
  ['見出しと本体が別の表', '<div class=t><div class=h><table><thead><tr><th><div class=cell>注文番号</div></th><th><div class=cell>状態</div></th></tr></thead></table></div><div class=b><table><tbody><tr><td><div class=cell>1001</div></td><td><div class=cell>完了</div></td></tr></tbody></table></div></div>', '状態', ['完了'], ['1001']],
  ['div の表（role=grid）', '<div role=grid><div role=row><div role=columnheader>注文番号</div><div role=columnheader>状態</div></div><div role=row><div role=gridcell>1001</div><div role=gridcell>完了</div></div></div>', '状態', ['完了'], ['1001']],
  ['見えている列だけを置く div の表（aria-colindex）', '<div role=grid><div role=row><div role=columnheader aria-colindex=3>状態</div><div role=columnheader aria-colindex=4>担当</div></div><div role=row><div role=gridcell aria-colindex=2>1001</div><div role=gridcell aria-colindex=3>完了</div><div role=gridcell aria-colindex=4>山田</div></div></div>', '状態', ['完了'], ['1001', '山田']],
  ['見出しだけの行と、値の行', '<table><tr><th>配送先</th></tr><tr><td>東京都港区</td></tr><tr><th>請求先</th></tr><tr><td>大阪市北区</td></tr></table>', '配送先', ['東京都港区'], ['大阪市北区']],
  ['途中で見出しが変わる表', '<table><tr><th>品名</th><th>数量</th></tr><tr><td>机</td><td>7</td></tr><tr><th>担当</th><th>状態</th></tr><tr><td>山田</td><td>完了</td></tr></table>', '数量', ['7'], ['完了']],
  ['途中に、まとまりの題の行がある表', '<table><tr><th>品名</th><th>数量</th></tr><tr><th colspan=2>家具</th></tr><tr><td>机</td><td>7</td></tr><tr><th colspan=2>文具</th></tr><tr><td>ペン</td><td>8</td></tr></table>', '数量', ['7', '8'], ['机', 'ペン']],
  ['同じ見出しが、途中でもう一度出る表', '<table><tr><th>品名</th><th>数量</th></tr><tr><td>机</td><td>7</td></tr><tr><th>品名</th><th>数量</th></tr><tr><td>椅子</td><td>8</td></tr></table>', '数量', ['7', '8'], ['机']],
  ['2段の見出しの表', '<table><thead><tr><th rowspan=2>品名</th><th colspan=2>在庫</th></tr><tr><th>東京</th><th>大阪</th></tr></thead><tbody><tr><td>机</td><td>7</td><td>9</td></tr></tbody></table>', '東京', ['7'], ['9', '机']],
  ['行がまだない表', '<table><thead><tr><th>注文番号</th><th>状態</th></tr></thead><tbody></tbody></table>', '状態', [], ['注文番号', '完了']],
  ['行見出しの右に、注の列', '<table><tr><th>担当</th><td>山田</td><td>代理あり</td></tr><tr><th>状態</th><td>未処理</td><td>期限切れ</td></tr></table>', '担当', ['山田', '代理あり'], ['未処理']],
  // 部品のライブラリの選択欄（label が、中の検索欄を指す）
  ['Ant Design の選択欄', '<div class=i><div class=l><label for=p>都道府県</label></div><div class=c><div class=s><span class=se><input id=p role=combobox type=search readonly style="opacity:0" value=""></span><span class=it title=東京都>東京都</span></div></div></div>', '都道府県', ['東京都'], []],
  ['react-select', select('<label for=rs>都道府県</label><div class=c><div class=vc><div class=sv>東京都</div><div class=in><input id=rs role=combobox type=text value=""></div></div></div>'), '都道府県', ['東京都'], []],
  ['Element Plus の選択欄', select('<label for=el>都道府県</label><div class=c><div class=w><div class="it hide"><input id=el role=combobox readonly></div><div class="it ph"><span>東京都</span></div></div></div>'), '都道府県', ['東京都'], []],
  ['MUI の選択欄', select('<label id=l>都道府県</label><div class=b><div role=combobox aria-labelledby=l tabindex=0>東京都</div><input aria-hidden=true tabindex=-1 value=13 style="opacity:0"></div>'), '都道府県', ['東京都'], []],
  ['MUI の選択欄（複数）', select('<label for=ac>担当</label><div class=in><div role=button class=chip><span>山田</span></div><div role=button class=chip><span>佐藤</span></div><input id=ac role=combobox value=""></div>'), '担当', ['山田', '佐藤'], []],
  ['Radix の選択欄', select('<label for=b>状態</label><button id=b type=button role=combobox><span>完了</span></button>'), '状態', ['完了'], []],
  ['もとの選択欄を隠して、作り込んだもの', select('<label for=h>状態</label><select id=h style="display:none"><option>未処理<option selected>完了</select><div class=ui>完了</div>'), '状態', ['完了'], ['未処理']],
  // 値の入った入力欄があれば、その値だけが、欄の値
  ['補足の数', '<div class=f><span>数量</span><input value=1><small>在庫 5 点</small></div>', '数量', ['1'], [], ['5']],
  ['上限の表示', '<div class=f><span>点数</span><input type=number value=3> / <span>10</span></div>', '点数', ['3'], []],
  ['文字数の表示', '<div class=f><span>備考</span><textarea>至急</textarea><span class=c>2 / 100</span></div>', '備考', ['至急'], [], ['2', '100']],
  ['全体の数', '<div class=f><span>進み具合</span><span>3 / 10</span></div>', '進み具合', ['3', '3 / 10'], [], ['10']],
  ['単位を選ぶ欄', '<div class=f><span>在庫</span><span>5</span><select><option>個<option>箱</select></div>', '在庫', ['5'], ['箱']],
  // 押していない切り替えボタンは、選んだ値ではない
  ['aria-pressed の切り替えボタン', '<div><span>表示形式</span><div role=group><button aria-pressed=true>カード</button><button aria-pressed=false>一覧</button></div></div>', '表示形式', ['カード'], [], ['一覧']],
  ['選んだものにだけ印のある選択肢', '<div><span>期間</span><div role=tablist><div role=tab aria-selected=true>今月</div><div role=tab>先月</div></div></div>', '期間', ['今月'], [], ['先月']],
  ['data-state で選択を表す部品', '<div><span>期間</span><div role=radiogroup><button role=radio data-state=checked>今月</button><button role=radio data-state=unchecked>先月</button></div></div>', '期間', ['今月'], [], ['先月']],
  // label の付いた欄の、結び付いた説明とエラー
  ['aria-describedby の先のエラー', '<div class=g><label for=m>メールアドレス</label><input id=m value=abc aria-describedby=e><div id=e>形式が違います</div></div><div class=g><label for=n>氏名</label><input id=n aria-describedby=e2><div id=e2>氏名は必須です</div></div>', 'メールアドレス', ['abc'], ['氏名は必須です'], ['形式が違います']],
  // 空の行のあとに、ほかの行や注意書きがあっても、そこで止まる
  ['しま模様の行の、空の欄', zebra((i) => `r ${i % 2 ? 'even' : 'odd'}`), '備考', [], ['山田', '完了']],
  ['選んだ行にだけ class がある、空の欄', zebra((i) => (i === 1 ? 'r active' : 'r')), '備考', [], ['山田', '完了']],
  ['行の間に注意書きがある、空の欄', '<div class=r><span>担当</span><span></span></div><p class=note>変更は電話で</p><div class=r><span>承認者</span><span>佐藤</span></div>', '担当', [], ['佐藤', '電話']],
  ['セルの1つが、名前と値の組の表の、空の欄', '<table><tr><td><div class=ct><span class=il>氏名</span><span class=ic>佐藤</span></div></td><td><div class=ct><span class=il>担当</span><span class=ic></span></div></td></tr></table>', '担当', [], ['佐藤']],
  // 値がボタンに書いてある。空の欄にだけ「登録」のボタンがある
  ['値がボタンのセル', '<table><tr><th>状態</th><td><button>完了</button></td></tr><tr><th>担当</th><td>山田</td></tr></table>', '状態', ['完了'], ['山田']],
  ['空の行にだけ、登録のボタン', '<div class=l><div class=r><div class=k>表示名</div><div class=v>青空</div><button>変更</button></div><div class=r><div class=k>電話番号</div><button>登録</button></div></div>', '電話番号', [], ['青空']],
  ['並び順のボタン', '<div class=f><span>表示件数</span><button>20件</button></div><div class=f><span>並び順</span><button>新しい順</button></div>', '並び順', ['新しい順'], ['20件']],
  ['作り込んだ選択欄が平らに並ぶ', '<label>状態</label><button role=combobox>完了</button><label>担当</label><button role=combobox>山田</button>', '状態', ['完了'], ['山田']],
  ['並び順のボタンが1つだけで、あとに一覧が続く', '<div class=f><span>並び順</span><button>新しい順</button></div><ul class=list><li>品物A</li><li>品物B</li></ul>', '並び順', ['新しい順'], ['品物A']],
  ['名前の横に案内のボタンがある、1つだけの欄', '<div class=r><div class=k><span>会社名</span><button>詳しく</button></div><div class=v>青空</div></div>', '会社名', ['青空'], []],
  ['名前も値も太字で、端にボタンだけの列', '<table><tr><td class=c><b>会社名</b></td><td class=c><b>青空</b><small>補足</small></td><td class=c><button>編集</button></td></tr><tr><td class=c><b>担当</b></td><td class=c><b>山田</b><small>補足</small></td><td class=c><button>編集</button></td></tr></table>', '会社名', ['青空補足'], ['山田'], ['青空']],
  // 名前の横のボタンが、案内なのか値なのか、言葉では分からない。となりの組で決まらなければ、両方を見る
  ['名前の横に「地図」、1組だけ', titled('住所', '地図', '港区芝公園'), '住所', ['港区芝公園'], ['大阪市']],
  ['名前の横のボタンが値、1組だけ', titled('状態', '完了', '山田が確認'), '状態', ['完了'], ['未処理']],
  ['名前の横のボタンが値で、すぐあとに別の項目（：）', '<div class=card><div class=f><span>状態</span><button>完了</button></div><p>担当: 山田</p></div>', '状態', ['完了'], ['山田', '担当']],
  ['名前の横のボタンが値で、すぐあとに別の項目（太字）', '<div class=card><div class=f><span>状態</span><button>完了</button></div><div class=g><b>担当</b> 山田</div></div>', '状態', ['完了'], ['山田', '担当']],
  ['名前の横のボタンが値で、横に別の項目のある行が並ぶ', '<div><div class=r><div class=f><span>状態</span><button>完了</button></div><div class=g>担当: 山田</div></div><div class=r><div class=f><span>優先度</span><button>高い</button></div><div class=g>期限: 来週</div></div></div>', '状態', ['完了'], ['山田', '来週', '高い']],
  ['名前とボタンのセルの右に、別のセル', '<table><tr><td><span>状態</span> <button>完了</button></td><td>山田</td></tr><tr><td><span>状態</span> <button>未処理</button></td><td>佐藤</td></tr></table>', '状態', ['完了', '未処理'], ['山田', '佐藤']],
  ['名前の横に「地図」、となりは「編集」', `<div>${titled('会社名', '編集', '青空')}${titled('住所', '地図', '港区芝公園')}${titled('電話', '電話する', '03-1111')}</div>`, '住所', ['港区芝公園'], ['青空', '03-1111', '地図']],
  ['名前の横に、どれも「印刷」', `<div>${titled('請求書', '印刷', '1月分')}${titled('領収書', '印刷', '2月分')}</div>`, '請求書', ['1月分'], ['2月分', '印刷']],
  // 別の名前の横に、同じ値のボタンや、案内のボタンがある（「メール通知 [オン]」「SMS通知 [オン]」）
  ['名前の横のボタンが値で、となりも同じ値', `<div>${titled('メール通知', 'オン', '新着を送ります')}${titled('SMS通知', 'オン', '緊急時に送ります')}${titled('プッシュ通知', 'オフ', 'アプリに送ります')}</div>`, 'メール通知', ['オン'], ['オフ', '緊急時']],
  ['名前の横のボタンが値で、となりは案内', `<div>${titled('状態', '完了', '本文です')}${titled('住所', '編集', '港区')}</div>`, '状態', ['完了'], ['港区', '編集']],
  ['同じ名前で、ボタンだけが違う', `<div>${titled('公開', '表示', '山田の記事')}${titled('公開', '非公開', '佐藤の記事')}</div>`, '公開', ['表示', '非公開'], ['山田の記事', '佐藤の記事']],
  // 値のボタンが、空の欄では記号だけ
  ['値がボタンの一覧の、記号だけの欄', `<ul>${li('状態', '完了')}${li('担当者', '山田')}${li('優先度', '―')}</ul>`, '優先度', [], ['完了', '山田', '関連資料']],
  ['値がボタンの4行の一覧の、記号だけの欄', `<ul>${li('状態', '完了')}${li('担当者', '―')}${li('優先度', '―')}${li('納期', '―')}</ul>`, '納期', [], ['完了', '関連資料']],
  // 見出しで書いた項目のあとに、上の段の見出しの区画
  ['見出しの項目の、空の最後と、次の区画', '<h3>会社名</h3><p>青空</p><h3>備考</h3><p></p><h2>履歴</h2><p>受付済み</p>', '備考', [], ['受付済み', '青空', '履歴']],
  ['見出しの項目の、空の箱と、次の区画', '<h3>会社名</h3><div>青空</div><h3>備考</h3><div></div><h2>履歴</h2><p>受付済み</p>', '備考', [], ['受付済み', '青空', '履歴']],
  ['飾りの空の箱がある集計のカード', '<div class=c><h5>売上</h5><div class=icon></div><h3>980円</h3></div>', '売上', ['980円'], []],
  ['値を見出しで書いた項目と、段落で書いた項目', '<div><h5>売上</h5><h3>980円</h3><h5>担当</h5><p>山田</p><h5>期限</h5><p>来週</p></div>', '売上', ['980円'], ['山田', '来週']],
  ['値を見出しで書いた項目（間に副題）と、段落で書いた項目', '<div><h5>売上</h5><p>今月</p><h3>980円</h3><h5>件数</h5><p>今月</p><h3>12件</h3><h5>担当</h5><p>山田</p></div>', '件数', ['12件'], ['980円', '山田']],
  ['同じ段の題と名前のあとに、見出しで書いた値', '<div class=card><h6>今月</h6><h6>売上</h6><h4>980円</h4></div>', '売上', ['980円'], []],
  // 項目の最後に、値の要素がないもの、空の表や線だけのもの、画像だけのもの
  ...['', '<table></table>', '<span></span>', '<hr>', '<img alt="店の外観">'].map((v): [string, string, string, string[], string[]] => [`見出しの項目の最後が ${v || '要素なし'} で、次が上の段の区画`, `<h2>申請</h2>\n<h4>申請者</h4>\n<p>山田</p>\n<h4>差戻し理由</h4>\n${v}\n<h2>承認履歴</h2>\n<p>承認</p>`, '差戻し理由', [], ['承認履歴', '承認', '山田']]),
  ['段落が2つある項目のあとの、値の要素がない最後の項目と、次の区画', '<h4>申請者</h4><p>山田</p><p>営業部</p><h4>差戻し理由</h4><h2>承認履歴</h2><p>承認</p>', '差戻し理由', [], ['承認履歴', '承認', '山田']],
  ['空の項目が1つだけと、次の区画', '<h3>備考</h3><p></p><h2>履歴</h2><h3>日付</h3><p>1月5日</p>', '備考', [], ['履歴', '1月5日']],
  ['アイコンの付いたカードの並び', '<div><h5>売上</h5><div class=icon></div><h3>980円</h3><h5>件数</h5><div class=icon></div><h3>12件</h3></div>', '売上', ['980円'], ['12件']],
  ['値のない見出しの項目が続いたあとの、次の区画', '<h3>会社名</h3><h3>担当</h3><h3>備考</h3><h2>履歴</h2><p>受付済み</p>', '備考', [], ['履歴', '受付済み']],
  ['空の項目のあとの、値のある最後の項目と、次の区画', '<h3>会社名</h3><p></p><h3>備考</h3><p>至急</p><h2>履歴</h2><p>受付済み</p>', '備考', ['至急'], ['履歴', '受付済み']],
  // 次の区画の中身が、まだない、文字でない、閉じている
  ...['', '<ul></ul>', '<p></p>', '<table><tbody></tbody></table>', '<canvas width=300 height=100></canvas>', '<img alt="" width=300 height=100>', '<details><p>中身</p></details>'].flatMap((v): Layout[] => [
    [`空の最後の項目と、中身が ${v || 'なし'} の次の区画`, `<h3>会社名</h3><p>青空</p><h3>備考</h3><p></p><h2>履歴</h2>${v}`, '備考', [], ['履歴', '青空']],
    [`値の要素のない最後の項目と、中身が ${v || 'なし'} の次の区画`, `<h3>会社名</h3><p>青空</p><h3>備考</h3><h2>履歴</h2>${v}`, '備考', [], ['履歴', '青空']],
    [`値のある最後の項目と、中身が ${v || 'なし'} の次の区画`, `<h3>会社名</h3><p>青空</p><h3>備考</h3><p>至急</p><h2>履歴</h2>${v}`, '備考', ['至急'], ['履歴']],
  ]),
  // 数の入った題は、値ではない
  ...['1. 基本情報', '2026年の実績', '3月', '第2章', '24時間対応', '2要素認証', '3つの特徴', '5 reviews', '2日目', '3号館', '2階', '2部', '12/26(土)', '2026/12/26', '13:00', '5大特典'].map((t): Layout => [`値の要素のない最後の項目と、次の区画の題「${t}」`, `<h4>氏名</h4><p>山田</p><h4>備考</h4><h2>${t}</h2><p>登録済み</p>`, '備考', [], [t, '登録済み', '山田']]),
  // 数と単位だけの見出しは、そのあとに補足・リンク・次の項目があっても、値
  ...['980円', '¥1,200', '980円/月', '1,280円（税込）', '99.5%', '3時間20分', '-3度', '約20 kg', '1,234', '残り3日', '★4.5', '3 / 5', '1,200〜3,400円', '1.2万人', '1,234 件（前月比 +3%）', 'JPY 1,200', '20%OFF', '1億2,000万円', '月額 1,980円'].flatMap((v): Layout[] => ['<p>前月比 +3%</p>', '<a href="#">詳細</a>', '<h5>期限</h5><p>来週</p>', '<h5>件数</h5><h3>88点</h3>'].map((after) => [`段落の項目のあとの、見出しで書いた値「${v}」と ${after}`, `<div class=card><h5>担当</h5><p>山田</p><h5>売上</h5><h3>${v}</h3>${after}</div>`, '売上', [v], ['山田', '来週', '88点']])),
  // 値の所が空の段落なら、続く見出しは、量でも次の区画の題。空の絵や飾りなら、値
  ['空の段落と、量の書いてある次の区画の題', '<h4>会場</h4><p>大ホール</p><h4>備考</h4><p></p><h3>12名</h3><p>受付は東口</p>', '備考', [], ['12名', '受付は東口', '大ホール']],
  ['前に項目のない、空の値の要素と、次の区画の題', '<h4>備考</h4><div class=value></div><h2>履歴</h2><p>登録済み</p>', '備考', [], ['履歴', '登録済み']],
  ['空の飾りと、見出しで書いた値', '<h5>担当</h5><p>山田</p><h5>売上</h5><span class=icon></span><h3>980円</h3>', '売上', ['980円'], ['山田']],
  ['値のある最後の項目と、数で始まる次の区画の題', '<h4>会場</h4><p>大ホール</p><h4>備考</h4><p>雨天中止</p><h3>2日目</h3><h4>会場</h4><p>小ホール</p>', '備考', ['雨天中止'], ['2日目', '小ホール']],
  // 数のない値は、前に項目がなければ値
  ['同じ段の題と名前のあとに、見出しで書いた言葉の値', '<div class=card><h6>今月</h6><h6>状態</h6><h4>良好</h4></div>', '状態', ['良好'], []],
  ['前の区画に項目があり、その区画の先頭の、見出しで書いた言葉の値', '<div><h4>氏名</h4><p>山田</p><h2>実績</h2><h4>状態</h4><h3>良好</h3></div>', '状態', ['良好'], ['山田']],
  // 値の要素のない項目が続いた区画と、次の区画
  ['前に値のある、値の要素のない2つの項目と、次の区画', '<h3>氏名</h3><p>山田</p><h3>電話</h3><h3>備考</h3><h2>履歴</h2><p>登録済み</p>', '備考', [], ['履歴', '登録済み', '山田']],
  // 見出しで書いた値
  ['説明の付いた題と、副題の付いた名前のあとの、見出しで書いた値', '<div class=card><h5>今月の実績</h5>\n<p>1月1日〜</p>\n<h5>売上</h5>\n<p>税込</p>\n<h2>980円</h2></div>', '売上', ['980円'], ['1月1日〜']],
  ['題と名前と空のアイコンのあとの、見出しで書いた値', '<div class=card><h6>今月</h6><h6>売上</h6><div class=icon></div><h4>980円</h4></div>', '売上', ['980円'], []],
  ['段落で書いた項目のあとの、見出しで書いた値', '<div><h5>担当</h5><p>山田</p><h5>売上</h5><div class=icon></div><h3>980円</h3></div>', '売上', ['980円'], ['山田']],
  ['見出しの項目の最後と、次の区画', '<h3>会社名</h3><p>青空</p><h3>状態</h3><p>完了</p><h2>担当</h2><h3>氏名</h3><p>山田</p>', '状態', ['完了'], ['担当', '山田']],
  // 名前だけの行のすぐあとに、一覧や表が続く
  ['段落の名前のあとに、一覧', '<div><p><b>状態:</b> 完了</p><p><b>添付:</b></p><ul><li>a.pdf</li></ul></div>', '添付', ['a.pdf'], ['完了']],
  ['段落の名前のあとに一覧があり、次の名前が続く', '<div><p><strong>状態</strong> <a href=#>完了</a></p><p><strong>添付</strong></p><ul><li>a.pdf</li></ul><p><strong>担当</strong> <a href=#>山田</a></p></div>', '添付', ['a.pdf'], ['完了', '山田']],
  ['行の名前のあとに、表', '<div><div class=r><span class=k>状態</span><span class=v>完了</span></div><div class=r><span class=k>内訳</span></div><table><tr><td>机</td><td>980円</td></tr></table></div>', '内訳', ['980円'], ['完了']],
  ['行の名前のあとに一覧があり、最後にもう1つ行が続く', '<div><div class=r><span class=k>状態</span><span class=v>完了</span></div><div class=r><span class=k>添付</span></div><ul><li>a.pdf</li></ul><div class=r><span class=k>担当</span><span class=v>山田</span></div></div>', '添付', ['a.pdf'], ['完了', '山田']],
  ['値の空いた最後の行のあとに、別の一覧', '<div><div class=r><span class=k>状態</span><span class=v>完了</span></div><div class=r><span class=k>備考</span><span class=v></span></div><ul><li>編集する</li></ul></div>', '備考', [], ['編集する', '完了']],
  ['空の行のあとに、注意書き', '<div><div class=r><b>状態</b> 完了</div><div class=r><b>備考</b></div><p class=note>変更は電話で</p><div class=r><b>担当</b> 山田</div></div>', '備考', [], ['変更は電話で', '完了', '山田']],
  // 名前も値も見出しで書いたカード
  ...([['h6', 'h3'], ['h4', 'h2'], ['h5', 'h4'], ['h5', 'h5'], ['h3', 'h2']] as const).flatMap(([a, b]): Layout[] => [
    [`値も見出しのカード ${a}・${b}`, `<div class=card><${a}>未処理</${a}><${b}>5件</${b}></div><div class=card><${a}>完了</${a}><${b}>12件</${b}></div>`, '未処理', ['5件'], ['12件']],
    [`値も見出しで、箱に包んだカード ${a}・${b}`, `<section><h2>今日</h2><div class=card><div><${a}>未処理</${a}></div><div><${b}>5件</${b}></div></div><div class=card><div><${a}>完了</${a}></div><div><${b}>12件</${b}></div></div></section>`, '未処理', ['5件'], ['12件']],
  ]),
  ['料金プランのカード', '<section><div class=c><h3>個人</h3><h2>980円</h2><ul><li>1人まで</li></ul></div><div class=c><h3>法人</h3><h2>9,800円</h2><ul><li>100人まで</li></ul></div></section>', '個人', ['980円', '1人まで'], ['9,800円', '100人まで']],
  ['中身のない区画の次の区画', '<main><h2>お知らせ</h2><h2>履歴</h2><p>申請済み</p></main>', 'お知らせ', [], ['申請済み']],
  // 空の項目が、前後に長く続く
  ['空の項目が長く続く一覧', Array.from({ length: 30 }, (_, i) => `<div class=row><div class=col-3>項目${i}番</div><div class=col-9>${i < 2 ? `値${i}あり` : ''}</div></div>`).join(''), '項目27番', [], ['値0あり', '値1あり']],
  ['空の項目が長く続く、名前だけ包んだ一覧', Array.from({ length: 60 }, (_, i) => `<div class=row><div class=k><b>項目${i}番</b></div><div class=v>${i === 59 ? '<i>最後の値</i>' : ''}</div></div>`).join(''), '項目5番', [], ['最後の値']],
  // 平らに並ぶ組が、1つおきに空
  ['1つおきに空の行', '<table><tr><td class=k>状態</td><td class=v></td><td class=k>担当</td><td class=v>山田</td><td class=k>開始日</td><td class=v></td><td class=k>備考</td><td class=v>至急</td></tr></table>', '状態', [], ['山田', '至急']],
  ['1つおきに空の平らな組', '<div class=grid><div class=col-4>状態</div><div class=col-8></div><div class=col-4>担当</div><div class=col-8>山田</div><div class=col-4>開始日</div><div class=col-8></div><div class=col-4>備考</div><div class=col-8>至急</div></div>', '開始日', [], ['山田', '至急']],
  ['class のない2組の表の、空の欄', '<table><tr><td>開始日</td><td>1月5日</td><td>場所</td><td>本社</td></tr><tr><td>終了日</td><td></td><td>担当</td><td>山田</td></tr></table>', '終了日', [], ['山田', '本社', '1月5日']],
  // 印の付く名前と付かない名前が混ざり、欄の種類も違う平らなフォーム
  ['印のまちまちな平らなフォーム', '<form><div class=l><span>氏名</span><span class=req>必須</span></div><input value=佐藤><div class=l><span>本文</span></div><textarea>至急です</textarea><div class=l><span>電話</span><span class=req>必須</span></div><input value=090></form>', '本文', ['至急です'], ['佐藤', '090']],
  // 値が要素に包まれていない行の、空の欄
  ['文字のままの値の、空の行', '<div class=r><span class=l>状態</span> 完了</div><div class=r><span class=l>備考</span> </div><div class=r><span class=l>担当</span> 山田</div>', '備考', [], ['完了', '山田']],
  ['見出しが td の thead', '<table><thead><tr><td>品名</td><td>状態</td></tr></thead><tbody><tr><td>机</td><td>完了</td></tr><tr><td>椅子</td><td>処理中</td></tr></tbody></table>', '状態', ['完了', '処理中'], ['机', '椅子']],
  // 値が名前と同じ種類の要素で、あとに補足がある
  ['名前だけに「：」がある、同じ種類の値と補足', '<p><span>合計:</span> <span>1,280円</span> <small>（税込）</small></p>', '合計', ['1,280円'], []],
  ['「：」の付いた太字の名前と、太字の値と補足', '<div class=r><strong>担当：</strong><strong>山田</strong><small>営業部</small></div>', '担当', ['山田営業部'], [], ['山田']],
  ['まとめた縦の見出し', '<table><tr><th rowspan=2>連絡先</th><th>電話</th><td>03-1234-5678</td></tr><tr><th>メール</th><td>a@example.com</td></tr></table>', '連絡先', ['03-1234-5678'], []],
  // 名前のセルと値のセルが同じ作りで、値だけ要素が2つ以上ある
  ['同じ作りのセルの、単位の付いた値', '<div class=row><div class=col><span>在庫</span></div><div class=col><span>5</span><span>個</span></div></div><div class=row><div class=col><span>予約</span></div><div class=col><span>2</span><span>個</span></div></div>', '在庫', ['5'], ['2']],
  ['表の同じ作りのセルの、2つの値', '<table><tr><td><div><span>担当</span></div></td><td><div><span>山田</span><span>佐藤</span></div></td></tr><tr><td><div><span>状態</span></div></td><td><div><span>完了</span></div></td></tr></table>', '担当', ['山田佐藤'], ['完了'], ['山田', '佐藤']],
  // 入力欄の値だけを見るのは、その欄に入力欄があるときだけ
  ['検索の欄と、カードに同じ名前', '<div class=s><label for=q>担当</label><input id=q value=山></div><div class=card><span>担当</span><b>山田</b></div>', '担当', ['山田', '山'], []],
  ['選んだ選択肢と、日付の欄がある区画', '<fieldset><legend>配送方法</legend><label><input type=radio name=a checked>宅配便</label><label><input type=radio name=a>店頭受取</label><div>希望日 <input type=date value=2026-12-27></div></fieldset>', '配送方法', ['宅配便'], [], ['店頭受取']],
  ['見出しの区画の中の、文字と入力欄', '<section><h2>ご契約プラン</h2><p>プロ</p><input value=SALE10></section>', 'ご契約プラン', ['プロ', 'SALE10'], []],
  // 表の、題の行と合計の行
  ['題の行のある4列の表（td）', '<table><tr><th colspan=4>基本情報</th></tr><tr><td class=k>開始日</td><td class=v>2026/01/05</td><td class=k>終了日</td><td class=v>2026/01/10</td></tr></table>', '開始日', ['2026/01/05'], ['2026/01/10']],
  ['題の行のある4列の表（td）の右', '<table><tr><th colspan=4>基本情報</th></tr><tr><td class=k>開始日</td><td class=v>2026/01/05</td><td class=k>終了日</td><td class=v>2026/01/10</td></tr></table>', '終了日', ['2026/01/10'], ['2026/01/05']],
  ['th だけの合計の行', '<table><thead><tr><th>品名</th><th>金額</th></tr></thead><tbody><tr><td>机</td><td>980円</td></tr></tbody><tfoot><tr><th>合計</th><th>1,280円</th></tr></tfoot></table>', '合計', ['1,280円'], ['980円']],
  ['0件の表のあとに、列の数が同じ別の表', '<table><thead><tr><th>注文番号</th><th>状態</th></tr></thead><tbody></tbody></table><table><tr><td>処理</td><td>完了</td></tr></table>', '状態', [], ['完了']],
  // 名前より前にあるものと、次の見出しのあとは、値ではない
  ['名前の前に、別の欄の文字', '<div><div class=a>担当: 山田</div><div class=k>承認者</div><div class=v>佐藤</div></div>', '承認者', ['佐藤'], ['山田']],
  ['カードの題と価格のあとの「在庫」', '<div class=c><h3>商品A</h3><p class=price>980円</p><span class=k>在庫</span><span class=v>3</span></div>', '在庫', ['3'], ['980円']],
  ['見出しが平らに並ぶ確認の画面', '<form><h3>配送先</h3><p>東京都港区</p><h3>請求先</h3><p>大阪市北区</p></form>', '配送先', ['東京都港区'], ['大阪市北区']],
  ['見出しが平らに並ぶ確認の画面の、最後', '<form><h3>配送先</h3><p>東京都港区</p><h3>請求先</h3><p>大阪市北区</p></form>', '請求先', ['大阪市北区'], ['東京都港区']],
  ['名前の下に説明があり、値は右の列', '<ul><li><div><b>メール通知</b><p>新着を知らせる</p></div><span>オン</span></li><li><div><b>電話</b><p>緊急時のみ</p></div><span>オフ</span></li></ul>', 'メール通知', ['オン'], ['オフ']],
  ['名前の下に説明があり、入力欄は右の列', '<div class=r><div class=l><div class=t>会社名</div><div class=d>正式名称</div></div><div class=c><input value=青空></div></div><div class=r><div class=l><div class=t>部署</div><div class=d>任意です</div></div><div class=c><input value=営業></div></div>', '会社名', ['青空'], ['営業']],
  // 名前の class が、欄ごとに少しずつ違う
  ['名前ごとに別の class もある', '<div class=g><div class="k k-status">状態</div><div class=v>完了</div><div class="k k-owner">担当</div><div class=v>山田</div></div>', '状態', ['完了'], ['山田']],
  ['必須の欄の名前にだけ class がある', '<div class=g><div class="k required">氏名</div><div class=v>佐藤</div><div class=k>備考</div><div class=v>至急</div></div>', '氏名', ['佐藤'], ['至急']],
  ['印の付いた似た名前が、同じ一覧にある', '<dl><dt>電話</dt><dd>03-1111</dd><dt>電話（任意）</dt><dd>090-2222</dd></dl>', '電話', ['03-1111'], ['090-2222']],
  // 値が名前の前にある並び
  ['数が名前の前にある並びの、あとに更新のリンク', '<div><b>12</b><span>注文</span><b>35</b><span>会員</span><a href=#>更新</a></div>', '会員', ['35'], ['12']],
  // 値がボタンに書いてあり、ほかの箱が1つだけ続く
  ['並び順のボタンと、すぐあとの一覧', '<div class=page><div class=toolbar><span>並び順</span><button>新しい順</button></div><div class=items><div class=item>品物A</div><div class=item>品物B</div></div></div>', '並び順', ['新しい順'], ['品物A']],
  ['カードの上の段の、状態のボタン', `<div class=board>${[['未処理', '山田の件'], ['完了', '佐藤の件']].map(([s, t]) => `<div class=c><div class=top><span>状態</span><button>${s}</button></div><div class=body>${t}</div></div>`).join('')}</div>`, '状態', ['未処理', '完了'], ['山田の件']],
  ['スイッチと、すぐあとの保存', '<form><div class=f><span>通知</span><button role=switch aria-checked=true>オン</button></div><button>保存する</button></form>', '通知', ['オン'], ['保存する']],
  // 名前の見出しと、値の見出しの間に、ほかのものがある
  ['見出しの間に副題のある集計のカード', `<div class=cards>${[['売上', '980円'], ['会員数', '345人']].map(([n, v]) => `<div class=c><h5>${n}</h5><p>今月</p><h3>${v}</h3></div>`).join('')}</div>`, '売上', ['980円'], ['345人']],
  ['見出しの横に「⋮」のある集計のカード', `<div class=cards>${[['売上', '980円'], ['会員数', '345人']].map(([n, v]) => `<section><div class=hd><h5>${n}</h5><button>⋮</button></div><div class=bd><h3>${v}</h3><p>前月比</p></div></section>`).join('')}</div>`, '売上', ['980円'], ['345人']],
  ['見出しを包んだ名前と、平らに並ぶ値の見出し', '<div class=l><div class=hd><h5>売上</h5><i class=ic></i></div><h2>980円</h2><div class=hd><h5>注文数</h5><i class=ic></i></div><h2>12件</h2><div class=hd><h5>会員数</h5><i class=ic></i></div><h2>345人</h2></div>', '売上', ['980円'], ['12件', '345人']],
  // 1つだけの包みの中の、名前と空の値
  ['2段の行の最後が空で、すぐあとに表', `<div class=list>${[['会社名', '青空'], ['備考', '']].map(([n, v]) => `<div class=item><div class=inner><span>${n}</span><span>${v}</span></div></div>`).join('')}<table><tr><td>受付済み</td></tr></table></div>`, '備考', [], ['受付済み', '青空']],
  // 記号だけのボタン（鉛筆）は、値の数に入れない
  ['空なら値の要素がなく、行に鉛筆のボタン', '<div class=l><div class=r><label>電話番号</label><button aria-label=編集>✎</button></div><div class=r><label>住所</label><div class=v>港区</div><button aria-label=編集>✎</button></div></div>', '電話番号', [], ['港区']],
  ['欄ごとに別の class の行', '<div class=l><div class=company><span class=k>会社名</span><span class=v>青空</span></div><div class=tel><span class=k>電話番号</span><span class=v></span></div></div>', '電話番号', [], ['青空']],
  ['見出しとボタンだけの箱と、中身の箱', '<div class=l><div class=s><div class=hd><h3>会社名</h3><button>編集</button></div><div class=bd>青空商事</div></div><div class=s><div class=hd><h3>住所</h3><button>編集</button></div><div class=bd>港区</div></div></div>', '会社名', ['青空商事'], ['港区']],
  ['見出しのカードの中身が空で、すぐあとに保存', '<div class=l><div class=card><h5>会社名</h5><p></p></div><button>保存する</button></div>', '会社名', [], ['保存する']],
  ['まだ選んでいない欄のボタンと、すぐあとの保存', '<form><div class=f><span>会社名</span><button>選択</button></div><button>保存する</button></form>', '会社名', ['選択'], ['保存する']],
  // 値のすぐ横に、空白なしで書かれたボタン（JSX は、改行の空白を出さない）
  ['値とボタンの間に空白がないセル', '<table><tr><th>会社名</th><td>青空商事<button>編集</button></td></tr><tr><th>住所</th><td>港区<button>編集</button></td></tr></table>', '会社名', ['青空商事'], ['港区']],
  ['前に説明があり、最後の名前には値がない', '<div><p>ご確認ください</p><label>担当</label><p>山田</p><label>備考</label></div>', '担当', ['山田'], []],
];

/** 作りを包む画面。題の見出しがあるか、あとに別のものが続くかで、並びの読み方が変わることがある（1つの包み方でだけ試していて、見落とした） */
const FRAMES: Record<string, (html: string) => string> = {
  題のある画面: (h) => `<main><h1>画面</h1>${h}</main>`,
  題のない画面: (h) => `<div class=page>${h}</div>`,
  あとにボタン: (h) => `<div class=page>${h}<button>保存する</button></div>`,
  あとにボタンの列: (h) => `<div class=page>${h}<div class=actions><button>戻る</button><button>保存する</button></div></div>`,
  あとに一覧: (h) => `<div class=page>${h}<ul><li>関連資料</li><li>議事録</li></ul></div>`,
  あとに上の段の見出しの区画: (h) => `<div class=page>${h}<h1>関連資料</h1><p>議事録</p></div>`,
};

test('欄の値は、名前のあとから、次の名前の前まで（いろいろな作りの画面）', async () => {
  const wrong: string[] = [];
  let frame = '';
  const check = async (form: string, what: string, got: boolean, want: boolean) => {
    if (got !== want) wrong.push(`${frame}・` + `${form}: ${what} → ${got ? '通る' : '通らない'}（読んだ文字: ${JSON.stringify((await readText(page, what.slice(1, what.indexOf('」'))))?.text)}）`);
  };
  for (const [name, wrap] of Object.entries(FRAMES)) for (const [form, html, field, values, not, near = []] of LAYOUTS) {
    frame = name;
    await page.setContent(`<!doctype html><html lang="ja"><title>t</title>${wrap(html)}</html>`);
    if (!(await readText(page, field))?.found) wrong.push(`${frame}・${form}: 「${field}」の欄が見つからない`);
    for (const v of values) {
      await check(form, `「${field}」の欄に「${v}」`, await has(field, v), true);
      await check(form, `「${field}」が「${v}」`, await is(field, v), true);
    }
    for (const v of not) {
      await check(form, `「${field}」の欄に「${v}」`, await has(field, v), false);
      await check(form, `「${field}」が「${v}」`, await is(field, v), false);
    }
    for (const v of near) {
      await check(form, `「${field}」の欄に「${v}」`, await has(field, v), true);
      if (form !== '文の途中の強調は、次の名前ではない') await check(form, `「${field}」が「${v}」`, await is(field, v), false);
    }
  }
  assert.deepEqual(wrong, []);
});

const NAMES = ['会社名', '担当', '備考'];
const VALUES = ['青空', '山田', '至急'];
type Part = (text: string, i: number) => string;
const names: Record<string, Part> = {
  span: (n) => `<span class=k>${n}</span>`,
  b: (n) => `<b>${n}</b>`,
  'b と「：」': (n) => `<b>${n}：</b>`,
  div: (n) => `<div class=k>${n}</div>`,
  label: (n) => `<label>${n}</label>`,
  包んだspan: (n) => `<div class=k><span>${n}</span></div>`,
  アイコン付き: (n) => `<div class=k><i class=ic></i><span>${n}</span></div>`,
  必須の印: (n) => `<div class=k><span>${n}</span><span class=req>必須</span></div>`,
  'label の中の印': (n) => `<label>${n} <span class=req>必須</span></label>`,
  '印が1つおき': (n, i) => `<div class=k><span>${n}</span>${i % 2 ? '' : '<span class=req>必須</span>'}</div>`,
  '欄ごとの class もある': (n, i) => `<span class="k k-${'abc'[i]}">${n}</span>`,
  '必須の欄にだけ class': (n, i) => `<span class="k${i ? '' : ' required'}">${n}</span>`,
  説明のボタン付き: (n, i) => `<div class=k><span>${n}</span>${i === 1 ? '<button aria-label=説明>?</button>' : ''}</div>`,
  文字のボタン付き: (n) => `<div class=k><span>${n}</span><button>詳しく</button></div>`,
  '印の所が1つおきに空': (n, i) => `<div class=k><span>${n}</span><span class=req>${i % 2 ? '' : '必須'}</span></div>`,
};
const values: Record<string, Part> = {
  span: (v) => `<span class=v>${v}</span>`,
  div: (v) => `<div class=v>${v}</div>`,
  包んだspan: (v) => `<div class=v><span>${v}</span></div>`,
  input: (v) => `<input class=v value="${v}">`,
  包んだinput: (v) => `<div class=v><input value="${v}"></div>`,
  select: (v) => `<select><option>${v}</option><option>ほか</option></select>`,
  空なら要素がない: (v) => (v ? `<div class=v>${v}</div>` : ''),
  '空なら別の class': (v) => (v ? `<span class=v>${v}</span>` : '<span class="v none"></span>'),
  'input と補足': (v) => `<div class=v><input value="${v}"><small>20文字まで</small></div>`,
  編集のボタン付き: (v) => `<div class=v>${v}</div><button>編集</button>`,
  ボタンに書いた値: (v) => `<div class=v>${v ? `<button>${v}</button>` : ''}</div>`,
  空ならボタン: (v) => (v ? `<div class=v>${v}</div>` : '<button>登録</button>'),
  空なら中にボタン: (v) => `<div class=v>${v || '<button>登録</button>'}</div>`,
  ボタンだけ: (v) => `<button class=v>${v || '選ぶ'}</button>`,
  文字のまま: (v) => ` ${v}\n`,
  '数と単位': (v) => `<div class=v>${v ? `<span>${v}</span><span>個</span>` : ''}</div>`,
  コピーのボタン付き: (v) => `<div class=v><span>${v}</span><button><svg width=9 height=9></svg></button></div>`,
  編集のリンク付き: (v) => `<div class=v>${v}</div><a href=#>編集</a>`,
};
const pair = (open: string, close: string) => (k: string, v: string) => `${open}${k}${v}${close}`;
const wraps: Record<string, [outer: string, row: (k: string, v: string, i: number) => string]> = {
  'div.r': ['section', pair('<div class=r>', '</div>')],
  'class のない div': ['section', pair('<div>', '</div>')],
  li: ['ul', pair('<li>', '</li>')],
  平ら: ['section', pair('', '')],
  'tr と td': ['table', (k, v) => `<tr><td>${k}</td><td>${v}</td></tr>`],
  'tr と th': ['table', (k, v) => `<tr><th>${k}</th><td>${v}</td></tr>`],
  '2段の div': ['section', pair('<div class=o><div class=i>', '</div></div>')],
  'Bootstrap の行': ['section', (k, v) => `<div class="row mb-3"><div class="col-2">${k}</div><div class="col-10">${v}</div></div>`],
  しま模様の行: ['section', (k, v, i) => `<div class="r ${i % 2 ? 'even' : 'odd'}">${k}${v}</div>`],
  しま模様のli: ['ul', (k, v, i) => `<li class="${i % 2 ? 'even' : 'odd'}">${k}${v}</li>`],
  '番号の class の行': ['section', (k, v, i) => `<div class="row-${i}">${k}${v}</div>`],
  一部の行にだけclass: ['section', (k, v, i) => `<div class="form-group${i % 2 ? '' : ' required'}">${k}${v}</div>`],
  最後の行にだけclassがない: ['section', (k, v, i) => `<div class="row${i === 2 ? '' : ' border-b'}">${k}${v}</div>`],
  選んだ行にだけclass: ['section', (k, v, i) => `<div class="r${i === 1 ? ' active' : ''}">${k}${v}</div>`],
  行の間に注意書き: ['section', (k, v, i) => `<div class=r>${k}${v}</div>${i === 1 ? '<p class=note>変更は電話で</p>' : ''}`],
  区切り線のある行: ['section', (k, v) => `<div class=r>${k}${v}</div><hr>`],
  同じ作りのセル: ['section', (k, v) => `<div class=r><div class=col>${k}</div><div class=col>${v}</div></div>`],
  題の行のある表: ['table', (k, v, i) => `${i ? '' : '<tr><th colspan=2>基本情報</th></tr>'}<tr><td>${k}</td><td>${v}</td></tr>`],
  題と説明のあるカード: ['section', (k, v, i) => `<div class=card><h3>題${i}</h3><p>説明${'甲乙丙'[i]}</p><div class=f>${k}${v}</div></div>`],
  '4列の表': ['table', (k, v, i) => `${i === 2 ? '' : i ? '' : '<tr>'}<th>${k}</th><td>${v}</td>${i === 1 ? '</tr><tr>' : i === 2 ? '</tr>' : ''}`],
};

const TAILS = [['ボタン', '<button>保存する</button>'], ['ボタンの列', '<div class=actions><button>戻る</button><button>保存する</button></div>'], ['一覧', '<ul><li>関連資料</li></ul>'], ['表', '<table><tr><td>資料</td><td>受付済み</td></tr></table>'], ['注意書き', '<p class=foot>変更は窓口まで</p>']];

test('名前・値・包み・欄の位置・空の欄を組み合わせたどの画面でも、ほかの欄の値を読まず、その欄の値を見落とさない', async () => {
  const cases: { html: string; empty: number; wrap: string; note: string }[] = [];
  for (const [nk, n] of Object.entries(names)) for (const [vk, v] of Object.entries(values)) for (const [wrap, [outer, w]] of Object.entries(wraps)) {
    if (outer === 'table' && vk.startsWith('編集')) continue;
    for (const empty of [-1, 0, 1, 2]) {
      const rows = NAMES.map((name, i) => w(n(name, i), v(i === empty ? '' : VALUES[i], i), i)).join('');
      const note = `名前 ${nk}・値 ${vk}・空 ${NAMES[empty] ?? 'なし'}`;
      cases.push({ html: `<h1>画面</h1><${outer}>${rows}</${outer}>`, empty, wrap, note });
      // 行のすぐあとに、別のものが続く画面（どれが続くかは、順に変える）
      const [what, tail] = TAILS[cases.length % TAILS.length];
      if (outer === 'section') cases.push({ html: `<form>${rows}${tail}</form>`, empty, wrap: `${wrap}、あとに${what}`, note });
    }
  }
  await show('');
  // 1つずつ聞くと時間がかかるので、書き出したテストに添えるのと同じ関数を画面に渡して、画面の中でまとめて確かめる
  const wrong = await page.evaluate(`((cases, NAMES, VALUES) => {
    const read = ${SCOPED_TEXT_SOURCE};
    const wrong = {};
    for (const c of cases) {
      document.querySelector('main').innerHTML = c.html;
      NAMES.forEach((scope, i) => {
        const r = read({ scope, clip: 100 });
        const is = (value) => read({ scope, value, whole: true, clip: 100 }).hits.some((h) => h.bounded);
        const others = VALUES.filter((_, k) => k !== i);
        const why = !r.found ? '欄がない' : i !== c.empty && !r.text.includes(VALUES[i]) ? '値を見落とす' : others.some((x) => r.text.includes(x)) ? 'ほかの欄も入る' : /題|説明/.test(r.text) ? 'カードのほかの文字も入る'
          : is(VALUES[i]) !== (i !== c.empty) ? '「なっている」が値と合わない' : others.some(is) ? '「なっている」がほかの欄の値で通る' : '';
        if (why) (wrong[why + '｜' + c.wrap] ??= []).push(c.note + '・欄 ' + scope);
      });
    }
    return wrong;
  })(${JSON.stringify(cases)}, ${JSON.stringify(NAMES)}, ${JSON.stringify(VALUES)})`) as Record<string, string[]>;
  assert.ok(cases.length > 4500, String(cases.length));
  assert.deepEqual(Object.entries(wrong).map(([k, all]) => `${k}: ${all.length}件（${all.slice(0, 4).join(' ／ ')}）`), []);
});

test('名前より上の段の見出しが、値か次の区画の題かを決められないときは、値とみなさない', async () => {
  // 名前との間に何もなく、前の項目が段落などで値を書いていなければ、値
  for (const pre of ['', '<h5>区分</h5><h3>一般</h3>']) for (const post of ['', '<small>前月比 +5%</small>', '<span class=dot></span>']) for (const value of ['有効', '山田 太郎', '2026年12月20日', '980円', '月々1,980円', '320ページ', '3位', '4.5/5']) {
    await show(`<div class=card>${pre}<h5>実績</h5><h3>${value}</h3>${post}</div>`);
    assert.equal(await is('実績', value), true, `${pre}／${post}／${value}`);
    if (pre) assert.equal(await is('実績', '一般'), false, `${pre}／${post}／${value}`);
  }
  // 前の項目が段落で値を書いているか、間に絵があれば、数と単位だけのものを値とする
  for (const [pre, mid] of [['<h5>区分</h5><p>一般</p>', ''], ['', '<span class=icon></span>'], ['<h5>区分</h5><p>一般</p>', '<div class=icon></div>']]) for (const [value, want] of [['980円', true], ['1,024名', true], ['有効', false], ['山田 太郎', false]] as const) {
    await show(`<div class=card>${pre}<h5>実績</h5>${mid}<h3>${value}</h3></div>`);
    assert.equal(await is('実績', value), want, `${pre}／${mid}／${value}`);
  }
  // 星の数や写真で書いた項目のあとの、値段の題
  for (const pre of ['', '<h5>色</h5><p>青</p>']) for (const mid of ['<div class=stars><i></i><i></i></div>', '<span class=rating><svg width=14 height=14></svg></span>', '<div class=thumb><img alt=""></div>', '<hr>']) for (const price of ['税込1,980円', '1,980円〜', '月々980円', '時給1,200円〜', '3部屋', '12品', '4.5/5']) {
    await show(`<div class=card>${pre}<h5>評価</h5>${mid}<h3>${price}</h3><button>カートに入れる</button></div>`);
    assert.equal(await has('評価', price), false, `${pre}／${mid}／${price}`);
  }
  // 空の項目のあとの、次の区画の題。題だけで終わる区画（中身はあとから出る）もある
  const titles = ['履歴', '配送状況', '2026年12月', '3年生', '2年A組', '2組', '1枚目', '10周年', '24時間営業', '2日目', '3号館', '2階', '12/26', '3月'];
  for (const pre of ['', '<h4>場所</h4><p>北口</p>']) for (const place of ['<p></p>', '<ul></ul>', '<p>&nbsp;</p>', '<p><br></p>', '<div></div>', '<span></span>', ...(pre ? [''] : [])]) for (const title of titles) for (const post of ['', '<span>発送済み</span>', '<p>東口</p>', '<i class=icon></i><span>東口</span>']) {
    await show(`<div>${pre}<h4>注記</h4>${place}<h3>${title}</h3>${post}</div>`);
    assert.equal(await has('注記', title), false, `${pre}／${place}／${title}／${post}`);
  }
  // 数え方のあとに中身が続けば、題のことがある
  for (const title of ['10品', '3部屋', '3ページ', '2セット', '3位', '4コマ', '3h']) for (const post of ['<p>前菜</p>', '<ul><li>前菜</li></ul>', '<span>前菜</span>', '<div><input></div>', '<canvas></canvas>', '<img alt="">', '<table></table>']) for (const place of ['', '<div></div>']) {
    await show(`<div><h4>場所</h4><p>北口</p><h4>注記</h4>${place}<h3>${title}</h3>${post}</div>`);
    assert.equal(await has('注記', title), false, `${title}／${post}／${place}`);
  }
  // 絵だけの段落は、絵で書いた値（星の数、写真）のことがある。あとの値段は、その値ではない
  for (const place of ['<p><i class="bi bi-star-fill"></i><i class="bi bi-star"></i></p>', '<p><i class="bi bi-cash"></i></p>', '<p><svg width=20 height=20></svg></p>', '<p><img alt=""></p>']) for (const pre of ['', '<h5>色</h5><p>青</p>']) for (const post of ['', '<p>送料無料</p>', '<button>カートに入れる</button>']) for (const price of ['1,980円', '3件', '320ページ']) {
    await show(`<div class=card>${pre}<h5>評価</h5>${place}<h3>${price}</h3>${post}</div>`);
    assert.equal(await has('評価', price), false, `${place}／${pre}／${post}／${price}`);
  }
  // 名前のあとに値があれば、最後の見出しは、その項目の値ではない
  for (const last of ['在庫あり', '3位']) {
    await show(`<div class=card><h5>色</h5><p>青</p><h5>サイズ</h5><p>M</p><h3>${last}</h3></div>`);
    assert.deepEqual([await is('サイズ', 'M'), await is('サイズ', last)], [true, false], last);
  }
  // 見出しが箱に入っていて、次の区画は、題と中身が同じ箱の中
  await show('<div><div><h4>場所</h4></div><p>北口</p><div><h4>注記</h4></div><span></span><div><h3>3位</h3><input></div></div>');
  assert.equal(await has('注記', '3位'), false);
});

test('同じ作りのカードが何千枚あっても、欄を読むのが遅くならない', async () => {
  await show(`<div>${Array.from({ length: 3000 }, (_, i) => card(`品物${i}`, '2', String(i))).join('')}</div>`);
  const start = Date.now();
  assert.equal(await is('数量', '2999'), true);
  // 直す前は、カードの数の2乗で延び、1,000枚で0.8秒かかっていた
  const ms = Date.now() - start;
  assert.ok(ms < 3000, `${ms}ミリ秒`);
  // 名前ごとに外の一覧を読み直していたときは、800行で2.5秒かかり、行の数の2乗で延びた
  await show(`<ul>${'<li><span>備考</span><span></span></li>'.repeat(3000)}</ul>`);
  const again = Date.now();
  assert.equal(await is('備考', '至急'), false);
  assert.ok(Date.now() - again < 3000, `${Date.now() - again}ミリ秒`);
  // 同じ名前の見出しが、1つの箱の中に並ぶ。見出しごとに、ほかの見出しを全部見ていたときは、2,000枚で7秒かかった
  await show(`<form>${Array.from({ length: 2000 }, (_, i) => `<div class=card><div class=hd><h4>数量</h4></div><p>${i}個</p></div>`).join('')}</form>`);
  const third = Date.now();
  assert.equal(await is('数量', '1999個'), true);
  assert.ok(Date.now() - third < 2000, `${Date.now() - third}ミリ秒`);
});
