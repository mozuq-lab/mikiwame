// 選んだ要素が、手順に書いた名前と合っているか。モデルは、頼んだ名前の要素がないときに、近い意味の（反対のことも多い）要素を、高い確率で選ぶ
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mismatch } from '../src/match.ts';
import type { Candidate } from '../src/snapshot.ts';
import { parseStep } from '../src/steps.ts';

const el = (name: string, more: Partial<Candidate> = {}): Candidate => ({ id: `e${name}${more.around ?? ''}`, role: 'button', name, tag: 'button', context: '', section: '', region: 'メイン', states: [], inModal: false, blocked: false, order: 1, hints: [], ...more });
/** 画面の要素のうち、先頭のものを選んだとき、手順と合わない理由 */
const why = (step: string, els: Candidate[], pageText = '') => mismatch(parseStep(step), els[0], els, `${pageText} ${els.map((e) => `${e.name} ${e.around ?? ''}`).join(' ')}`);
const stops = (step: string, els: Candidate[], pageText = '') => assert.notEqual(why(step, els, pageText), undefined, `${step} → ${els[0].name}`);
const passes = (step: string, els: Candidate[], pageText = '') => assert.equal(why(step, els, pageText), undefined, `${step} → ${els[0].name}`);

test('頼んだ名前と違うボタンは、押さない（反対の名前、別の名前）', () => {
  for (const [ask, name] of [['共有しない', '共有する'], ['共有する', '共有しない'], ['共有', '共有しない'], ['公開', '非公開'], ['ロック', 'ロック解除'], ['ロック解除', 'ロックする'], ['配信', '配信停止'], ['予約', '予約を取り消す'], ['あとで送信', '送信する'], ['スキップ', '次へ進む'], ['前の月', '次の月'], ['全員を外す', '全員を追加'], ['カートに入れる', 'カート'], ['Subscribe', 'Unsubscribe'], ['Save', "Don't save"], ['ログイン', 'ログインできない場合'], ['次のページ', '2']]) stops(`「${ask}」をクリック`, [el(name)]);
  // 反対の意味や、別のことになる言葉が足されたもの
  for (const [ask, name] of [['対象', '対象外'], ['契約', '契約を終了する'], ['確定', '確定を戻す'], ['更新', '更新を見送る'], ['通知', '通知を切る'], ['フォロー', 'フォロー中'], ['申請', '申請を取り下げる'], ['連携', '連携を切断'], ['Activate', 'Deactivate'], ['Pay', 'Skip payment'], ['Accept', 'Do not accept'],
    // 送りがなのゆれに見えて、別の動き
    ['荷物を預ける', '荷物を預かる'], ['記事を見る', '記事を見せる'], ['届ける', '届く'], ['下書きに戻す', '下書きを戻す']]) stops(`「${ask}」をクリック`, [el(name)]);
  // 名前の一部が合うだけのものは、ちょうどその名前のものが別にあれば、選び違えている
  for (const [ask, name] of [['送信', '送信予約'], ['Save', 'Save as template'], ['ログイン', '管理者ログイン']]) { stops(`「${ask}」をクリック`, [el(name), el(ask)]); passes(`「${ask}」をクリック`, [el(name)]); }
  passes('「りんご」の「編集」をクリック', [el('りんごを編集', { around: 'りんご' }), el('編集', { around: 'みかん' })]);
  passes('「りんご」の「詳細」をクリック', [el('りんごの詳細', { around: 'りんご' }), el('詳細', { around: 'りんご' })]);
  // 開発者の付けた名前は、画面に出る名前があれば見ない
  stops('「Checkout」をクリック', [el('Update cart', { hints: ['cart-checkout'] })]);
  // まわりや、画面のほかの所に、その言葉があっても、押すものの名前ではない
  stops('「共有しない」をクリック', [el('共有する', { around: '共有しない場合は、下書きのまま残ります' })]);
});

test('表記のゆれや、前後に言葉が付いただけの名前は、同じものとみなす', () => {
  for (const [ask, name] of [['ログイン', 'ログインする'], ['保存', '保存する'], ['お問い合わせ', 'お問合せ'], ['カートに入れる', '🛒 カートに入れる'], ['カート', 'カート（2）'], ['次へ', '次へ ›'], ['ＯＫ', 'OK'], ['Save Changes', 'save changes'], ['予約', '予約（キャンセル可）'], ['申し込み', '申込み'], ['取り消す', '取消す'], ['Item', 'Items (3)'], ['Log in', 'Login'], ['削除しない', '削除しない'], ['First Name:', 'First Name']]) passes(`「${ask}」をクリック`, [el(name)]);
  passes('「予約」をクリック', [el('予約受付中')]);
  // 送りがなのゆれに見えても、意味の変わるもの
  stops('「承認依頼されているもの」をクリック', [el('承認依頼したもの')]);
  stops('「公開する」をクリック', [el('公開した')]);
  stops('「非公開にする」をクリック', [el('非公開')]);
  stops('「▲」をクリック', [el('▼')]);
  stops('「+」をクリック', [el('-')]);
  // 名前のないボタン（アイコンだけ）は、照らせるものがない
  passes('「検索」をクリック', [el('')]);
  passes('「検索」をクリック', [el('☄')]);
  // 見えている文字と、開発者の付けた名前
  passes('「閉じる」をクリック', [el('×', { shown: '閉じる' })]);
  passes('「Search」をクリック', [el('🔍', { hints: ['search-button'] })]);
  // 「」を付けない手順は、言い換えのことがあるので、照らさない
  passes('下書きとして残す', [el('下書き保存')]);
  passes('ログインせずに購入手続きへ進む', [el('ゲストとして購入')]);
});

test('ラジオボタンや選択肢から選ぶ手順は、値と名前の違うものを選ばない', () => {
  const radio = (name: string, more: Partial<Candidate> = {}) => el(name, { role: 'radio', tag: 'input', section: 'コース', around: '初級 中級 上級', ...more });
  for (const step of ['「入門」を選ぶ', 'コースで「入門」を選ぶ', '「コース」で「入門」を選ぶ']) stops(step, [radio('初級'), radio('中級')]);
  for (const step of ['「中級」を選ぶ', '「コース」で「中級」を選ぶ']) passes(step, [radio('中級'), radio('初級')]);
  passes('「コース」で「上級」を選ぶ', [radio('上級（3年以上）')]);
  // プルダウンは、選ぶときに、値があるかを見る
  passes('「都道府県」で「東京都」を選ぶ', [el('都道府県', { role: 'combobox', tag: 'select', options: ['大阪府'] })]);
});

test('名前のある欄は、名前で照らす。名前のない欄は、まわりか、画面のどこかに、その表記があればよい', () => {
  const box = (name: string, more: Partial<Candidate> = {}) => el(name, { role: 'textbox', tag: 'input', ...more });
  passes('「氏名」に「山田」と入力', [box('氏名（漢字）')]);
  passes('「氏名」に「山田」と入力', [box('', { around: '氏名' })]);
  passes('「氏名」に「山田」と入力', [box('')], '氏名 住所');
  stops('「氏名」に「山田」と入力', [box('')], '住所');
  // 別の名前のある欄は、まわりにその表記があっても、となりの欄の名前のことが多い
  stops('「町名」に「千代田」と入力', [box('市区町村', { around: '町名 市区町村' })], '町名 市区町村');
  // 名前のない欄どうしなら、その表記が近くにあるほう
  stops('「氏名」に「山田」と入力', [box('', { around: '住所' }), box('', { around: '氏名' })], '住所 氏名');
  stops('「氏名」に「山田」と入力', [box('', { around: '住所' }), box('氏名（全角）')], '住所 氏名');
  // 頼んだ表記の注は、名前にもなければならない。名前の注は、なくてもよい
  stops('「パスワード（確認）」に「a」と入力', [box('パスワード 必須')], 'パスワード（確認）');
  passes('「パスワード（確認）」に「a」と入力', [box('パスワード（確認） 必須')]);
  stops('「旧姓」に「山田」と入力', [box('氏名')]);
  stops('「パスワード」に「a」と入力', [box('パスワード（確認）')]);
  stops('「電話番号」に「03」と入力', [box('電話番号（携帯）'), box('電話番号')]);
  // その名前の欄が別にあるのに、まわりに言葉があるだけの欄は選ばない
  stops('「電話」に「090」と入力', [box('住所', { around: '住所 電話' }), box('電話番号')]);
  // 欄の横の、説明を出す印は、欄ではない
  stops('「氏名」に「山田」と入力', [el('?', { role: 'generic', tag: 'span', around: '氏名' })]);
  // 注意書きの打ち消しは、反対の欄ではない
  passes('「氏名」に「山田」と入力', [box('氏名 入力しないと登録できません')]);
});

test('チェックは、反対の意味の欄に付けない', () => {
  const box = (name: string, more: Partial<Candidate> = {}) => el(name, { role: 'checkbox', tag: 'input', ...more });
  stops('「メルマガ」にチェックを入れる', [box('メルマガを受け取らない')]);
  stops('「メルマガを受け取る」にチェックを入れる', [box('メルマガを受け取らない')]);
  passes('「メルマガを受け取らない」にチェックを入れる', [box('メルマガを受け取らない')]);
  passes('「りんご」にチェックを入れる', [box('', { around: 'りんご 120円' })]);
  for (const name of ['お知らせメールは不要', 'お知らせメールを拒否する']) stops('「お知らせメール」にチェックを入れる', [box(name)]);
  // 確かめも、反対の欄では答えない
  stops('「通知」にチェックが入っている', [box('通知を停止する')]);
});

test('行の名前を書いた手順で、同じ名前のボタンが、その行にもあれば、ほかの行のものを押さない', () => {
  const row = (around: string, name = '編集') => el(name, { around, context: around });
  stops('「田中」の「編集」をクリック', [row('田中丸 承認待ち'), row('田中 承認済み')]);
  passes('「田中」の「編集」をクリック', [row('田中 承認済み'), row('田中丸 承認待ち')]);
  stops('「りんご」の行の「削除」をクリック', [row('みかん', '削除'), row('りんご', '削除')]);
  // 行の名前が、画面のどこにもない
  stops('「ぶどう」の「編集」をクリック', [row('みかん'), row('りんご')]);
  // まわりを読み取れていないだけのことがある（縦の列の見出しなど）。画面にはあり、ほかの行にもなければ、選んだままにする
  passes('「出勤」の「打刻」をクリック', [row('--:--', '打刻'), row('--:-- ', '打刻')], '出勤 退勤');
  passes('「田中」の「編集」をクリック', [row('田中さん')]);
});
