// 1つの手順に2つの動作や対象があるとき、片方だけをして通らないこと。書き方のゆれで、別の種類の手順に読まれないこと
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStep } from '../src/steps.ts';

const read = (t: string) => {
  const { text: _, ...rest } = parseStep(t);
  return rest;
};

test('1つの手順に動作が2つあれば、片方だけを読まずにエラーにする', () => {
  for (const t of [
    '/cart に移動して「購入」をクリック',
    '/cart にアクセスして「購入」を押す',
    '「メニュー」にホバーして「設定」をクリック',
    '「メニュー」にマウスを乗せて「設定」をクリック',
    'メニューにホバーし、「設定」を押す',
    '「通知」のチェックを解除して「保存」をクリック',
    '「通知」のチェックを外して「保存」をクリック',
    '「規約」にチェックを入れて「次へ」を押す',
    '「規約」をオンにして「次へ」を押す',
    '「検索」に「靴」と入力して検索する',
    '「検索」に「靴」と入力して確定する',
    '「検索」に「靴」と入力、送信',
    '「山田」を氏名に入力して「送信」をクリック',
    '「東京」を選択してから「次へ」を押す',
    '「数量」を「3」にして「更新」をクリック',
    '「写真」で「a.png」をアップロードして「送信」を押す',
    '「検索」欄を空にして「検索」を押す',
    '「A」をクリックして「B」をクリック',
    '「A」を押して、「B」を押す',
  ]) assert.throws(() => parseStep(t), /1つの手順に、動作が2つ以上/, t);
});

test('1つの手順に対象が2つあれば、片方だけを読まずにエラーにする', () => {
  for (const t of [
    '「利用規約」と「個人情報の取り扱い」にチェックを入れる',
    '「A」と「B」をクリック',
    '「A」、「B」のチェックを外す',
    '「氏名」と「フリガナ」に「ヤマダ」と入力',
    '「A」と「B」が押せない',
    '「A」と「B」にチェックが入っている',
    '「A」と「B」のボタンを押す',
  ]) assert.throws(() => parseStep(t), /1つの手順に、対象が2つ以上/, t);
});

test('対象の場所の説明や、動作を続ける言い回しは、1つの動作として読む', () => {
  assert.deepEqual(read('「商品A」と「商品B」の間の「追加」をクリック'), { kind: 'click', target: '「商品A」と「商品B」の間の「追加」' });
  assert.deepEqual(read('「りんご」の行の「追加」をクリック'), { kind: 'click', target: '「りんご」の行の「追加」' });
  assert.deepEqual(read('「氏名」に「山田」と入力しておく'), { kind: 'fill', target: '「氏名」', value: '山田' });
  assert.deepEqual(read('「氏名」に「山田」と入力し直す'), { kind: 'fill', target: '「氏名」', value: '山田' });
  assert.deepEqual(read('「氏名」に「山田」と入力（全角）'), { kind: 'fill', target: '「氏名」', value: '山田' });
  assert.deepEqual(read('「開いて閉じる」をクリック'), { kind: 'click', target: '「開いて閉じる」' });
  assert.deepEqual(read('「保存して次へ」を押す'), { kind: 'click', target: '「保存して次へ」' });
  assert.deepEqual(read('押すと開いているメニューの「設定」をクリック'), { kind: 'click', target: '押すと開いているメニューの「設定」' });
  assert.deepEqual(read('/cart に移動する'), { kind: 'goto', url: '/cart' });
  assert.deepEqual(read('「都道府県」で「東京都」を選んでおく'), { kind: 'select', target: '「都道府県」', value: '東京都' });
});

test('欄のある区画を「で」で指した入力と選択は、1つの欄として読む', () => {
  assert.deepEqual(read('「お届け先」で「氏名」に「山田」と入力'), { kind: 'fill', target: '「お届け先」で「氏名」', value: '山田' });
  assert.deepEqual(read('「請求先」で「都道府県」で「東京都」を選択'), { kind: 'select', target: '「請求先」で「都道府県」', value: '東京都' });
  assert.throws(() => parseStep('「氏名」に「山田」、「住所」に「東京」と入力'), /1つの手順に/);
});

test('ブラウザの戻るは、「」で書いても、画面の要素のクリックにしない', () => {
  for (const t of ['ブラウザの「戻る」ボタンを押す', 'ブラウザの「戻る」を押す', 'ブラウザの戻るボタンを押す', 'ブラウザの「戻る」ボタンをクリック', 'ブラウザの戻るを押します']) assert.deepEqual(read(t), { kind: 'back' }, t);
  assert.deepEqual(read('「戻る」ボタンを押す'), { kind: 'click', target: '「戻る」ボタン' });
  assert.deepEqual(read('「ブラウザの戻るボタンを押す」をクリック'), { kind: 'click', target: '「ブラウザの戻るボタンを押す」' });
});

test('確認ダイアログの答えは、「」で書いても、そのボタンの意味で読む', () => {
  const no = { kind: 'dialog', accept: false };
  const yes = { kind: 'dialog', accept: true };
  for (const t of ['次の確認ダイアログで「キャンセル」と答える', '次のダイアログで「いいえ」と答える', '次の確認ダイアログで「キャンセル」を押す', '次の確認ダイアログで「キャンセル」をクリック', '次の確認ダイアログでキャンセルを押す', '次の確認ダイアログの「キャンセル」を押す']) assert.deepEqual(read(t), no, t);
  for (const t of ['次の確認ダイアログで「OK」を押す', '次のダイアログで「はい」と答える', '次の確認ダイアログでOKを押す']) assert.deepEqual(read(t), yes, t);
  assert.deepEqual(read('次の入力ダイアログに「はい」と入力する'), { kind: 'dialog', accept: true, value: 'はい' });
  assert.deepEqual(read('次の入力ダイアログに「花子」と答える'), { kind: 'dialog', accept: true, value: '花子' });
  assert.throws(() => parseStep('次の確認ダイアログで「送信する」を押す'), /ダイアログ/);
});

test('URL のすぐ後ろに「を」「に」を続けて書いても、URL に入れない', () => {
  assert.deepEqual(read('/cartを開く'), { kind: 'goto', url: '/cart' });
  assert.deepEqual(read('/cartに移動する'), { kind: 'goto', url: '/cart' });
  assert.deepEqual(read('https://example.com/a?b=1を開く'), { kind: 'goto', url: 'https://example.com/a?b=1' });
  assert.deepEqual(read('/ を開く'), { kind: 'goto', url: '/' });
});

test('キーの手順は、後ろに（）の補足があっても、キーとして読む', () => {
  assert.deepEqual(read('Enterキーを押す（検索）'), { kind: 'press', key: 'Enter' });
  assert.deepEqual(read('Enterを押す（検索）'), { kind: 'press', key: 'Enter' });
});
