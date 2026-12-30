// 手順の文は、文末の書き方（ていねいな形・「こと」・後ろの（注）・「？」）が違っても、同じに読むこと。
// 例文を1つずつ足していたので、「「削除」をクリックしないでください」や「「削除」ボタンが押せない（灰色）」が抜けて、「削除」を押して通っていた。
// 文の芯と文末を組み合わせて、全部を確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asksToDelete, unrequestedDelete } from '../src/guard.ts';
import { parseStep } from '../src/steps.ts';

const read = (t: string): Record<string, unknown> => {
  try {
    const { text: _, ...rest } = parseStep(t) as Record<string, unknown>;
    return rest;
  } catch (e) {
    return { error: (e as Error).message };
  }
};
const CHECKS = ['expect', 'expectText', 'expectState', 'expectUrl', 'expectDialog'];

/** 動詞の [言い切り, 〜ます, 〜て, 〜ない, 〜ません] */
const VERBS: [string, string, string, string, string][] = [
  ['「削除」をクリックする', '「削除」をクリックします', '「削除」をクリックして', '「削除」をクリックしない', '「削除」をクリックしません'],
  ['「削除」を押す', '「削除」を押します', '「削除」を押して', '「削除」を押さない', '「削除」を押しません'],
  ['「メニュー」を開く', '「メニュー」を開きます', '「メニュー」を開いて', '「メニュー」を開かない', '「メニュー」を開きません'],
  ['「都道府県」で「東京都」を選ぶ', '「都道府県」で「東京都」を選びます', '「都道府県」で「東京都」を選んで', '「都道府県」で「東京都」を選ばない', '「都道府県」で「東京都」を選びません'],
  ['「氏名」に「山田」と入力する', '「氏名」に「山田」と入力します', '「氏名」に「山田」と入力して', '「氏名」に「山田」と入力しない', '「氏名」に「山田」と入力しません'],
  ['「規約」にチェックを入れる', '「規約」にチェックを入れます', '「規約」にチェックを入れて', '「規約」にチェックを入れない', '「規約」にチェックを入れません'],
  ['「規約」のチェックを外す', '「規約」のチェックを外します', '「規約」のチェックを外して', '「規約」のチェックを外さない', '「規約」のチェックを外しません'],
  ['「りんご」を削除する', '「りんご」を削除します', '「りんご」を削除して', '「りんご」を削除しない', '「りんご」を削除しません'],
  ['「A」を「B」にドラッグする', '「A」を「B」にドラッグします', '「A」を「B」にドラッグして', '「A」を「B」にドラッグしない', '「A」を「B」にドラッグしません'],
  ['「メニュー」にマウスを乗せる', '「メニュー」にマウスを乗せます', '「メニュー」にマウスを乗せて', '「メニュー」にマウスを乗せない', '「メニュー」にマウスを乗せません'],
];

test('操作の文は、ていねいな形・「ください」・「こと」でも、同じ操作に読む', () => {
  /** 押すものの説明は、書いたままの言葉をモデルに渡すので、「削除します」と「削除する」の違いは残る */
  const same = (t: string) => { const r = read(t); return typeof r.target === 'string' ? { ...r, target: r.target.replace(/します$/, 'する') } : r; };
  for (const [plain, polite, te] of VERBS) {
    const want = read(plain);
    assert.equal(want.error, undefined, plain);
    for (const t of [polite, `${te}ください`, `${te}おく`, `${plain}。`, ...(plain.endsWith('削除する') ? [] : [`${plain}こと`])]) assert.deepEqual(same(t), want, t);
    // 後ろに注を付けても、操作の種類は変わらない
    for (const t of [`${plain}（必須）`, `${polite}（2人目）`, `${plain}(任意)`]) assert.equal(read(t).kind, want.kind, t);
  }
});

test('打ち消しの文は、どの書き方でも操作にしない', () => {
  for (const [plain, , , not, politeNot] of VERBS) {
    for (const t of [not, politeNot, `${not}でください`, `${not}で`, `${not}こと`, `${not}（まだ早い）`, `${plain}な`, `${plain}のをやめる`, `${politeNot}。`]) assert.match(String(read(t).error), /しない/, `${t} → ${JSON.stringify(read(t))}`);
  }
});

test('「AではなくB」「Aは押さずにBを押す」は、押さないほうを押すことがあるので断る', () => {
  for (const t of ['「削除」は押さずに「戻る」を押す', '「削除」をクリックせずに「戻る」を押す', '「削除」ボタンを押さないで「戻る」を押す', '「削除」ではなく「保存」を押す', '「削除」じゃなくて「保存」を押す', '「削除」以外のボタンを押す', '「削除」の代わりに「保存」を押す']) {
    assert.match(String(read(t).error), /分かりません|2つ以上/, `${t} → ${JSON.stringify(read(t))}`);
  }
  // 名前の一部の打ち消しは、読める
  for (const t of ['ログインせずに購入手続きへ進む', '「ログインせずに購入」を押す', '会員登録しないで購入するボタンを押す']) assert.equal(read(t).kind, 'click', t);
});

/** 画面の様子。後ろに何を付けても、操作にしない */
const CLAIMS = [
  '「りんご」が一覧から削除される', '「削除」ボタンが押せない', '「削除」が表示されていない', '「削除」ボタンが見つからない', '「削除」ボタンが見つかりません', '「削除」ボタンが出ません', '「削除」が無い', '「削除」ボタンがある', '「削除」ボタンがあります',
  '「削除」ボタンが押せない状態', '「りんご」の削除が完了', '「りんご」の削除に失敗', '「りんご」が一覧から削除', '「削除」がグレー', '「削除」が「追加」と同じ', '「合計」が「100」以上', '「削除」が一番上に来る', '「削除」が灰色のまま', '「りんご」が完了の列に移動する',
  '画面が「削除履歴」に遷移する', '合計が3,000円を超える', '「削除」が開きません', '「在庫」が足りません', '商品がいません', '「削除」ボタンなし', '「削除」ボタンあり', '「削除」ボタンのみ', '「削除」ボタンだけ表示', '「削除」ボタンの有無', '「削除」に変化なし', '商品が赤い',
];
test('画面の様子を書いた文は、後ろに（注）や「？」「こと」が付いても、操作にしない', () => {
  for (const claim of CLAIMS) for (const end of ['', '。', '（灰色）', '(1行だけ)', '？', 'か', 'か？', 'こと']) {
    const got = read(claim + end);
    assert.ok(CHECKS.includes(String(got.kind)), `${claim + end} → ${JSON.stringify(got)}`);
  }
  // 注の付いた確かめは、注も合わせてモデルが判定する（注を落として、別の所の文字で通さない）
  assert.deepEqual(read('「3」と表示されている（合計の欄）'), { kind: 'expect', assertion: '「3」と表示されている（合計の欄）' });
  for (const t of ['"Delete" cannot be clicked', '"Delete" can\'t be clicked', '"Delete" isn\'t shown', '"Delete" won\'t appear', 'The "Delete" button isn\'t enabled']) assert.ok(CHECKS.includes(String(read(t).kind)), `${t} → ${JSON.stringify(read(t))}`);
});

test('欄に値を入れる文は、書き方が読めなければ断る（欄を押すだけで、値を入れずに通らないように）', () => {
  for (const field of ['「氏名」', '氏名', '「氏名」の欄', 'お届け先の「氏名」']) {
    for (const t of ['に「山田」と書きます', 'に「山田」と打ちます']) assert.equal(read(field + t).kind, 'fill', field + t);
    for (const t of ['に「山田」と半角で入力する', 'に「山田」を設定する', 'に「山田」といれる']) assert.match(String(read(field + t).error), /入力/, field + t);
  }
  assert.equal(read('「お気に入り」に「りんご」を追加する').kind, 'click');
});

test('「…が」が、押すものを説明しているだけの文は、操作', () => {
  for (const t of ['未読がある通知に進む', '「未読」がある通知に進む', 'IDが「3」の行の「表示」に進む', '「山田」がいる行の「編集」へ移動する', '在庫がある商品の「購入」に進む', '注文が完了した画面の「トップへ戻る」に進む', '未読がある通知から出る', '「山田」がいる行の「編集」', 'もっと表示', 'コメントをもっと表示', 'チェックが付いた商品を開く']) assert.equal(read(t).kind, 'click', `${t} → ${JSON.stringify(read(t))}`);
  for (const t of ['商品が一覧に載る', '商品が一番上に来る', '商品が「A」と一致']) assert.match(String(read(t).error), /読めません/, t);
  // どちらにも読める文は、断る
  assert.match(String(read('IDが「3」の行に進む').error), /読めません/);
});

test('個数を書いて、どこかに足す文は、1回のクリックで通さない', () => {
  for (const t of ['りんごを2個ずつカートに追加', '「りんご」を2個「カート」に追加する', 'りんごを3個お買い物かごに追加する', 'りんごを2個カートの中に追加する', 'りんごを2個見積もりに追加する', 'りんごを2個カートに加える', 'りんごを2個、カートに入れる', 'カートにりんごを2個入れる', 'りんごを2個入れる', '「削除」を2つ押す', '前の画面に戻る（3回）', 'ページを再読み込み（2回）', 'りんごを2個ほしい物リストに入れる']) assert.match(String(read(t).error), /回数/, `${t} → ${JSON.stringify(read(t))}`);
  for (const t of ['「佐藤」を3人グループに追加', '「佐藤」を3人部屋に入れる', '「りんご」を2ページ目に追加', '2個入りセットをカートに追加', '「りんご」を1つ入れる', '2つ目の「削除」を押す']) assert.equal(read(t).kind, 'click', t);
  assert.equal(read('前の画面に戻る（2回目）').kind, 'back');
});

test('URL・フォーカス・ブラウザの文', () => {
  assert.deepEqual(read('URLが「/cart」'), { kind: 'expectUrl', pattern: '/cart', exact: true });
  assert.deepEqual(read('URLは「/cart」'), { kind: 'expectUrl', pattern: '/cart', exact: true });
  assert.deepEqual(read('URLが「/cart」になっているか'), { kind: 'expectUrl', pattern: '/cart', exact: true });
  assert.deepEqual(read('URLが「/cart」のまま'), { kind: 'expectUrl', pattern: '/cart', exact: true });
  assert.deepEqual(read('URLが「/cart」ではない？'), { kind: 'expectUrl', pattern: '/cart', exact: true, negate: true });
  assert.match(String(read('URLの末尾が「/cart」').error), /URL の確かめとして読めません/);
  // フォーカスは、マウスを載せることではない（続く「Enterキーを押す」が、その欄に届く）
  for (const t of ['「キーワード」にフォーカスを合わせる', '「キーワード」にフォーカスを当てる', '「キーワード」にフォーカスする']) assert.equal(read(t).kind, 'click', t);
  for (const t of ['ブラウザを更新する', 'ブラウザを再読み込みする']) assert.deepEqual(read(t), { kind: 'reload' }, t);
  assert.deepEqual(read('ブラウザを戻る'), { kind: 'back' });
  assert.deepEqual(read('ブラウザを「Chrome」に変更する'), { kind: 'fill', target: 'ブラウザ', value: 'Chrome' });
  for (const t of ['ウィンドウを閉じるボタンを押す', 'APIキーでログインするボタンを押す', 'ショートカットで開くボタンを押す']) assert.equal(read(t).kind, 'click', t);
  assert.match(String(read('Escで閉じる').error), /「Escキーを押す」/);
  assert.match(String(read('2秒待つ（反映待ち）').kind), /^wait$/);
});

test('ドラッグ・アンド・ドロップの書き方', () => {
  for (const t of ['「A」を「B」にドラッグ・アンド・ドロップする', '「A」を「B」にドラッグ&ドロップ', '「A」をドラッグして「B」にドロップする', '「A」をドラッグして、「B」へドロップ']) assert.deepEqual(read(t), { kind: 'drag', target: '「A」', to: '「B」' }, t);
});

test('次に出るダイアログの、いろいろな呼び方', () => {
  for (const t of ['次に出てくるダイアログをキャンセルする', '次のconfirmでキャンセルを押す', '次の確認メッセージでキャンセルを押す', 'このあとのダイアログでキャンセルを押す', 'この後に出る確認ダイアログでキャンセルを押す']) assert.deepEqual(read(t), { kind: 'dialog', accept: false }, t);
  // 画面の中のものか、ブラウザのものか分からない
  assert.match(String(read('次のポップアップでキャンセルを押す').error), /ダイアログ/);
});

test('「削除」と書いてあっても、頼んでいない文（主語・打ち消し・受け身）では、消すボタンを押さない', () => {
  // 読み違えてクリックになったときの、2つ目の守り
  for (const t of [...CLAIMS.filter((c) => c.includes('削除')), ...VERBS.flatMap((v) => v[0].includes('削除') ? [v[3], v[4], `${v[3]}でください`] : []), '「削除」ではなく「保存」を押す', '「削除」以外のボタンを押す', '「削除」は押さずに「戻る」を押す', '削除をやめる', '削除せずに戻る', '削除ではなく保存を押す', '"削除" cannot be clicked', '削除ボタンが表示される', "don't delete the item"]) {
    if (t === '画面が「削除履歴」に遷移する') continue;
    assert.equal(asksToDelete(t), false, t);
  }
  for (const t of ['「削除」が表示されたら押す', '「削除」ボタンがあればクリックする']) assert.equal(asksToDelete(t), true, t);
  for (const t of ['「削除」が表示されたら閉じる', '「削除」ボタンが出たら保存する', '「削除」が表示されたら赤く光る']) assert.equal(asksToDelete(t), false, t);
  for (const t of ['「削除」を押す', '「削除」ボタンをクリック', '「りんご」の「削除」をクリック', '「りんご」は削除する', '削除を実行する', '「はい、削除します」を押す', '退会はこちらをクリック', '「アカウントの削除はこちら」をクリック', '「削除」と書かれたボタンを押す', '「りんご」の削除ボタンを押す', 'click "Delete"', 'Delete the first item', '「操作」で「削除」を選ぶ']) assert.equal(asksToDelete(t), true, t);
});

test('消したあとの状態の名前でも、まとめて消す操作なら、頼まれていなければ押さない', () => {
  for (const name of ['削除済みアイテムを空にする', '削除済みを空にする', '削除済みアイテムをクリア', '削除済みを一掃', '削除した項目を空にする', '削除待ちを実行', '退会者を一括処理']) {
    assert.equal(unrequestedDelete('メールを整理する', name), name);
    assert.equal(unrequestedDelete(`「${name}」をクリック`, name), undefined, name);
  }
  for (const name of ['削除済みを表示', '削除した項目を元に戻す', '削除済みアイテムを復元', '削除履歴', '削除日順に並べる', '削除しない', '削除をキャンセル', '削除をやめる', "Don't delete"]) assert.equal(unrequestedDelete('次へ進む', name), undefined, name);
});

// 「…すること」は、手順（人がする）のことも、画面の決まり（画面がする）のこともある。どちらかを推測する規則は、足すたびに隣の言い回しが漏れて、
// 何もせずに通っていた。いまは、手でするとはっきり読める形だけを操作に、様子を言い切る文だけを確かめに読み、ほかは止める
test('「…すること」は、相手を「を」「に」で書いた、手でする動きのときだけ、操作に読む', () => {
  for (const act of ['「保存」をクリックする', '「保存」ボタンを押下する', '「保存」ボタンを長押しする', 'メニューを開く', 'ダイアログを閉じる', '備考を空にする', '「数量」を「3」にする', '「通知」をオンにする', '「通知」をOFFにする', '「規約」にチェックを付ける', '「規約に同意する」にチェックする', '自動ログインのチェックを外す', '画面を再読み込みする', '「写真.png」を「画像」に添付する', '氏名には「山田」と入力する', '「都道府県」で「東京都」を選択する']) {
    for (const t of [`${act}こと`, `${act}こと。`]) assert.deepEqual({ ...read(t), target: undefined }, { ...read(act), target: undefined }, t);
    assert.ok(!CHECKS.includes(String(read(act).kind)) && !read(act).error, `${act} → ${JSON.stringify(read(act))}`);
  }
  // 「…しておくこと」も、同じ操作（確かめと読んで、何もせずに通っていた）
  for (const t of ['「規約」にチェックを入れておくこと', '「規約」のチェックを外しておくこと', '「保存」を押しておくこと', '「氏名」に「山田」と入力しておくこと', 'お名前に「山田」と入力しておくこと', 'メニューを開いておくこと']) assert.ok(!read(t).error && !CHECKS.includes(String(read(t).kind)), `${t} → ${JSON.stringify(read(t))}`);
});

test('「…すること」は、画面がするとしか読めない動きと、様子を言い切る文なら、確かめに読む', () => {
  for (const t of ['「削除」ボタンを表示すること', '「削除」ボタンを非表示にすること', 'エラーメッセージを表示すること', '合計金額を表示すること', '入力した値を保持すること', 'ログイン状態を維持すること', '「保存」が表示されていること', '「規約」にチェックを付けてあること', '「保存」が押せること', '合計が3,000円であること']) assert.ok(CHECKS.includes(String(read(t).kind)), `${t} → ${JSON.stringify(read(t))}`);
});

test('「…すること」は、操作か確かめか決められなければ、書き方を案内して止まる（何もせずに通さない。頼んでいないものも押さない）', () => {
  for (const t of [
    // 相手を「を」「に」で書いていないもの
    '「祝日」もチェックすること', '「規約に同意する」もチェックすること', '「規約に同意する」だけチェックすること', '「DM」に最後にチェックすること', '「規約に同意する」チェックすること', '「送信」は押すこと', 'すべて選択すること', '利用規約はチェックすること', '「同意する」のチェックは外すこと', '重複チェックすること', '在庫もあわせてチェックすること', '「メール」と「電話」もチェックすること',
    // 仕組みがすることも、人がすることもある動き
    '注文を確定すること', '申請を取り下げること', '請求書を発行すること', '確認メールを送信すること', '会員情報を削除すること', '「読み込み中」を消すこと', '「りんご」を削除すること', '「注文を確定する」を実行すること', '規約に同意しておくこと', '「削除」ボタンを無効にすること', 'エラーを出すこと', 'ログインすること',
    // 時間や「自動」や、いつするかを書いたもの
    '3秒後に「次へ」を押すこと', '「次へ」を自動で押すこと', '自動更新で一覧を開くこと', '自動保存でお知らせを閉じること', '5秒ごとに画面を再読み込みすること', 'お知らせを5秒表示して閉じること', '一定時間が過ぎるとお知らせを閉じること', '送信時に規約のチェックを外すこと', 'サーバー側で規約のチェックを外すこと', '入力中に候補の一覧を開くこと', 'お知らせは背景のクリックで閉じること', '会社案内は新しいタブを開くこと',
  ]) {
    const { error } = read(t);
    assert.match(String(error), /読めません/, `${t} → ${JSON.stringify(read(t))}`);
    assert.match(String(error), /「こと」を付けずに/, t);
  }
});

test('「…が0にならない」「…でなければならない」は、条件の「なら」とは読まない', () => {
  for (const t of ['合計が0にならない', 'カートが空にならない', 'パスワードが8文字以上でなければならない', 'エラーが出てはならない']) assert.ok(CHECKS.includes(String(read(t).kind)), `${t} → ${JSON.stringify(read(t))}`);
});

test('後ろの（注）に書いた角度や温度は、回数とみなさない', () => {
  for (const t of ['「回転」をクリック（90度）', '「エアコン」にチェック（25度）']) assert.ok(!read(t).error, `${t} → ${JSON.stringify(read(t))}`);
  for (const t of ['「追加」をクリック（3度）', '前の画面に戻る（2度）', '「追加」をクリック（12回）', '「+」を10度押す', '「+」を12度クリック', '前の画面に戻る（12度）']) assert.match(String(read(t).error), /回数/, `${t} → ${JSON.stringify(read(t))}`);
});

test('「…が出たら閉じる」「…があれば押す」は、何も押さずに通さない', () => {
  // 前は「…が」で始まるので画面の様子と読み、モデルが「はい」と答えるだけで、押さずに通っていた
  for (const t of ['お知らせが表示されたら閉じる', 'お知らせが表示されていれば閉じる', 'Cookieの案内が出たら同意する', 'アップロードが完了したら保存する', '「もっと見る」があれば押す', '「同意する」が表示されたら押してください',
    'お知らせが表示された場合は閉じる', 'お知らせが出たときは、閉じる', '確認画面が出てから押す', 'お知らせが表示されたら「閉じる」を押す', '「削除」ボタンが表示されたらクリック',
    // 条件の側に「を」がある文と、「次第」「…た後」
    '同意を求めるバナーが出たら閉じる', '同意を求めるバナーが表示されていれば閉じる', 'Cookieの使用を求めるバナーが表示されたら同意する', '続きを読むボタンがあれば押す', '保存を促すメッセージが出たら保存する', 'お知らせが表示され次第閉じる', 'お知らせが表示された後閉じる', '確認画面が開いたあとに保存する']) assert.equal(read(t).kind, 'click', `${t} → ${JSON.stringify(read(t))}`);
  // 人がするのか、画面がするのか分からないもの
  for (const t of ['通知にチェックが入っていなければ入れる', 'ログインが完了したらトップページに移動する', '問題がなければ次へ進む', '残り時間がなくなったら終了する', 'お知らせが表示されたら自動で閉じる',
    'お知らせが出たら、5秒間表示して閉じる', 'お知らせが出たら3秒くらいで閉じる', '在庫がなくなったら、自動の処理でキャンセルする', '入力が止まったら2秒待って保存する']) assert.match(String(read(t).error), /読めません/, `${t} → ${JSON.stringify(read(t))}`);
  // 時間が、押すものの名前の一部
  for (const t of ['空きがあれば、30分のコースを選択する', '空きがあれば、1時間後の枠を選択する', '空きがあれば、自動車を選択する']) assert.equal(read(t).kind, 'click', `${t} → ${JSON.stringify(read(t))}`);
  // 条件のあとが、値を入れる操作
  for (const t of ['入力画面が表示されたら「氏名」に「山田」と入力', '入力画面が表示されたら、「氏名」に「山田」と入力する']) assert.deepEqual([read(t).kind, read(t).value], ['fill', '山田'], `${t} → ${JSON.stringify(read(t))}`);
  // 条件のあとも、画面の様子なら確かめ
  for (const t of ['注文が完了したらメールが届く', '在庫がなければ注文できない', 'エラーが出たら赤く光る', '入力が足りなければエラーが表示される', '数が0なら非表示になる', '同意を求めるバナーが消えたら赤く光る', '注文が完了した後メールが届く']) assert.ok(CHECKS.includes(String(read(t).kind)), `${t} → ${JSON.stringify(read(t))}`);
});

test('「…が」で説明した行き先に進む文は、何も押さずに通さない', () => {
  for (const t of ['田中さんが書いた記事に進む', '商品が届かない場合に進む', '値段が一番安い商品に進む', '締め切りが近い案件に進む', '「田中」が書いた記事に進む']) assert.equal(read(t).kind, 'click', `${t} → ${JSON.stringify(read(t))}`);
  // 行き先の説明とも、それが動くとも読める文は、断る
  for (const t of ['色が赤のボタンに進む', '締め切りが本日の案件に移動する', '荷物が空いた棚に移る']) assert.match(String(read(t).error), /読めません/, `${t} → ${JSON.stringify(read(t))}`);
  for (const t of ['画面が次のページに進む', '画面が新しいページに移る', '注文が確認画面に進む', '申請が「承認待ち」に移る', '表示がトップページに戻る', 'カードが隣の列に移動する', '「りんご」が完了の列に移動する']) assert.ok(CHECKS.includes(String(read(t).kind)), `${t} → ${JSON.stringify(read(t))}`);
});

test('「…は押せるか」「…を見る」のような、押すとは書いていない文で、押さない', () => {
  for (const t of ['「注文を確定する」は押せる（会員のみ）', '「注文を確定する」は押せるか', '「注文を確定する」ボタンも押せる', '「注文を確定する」はクリック可能', '「注文を確定する」はクリックできるか', '「注文を確定する」が押せる（会員のみ）', '「注文を確定する」は押下できる',
    '「削除」ボタン（非表示）', '「削除」ボタン（押せない）', '「削除」ボタン無し', '「削除」ボタンを見る', '「削除」を押すのはやめる', '「削除」を押すのをスキップする', '「削除」ボタン非活性', '「削除」ボタンを押すのは中止する']) {
    const got = read(t);
    assert.ok(got.error || CHECKS.includes(String(got.kind)), `${t} → ${JSON.stringify(got)}`);
  }
  assert.deepEqual(read('「注文を確定する」は押せるか'), { kind: 'expectState', target: '「注文を確定する」', state: 'enabled' });
  assert.deepEqual(read('「注文を確定する」はクリックできるか？'), { kind: 'expectState', target: '「注文を確定する」', state: 'enabled' });
  for (const t of ['「詳細」を見る', 'カートを見る', '「削除」ボタン（赤色）', '「保存」ボタン（右上）を押す', '「押せる」を押す', '「保存」を押せばよい', '「クリック可能な要素」を開く']) assert.equal(read(t).kind, 'click', `${t} → ${JSON.stringify(read(t))}`);
});

test('欄を指定してキーを押す文は、どのキーでも断る（欄を押すだけで、キーを押さずに通らないように）', () => {
  for (const key of ['Enterキー', 'Backspaceキー', 'Deleteキー', '下矢印キー', 'F5キー', 'F5', 'Ctrl+Enterキー', 'Ctrl+A', 'Ctrl＋Vキー', 'Shift+Tabキー', 'スペースキー', '「Delete」キー']) {
    for (const at of ['「本文」で', '「本文」の欄に', '本文で']) assert.match(String(read(`${at}${key}を押す`).error), /キーを送る欄は書けません/, `${at}${key}を押す → ${JSON.stringify(read(`${at}${key}を押す`))}`);
    assert.equal(read(`${key}を押す`).kind, 'press', key);
  }
  for (const t of ['「設定」でAを押す', '画面の上で「A」を押す', '「本文」で合言葉キーを押す', '一覧で「Delete」を押す']) assert.equal(read(t).kind, 'click', `${t} → ${JSON.stringify(read(t))}`);
});

test('消したあとの状態に変えるボタンは、頼まれていなければ押さない', () => {
  // 「退会済み」を状態の名前として除くとき、後ろの「にする」を見ていなかった
  for (const name of ['退会済みにする', '削除済みに変更', '削除済みに変更する', '解約済みとして登録', '削除待ちの確定', '退会済みに設定', '削除済みに移動', '解約済みとしてマーク', '退会済みにマーク']) {
    assert.equal(unrequestedDelete('会員情報を更新する', name), name);
    assert.equal(unrequestedDelete(`「${name}」をクリック`, name), undefined, name);
  }
  for (const name of ['削除済み', '削除済みの一覧', '削除済みに絞り込む', '退会者の確定申告', '削除予定日の確認']) assert.equal(unrequestedDelete('次へ進む', name), undefined, name);
});
