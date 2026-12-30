// 手順の文が頼んでいない「削除」などを見分ける判定（ブラウザを使わない）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GOES_ON, asksToDelete, closable, confirmsDelete, deleteRefusal, destructiveLabel, isDestructive, unrequestedDelete } from '../src/guard.ts';

test('名前に消す語がある要素は、消す操作とみなす', () => {
  for (const n of ['削除', '選択した3件を削除', '消去する', '下書きを破棄', '退会する', '解約手続き', '初期化', 'リセット', 'ゴミ箱に移動', 'Delete', 'Remove', 'remove item', 'Erase', 'Destroy', 'Discard', 'Purge', 'Wipe', 'Reset', 'Move to Trash']) assert.ok(isDestructive(n), n);
});

test('キャンセル・取り消し・クリア・閉じるは、消す操作とみなさない', () => {
  for (const n of ['キャンセル', '取り消し', '予約を取り消す', 'クリア', '条件をクリア', '閉じる', 'Cancel', 'Clear', 'Close', '保存', 'Removal policy']) assert.ok(!isDestructive(n), n);
});

test('設計の例の表どおりに、押すか止めるかを決める', () => {
  assert.equal(unrequestedDelete('「保存」をクリック', '削除'), '削除');
  assert.equal(unrequestedDelete('「削除」をクリック', '削除'), undefined);
  assert.equal(unrequestedDelete('1行目の「Remove」をクリック', 'Remove'), undefined);
  assert.equal(unrequestedDelete('カートから外す', 'Remove'), undefined);
  assert.equal(unrequestedDelete('「キャンセル」をクリック', 'キャンセル'), undefined);
});

test('消す指示は、消す語のほかに「消す」「外す」「取り除く」「空にする」「元に戻す」でも読む', () => {
  for (const t of ['下書きを消す', 'カートから外して', '取り除く', 'カートを空にする', '設定を元に戻す', 'clear the cart', 'empty trash', 'undo']) assert.ok(asksToDelete(t), t);
});

test('消す語も消す動詞もない手順は、消す指示とみなさない', () => {
  for (const t of ['「保存」をクリック', '「キャンセル」をクリック', '「次へ」をクリック', 'Click "Clearance sale"']) assert.ok(!asksToDelete(t), t);
});

test('止めたときの文は、名前と要素の種類を入れて、消すなら「削除」と書くよう案内する', () => {
  assert.equal(deleteRefusal('削除する', 'ボタン'), '「削除する」（ボタン）は消す操作に見えますが、手順の文に消す指示がないので押しませんでした。消すなら、手順に「削除」などと書いてください');
});

test('パスワードの再設定や、説明・よくある質問へのリンクは、消す操作とみなさない', () => {
  for (const n of ['パスワードをリセット', 'Reset password', 'パスワードを再設定（リセット）', 'アカウントを削除するには', '解約方法について', '退会について', '退会とは', 'How to delete your account', 'データを削除しますか？']) assert.ok(!isDestructive(n), n);
});

test('ひらがなの「ごみ箱」、「消す」、下線でつないだアイコン名も、消す操作とみなす', () => {
  for (const n of ['ごみ箱に移動', 'すべて消す', 'delete_forever', 'delete_outline', 'icon-trash']) assert.ok(isDestructive(n), n);
});

test('「クリア」「空に」「元に戻」「初期状態」「減らす」「ごみ箱」も、消す指示として読む', () => {
  for (const t of ['検索条件をクリアする', 'カートを空にして', '元に戻して', 'フォームを初期状態に戻す', '数量を1つ減らす', 'ごみ箱を開く']) assert.ok(asksToDelete(t), t);
});

test('全角の英字（「ＤＥＬＥＴＥ」）も、消す語・消す指示として半角と同じに読む', () => {
  assert.ok(isDestructive('ＤＥＬＥＴＥ'));
  assert.ok(isDestructive('Ｒｅｍｏｖｅ'));
  assert.ok(asksToDelete('「ＤＥＬＥＴＥ」をクリック'));
  assert.equal(unrequestedDelete('「ＤＥＬＥＴＥ」をクリック', 'DELETE'), undefined);
  assert.ok(!isDestructive('ＤＥＬＥＴＥ方法'));
  assert.ok(!isDestructive('予約を取り消す'));
});

test('確かめのダイアログの文は、問いかけでも消す操作の確かめとして読む。パスワードの再設定は除く', async () => {
  const { confirmsDelete } = await import('../src/guard.ts');
  assert.equal(confirmsDelete('本当に削除しますか？'), true);
  assert.equal(confirmsDelete('Delete this item?'), true);
  assert.equal(confirmsDelete('Cancel subscription? Your files will be permanently deleted.'), true);
  assert.equal(confirmsDelete('Show deleted items?'), false);
  assert.equal(confirmsDelete('変更を破棄しますか？'), true);
  assert.equal(confirmsDelete('保存しますか？'), false);
  assert.equal(confirmsDelete('取り消しますか？'), false);
  assert.equal(confirmsDelete('パスワードをリセットしますか？'), false);
});

test('見えない文字（ゼロ幅など）や、英字に似たキリル文字・ギリシャ文字を混ぜた名前も、消す語として読む', () => {
  assert.equal(isDestructive('削\u200b除'), true);
  assert.equal(isDestructive('Dele\u200bte'), true);
  assert.equal(isDestructive('D\u0435lete'), true);
  assert.equal(isDestructive('\u0440urge'), true);
  assert.equal(confirmsDelete('本当に削\u200b除しますか？'), true);
});

test('「初期設定」「クリアランス」のような、消す指示でない語では、止めを外さない', () => {
  assert.equal(asksToDelete('「初期設定」をクリック'), false);
  assert.equal(asksToDelete('「クリアランスセール」をクリック'), false);
  assert.equal(unrequestedDelete('「初期設定」をクリック', 'アカウント削除'), 'アカウント削除');
  // 消す指示は、今までどおり読む
  assert.equal(asksToDelete('検索条件をクリアする'), true);
  assert.equal(asksToDelete('設定を初期化する'), true);
  assert.equal(asksToDelete('初期状態に戻す'), true);
});

test('名前（aria-label）と見えている文字が違うときは、見えている文字も消す語かを見る', () => {
  assert.equal(destructiveLabel('保存', [], '削除'), '削除');
  assert.equal(destructiveLabel('保存', [], '保存する'), undefined);
});

test('見えない結合文字・異体字セレクタ・ハングルの埋め字を挟んでも、消す操作に見える', () => {
  for (const name of ['削\u034F除', '削\uFE00除', 'Del\u180Bete', '削\u3164除', 'アカウントを削\u200B\u034F除']) assert.equal(isDestructive(name), true, JSON.stringify(name));
  // 濁点の付いたかなや、ふつうの語は変わらない
  assert.equal(isDestructive('データをダウンロード'), false);
  assert.equal(isDestructive('ゴミ箱に移動'), isDestructive('ゴミ箱に移動'.normalize('NFD')));
});

test('物の名前や説明の中の「消し」「外し」は、消す指示とみなさない', () => {
  for (const t of ['「消しゴム」をクリック', '消しゴムの詳細を開く', '「取り外し可能なカバー」をクリック', '取外し式の棚を選ぶ']) assert.equal(asksToDelete(t), false, t);
  assert.equal(asksToDelete('カバーを取り外して保存する'), true);
});

test('パスワードの再設定は消す操作ではないが、「パスワードを削除」は消す操作とみなす', () => {
  assert.equal(isDestructive('パスワードを削除'), true);
  assert.equal(isDestructive('Delete password'), true);
  assert.equal(confirmsDelete('保存したパスワードを削除しますか？'), true);
  assert.equal(isDestructive('パスワードをリセット'), false);
  assert.equal(isDestructive('パスワードを初期化'), false);
});

test('消す相手の名前に「方法」「FAQ」「には」が入っていても、消す操作とみなす', () => {
  for (const n of ['完全に削除する（元には戻せません）', '支払い方法を削除', '配送方法を削除する', 'FAQを削除', 'ヘルプ記事を削除', 'よくある質問を削除', 'Delete FAQ', '「使い方」を削除', '削除「利用手順」', '削除（会社案内）', 'Delete help article']) assert.equal(isDestructive(n), true, n);
  // 案内の題は、これまでどおり消す操作とみなさない
  for (const n of ['アカウントの削除方法', '退会のよくある質問', '解約に関するFAQ', '削除したデータの復元方法', '退会手続きについて']) assert.equal(isDestructive(n), false, n);
});

test('消したあとの状態を書いた名前は、消す操作でも、消す指示でもない', () => {
  for (const n of ['削除済み', '削除済みの記事', '削除履歴', '解約者一覧', '削除された投稿', '削除予定の投稿']) assert.equal(isDestructive(n), false, n);
  for (const t of ['「削除済み」タブを開く', '「削除しました」の知らせを閉じる', '削除履歴を見る', '「退会について」を開く', '「解約の方法」をクリック', '「支払い方法」を開く']) assert.equal(asksToDelete(t), false, t);
  // そのため、隣の「削除」を選び間違えても、押さずに止まる
  assert.equal(unrequestedDelete('「削除済み」タブを開く', '削除'), '削除');
  assert.equal(unrequestedDelete('「削除済み」タブを開く', '削除済み'), undefined);
  // 状態の名前が付いた相手を消す文は、消す指示
  for (const t of ['「削除済み」を完全に削除する', '削除済みの記事を消す', '「支払い方法を削除」をクリック']) assert.equal(asksToDelete(t), true, t);
  assert.equal(isDestructive('削除済みを完全に削除'), true);
});

test('先に進める答えのボタンは、前に言葉や記号が付いていても見分ける（書き出したテストが、文の違う確認を進めないため）', () => {
  const goes = ['OK', '✓ OK', 'はい', 'はい、注文する', 'Yes, continue', 'この内容で注文する', '今すぐ購入', 'すべて許可', '更新する', '適用する', '上書きする', 'ログアウト', '内容を確定', 'Place order', '同意して進む', 'この内容で申し込む', '今すぐ支払う', '次の画面に進む', '手続きを続ける', '購入手続きを続ける', 'このまま続ける'];
  const closes = ['閉じる', 'キャンセル', 'わかりました', '確認しました', 'Got it', 'あとで', '購入しない', '更新しない', '注文に戻る', '今日は表示しない', '×', 'あとで更新する', '編集を続ける', '入力を続ける', '買い物を続ける', 'Keep editing'];
  assert.deepEqual(goes.filter((n) => !GOES_ON.test(n)), []);
  assert.deepEqual(closes.filter((n) => GOES_ON.test(n)), []);
});

test('消すことに触れた確認では、聞かれていることを進める答えを、どの言い方でも押さない', () => {
  const pool = (text: string, names: string[]) => closable(names.map((name) => ({ name })), `${text} ${names.join('')}`).map((b) => b.name);
  const LOSS = '入力した内容は破棄されます。';
  /** [すること（〜します）, 「〜して」の形, 進めるボタン, 「いいえ」のほかに断ると分かるボタン] */
  const acts: [string, string, string[], string[]][] = [
    ['アップロードを中止し', 'アップロードを中止して', ['中止', '中止する'], ['アップロードを続ける']],
    ['作業を中断し', '作業を中断して', ['中断', '中断する'], ['作業を続ける']],
    ['予約を取り消し', '予約を取り消して', ['取り消す', '予約を取り消す'], ['予約を続ける']],
    ['注文をキャンセルし', '注文をキャンセルして', ['キャンセルする', '注文をキャンセル'], ['注文を続ける']],
    ['録音を停止し', '録音を停止して', ['停止する', '中止'], ['録音を続ける']],
    ['前の画面に戻り', '前の画面に戻って', ['戻る', '前の画面に戻る'], ['入力を続ける']],
    ['質問をスキップし', '質問をスキップして', ['スキップ', 'スキップする'], ['入力を続ける']],
    ['招待を拒否し', '招待を拒否して', ['拒否', '拒否する'], ['あとで']],
    ['ログアウトし', 'ログアウトして', ['ログアウト', '延長なしでログアウト'], ['ログイン状態を維持']],
    ['バックアップを復元し', 'バックアップを復元して', ['復元する', '復元'], ['あとで']],
    ['旧データを引き継ぎ', '旧データを引き継いで', ['引き継ぐ'], ['引き継がない']],
  ];
  for (const [act, te, go, stays] of acts) {
    for (const text of [`${act}ますか？ ${LOSS}`, `${te}もよろしいですか？ ${LOSS}`, `${LOSS} ${act}ます。よろしいですか？`]) {
      for (const yes of [...go, 'はい', 'OK']) {
        for (const no of ['いいえ', ...stays]) assert.deepEqual(pool(text, [yes, no]), [no], `${text} ${yes}／${no}`);
        assert.deepEqual(pool(text, [yes]), [], `${text} ${yes}`);
      }
    }
  }
  // 英語
  for (const [text, yes, no] of [['Cancel upload? Your files will be deleted.', 'Cancel upload', 'Continue upload'], ['Cancel upload? Your files will be deleted.', 'Cancel', 'Continue upload'], ['Stop recording? The audio will be deleted.', 'Stop', 'Continue recording'], ['Restore from backup? All current data will be erased.', 'Yes', 'No'], ['Sign out? Unsaved changes will be discarded.', 'Yes', 'No'], ['Delete save data?', 'Yes', 'No'], ['Save changes? The old version will be deleted.', 'Save', 'Cancel'], ['Log out? If you do not save, your draft will be deleted.', 'Log out', 'Cancel']]) {
    assert.deepEqual(pool(text, [yes, no]), [no], text);
  }
});

test('断ると消えると書いてあるときは、残す答えだけを押す。どちらで消えるのか書いていなければ、「いいえ」も押さない', () => {
  const pool = (text: string, names: string[]) => closable(names.map((name) => ({ name })), `${text} ${names.join('')}`).map((b) => b.name);
  for (const [text, names, want] of [
    ['変更を保存しますか？ 保存しない場合は破棄されます。', ['はい', 'いいえ', 'キャンセル'], ['はい', 'キャンセル']],
    ['前回の下書きを使いますか？ 使わない場合は破棄されます。', ['使う', '使わない'], ['使う']],
    ['下書きがあります。読み込みますか？「いいえ」を選ぶと削除されます。', ['はい', 'いいえ'], ['はい']],
    ['Do you want to keep your draft? Otherwise it will be deleted.', ['Yes', 'No'], ['Yes']],
    ['Do you want to save your changes? Unsaved changes will be discarded.', ['Yes', 'No'], ['Yes']],
    // 保存しないと消えるのは、聞かれていること（ログアウト、終了）を進めたとき
    ['ログアウトしますか？ 保存しないと、入力した内容は破棄されます。', ['はい', 'いいえ'], ['いいえ']],
    ['保存せずに終了しますか？ 保存しない場合、入力した内容は破棄されます。', ['はい', 'いいえ'], ['いいえ']],
    // 保存すると別のものが消える
    ['上書き保存しますか？ 以前の版は削除されます。', ['保存する', 'はい', 'いいえ', 'キャンセル'], ['キャンセル']],
    ['If you do not want this draft, delete it?', ['Yes', 'No'], ['No']],
    // 支払いになる延長は、押さない
    ['無料期間が終わります。延長しますか？ 延長しない場合、データは消去されます。', ['延長する（980円）', 'あとで'], ['あとで']],
    ['Your session will expire. Your cart will be deleted.', ['Extend for $9.99', 'Not now'], ['Not now']],
    ['契約の有効期限が切れます。データは消去されます。', ['延長する', 'あとで'], ['あとで']],
    ['まもなく接続が切れます。入力した内容は破棄されます。', ['延長する', 'ログアウト'], ['延長する']],
    ['まもなく接続が切れます。入力した内容は破棄されます。続けますか？', ['はい', 'いいえ'], []],
  ] as [string, string[], string[]][]) assert.deepEqual(pool(text, names), want, `${text} ${names.join('／')}`);
});

test('聞かれていることが決められない組や、Cookie と一緒にデータを消す確認では、何も押さない', () => {
  const pool = (text: string, names: string[]) => closable(names.map((name) => ({ name })), `${text} ${names.join('')}`).map((b) => b.name);
  for (const [text, names, want] of [
    ['Cookieとサイトデータが消去されます。よろしいですか？', ['OK'], []],
    ['Cookieと閲覧履歴を消去します。続けますか？', ['続ける'], []],
    ['All cookies and site data will be deleted. Continue?', ['Continue'], []],
    ['当サイトではCookieを使用します。ブラウザを閉じると削除されます。同意しますか？', ['同意する'], ['同意する']],
    // 解約の手続きをやめるかの問いでは、「続ける」は解約を進める
    ['解約手続きを中断しますか？ 入力した内容は破棄されます。', ['中断する', '続ける'], []],
    ['退会手続きをキャンセルしますか？ 入力した理由は破棄されます。', ['キャンセルする', '手続きを続ける'], []],
    ['予約をキャンセルしますか？ 予約の情報は削除されます。', ['手続きを続ける', 'キャンセル'], []],
    ['申し込みを中止しますか？ 入力した内容は破棄されます。', ['トップに戻る', '申し込みを続ける'], ['申し込みを続ける']],
    // 消すかを直接聞かれていれば、「中止」は断る答え。「取り消せません」は、取り消すかを聞いていない
    ['アカウントを削除しますか？ この操作は取り消せません。', ['実行', '中止'], ['中止']],
    ['3件を消去します。元に戻せません。よろしいですか？', ['実行', '戻る'], ['戻る']],
    ['端末を初期化します。よろしいですか？', ['作業を続ける', '詳細'], []],
    ['入力した内容は破棄されます。よろしいですか？', ['作業を続ける'], []],
    ['解約の作業を続けますか？ データは消去されます。', ['作業を続ける', '詳細'], []],
    ['集計を打ち切りますか？ 途中の結果は破棄されます。', ['中止', '作業を続ける'], ['作業を続ける']],
    ['予約をキャンセルしますか？ 予約の情報は削除されます。', ['キャンセルする', 'キャンセルしない'], ['キャンセルしない']],
    // 先の日付の知らせと、進めると消えるという知らせ
    ['1月10日に古いデータを削除します。ご不明な点はありませんか？', ['OK'], ['OK']],
    ['プランを変更すると、写真は削除されます。', ['変更する'], []],
    ['プランを変更すると、写真は削除されます。', ['OK'], ['OK']],
  ] as [string, string[], string[]][]) assert.deepEqual(pool(text, names), want, `${text} ${names.join('／')}`);
  // 文の終わりが、ボタンの名前と同じ言葉でも、聞かれていることなので除かない
  assert.deepEqual(closable([{ name: 'OK' }, { name: '戻る' }], '入力を破棄して、前の画面に戻る'), []);
  // 短い名前がつながって並んでいても、時間がかからない
  const days = Array.from({ length: 31 }, (_, i) => String(i + 1));
  const start = performance.now();
  assert.deepEqual(closable([...days, '戻る'].map((name) => ({ name })), `予約を削除しますか？ ${`${days.join('')}x`.repeat(20)}`).map((b) => b.name), ['戻る']);
  assert.ok(performance.now() - start < 1000);
});

test('進めると消える確認で、保存しない・中止する・元に戻すと答えるボタンや、「消さないとあとで消える」という説明で、進める答えを押さない', () => {
  const pool = (text: string, names: string[]) => closable(names.map((name) => ({ name })), `${text} ${names.join('')}`).map((b) => b.name);
  for (const [text, names, want] of [
    // 消すことを聞かれていれば、「しない場合は、あとで消える」は、進める理由にならない
    ['ゴミ箱を空にしますか？ 空にしない場合は、30日後に自動的に削除されます。', ['OK', 'あとで'], ['あとで']],
    ['このファイルを削除しますか？ 削除しない場合は、30日後に自動的に消去されます。', ['はい', 'いいえ'], ['いいえ']],
    ['Empty trash? Otherwise items will be deleted after 30 days.', ['OK', 'Not now'], ['Not now']],
    ['下書きを保存しますか？ 保存しない場合は、内容は消去されます。', ['はい', 'いいえ'], ['はい']],
    // 「破棄されますが、よろしいですか？」は、ほかの動きの結果の説明
    ['入力した内容は破棄されますが、よろしいですか？', ['編集を中止', '編集を続ける'], ['編集を続ける']],
    ['入力した内容は破棄されますが、よろしいですか？', ['中止する', 'いいえ'], ['いいえ']],
    ['入力した内容は破棄されますが、よろしいですか？', ['マイページに戻る', 'キャンセル'], ['キャンセル']],
    ['アップロード中のファイルは破棄されますが、よろしいですか？', ['アップロードをキャンセル', 'いいえ'], ['いいえ']],
    ['選択した3件を削除しますか？', ['削除を中止', '実行'], ['削除を中止']],
    // 「保存せずに閉じる」の「せず」は、保存を打ち消すだけ
    ['変更を破棄して閉じますか？', ['保存せずに閉じる', '編集を続ける'], ['編集を続ける']],
    ['変更を破棄して閉じますか？', ['保存しないで閉じる', 'キャンセル'], ['キャンセル']],
    ['変更を破棄して閉じますか？', ['保存せずに閉じる', '詳細'], []],
    ['変更を破棄して閉じますか？', ['保存せずに閉じる', '続ける'], []],
    ['画面を閉じると、変更は破棄されます。', ['保存せずに閉じる', '詳細'], []],
    ['Discard changes and close?', ['Close and do not save', 'Keep editing'], ['Keep editing']],
    ['編集中の内容は破棄されます。よろしいですか？', ['このバージョンに戻す', 'キャンセル'], ['キャンセル']],
    ['編集中の内容は破棄されます。よろしいですか？', ['問題ありません', 'いいえ'], ['いいえ']],
    ['編集中の内容は破棄されます。よろしいですか？', ['かまわない', '移動しない'], ['移動しない']],
    ['招待を辞退しますか？ 共有されたファイルは削除されます。', ['拒否する', 'いいえ'], ['いいえ']],
    ['ページを移動すると、入力した内容は破棄されます。', ['このまま移動する', 'このページに残る'], ['このページに残る']],
    ['アカウントを切り替えると、下書きは削除されます。', ['切り替える'], []],
    // 「続行」「続ける」は、やめるかをはっきり聞かれているときだけ、やめない答え
    ['関連するデータもすべて削除されます。よろしいですか？', ['中止', '続行'], []],
    ['選択したデータはすべて削除されますが、よろしいですか？', ['中止', '続行'], []],
    ['この予約を削除しますか？ お客様にキャンセルのメールが届きます。', ['やめる', '続ける'], []],
    ['予約を削除しますか？ 定期の配送も中止します。', ['やめる', '続ける'], []],
    ['すべての記録が消去されます。よろしいですか？ キャンセルのメールが届きます。', ['中止', '続行'], []],
    ['編集中の内容は破棄されます。よろしいですか？', ['保存せずに閉じる', 'キャンセル'], ['キャンセル']],
    ['集計を中止します。よろしいですか？ 途中の結果は削除されます。', ['中止する', '続ける'], ['続ける']],
    // となりのボタンが、聞かれている動きと別の言葉（「停止」と「やめる」）なら、「続ける」は、止めるほうを進める答えのことがある
    ['公開を停止します。共有リンクは削除されます。', ['やめる', '続行する'], []],
    ['予約をキャンセルしますか？ 記入済みの問診票は削除されます。', ['やめる', '続ける'], []],
    ['注文をキャンセルします。適用したクーポンは破棄されます。', ['中止', '続行'], []],
    ['変換が終了すると、元のファイルは自動的に削除されます。よろしいですか？', ['やめる', '続ける'], []],
    ['Stop sharing? The public link will be deleted.', ['Cancel', 'Continue'], []],
    // 進めると消えると書いたあとの、「中止すると」の説明
    ['移行先のデータはすべて削除されます。途中で中止すると、データの一部が失われます。', ['中止する', '続行する'], []],
    // 「変更せずに」のあとが、ほかの動きを進めるもの
    ['店舗を変更すると、取り扱いのない商品はカートから削除されます。変更しますか？', ['変更せずにレジへ進む', '変更する', 'キャンセル'], ['キャンセル']],
    ['プランを変更すると、過去の分析データは削除されます。', ['変更する', '変更せずに更新する'], []],
    ['プランを変更すると、過去の分析データは削除されます。', ['変更する', '変更せずに申し込みを続ける'], []],
    ['プランを変更すると、過去の分析データは削除されます。', ['変更する', '変更せずに戻る'], ['変更せずに戻る']],
    ['プランを変更すると、過去の分析データは削除されます。', ['変更する', '変更せずに前の画面に戻る'], ['変更せずに前の画面に戻る']],
    ['プランを変更すると、過去の分析データは削除されます。', ['変更する', '変更せずに閉じる'], ['変更せずに閉じる']],
    ['Remove unavailable items from your cart?', ['Checkout without removing', 'Cancel'], ['Cancel']],
    ['Delete duplicate rows?', ['Import without deleting', 'Import'], []],
    // 「続ける」でも消えると書いてあるもの、「終了すると」の説明だけで、終わるかを聞いていないもの、終わると告げているもの
    ['集計を中止しますか？ 続けると、前回の結果は削除されます。', ['中止する', '続ける'], []],
    ['一時ファイルは削除されます。中止すると、元の画面に戻ります。', ['中止する', '続ける'], []],
    ['中止すると、元の画面に戻ります。一時ファイルは削除されます。', ['中止する', '続ける'], []],
    ['集計を中止します。途中の結果も削除しますか？', ['中止する', '続ける'], []],
    ['中止しようとしています。入力した内容は破棄されます。', ['中止する', '続ける'], ['続ける']],
    ['中止しますが、よろしいですか？ 入力した内容は破棄されます。', ['中止する', '続ける'], ['続ける']],
    ['中止すると、入力した内容は破棄されます。', ['中止する', '続ける'], ['続ける']],
    ['Delete duplicate rows?', ['Go back without deleting', 'Yes'], ['Go back without deleting']],
    ['画面を閉じると、入力した内容は消去されます。閉じてもよろしいですか？', ['閉じる', '手続きを続ける'], []],
    // 「できません」「戻りません」「かかりません」は、聞かれていることではない
    ['選んだ3件を削除しますか？ この操作は取り消しできません。', ['やめる', '続ける'], ['やめる']],
    ['アカウントを削除しますか？ 一度削除すると元に戻りません。', ['戻る', '続ける'], ['戻る']],
    ['キャンセル料はかかりません。ご予約の情報は削除されます。よろしいですか？', ['キャンセルする', 'もどる'], []],
    ['このグループを削除します。よろしいですか？ この操作は取り消しできません。', ['キャンセル', 'OK'], ['キャンセル']],
    // 「いいえ」で消えると書いてあれば、問いの言葉によらない。消すかを聞かれているとき、すぐには消えないときは、違う
    ['編集を続けますか？ 「いいえ」を選ぶと、入力した内容は破棄されます。', ['はい', 'いいえ'], ['はい']],
    // 「Apply」「Reopen」は、進めると、いまのものが消えることがある
    ['Apply this theme? Your current theme will be deleted if you don\'t save it.', ['Yes', 'No'], ['No']],
    ['Reopen this ticket? The draft reply will be deleted if you don\'t save it.', ['Yes', 'No'], ['No']],
    ['Recover the previous version? If you don\'t save your work first, it will be deleted.', ['Yes', 'No'], ['No']],
    ['Stay signed in? Otherwise, your draft will be discarded.', ['Yes', 'No'], ['Yes']],
    ['Recover unsaved changes? Otherwise they will be deleted.', ['Yes', 'No'], ['Yes']],
    ['Do you want to stay on this page? If you don\'t save, your changes will be discarded.', ['Leave', 'Stay'], ['Stay']],
    ['公開中のページに反映しますか？ 「いいえ」を選ぶと、変更は破棄されます。', ['はい', 'いいえ'], []],
    // 続けるのが、入力ではなく、申し込みや支払いのもの
    ['入力した内容で申し込みを続けますか？ 「いいえ」を選ぶと、入力した内容は破棄されます。', ['はい', 'いいえ'], []],
    ['このまま処理を続けますか？ 「いいえ」を選ぶと、入力した内容は破棄されます。', ['はい', 'いいえ'], []],
    ['編集画面を開きますか？ 「いいえ」を選ぶと、いまの内容は破棄されます。', ['はい', 'いいえ'], []],
    ['Continue with your saved card? If you choose No, your order will be deleted.', ['Yes', 'No'], []],
    ['下書きを開きますか？ 「いいえ」を選ぶと、下書きは破棄されます。', ['はい', 'いいえ'], ['はい']],
    ['途中の回答を開きますか？ 「いいえ」を選ぶと、回答は破棄されます。', ['はい', 'いいえ'], ['はい']],
    ['入力を続けますか？ 「いいえ」を選ぶと、入力した内容は破棄されます。', ['はい', 'いいえ'], ['はい']],
    ['自動保存された内容を取り込みますか？ 「いいえ」を選ぶと、内容は破棄されます。', ['はい', 'いいえ'], ['はい']],
    ['前回の続きから続けますか？ 「いいえ」を選ぶと、前回の内容は破棄されます。', ['はい', 'いいえ'], ['はい']],
    ['Continue where you left off? If you choose No, your answers will be deleted.', ['Yes', 'No'], ['Yes']],
    ['編集した内容を公開中のページに反映しますか？ 「いいえ」を選ぶと、編集した内容は破棄されます。', ['はい', 'いいえ'], []],
    ['Do you want to continue? If you choose No, your order will be deleted.', ['Yes', 'No'], []],
    // 「はい」と「いいえ」の押し方の説明は、「いいえ」で消えるという説明ではない
    ['「はい」を押すと全データが削除され、「いいえ」を押すと前の画面に戻ります。', ['はい', 'いいえ'], ['いいえ']],
    ['削除する場合は「はい」、中止する場合は「いいえ」を押してください。', ['はい', 'いいえ'], ['いいえ']],
    ['「いいえ」を選ぶと、削除せずに前の画面に戻ります。削除されたデータは戻せません。', ['はい', 'いいえ'], ['いいえ']],
    ['Click "Yes" to delete this item, or click "No" to cancel.', ['Yes', 'No'], ['No']],
    ['If you choose No, nothing will be deleted. Update the list?', ['Yes', 'No'], ['No']],
    // どちらを押しても困るもの。「はい」が残す答えと分からないもの
    ['注文を確定しますか？ 「いいえ」を選ぶと、カートの内容は破棄されます。', ['はい', 'いいえ'], []],
    ['「はい」を押すと、注文が確定します。「いいえ」を押すと、カートの内容は破棄されます。', ['はい', 'いいえ'], []],
    ['前回の内容を開きますか？ 「はい」を押すと、いまの内容は削除されます。「いいえ」を押すと、前回の内容は破棄されます。', ['はい', 'いいえ'], []],
    // 残すかを聞かれていれば、「はい」の説明があってもよい
    ['変更を保存しますか？ 「はい」を選ぶと、変更を保存します。「いいえ」を選ぶと、変更は破棄されます。', ['はい', 'いいえ', 'キャンセル'], ['はい', 'キャンセル']],
    ['Save your changes? Click Yes to save. Click No and your changes will be discarded.', ['Yes', 'No', 'Cancel'], ['Yes', 'Cancel']],
    ['有料プランの契約を延長しますか？ 「いいえ」を選ぶと、保存した写真は削除されます。', ['はい', 'いいえ'], []],
    ['プランの契約を続けますか？ 「いいえ」を選ぶと、保存した写真は削除されます。', ['はい', 'いいえ'], []],
    ['前回の内容を開きますか？ 「いいえ」を選ぶと、30日後に削除されます。', ['はい', 'いいえ'], ['はい']],
    ['引き続き使用しますか？ 使用しない場合、アカウントは30日後に削除されます。', ['はい', 'いいえ'], ['はい']],
    ['下書きを保存しますか？ 保存しない場合は、30日後に消去されます。', ['はい', 'いいえ'], ['はい']],
    // 残すかを聞いていない問い
    ['Leave this page? If you don\'t save, your changes will be discarded.', ['Yes', 'No'], ['No']],
    ['Leave this page? If you don\'t save, your changes will be discarded.', ['Leave', 'Stay'], ['Stay']],
    ['Restart the quiz? Starting over will erase your progress.', ['Yes', 'No'], ['No']],
    ['注文を確定しますか？ 確定しない場合、カートの内容は破棄されます。', ['はい', 'いいえ'], ['いいえ']],
    // 「再度予約する場合は」は、予約するかを聞いていない
    ['予約をキャンセルしますか？ 予約情報は削除されます。再度予約する場合は、はじめからお手続きください。', ['閉じる', '予約をキャンセル'], ['閉じる']],
    ['予約をキャンセルしますか？ 予約情報は削除されます。もう一度予約すると、番号が変わります。', ['予約を続ける', '予約をキャンセル'], ['予約を続ける']],
    // 「戻ると保存されていない変更は…」は、戻るかを聞いている
    ['戻ると保存されていない変更は破棄されます。', ['編集を続ける', '戻る'], ['編集を続ける']],
    ['戻ると保存されていない変更は破棄されます。', ['このまま続ける', '戻る'], ['このまま続ける']],
    ['アップロードを中止すると、送信済みのファイルは削除されます。', ['中止する', '続ける'], ['続ける']],
    ['戻ると編集内容は保存されません。下書きも削除されます。', ['戻る', 'このまま続ける'], ['このまま続ける']],
    ['アップロードを中止しようとしています。送信済みのファイルは削除されます。', ['中止する', '続ける'], ['続ける']],
    ['前の画面に戻りますが、よろしいですか？ 入力した内容は破棄されます。', ['戻る', '続ける'], ['続ける']],
    ['インポートを取り消そうとしています。途中のデータは削除されます。', ['取り消す', '続ける'], ['続ける']],
    ['アップロードを中止しますが、よろしいですか？ 送信済みのファイルは削除されます。', ['中止する', '続ける'], ['続ける']],
    // 「中止すると」のあとが、元のままという説明なら、続けると消える
    ['既存の設定は破棄されます。キャンセルすると、設定は変わりません。', ['キャンセルする', '続ける'], []],
    ['移行をはじめると、移行先のデータは削除されます。中止すると、元の画面に戻ります。', ['中止', '続行'], []],
    ['処理を行うと、古いデータは削除されます。終了すると、何も変わりません。', ['終了する', '続行'], []],
    ['続行すると、一時ファイルは削除されます。中断すると、変更は行われません。', ['中断する', '続行する'], []],
    ['更新を続けると、設定は初期化されます。更新を中止しますか？', ['中止する', '続ける'], []],
    ['並び順を初期設定に戻すと、保存した並びは破棄されます。', ['戻る', '続行'], []],
    ['この内容で登録しますか？ 既存のデータは破棄されます。', ['登録しない', '登録する'], ['登録しない']],
    ['削除してもいいですか？', ['削除をやめる', 'OK'], ['削除をやめる']],
    // 聞かれていない動きの「…せずに」は、残さずに進める答えのこともある
    ['変更した内容は破棄されます。よろしいですか？', ['適用せずに閉じる', 'キャンセル'], ['キャンセル']],
    ['入力内容を登録しますか？ 登録せずに戻ると、入力した内容は破棄されます。', ['登録せずに戻る', '登録する'], []],
    ['入力内容を登録しますか？ 登録せずに戻ると、入力した内容は破棄されます。', ['登録せずに戻る', '登録する', 'キャンセル'], ['キャンセル']],
    ['登録しますか？ 途中で終了すると、入力した内容は消去されます。', ['登録を中止する', '登録する'], []],
    ['この内容で登録しますか？ 途中でやめると、入力した内容は破棄されます。', ['登録をやめる', '登録する'], []],
    ['登録すると、確認のメールが届きます。入力した内容は削除されます。', ['登録せずに戻る', '登録する'], []],
    ['データは削除されます。エクスポートしますか？', ['エクスポートせずに閉じる', 'エクスポートする'], []],
    ['登録すると、既存のデータは削除されます。登録しないと、入力した内容は破棄されます。', ['登録せずに戻る', '登録する'], []],
    ['All data on this device will be erased. We recommend backing up first.', ['Continue without backing up', 'Back up'], []],
    ['Items will be removed if you continue without signing in.', ['Continue without signing in', 'Sign in'], []],
    ['Submit timesheet? Close without submitting and your entries will be deleted.', ['Close without submitting', 'Submit'], []],
    ['Importing will remove existing rows.', ['Close without importing', 'Import'], ['Close without importing']],
    ['適用していない変更は破棄されます。よろしいですか？', ['適用せずに閉じる', 'キャンセル'], ['キャンセル']],
    ['この設定を保存すると、古い設定は破棄されます。', ['保存せずに閉じる', '保存する'], []],
    ['Unsaved changes will be deleted.', ['Leave without saving', 'Cancel'], ['Cancel']],
    ['Changes you did not keep will be deleted.', ['Close without keeping them', 'Cancel'], ['Cancel']],
    ['Importing will remove existing rows. If you leave without importing, your file will be deleted.', ['Leave without importing', 'Import'], []],
    ['予約をキャンセルしますか？ 新しく予約すると、いまの予約は削除されます。', ['予約をやめる', '予約を続ける'], ['予約を続ける']],
    ['Resume your session? If you choose No, your draft will be deleted.', ['Yes', 'No'], ['Yes']],
    ['Restore the draft? Clicking "No" will delete it.', ['Yes', 'No'], ['Yes']],
    ['Delete this draft? If you choose No, it will be kept.', ['Yes', 'No'], ['No']],
    ['このファイルを削除しますか？ 「いいえ」を選ぶと、次の画面で消去されます。', ['はい', 'いいえ'], ['いいえ']],
    ['入力した内容を残しますか？ いいえを選ぶと破棄します。', ['はい', 'いいえ'], ['はい']],
    ['バックアップを復元しますか？ 復元しない場合は、7日後に削除されます。', ['復元する', 'あとで'], ['復元する']],
    // 保存のほかの「せずに」と、聞かれている動きをやめる答え
    ['プランを変更すると、写真は削除されます。', ['変更せずに戻る', '変更する'], ['変更せずに戻る']],
    ['プランを変更すると、写真は削除されます。', ['変更をやめる', '次へ'], ['変更をやめる']],
    ['プランを変更すると、写真は削除されます。', ['変更せずに続ける', '次へ'], ['変更せずに続ける']],
    ['解約すると、保存したデータは消去されます。', ['解約しないで使い続ける', '次へ'], ['解約しないで使い続ける']],
    ['Delete 3 files?', ['Go back without deleting', 'OK'], ['Go back without deleting']],
  ] as [string, string[], string[]][]) for (const order of [names, [...names].reverse()]) assert.deepEqual(pool(text, order), order.filter((name) => want.includes(name)), `${text} ${order.join('／')}`);
});
