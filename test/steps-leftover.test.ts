// 手順の文から対象（欄や要素の名前）を切り出したとき、対象の中に、別の手順や確かめが残っていれば止めること。
// 前は、残りを読まずに進んでいた（「最低「100」最高「900」を入力」で、最低に900を入れて通る。「「満室」と表示され、「予約」が押せない」で、満室かどうかを見ずに通る）。
// 書き方の例を1つずつ断るのではなく、対象の「」のあとに続いてよい言葉のほうを決めておく
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStep, parseStepObject } from '../src/steps.ts';

const read = (t: string): Record<string, unknown> => {
  try {
    const { text: _, ...rest } = parseStep(t) as Record<string, unknown>;
    return rest;
  } catch (e) {
    return { error: (e as Error).message };
  }
};
const stops = (t: string) => assert.match(String(read(t).error), /1手順に1つ|書けるのは/, `${t} → ${JSON.stringify(read(t))}`);

test('2つの欄を1文に書いたら、止まる', () => {
  for (const t of ['最低「100」最高「900」を入力', '姓に「佐藤」と名に「花子」を入力する', '姓に「佐藤」、名に「花子」と入力', '開始を「9時」終了を「17時」にする', '幅は「80」、高さは「60」と入力', '郵便番号「100-0001」と住所「千代田区」を入力', '氏名は「山田」、年齢は「20」にする',
    '都道府県で「東京都」、市区町村で「港区」を選ぶ', '「色」を「赤」、「サイズ」を「L」にする', '「氏名」と住所に「東京」と入力']) stops(t);
});

test('2つの切り替えや✓を1文に書いたら、止まる', () => {
  for (const t of ['「メール通知」をオンに、「SMS通知」をオフにする', 'メール通知をオン、SMS通知をオフにする', '「全員に公開」をオンにして、「検索を許可」をオフにする', '「規約」にチェックを入れ、「メルマガ」のチェックを外す', '「A」は外して「B」にチェックを入れる']) stops(t);
});

test('2つの確かめを1文に書いたら、止まる', () => {
  for (const t of ['「満室」と表示され、「予約する」が押せない', '「満室」が出ていて「予約する」が押せない', '満室と表示されて、「予約する」ボタンは押せない', '「キャンセル待ち」が表示されず、「予約する」が押せない', '「規約に同意」にチェックが入っていて、「進む」が押せる', '「氏名」が空で、「送信」が押せる', '「A」が押せて「B」が押せない',
    '「規約」にチェックが入り、「メルマガ」にチェックが入っていない', '「在庫なし」なので「購入」が押せない', '「在庫なし」のとき「購入」が押せない', '在庫がなく、「購入」が押せない']) stops(t);
});

test('記号や読点でつないだ手順は、止まる（片方だけをして通っていた）', () => {
  for (const t of ['「更新する」をクリック ／ 「変更できます」と表示されている', '「規約」にチェックを入れる ／ 「更新する」をクリック', '「戻る」をクリック、「更新する」をクリック', '「戻る」をクリック、設定を押す', '「戻る」を押して、設定を開く', '「更新する」をクリック → 電話に「090」と入力', '「更新」を押す⇒「完了」と表示されている', 'メニューを開く、設定を押す', '戻る、更新するをクリック / 保存を押す', '「保存」のあと「閉じる」をクリック', 'Click "A" / Click "B"', 'Click "A" -> "B"', 'Click "A", then click "B"']) stops(t);
});

test('英語の手順は、押す・開くなどの動きで始まる文と、要素の名前だけの文のほかは、押さない', () => {
  assert.deepEqual(read('Set "City" to "Osaka"'), { kind: 'fill', target: '"City"', value: 'Osaka' });
  assert.deepEqual(read('Change "City" to "Osaka"'), { kind: 'fill', target: '"City"', value: 'Osaka' });
  for (const t of ['Check "Remember me" is not checked', 'Leave "Remember me" unchecked', 'Avoid "Remove member"', 'Keep "Remember me" off', 'Do nothing with "Delete"', 'I should not see "Remove member"', 'We expect no "Remove member" button', '"Remove member" must be gone', 'Skip "Delete"', 'Set "City"', '"Delete" stays disabled', '"Delete" looks grey', 'The "Delete" button stays grey', 'Prevent "Delete" from being clicked']) {
    const got = read(t);
    assert.ok(got.error || String(got.kind).startsWith('expect'), `${t} → ${JSON.stringify(got)}`);
  }
  for (const t of ['Ensure "Submit" is disabled', 'Make sure "Submit" cannot be pressed', 'There should be no "Remove member" button']) assert.ok(read(t).error || String(read(t).kind).startsWith('expect'), `${t} → ${JSON.stringify(read(t))}`);
  assert.deepEqual(read('Make sure "Saved" is visible'), { kind: 'expectText', value: 'Saved', negate: false });
  for (const t of ['Click "Submit"', 'Press the "Save" button', 'Open the menu', 'Submit the form', 'Log in', 'Add to cart', 'Add "Backpack" to the cart', 'Delete the first item', 'Login button', '"Submit" button', 'Go to the next page', 'View cart', 'Proceed to checkout', 'Click "Edit" in the "Admin" row', '"Edit" in the "Admin" row', '"Contact us"', 'the "Contact us" link', 'Clear cart']) assert.equal(read(t).kind, 'click', `${t} → ${JSON.stringify(read(t))}`);
  assert.deepEqual(read('Clear the "Name" field'), { kind: 'fill', target: 'the "Name" field', value: '' });
  // maybeLook: 見て確かめる文にも読めるので、チェックの状態を持たない要素なら押さない印（check-is-not-press.test.ts）
  assert.deepEqual(read('Check "Remember me"'), { kind: 'check', target: '"Remember me"', checked: true, maybeLook: true });
  assert.deepEqual(read('Uncheck the "Remember me" checkbox'), { kind: 'check', target: 'the "Remember me" checkbox', checked: false });
});

test('1つの対象を、場所や種類の言葉で説明した文は、読める', () => {
  const kinds: [string, string][] = [
    ['「みかん」の「数量」に「3」と入力', 'fill'], ['「みかん」の行の「数量」に「3」と入力', 'fill'], ['「お届け先」で「氏名」に「山田」と入力', 'fill'], ['「氏名」の欄に「山田」と入力', 'fill'], ['「氏名」欄に「山田」と入力', 'fill'], ['氏名（全角）に「山田」と入力', 'fill'], ['「氏名」（全角）に「山田」と入力', 'fill'], ['お届け先の氏名に「山田」と入力', 'fill'],
    ['「氏名」に、「山田」と入力', 'fill'], ['商品「りんご」の数量に「3」と入力', 'fill'], ['「規約」に、チェックを入れる', 'check'], ['「お届け先」で、「氏名」に「山田」と入力', 'fill'], ['「田中」さんの行の「数量」に「3」と入力', 'fill'], ['「りんご」カードの「数量」に「3」と入力', 'fill'], ['「開始日」の右の欄に「9時」と入力', 'fill'], ['お知らせメール、SMSを受け取るにチェックを入れる', 'check'],
    ['注文内容を確認しましたにチェックを入れる', 'check'], ['メールマガジンを受け取るのチェックを外す', 'check'], ['「りんご」の行にチェックを入れる', 'check'], ['「りんご」の行のチェックボックスにチェックを入れる', 'check'], ['「通知」をオンにする', 'check'],
    ['「りんご」という商品の「個数」で「2」を選ぶ', 'select'], ['「予約」ボタンが押せない', 'expectState'], ['「りんご」の行の「予約」ボタンが押せない', 'expectState'], ['「規約に同意する」のチェックボックスにチェックが入っている', 'expectState'], ['「山田」がいる行の「編集」が押せる', 'expectState'],
    ['金額が10,000円を超える請求書を開く', 'click'], ['「都道府県」に「東京都」が選択されている', 'expectText'], ['「都道府県」で「東京都」が選ばれている', 'expectText'],
    ['「りんご」をカートに入れる', 'click'], ['「お気に入り」に「りんご」を追加する', 'click'], ['ログインせずに購入手続きへ進む', 'click'], ['返品・交換について／よくある質問を開く', 'click'], ['送料/手数料を見る', 'click'], ['「A → B」をクリック', 'click'], ['「戻る、進む」をクリック', 'click'],
  ];
  for (const [t, kind] of kinds) assert.equal(read(t).kind, kind, `${t} → ${JSON.stringify(read(t))}`);
  assert.deepEqual(read('「都道府県」に「東京都」が選択されている'), { kind: 'expectText', value: '東京都', negate: false, scope: '都道府県', whole: true });
  assert.deepEqual(read('「都道府県」で「東京都」が選ばれていない'), { kind: 'expectText', value: '東京都', negate: true, scope: '都道府県', whole: true });
});

test('場所や欄を言ってから読点で区切った文は、1つの操作として読める（読点だけで止まっていた）', () => {
  const kinds: [string, string][] = [
    ['「いちご」の行で、個数を「4」に変更する', 'fill'], ['「請求先」の枠で、電話番号に「0300000000」と入力する', 'fill'], ['「予約一覧」画面で、いちばん下の予約を開く', 'click'], ['「予約一覧」で、最新の予約をクリックする', 'click'], ['「佐々木」さんの行の、左端のボタンをクリック', 'click'],
    ['「連絡先」のところで、内線に「12」を入力', 'fill'], ['「基本情報」タブ内で、ふりがなを「はな」に変更する', 'fill'], ['「基本情報」の、「変更」をクリック', 'click'], ['「絞り込み」のパネルで、担当課に「総務課」を選択する', 'select'], ['「佐々木」の行で、公開のチェックを外す', 'check'],
    ['「会員番号」の欄に、「55」と入力する', 'fill'], ['「新着」の中から、「夏の休業」をクリックする', 'click'], ['「送信」ボタンを、クリックする', 'click'], ['画面左下にある、「送信」ボタンをクリックする', 'click'], ['「都道府県」のリストから、「奈良県」を選ぶ', 'select'], ['ログインしている状態で、「申込へ」をクリックする', 'click'], ['商品をかごに入れた状態で、「申込へ」をクリックする', 'click'], ['かごに商品がある画面で、「申込へ」をクリックする', 'click'], ['最後にもう一度、「送信」をクリックする', 'click'], ['とりあえず、「送信」をクリック', 'click'], ['前の手順と同様、「送信」をクリック', 'click'],
  ];
  for (const [t, kind] of kinds) assert.equal(read(t).kind, kind, `${t} → ${JSON.stringify(read(t))}`);
  // 読点のあとが、別の操作や、しないことなら、止まる
  for (const t of ['「はがき」で、受け取らないにする', '「案A」を選んで、「確定」をクリック', '「案A」に進んで、「確定」をクリック', '「会員」の欄に、「55」と入れて、「確定」をクリック', '「予約」を選び、確定をクリック', '「予約」の行で開いて、確定をクリック', '予約を選んで、「確定」をクリック', '予約を押す、「確定」をクリック', '「満席」と出ていて、確定をクリック', '「氏名」に「林」と入れた状態で、「年齢」に「20」と入力し、「確定」をクリック']) assert.ok(read(t).error, `${t} → ${JSON.stringify(read(t))}`);
});

test('行を、項目の名前と値（「担当」が「林」の行）で指した文は、クリックのほかでも読める', () => {
  const kinds: [string, string][] = [
    ['「担当」が「林」の行にチェックを入れる', 'check'], ['「担当」が「林」の行のチェックを外す', 'check'], ['「品名」が「いちご」の行の個数を「4」に変更する', 'fill'], ['「品名」が「いちご」の行の「個数」に「4」と入力する', 'fill'], ['「品名」が「いちご」の商品の「個数」を「4」にする', 'fill'], ['「いちご」が入った行の「個数」に「4」と入力する', 'fill'],
    ['「品名」が「いちご」の行の「箱」で「大」を選ぶ', 'select'], ['「残り」が「0」の商品の「予約」が押せない', 'expectState'], ['「空きなし」の部屋は「予約」が押せない', 'expectState'], ['「担当」が「林」の行にチェックが入っている', 'expectState'], ['「担当」が「林」の行の「変更」をクリック', 'click'], ['「担当」が「林」の行の「選択」にチェックする', 'check'],
  ];
  for (const [t, kind] of kinds) assert.equal(read(t).kind, kind, `${t} → ${JSON.stringify(read(t))}`);
  for (const t of ['「担当」が「林」で「予約」が押せない', '「担当」が「林」、「予約」が押せない']) stops(t);
  // 画面の様子は、確かめのまま
  for (const t of ['「担当」が「林」の行がある', '「担当」が「林」の行が3件ある', '「担当」が「林」になっている']) assert.match(String(read(t).kind), /^expect/, t);
});

test('部品の名前を助詞なしで並べた文と、「より」で書いた文は、1つの対象として読める', () => {
  const kinds: [string, string][] = [
    ['「操作」より「複製」を選択する', 'click'], ['「操作」より「複製」をクリック', 'click'], ['「予約」画面「確定」ボタン押下', 'click'], ['「表示」メニュー「全画面」をクリック', 'click'], ['「中級」コース「申込」ボタンをクリック', 'click'], ['「東京」列「利益」行のセルをクリック', 'click'],
    ['画面上部「検索」フォームに「いちご」と入力', 'fill'], ['2行目「個数」セルに「4」と入力', 'fill'], ['ラベル「住所」横の入力欄に「京都」と入力', 'fill'], ['参加者「林」さんにチェックを入れる', 'check'],
  ];
  for (const [t, kind] of kinds) assert.equal(read(t).kind, kind, `${t} → ${JSON.stringify(read(t))}`);
});

test('「…画面に遷移すること」は、確かめとして読む。「…に戻ること」は、どちらにも読めるので止まる', () => {
  for (const t of ['受付完了画面に遷移すること', '「受付完了」画面に遷移すること', 'マイページへ遷移すること', 'ログイン画面にリダイレクトすること', 'ログイン画面にリダイレクトされること']) assert.equal(read(t).kind, 'expect', `${t} → ${JSON.stringify(read(t))}`);
  assert.match(String(read('一覧に戻ること').error), /操作なのか、確かめなのか/);
});

test('押したあとの2つ目の動作を書いた文は、止まる（確認を取り消すつもりで、削除していた）', () => {
  for (const t of ['「破棄」を押して確認ダイアログでキャンセルを押す', '「破棄」をクリックして確認ダイアログでOKを押す', '「破棄」を押して確認をキャンセルする']) assert.match(String(read(t).error), /次の確認ダイアログでキャンセルを押す/, t);
  for (const t of ['「破棄」を押してキャンセルする', '「送信」をクリックして一覧に戻る', '検索欄に「いちご」と入れて検索する', '商品をカートに入れてレジに進む', '「住所」を「奈良市」に変更して保存する', '「いちご」を検索してクリックする', '「送信」を押すと一覧に戻る']) stops(t);
  // 押した結果や、押すことの言い直しと、ボタンの名前
  for (const t of ['「状態」を押して開く', '「送信」を押せばよい', '「次へ」を押して確認画面に進む', '「メニュー」を押して一覧を表示する', '「予約一覧へ」を押して一覧に戻る', '「キャンセル」を押してキャンセルする', 'カートに入れて購入するをクリック', '「一覧」を押して出たメニューの複製を選ぶ', '商品をかごに入れておく', '押して開いたメニューの「複製」をクリック', '商品を選んで購入するボタンをクリック']) assert.equal(read(t).kind, 'click', `${t} → ${JSON.stringify(read(t))}`);
  assert.match(String(read('「感想」には何も入力しない').error), /「しない」手順/);
});

test('英語の「Check …」は、画面の様子を言い切る形なら止まり、✓を入れる文は、✓を入れる', () => {
  const on = (target: string) => ({ kind: 'check', target, checked: true });
  assert.deepEqual(read('Check the option that has the label "Weekly"'), { ...on('the option that has the label "Weekly"'), maybeLook: true });
  assert.deepEqual(read('Check the box which is labeled "Weekly"'), on('the box which is labeled "Weekly"'));
  assert.equal(read('Check "Weekly" if it is not checked').kind, 'check');
  assert.deepEqual(read('Check "Weekly" so you will get mail'), { ...on('"Weekly"'), maybeLook: true });
  assert.ok(read('Check "Weekly" if "Paid" is checked').error);
  assert.deepEqual(read('Check the box in the row where the plan is "Pro"'), on('the box in the row where the plan is "Pro"'));
  assert.match(String(read('Check "Weekly" is not checked').error), /Verify that/);
  assert.equal(read('Verify you are over 18').kind, 'click');
  assert.equal(read('Verify "Weekly" is checked').kind?.toString().startsWith('expect'), true);
});

test('英語で、要素の名前をそのまま書いた「Click …」は、名前に打ち消しや be 動詞があっても押す', () => {
  for (const t of ['Click No', 'Click Not sure', 'Click No thanks', "Press Don't allow", 'Click Never remind me', 'Click Will call', 'Open the Must-haves collection', 'Click Have an account? Log in', 'Click Verify you are over 18', 'Set password', 'Change plan', 'Validate address',
    'Click "Edit" on the row that has "Suzuki"', 'Click "Edit" in the row where the name is "Suzuki"', 'In the "Shipping" section, click "Edit"']) assert.equal(read(t).kind, 'click', `${t} → ${JSON.stringify(read(t))}`);
  for (const t of ['Click Save, not Cancel', 'Click nothing', 'Click Save if it is visible', 'Click Save and never Cancel', 'Click no buttons', 'Set password to abc', 'Change plan to Pro', 'Click "Save" but not "Delete"', 'Click "Save" on the row that does not have "Suzuki"', 'Skip "Delete"', 'Leave "Weekly" unchecked']) {
    const got = read(t);
    assert.ok(got.error, `${t} → ${JSON.stringify(got)}`);
  }
  // 書き方の案内を、そのまま書いて通る形にする
  assert.match(String(read('Click no buttons').error), /Click "no buttons"/);
  assert.deepEqual(read('Set focus to "Email"'), { kind: 'click', target: '"Email"' });
  assert.deepEqual(read('Change the view to "Board"'), { kind: 'click', target: '"Board"' });
  assert.deepEqual(read('Set the quantity to "3"'), { kind: 'fill', target: 'the quantity', value: '3' });
  assert.deepEqual(read('Set "City" to "Osaka"'), { kind: 'fill', target: '"City"', value: 'Osaka' });
});

test('止まったときの文に、読めなかった言葉を出す', () => {
  assert.match(String(read('「氏名」と住所に「東京」と入力').error), /「と住所」/);
  assert.match(String(read('「予約」を選び、確定をクリック').error), /「を選び、確定」/);
});

test('英語の「Set the … to "…"」は、画面の見せ方のほかは、同じ名前の要素を押さずに止まり、欄の名前を引用符で囲む書き方を示す', () => {
  for (const t of ['Set the priority to "High"', 'Change the assignee to "Mori"', 'Set the due date to "Next Monday"', 'Change plan to "Pro"', 'Set the page title to "Minutes"']) assert.match(String(read(t).error), /Set "[^"]+" to "/, `${t} → ${JSON.stringify(read(t))}`);
  for (const [t, name] of [['Change the view to "Calendar"', 'Calendar'], ['Set the tab to "Members"', 'Members'], ['Change the layout to "Compact"', 'Compact']]) assert.deepEqual(read(t), { kind: 'click', target: `"${name}"` }, t);
  assert.deepEqual(read('Set the Region dropdown to "Kansai"'), { kind: 'fill', target: 'the Region dropdown', value: 'Kansai' });
});

test('行や場所を、打ち消しで説明した操作は、止まる（打ち消したほうの行を押していた）', () => {
  for (const t of ['「区分」が「済」ではない行の「取消」を押す', '「区分」が「済」でない行の「取消」をクリック', '「区分」が「済」じゃない予約の「詳細」を開く', '「区分」が「済」になっていない注文の「取消」を押す', '「済」と書かれていないカードの「開く」をクリック', '「急ぎ」を含まない件名の「読む」を押す', '「急ぎ」が付いていない項目にチェックを入れる', '「急ぎ」のない行の「数量」に「3」と入力',
    'Click "Open" in the row that is not "Closed"', 'Click "Open" on the card without "Sold out"', 'Click "Pick all" except "Drafts"', 'Click "Pick all" excluding "Drafts"', 'Click "Remove" for every row except "Mori"', 'Click "Open" in the row that doesn\'t contain "Closed"']) assert.ok(read(t).error, `${t} → ${JSON.stringify(read(t))}`);
  // 確かめと、名前の一部の打ち消しは、読める
  for (const t of ['「済」ではない行の「取消」が押せる', '「区分」が「済」になっていない']) assert.ok(!read(t).error || /1手順/.test(String(read(t).error)), t);
  for (const t of ['「公開しない」を選んだ行の「変更」をクリック', '「見つからない場合」のリンクをクリック', '急がない便の「予約」をクリック', '「ない」をクリック']) assert.equal(read(t).kind, 'click', `${t} → ${JSON.stringify(read(t))}`);
});

test('順番や場所の言葉を前に置いた「…すること」は、操作として読める', () => {
  for (const [t, kind] of [['最後に「送信」を押すこと', 'click'], ['最後に、「申し込む」をクリックすること', 'click'], ['その後、「送信」を押下すること', 'click'], ['表の中で「佐々木」をクリックすること', 'click'], ['文章の中に「重要」と入力すること', 'fill'], ['受付日時に「2027/02/03 09:30」と入力すること', 'fill'], ['締切日時で「正午」を選択すること', 'select'], ['「佐々木」を右クリックすること', 'click'], ['「佐々木」をダブルクリックすること', 'click']]) assert.equal(read(t).kind, kind, `${t} → ${JSON.stringify(read(t))}`);
  // いつするかを書いたもの
  for (const t of ['起動時に「更新」を押すこと', '再生中に「止める」を押すこと', '保存後に一覧を開くこと', '画面を閉じる際に「はい」を押すこと']) assert.ok(read(t).error, `${t} → ${JSON.stringify(read(t))}`);
});

test('場所や理由を言ってから読点で区切った、マニュアルの文は、1つの操作として読める', () => {
  for (const [t, kind] of [['右上に出る案内で、「次へ」を押す', 'click'], ['日付の順に並んだ表で、「佐々木商会」をクリック', 'click'], ['検索の結果が出るので、「佐々木商会」をクリックします', 'click'], ['内容を確認の上、「一括登録」を押す', 'click'], ['内容をご確認のうえ、「送信」をクリックしてください', 'click'], ['設定画面において、「部署」に「総務」と入力する', 'fill'], ['一覧に出てくる、「佐々木商会」をクリック', 'click'], ['画面の下に表示される、「次へ」をクリック', 'click']]) assert.equal(read(t).kind, kind, `${t} → ${JSON.stringify(read(t))}`);
  // 前の動作が残っていれば、止まる
  for (const t of ['内容を入力の上、「送信」を押す', '商品を選んで、「送信」を押す', '「在庫なし」が表示される、「送信」を押す', '画面を閉じないで、「送信」を押す']) assert.ok(read(t).error, `${t} → ${JSON.stringify(read(t))}`);
});

test('英語で、行や場所を前に置いた文は、うしろに置いた文と同じに読む', () => {
  for (const [t, target] of [['In the row for "Tanaka", click "Remove"', '"Remove" in the row for "Tanaka"'], ['For "Tanaka", click the "Remove" button', 'the "Remove" button for "Tanaka"'], ['Next to "Tanaka", click "Remove"', '"Remove" next to "Tanaka"'], ['In the "Options" dialog, click the "Privacy" tab', 'the "Privacy" tab in the "Options" dialog'], ['On the row with "Tanaka", click "Remove"', '"Remove" on the row with "Tanaka"'], ['In the "Options" menu, open the "Privacy" link', 'the "Privacy" link in the "Options" menu'],
    ['In the row "Tanaka", click "Remove"', '"Remove" in the row "Tanaka"'], ['In the row containing "Tanaka", click "Remove"', '"Remove" in the row containing "Tanaka"'], ['On the card for "Tanaka", click "Remove"', '"Remove" on the card for "Tanaka"']]) assert.deepEqual(read(t), { kind: 'click', target }, t);
  assert.equal(read('In the "Staff" table, click "Remove" in the "Tanaka" row').kind, 'click');
  for (const t of ['In the row for "Tanaka", click "Remove" and "OK"', 'For "Tanaka", do not click "Remove"', 'In the "Staff" table, enter "3"']) assert.ok(read(t).error, `${t} → ${JSON.stringify(read(t))}`);
});

test('止まったときの書き直しの例は、そのまま書いて操作として読めるときだけ示す', () => {
  assert.match(String(read('注文を確定すること').error), /「「…」をクリック」/);
  for (const t of ['「氏名」に「原」を設定すること', '「氏名」を「原」とすること']) assert.doesNotMatch(String(read(t).error), /付けずに「「氏名」/, t);
  assert.match(String(read('「在庫」も押すこと').error), /こと/);
});

test('行を、打ち消し・ほかの行・次の行で説明した操作は、言い方や手順の種類が違っても、止まる', () => {
  const rows = ['「済」と異なる行の', '「済」と違う予約の', '「済」を除く行の', '「済」を除いた行の', '「済」のほかの行の', '「済」の次の行の', '「済」の1つ下の行の', '「済」の前の行の', '「急ぎ」が無い行の', '「済」じゃないやつの', '「済」でない2番目の', '「済」ではないお知らせの'];
  for (const row of rows) assert.match(String(read(`${row}「取消」をクリック`).error), /どの行のものか/, `${row} → ${JSON.stringify(read(`${row}「取消」をクリック`))}`);
  for (const t of ['「済」じゃない「取消」を押す', '「済」と書かれていない「取消」を押す', 'Ctrlキーを押しながら「済」ではない行をクリック', 'Shiftキーを押しながら「済」以外の行をクリック', '「済」ではないカードを「完了」にドラッグ', '「済」以外のカードを「完了」にドラッグ', '「済」ではない行の「取消」を長押し']) assert.ok(read(t).error, `${t} → ${JSON.stringify(read(t))}`);
  const obj = (o: Record<string, string>) => { try { return parseStepObject(o).kind; } catch (e) { return (e as Error).message; } };
  for (const o of [{ click: '「済」ではない行の「取消」' } as Record<string, string>, { click: '「済」以外の行の「取消」' }, { drag: '「済」ではないカード', to: '「完了」' }, { fill: '「済」ではない行の「数量」', value: '3' }]) assert.match(obj(o), /どの行のものか|何をする手順か/, JSON.stringify(o));
  assert.equal(obj({ click: '「済」の行の「取消」' }), 'click');
  assert.equal(obj({ click: '「公開しない」の「変更」' }), 'click');
});

test('「少ない」や、条件を書いた「ない」は、打ち消した行の指定とは読まない', () => {
  for (const [t, kind] of [['「残り」の少ない順をクリック', 'click'], ['「受け付ける」をクリックします（2回は押さない）', 'click'], ['「残り」が少ない順のボタンをクリック', 'click'], ['「残り」の少ない部屋の「予約」をクリック', 'click'], ['「返事」が来ない場合の「もう一度送る」をクリック', 'click'], ['「メモ」の必須ではない欄に「なし」と入力', 'fill'], ['「氏名」の下の欄に「原」と入力', 'fill'], ['「並べ方」の横の「▼」をクリック', 'click']]) assert.equal(read(t).kind, kind, `${t} → ${JSON.stringify(read(t))}`);
});

test('欄が空のまま・オフのままと書いた前置きは、読んで進む。まだしていないと書いたものも同じ', () => {
  for (const t of ['「氏名」が空のまま「送る」をクリック', '「氏名」が空のまま、「送る」をクリック', '「氏名」が未入力の状態で「送る」をクリック', '「規約」がオフの状態で「送る」をクリック', '「規約」が未選択のまま「送る」を押す', '「氏名」に何も入力していない状態で「送る」をクリック', '「規約」にチェックを入れていない状態で「送る」をクリック', '「規約」に同意していない状態で、「送る」を押す']) assert.equal(read(t).kind, 'click', `${t} → ${JSON.stringify(read(t))}`);
  // 済ませておく動作を書いたものは、読んで飛ばさない
  for (const t of ['「規約」にチェックを入れた状態で「送る」をクリック', '「氏名」に「原」と入力した状態で「送る」をクリック']) assert.ok(read(t).error, `${t} → ${JSON.stringify(read(t))}`);
});

test('読点の前に、動作や、除くものを書いた文は、止まる（後ろの動作だけをしていた）', () => {
  for (const t of ['規約に同意の上、「送る」をクリック', '規約にチェックで、「送る」をクリック', 'メニューをクリックで、「送る」を押す', '氏名を入力で、「送る」を押す', '佐々木さんは除外で、「まとめて承認」をクリック', '済んだもの以外で、「まとめて承認」をクリック', '通知をオンで、「送る」を押す', '商品を購入で、「送る」を押す']) assert.ok(read(t).error, `${t} → ${JSON.stringify(read(t))}`);
  for (const t of ['確認の画面で、「送る」を押す', '下に出るダイアログで、「送る」を押す', 'メニューが開いた状態で、「送る」を押す', '右側に並ぶカードで、「開く」をクリック', '日付の順に並んだ一覧で、「開く」をクリック']) assert.equal(read(t).kind, 'click', `${t} → ${JSON.stringify(read(t))}`);
});

test('「…まで待つこと」で止まったときは、「こと」を外した書き方を示す', () => {
  assert.match(String(read('「完了」と表示されるまで待つこと').error), /「「完了」と表示されるまで待つ」/);
});
