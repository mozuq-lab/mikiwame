import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bigrams, coverage, describe, pruneCandidates, scoreCandidates } from '../src/prune.ts';
import type { Candidate } from '../src/snapshot.ts';
import { parseStep } from '../src/steps.ts';

let n = 0;
const C = (p: Partial<Candidate>): Candidate => ({
  id: `e${++n}`, role: 'button', name: '', tag: 'button', context: '', section: '', region: 'メイン', states: [],
  inModal: false, blocked: false, order: n, ...p,
});

test('バイグラムの一致率', () => {
  assert.equal(coverage(bigrams('カートに追加'), bigrams('カートに追加')), 1);
  assert.ok(coverage(bigrams('カートに追加'), bigrams('カートに入れる')) > 0.3);
  assert.equal(coverage(bigrams(''), bigrams('x')), 0);
});

test('同じ名前のボタンは周辺の文字で順位がつく', () => {
  const cands = [
    C({ name: 'カートに追加', context: 'ステンレス電気ケトル ¥5,480' }),
    C({ name: 'カートに追加', context: 'ワイヤレスイヤホン ¥12,800' }),
    C({ name: 'カートに追加', context: 'LEDデスクライト ¥9,900' }),
  ];
  const top = scoreCandidates(parseStep('ワイヤレスイヤホンをカートに追加'), cands)[0].c;
  assert.equal(top.context, 'ワイヤレスイヤホン ¥12,800');
});

test('入力の手順では入力欄が上位に来る', () => {
  const cands = [
    C({ role: 'link', tag: 'a', name: 'メールアドレスの変更' }),
    C({ role: 'textbox', tag: 'input', name: 'メールアドレス' }),
  ];
  assert.equal(scoreCandidates(parseStep('メールアドレスに「a@b.c」と入力'), cands)[0].c.role, 'textbox');
});

test('絞り込み結果は画面の順に並ぶ', () => {
  const cands = Array.from({ length: 30 }, (_, i) => C({ name: `ボタン${i}`, order: i }));
  const out = pruneCandidates(parseStep('ボタン5を押す'), cands, 10);
  assert.equal(out.length, 10);
  assert.deepEqual(out.map((c) => c.order), [...out.map((c) => c.order)].sort((a, b) => a - b));
});

test('説明文に状態と選択肢が入り、長さが制限される', () => {
  const d = describe(C({ role: 'combobox', tag: 'select', name: '都道府県', options: ['選択してください', '北海道', '東京都'], section: 'お届け先' }));
  assert.match(d, /^プルダウン「都道府県」/);
  assert.match(d, /選択肢: 選択してください\/北海道\/東京都/);
  assert.ok(describe(C({ name: 'x'.repeat(300), context: 'y'.repeat(300) })).length <= 110);
});

test('同じ名前の要素が並んでも、ほかの要素の枠が残る', () => {
  const cards = Array.from({ length: 12 }, (_, i) => C({ name: 'カートに入れる', context: `商品${i} ¥1,000` }));
  const cart = C({ role: 'link', name: '🛒 バッグ（0）', region: 'ヘッダー', href: '/cart' });
  const others = Array.from({ length: 8 }, (_, i) => C({ role: 'link', name: `メニュー${i}`, region: 'ヘッダー' }));
  const shown = pruneCandidates(parseStep('カートを開く'), [...others, cart, ...cards], 12);
  assert.equal(shown.length, 12);
  assert.ok(shown.filter((c) => c.name === 'カートに入れる').length <= 3);
  assert.ok(shown.includes(cart));
});

test('入力欄が1つしかなくても、ほかの要素を足して選択肢を確保する', () => {
  const box = C({ role: 'searchbox', name: 'サイト内検索', tag: 'input' });
  const rest = [C({ name: '検索' }), C({ role: 'link', name: 'ホーム' }), C({ role: 'link', name: 'カート' })];
  const shown = pruneCandidates(parseStep('サイト内検索に「マグ」と入力'), [box, ...rest], 12);
  assert.ok(shown.includes(box));
  assert.equal(shown.length, 4);
});

test('説明にはリンク先と意味のある属性を添える', () => {
  assert.match(describe(C({ role: 'link', name: 'バッグ', href: '/cart' })), /リンク「バッグ」 → \/cart/);
  assert.match(describe(C({ name: '再計算', hints: ['cart-update'] })), /ボタン「再計算」 ［cart-update］/);
});

test('説明がまったく同じ要素は1つだけ見せる（確率が割れないように）', () => {
  const a = C({ role: 'link', name: 'Add to cart', context: 'Rs. 500 Blue Top', hints: ['add-to-cart'] });
  const b = C({ role: 'link', name: 'Add to cart', context: 'Rs. 500 Blue Top', hints: ['add-to-cart'] });
  const other = C({ role: 'link', name: 'Add to cart', context: 'Rs. 400 Men Tshirt', hints: ['add-to-cart'] });
  const shown = pruneCandidates(parseStep('Blue Top をカートに入れる'), [a, b, other], 18);
  assert.deepEqual(shown.map((c) => c.id), [a.id, other.id]);
});

test('説明を切り詰めるとき、伏せた印の途中では切らない（切れた印は、画面の文と見分けられない）', () => {
  for (const mark of ['［伏せた値］', '{{env.PASSWORD}}']) {
    const d = describe(C({ role: 'textbox', name: `${'い'.repeat(33)}${mark}`, value: `${'う'.repeat(13)}${mark}`, context: `${'え'.repeat(41)}${mark}`, section: `${'お'.repeat(21)}${mark}` }), 400);
    assert.equal(d.split(mark).length - 1, 4, d);
  }
});

test('手順の「」の言葉が、行の文字とまるごと一致する要素は、同じ名前が並ぶ一覧でも候補に残す', () => {
  const row = (n: number, text: string): Candidate => ({ id: `e${n}`, role: 'link', name: '表示', tag: 'a', context: `${n} ${text}`, around: `${n} ${text}`, section: '', region: 'メイン', states: [], inModal: false, blocked: false, order: n });
  const rows = Array.from({ length: 40 }, (_, i) => row(i + 1, `W300 通信が途切れた HW-T${i % 7}-010${i % 3} 2026-11-${10 + (i % 20)}`));
  for (const id of [3, 27, 38]) {
    const kept = pruneCandidates(parseStep(`IDが「${id}」の行の「表示」をクリック`), rows, 12);
    assert.ok(kept.some((c) => c.id === `e${id}`), `${id}: ${kept.map((c) => c.id).join(',')}`);
  }
  // 一部だけが同じ（「3」と「2026-11-13」）では、足さない
  const [first] = scoreCandidates(parseStep('IDが「3」の行の「表示」をクリック'), rows);
  assert.equal(first.c.id, 'e3');
});
