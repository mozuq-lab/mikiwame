// 要素を選ぶ問い合わせの並べ方（いまの形・絞った一覧）を確かめる（Ollama 不要）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Fixture } from '../bench/public/capture.ts';
import type { DecisionRequest } from '../src/decider.ts';
import { DEFAULT_GROUND, buildGroundingRequest, exactLabelMatch, ground } from '../src/ground.ts';
import type { GroundOptions } from '../src/ground.ts';
import { describe, describeStable, shortLabels } from '../src/prune.ts';
import { parseStep } from '../src/steps.ts';
import { C, choiceIds, criteriaOf, fake, fingerprint, many, snap } from './fakes.ts';

// 外のサイトの画面は同梱していないので、デモサイトの記録だけを使う
const FIXTURES = ['../bench/public/demo-fixtures.json'];
const GOLDEN = new URL('./golden/ground-current.json', import.meta.url);
const GOLDEN_PRUNED = new URL('./golden/ground-pruned.json', import.meta.url);

/**
 * 記録した画面の全問を ground() に通し、実際に送られた問い合わせの指紋を、問題の id ごとに集める。
 * 手順の「」の表記と名前が同じ要素が1つだけの問題は、モデルに聞かずに選ぶので、問い合わせを送らない（exact に id を集める）
 */
async function sentFingerprints(opts: GroundOptions): Promise<{ sent: Record<string, string>; exact: string[] }> {
  const out: Record<string, string> = {};
  const exact: string[] = [];
  for (const file of FIXTURES) {
    for (const fx of JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as Fixture[]) {
      for (const c of fx.cases) {
        const sent: DecisionRequest[] = [];
        const step = parseStep(c.step);
        const g = await ground(fake(sent), fx.snapshot, step, opts);
        if (exactLabelMatch(step, fx.snapshot.candidates)) {
          assert.equal(sent.length, 0, c.id);
          assert.equal(g.exact, true, c.id);
          exact.push(c.id);
          continue;
        }
        assert.equal(sent.length, 1, c.id);
        out[c.id] = fingerprint(sent[0]);
      }
    }
  }
  return { sent: out, exact };
}

/**
 * 問題ごとの指紋を、固定してあるものと比べる（モデルに聞かずに選んだ問題は除く）。
 * 問い合わせをわざと変えるときだけ、MIKIWAME_WRITE_GOLDEN=1 で書き直す
 */
function assertSameAsGolden(golden: URL, actual: { sent: Record<string, string>; exact: string[] }) {
  assert.equal(Object.keys(actual.sent).length + actual.exact.length, 158);
  if (process.env.MIKIWAME_WRITE_GOLDEN) {
    mkdirSync(new URL('./golden/', import.meta.url), { recursive: true });
    writeFileSync(golden, JSON.stringify(actual.sent, null, 1) + '\n');
    return;
  }
  const fixed = JSON.parse(readFileSync(golden, 'utf8')) as Record<string, string>;
  for (const id of actual.exact) delete fixed[id];
  assert.deepEqual(actual.sent, fixed);
}

test('並べ方を指定しないときの問い合わせは、変更の前と1文字も変わらない（デモサイトの記録の158問）', async () => {
  assertSameAsGolden(GOLDEN, await sentFingerprints(DEFAULT_GROUND));
});

// 「絞った一覧」は、Mac mini の計測（2026-12-19〜20）に使った問い合わせのまま固定する。36GB の確認も、同じ問い合わせで流す
test('「絞った一覧」の問い合わせは、デモサイトの記録の158問で1文字も変わらない', async () => {
  assertSameAsGolden(GOLDEN_PRUNED, await sentFingerprints({ ...DEFAULT_GROUND, layout: 'pruned' }));
});

test('並べ方を指定しないとき、state は見出しと手順の文、選択肢は要素の説明の全文になる', () => {
  const s = snap([
    C({ id: 'e1', order: 1, name: '保存', section: '編集' }),
    C({ id: 'e2', order: 2, role: 'textbox', tag: 'input', name: '商品名', value: 'マグカップ', section: '編集' }),
    C({ id: 'e3', order: 3, role: 'checkbox', tag: 'input', name: '公開する', states: ['チェックあり'] }),
  ]);
  assert.deepEqual(buildGroundingRequest(s, parseStep('「保存」をクリック'), DEFAULT_GROUND).request, {
    state: '画面: 商品の管理（/items）\n見出し: 商品の管理\nこれから行う操作: 「保存」をクリック',
    questions: {
      target: {
        type: 'choice',
        instructions: '操作「「保存」をクリック」を行うためにクリックする画面上の要素はどれか。',
        criteria: {
          e1: 'ボタン「保存」 ／ 区画: 編集',
          e2: '入力欄「商品名」 ／ 入力済み: マグカップ ／ 区画: 編集',
          e3: 'チェックボックス「公開する」 ／ チェックあり',
          none: '該当する要素がない',
        },
      },
    },
  });
});

// ---- 説明の変わらない部分と、選択肢の短い呼び名 ----

test('変わらない部分だけの説明には、入力済みの値と状態を入れない', () => {
  const c = C({ role: 'textbox', tag: 'input', name: '商品名', value: 'マグカップ', states: ['無効'], context: '商品の編集', section: '編集', region: 'ダイアログ' });
  assert.equal(describeStable(c), '入力欄「商品名」 ／ 周辺: 商品の編集 ／ 区画: 編集 ／ ダイアログ');
  assert.equal(describe(c), '入力欄「商品名」 ／ 入力済み: マグカップ ／ 周辺: 商品の編集 ／ 区画: 編集 ／ ダイアログ ／ 無効');
  // リンク先・開発者の付けた名前・選択肢は、操作しても変わらないので残す
  assert.equal(describeStable(C({ role: 'link', tag: 'a', name: 'カート', href: '/cart', hints: ['nav-cart'], region: 'ヘッダー', states: ['現在地'] })), 'リンク「カート」 → /cart ［nav-cart］ ／ ヘッダー');
  assert.equal(describeStable(C({ role: 'combobox', tag: 'select', name: '都道府県', options: ['選択してください', '北海道'], value: '北海道', states: ['展開'] })), 'プルダウン「都道府県」 ／ 選択肢: 選択してください/北海道');
});

test('選択肢の短い呼び名は役割と名前で、入力済みの値と状態はこちらに付ける', () => {
  const labels = shortLabels([
    C({ id: 'e1', name: '保存', context: '商品の編集', section: '編集' }),
    C({ id: 'e2', role: 'textbox', tag: 'input', name: '商品名', value: 'マグカップ', section: '編集' }),
    C({ id: 'e3', role: 'checkbox', tag: 'input', name: '公開する', states: ['チェックあり'], region: 'ダイアログ' }),
  ]);
  assert.deepEqual(labels, { e1: 'ボタン「保存」', e2: '入力欄「商品名」 ／ 入力済み: マグカップ', e3: 'チェックボックス「公開する」 ／ チェックあり' });
  assert.deepEqual(Object.keys(labels), ['e1', 'e2', 'e3'], '選択肢は渡した順に並ぶ');
});

test('同じ呼び名の選択肢は、周辺の文字・区画・位置を足して見分けられるようにする', () => {
  const labels = shortLabels([
    C({ id: 'd1', name: '削除', context: 'マグカップ ¥1,200' }),
    C({ id: 'd2', name: '削除', context: 'トートバッグ ¥2,400' }),
    C({ id: 'd3', name: '削除', section: '一括操作' }),
    C({ id: 'h1', role: 'link', tag: 'a', name: 'ヘルプ', region: 'ヘッダー' }),
    C({ id: 'h2', role: 'link', tag: 'a', name: 'ヘルプ', region: 'フッター' }),
    C({ id: 'q1', role: 'spinbutton', tag: 'input', name: '数量', context: 'マグカップ ¥1,200', value: '1' }),
    C({ id: 'q2', role: 'spinbutton', tag: 'input', name: '数量', context: 'トートバッグ ¥2,400', value: '2', states: ['無効'] }),
    C({ id: 'a1', name: '追加', context: '新しい商品', section: '一括操作' }),
  ]);
  assert.deepEqual(labels, {
    d1: 'ボタン「削除」 ／ 周辺: マグカップ ¥1,200',
    d2: 'ボタン「削除」 ／ 周辺: トートバッグ ¥2,400',
    d3: 'ボタン「削除」 ／ 区画: 一括操作',
    h1: 'リンク「ヘルプ」 ／ ヘッダー',
    h2: 'リンク「ヘルプ」 ／ フッター',
    q1: '数値入力欄「数量」 ／ 周辺: マグカップ ¥1,200 ／ 入力済み: 1',
    q2: '数値入力欄「数量」 ／ 周辺: トートバッグ ¥2,400 ／ 入力済み: 2 ／ 無効',
    // 1つしかない呼び名には、何も足さない
    a1: 'ボタン「追加」',
  });
});

test('呼び名も周辺の文字も同じ要素が並んでも、選択肢の呼び名は重ならない', () => {
  // 名前のないアイコンボタンは、開発者の付けた名前（アイコンの種類）を呼び名に入れる
  const icon = (id: string) => C({ id, name: '', hints: ['trash-icon'], context: '行' });
  const labels = shortLabels([icon('t1'), icon('t2'), icon('t3')]);
  assert.deepEqual(labels, {
    t1: 'ボタン「(名前なし)」 ［trash-icon］ ／ 周辺: 行',
    t2: 'ボタン「(名前なし)」 ［trash-icon］ ／ 周辺: 行（2つ目）',
    t3: 'ボタン「(名前なし)」 ［trash-icon］ ／ 周辺: 行（3つ目）',
  });
});

// ---- 絞った一覧 ----

const PRUNED: GroundOptions = { ...DEFAULT_GROUND, layout: 'pruned' };
const HEADER = '画面: 商品の管理（/items）\n見出し: 商品の管理';

/** state の「操作できる要素:」より下の行の、先頭にある要素の id */
const listedIds = (state: string): string[] => (state.split('\n操作できる要素:\n')[1] ?? '').split('\n').filter(Boolean).map((line) => line.split(' ')[0]);
const byNumber = (xs: string[]): string[] => [...xs].sort((x, y) => Number(x.slice(1)) - Number(y.slice(1)));

test('並べ方に current を指定したときも、指定しないときと同じ問い合わせになる（デモサイトの記録の158問）', async () => {
  assert.deepEqual(await sentFingerprints({ ...DEFAULT_GROUND, layout: 'current' }), await sentFingerprints(DEFAULT_GROUND));
});

test('「絞った一覧」では、state に絞った候補の一覧（変わらない部分だけ）を置き、選択肢は短い呼び名にする', () => {
  const s = snap([
    C({ id: 'e1', order: 1, name: '保存', section: '編集' }),
    C({ id: 'e2', order: 2, role: 'textbox', tag: 'input', name: '商品名', value: 'マグカップ', section: '編集' }),
    C({ id: 'e3', order: 3, role: 'checkbox', tag: 'input', name: '公開する', states: ['チェックあり'] }),
  ]);
  const want = {
    state: `${HEADER}\n操作できる要素:\ne1 ボタン「保存」 ／ 区画: 編集\ne2 入力欄「商品名」 ／ 区画: 編集\ne3 チェックボックス「公開する」`,
    questions: {
      target: {
        type: 'choice',
        instructions: '操作「「保存」をクリック」を行うためにクリックする画面上の要素はどれか。',
        criteria: { e1: 'ボタン「保存」', e2: '入力欄「商品名」 ／ 入力済み: マグカップ', e3: 'チェックボックス「公開する」 ／ チェックあり', none: '該当する要素がない' },
      },
    },
  };
  const built = buildGroundingRequest(s, parseStep('「保存」をクリック'), PRUNED);
  assert.deepEqual(built.request, want);
  assert.deepEqual(Object.keys(criteriaOf(built.request)), ['e1', 'e2', 'e3', 'none']);
  // 「該当する要素がない」を足さない設定なら、この並べ方でも足さない
  assert.deepEqual(Object.keys(criteriaOf(buildGroundingRequest(s, parseStep('「保存」をクリック'), { ...PRUNED, includeNone: false }).request)), ['e1', 'e2', 'e3']);
});

test('「絞った一覧」では、手順の文を state に入れず、質問文にだけ入れる', () => {
  const { request } = buildGroundingRequest(snap(many(20)), parseStep('「商品3を編集」をクリック'), PRUNED);
  assert.ok(!request.state.includes('「商品3を編集」をクリック'), request.state);
  assert.ok(!request.state.includes('これから行う操作'), request.state);
  assert.equal(request.questions.target.instructions, '操作「「商品3を編集」をクリック」を行うためにクリックする画面上の要素はどれか。');
});

test('「絞った一覧」の state には、絞った候補だけが画面の順に並ぶ', () => {
  const a = buildGroundingRequest(snap(many(20)), parseStep('「商品3を編集」をクリック'), PRUNED).request;
  assert.equal(choiceIds(a).length, 12);
  assert.deepEqual(listedIds(a.state), choiceIds(a));
  assert.deepEqual(choiceIds(a), byNumber(choiceIds(a)));
  // 手順ごとに絞るので、手順が違えば一覧も違う
  const b = buildGroundingRequest(snap(many(20)), parseStep('「商品15を編集」をクリック'), PRUNED).request;
  assert.notEqual(b.state, a.state);
});

test('一覧は、候補が順に並んでいなくても、画面の順に並ぶ', () => {
  const shuffled = snap([...many(20)].reverse());
  const listed = listedIds(buildGroundingRequest(shuffled, parseStep('「商品3を編集」をクリック'), PRUNED).request.state);
  assert.equal(listed.length, 12);
  assert.deepEqual(listed, byNumber(listed));
});

// ---- ground() に並べ方を渡したとき ----

// ground() でモデルに聞く形を試すので、ここから下の手順は「」を付けずに書く（「」の表記と名前が同じ要素が1つだけなら、モデルを呼ばずに選ぶため）
const hasList = (req: DecisionRequest): boolean => req.state.includes('\n操作できる要素:\n');

test('「絞った一覧」で聞いても、順位の説明は、行き先と周辺つきのくわしい説明のまま', async () => {
  const s = snap([
    C({ id: 'e1', order: 1, role: 'link', tag: 'a', name: '商品をさがす', href: '/products', context: '暮らしに、ちょうどいい道具を', section: 'おすすめ' }),
    C({ id: 'e2', order: 2, role: 'textbox', tag: 'input', name: '商品名', value: 'マグカップ', section: '編集' }),
    C({ id: 'e3', order: 3, name: '取り消す', section: '編集' }),
  ]);
  const step = parseStep('商品をさがすをクリック');
  const answer = () => ({ e1: 0.8, e2: 0.15, none: 0.05 });
  // 「いまの形」で聞いたときの順位（説明は、モデルに見せた選択肢の文字と同じ）
  const current = await ground(fake([], { answer }), s, step, DEFAULT_GROUND);
  const sent: DecisionRequest[] = [];
  const g = await ground(fake(sent, { answer }), s, step, PRUNED);
  // モデルには、指定した並べ方（一覧と、短い呼び名）で聞いている
  assert.equal(sent.length, 1);
  assert.equal(sent[0].state, `${HEADER}\n操作できる要素:\ne1 リンク「商品をさがす」 → /products ／ 周辺: 暮らしに、ちょうどいい道具を ／ 区画: おすすめ\ne2 入力欄「商品名」 ／ 区画: 編集\ne3 ボタン「取り消す」 ／ 区画: 編集`);
  assert.deepEqual(criteriaOf(sent[0]), { e1: 'リンク「商品をさがす」', e2: '入力欄「商品名」 ／ 入力済み: マグカップ', e3: 'ボタン「取り消す」', none: '該当する要素がない' });
  assert.equal(g.candidate?.id, 'e1');
  assert.equal(g.probability, 0.8);
  // 報告や、止まったときの「候補:」に出る説明は、短い呼び名にしない（どこへ行くリンクか、どの行の要素かが分かるように）
  assert.deepEqual(g.ranked.slice(0, 3), [
    { id: 'e1', p: 0.8, desc: 'リンク「商品をさがす」 → /products ／ 周辺: 暮らしに、ちょうどいい道具を ／ 区画: おすすめ' },
    { id: 'e2', p: 0.15, desc: '入力欄「商品名」 ／ 入力済み: マグカップ ／ 区画: 編集' },
    { id: 'none', p: 0.05, desc: '該当する要素がない' },
  ]);
  assert.deepEqual(g.ranked, current.ranked, '「いまの形」で聞いたときと、同じ文字');
});

test('「絞った一覧」で入力の上限を超えたと言われたら、候補を減らして聞き直す（一覧も短くなる）', async () => {
  const sent: DecisionRequest[] = [];
  const decider = fake(sent, { reject: (req) => (choiceIds(req).length > 4 ? 'fake: HTTP 400 too long' : undefined) });
  const g = await ground(decider, snap(many(20)), parseStep('商品3を編集をクリック'), PRUNED);
  assert.deepEqual(sent.map((req) => [hasList(req) ? '一覧' : 'いまの形', choiceIds(req).length]), [['一覧', 12], ['一覧', 7], ['一覧', 4]]);
  assert.deepEqual(listedIds(sent[2].state), choiceIds(sent[2]));
  assert.equal(g.considered, 4);
});

test('「絞った一覧」は、候補を4個まで減らしても収まらなければ、いまの形と同じくエラーにする', async () => {
  const sent: DecisionRequest[] = [];
  const decider = fake(sent, { reject: () => 'fake: HTTP 400 too long' });
  await assert.rejects(ground(decider, snap(many(20)), parseStep('商品3を編集をクリック'), PRUNED), /HTTP 400 too long/);
  assert.deepEqual(sent.map((req) => [hasList(req) ? '一覧' : 'いまの形', choiceIds(req).length]), [['一覧', 12], ['一覧', 7], ['一覧', 4]]);
});

test('「絞った一覧」でも、入力の上限と関係のないエラーは、聞き直さずに投げる', async () => {
  const sent: DecisionRequest[] = [];
  const decider = fake(sent, { reject: () => 'fake: HTTP 500 boom' });
  await assert.rejects(ground(decider, snap(many(20)), parseStep('商品3を編集をクリック'), PRUNED), /HTTP 500 boom/);
  assert.equal(sent.length, 1);
});

test('名前も行き先も同じリンクに確率が割れたら、「絞った一覧」でも、合わせて1つの答えとみなす', async () => {
  const s = snap([
    C({ id: 'e1', order: 1, role: 'link', tag: 'a', name: '登録はこちら', href: '/signup', region: 'ヘッダー' }),
    C({ id: 'e2', order: 2, role: 'link', tag: 'a', name: '登録はこちら', href: '/signup', section: 'はじめての方へ' }),
    C({ id: 'e3', order: 3, name: 'ログイン' }),
  ]);
  const sent: DecisionRequest[] = [];
  const g = await ground(fake(sent, { answer: () => ({ e1: 0.5, e2: 0.45, e3: 0.05 }) }), s, parseStep('登録はこちらをクリック'), PRUNED);
  // 同じ呼び名のリンクは、短い呼び名でも位置や区画で見分けている
  assert.deepEqual(criteriaOf(sent[0]), { e1: 'リンク「登録はこちら」 ／ ヘッダー', e2: 'リンク「登録はこちら」 ／ 区画: はじめての方へ', e3: 'ボタン「ログイン」', none: '該当する要素がない' });
  assert.equal(g.candidate?.id, 'e1');
  assert.ok(Math.abs(g.probability - 0.95) < 1e-9, String(g.probability));
  assert.ok(Math.abs(g.margin - 0.9) < 1e-9, String(g.margin));
  // 順位の説明は、並べ方に依らず、行き先つきのくわしい説明
  assert.deepEqual(g.ranked.map((r) => r.desc), ['リンク「登録はこちら」 → /signup ／ ヘッダー', 'ボタン「ログイン」', '該当する要素がない']);
});
