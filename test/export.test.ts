import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locatorCode, scenarioCode } from '../src/export.ts';
import type { StepRecord } from '../src/record.ts';
import type { ScenarioResult } from '../src/runner.ts';
import { parseStep } from '../src/steps.ts';

const rec = (index: number, text: string, extra: Partial<StepRecord> = {}): StepRecord => ({
  index, text, kind: parseStep(text).kind, step: parseStep(text), status: 'passed', via: 'model', modelCalls: 1, modelMs: 1, totalMs: 1, url: '', ...extra,
});

test('ロケータのコード', () => {
  assert.equal(locatorCode({ by: 'role', role: 'button', name: "it's" }), "page.getByRole('button', { name: 'it\\'s', exact: true })");
  assert.equal(locatorCode({ by: 'css', selector: '#qty' }), "page.locator('#qty')");
  // 欄の途中の語で決めた行は、語の区切りまで見る関数で探す
  assert.equal(locatorCode({ by: 'roleIn', container: 'article.card', hasText: 'イヤホン', role: 'button', name: 'カートに追加' }), "(await rowOf(page.locator('article.card'), 'イヤホン')).getByRole('button', { name: 'カートに追加', exact: true })");
  assert.equal(locatorCode({ by: 'roleIn', container: 'tr', hasText: '商品1', cell: true, role: 'button', name: '削除' }), "page.locator('tr').filter({ has: page.getByText('商品1', { exact: true }) }).getByRole('button', { name: '削除', exact: true })");
});

test('シナリオを Playwright Test のコードにする', () => {
  const r: ScenarioResult = {
    name: '購入', file: 'scenarios/x.yaml', url: '/', tags: [], status: 'passed', skipped: [], durationMs: 1,
    steps: [
      rec(0, 'ヘッダーのログインをクリック', {
        strategy: { by: 'role', role: 'link', name: 'ログイン' },
        dismissals: [{ dialog: 'Cookieの利用について', dialogRole: 'dialog', button: 'すべて同意する', strategy: { by: 'role', role: 'button', name: 'すべて同意する' } }],
      }),
      rec(1, 'メールアドレスに「a@b.c」と入力', { strategy: { by: 'label', text: 'メールアドレス' } }),
      rec(2, '都道府県で「東京都」を選択', { strategy: { by: 'css', selector: '#pref' }, operation: { by: 'select', option: '東京都' } }),
      rec(3, '利用規約に同意する', { strategy: { by: 'css', selector: '#agree' }, operation: { by: 'toggle', on: true } }),
      rec(4, '確認: 注文が完了している', { via: 'model' }),
      rec(5, '「ありがとう」と表示されている', { via: 'direct' }),
      rec(6, 'URLが「/orders」を含む', { via: 'direct' }),
    ],
  };
  const code = scenarioCode(r);
  assert.match(code, /\{ role: 'dialog', title: 'Cookieの利用について', own: true, buttons: \(box\) => \[\[box\.getByRole\('button', \{ name: 'すべて同意する', exact: true \}\)\]\] \},\n  \];\n  await closePopups\(page, popups\);/);
  assert.match(code, /page\.getByRole\('link', \{ name: 'ログイン', exact: true \}\)\.click\(\);/);
  assert.match(code, /getByLabel\('メールアドレス', \{ exact: true \}\)\.fill\('a@b\.c'\);/);
  assert.match(code, /locator\('#pref'\)\.selectOption\(\{ label: '東京都' \}\);/);
  assert.match(code, /await setCheck\(page\.locator\('#agree'\), true\);/);
  assert.match(code, /await judge\(page, '注文が完了している'\);/);
  assert.match(code, /await seeText\(page, 'ありがとう'\);/);
  assert.match(code, /await expect\.poll\(\(\) => readable\(page\.url\(\)\)\)\.toContain\('\/orders'\);/);
});

test('題も文もないポップアップ（アイコンだけのもの）も、題も文もないものだけを閉じる', () => {
  const step = { index: 0, text: '「保存」をクリック', kind: 'click', step: parseStep('「保存」をクリック'), status: 'passed', via: 'label', modelCalls: 0, modelMs: 0, totalMs: 1, url: '/', strategy: { by: 'role', role: 'button', name: '保存' }, dismissals: [{ dialog: '', dialogRole: 'dialog', button: '', strategy: { by: 'css', selector: '#x' } }] };
  const code = scenarioCode({ name: 'x', file: 'x.yaml', url: '/', tags: [], status: 'passed', skipped: [], durationMs: 1, steps: [step] } as unknown as ScenarioResult);
  assert.match(code, /\/\/ 実行中に出た、題も文もないダイアログは、出たら閉じる\n  const popups: Popup\[\] = \[\n    \{ role: 'dialog', title: '', own: true, buttons: \(box\) => \[\[box\.locator\('#x'\)\]\] \},/);
});

test('本体が透明なチェックボックスは、見えている箱を押すコードにする（手前に別の要素が重なる作りでは、check() で押せない）', () => {
  const r: ScenarioResult = {
    name: '行を選ぶ', file: 'scenarios/r.yaml', url: '/', tags: [], status: 'passed', skipped: [], durationMs: 1,
    steps: [rec(0, '「営業日報」の行にチェックを入れる', { strategy: { by: 'css', selector: '#row1' }, operation: { by: 'toggle', on: true, skin: 2 } })],
  };
  const code = scenarioCode(r);
  assert.match(code, /await setCheck\(page\.locator\('#row1'\), true, \(box\) => box\.locator\('xpath=\.\.\/\.\.'\)\.click\(\)\);/);
});

test('待つ手順は、待つ上限を付けた確かめとして書き出す', () => {
  const r: ScenarioResult = {
    name: '待つ', file: 'scenarios/w.yaml', url: '/', tags: [], status: 'passed', skipped: [], durationMs: 1,
    steps: [rec(0, '「完了」と表示されるまで60秒待つ', { via: 'direct' }), rec(1, '「読み込み中」が消えるまで待つ', { via: 'direct' }), rec(2, '「完了」と表示されている', { via: 'direct' })],
  };
  const code = scenarioCode(r);
  assert.match(code, /await seeText\(page, '完了', \{ timeout: 60000 \}\);/);
  assert.match(code, /await noText\(page, '読み込み中', \{ timeout: 30000 \}\);/);
  assert.match(code, /await seeText\(page, '完了'\);/);
});

test('環境変数と乱数は、値を埋め込まずに実行時に作る式で書き出す', () => {
  const r: ScenarioResult = {
    name: '会員登録', file: 'scenarios/x.yaml', url: '/register', tags: [], status: 'passed', skipped: [], durationMs: 1,
    steps: [
      rec(0, 'パスワードに「{{env.SHOP_PASSWORD}}」と入力', { strategy: { by: 'label', text: 'パスワード' } }),
      rec(1, 'メールアドレスに「user-abc@example.com」と入力', { strategy: { by: 'label', text: 'メールアドレス' }, source: parseStep('メールアドレスに「{{random.email}}」と入力') }),
      rec(2, '「user-abc@example.com」と表示されている', { via: 'direct', source: parseStep('「{{random.email}}」と表示されている') }),
      rec(3, 'お名前に「会員{{random.id}}」と入力', { strategy: { by: 'label', text: 'お名前' }, step: parseStep('お名前に「会員k9x1」と入力'), source: parseStep('お名前に「会員{{random.id}}」と入力') }),
    ],
  };
  r.steps[0].source = r.steps[0].step;
  const code = scenarioCode(r);
  assert.match(code, /getByLabel\('パスワード', \{ exact: true \}\)\.fill\(env\('SHOP_PASSWORD'\)\);/);
  assert.match(code, /getByLabel\('メールアドレス', \{ exact: true \}\)\.fill\(random\.email\);/);
  assert.match(code, /await seeText\(page, random\.email\);/);
  assert.match(code, /getByLabel\('お名前', \{ exact: true \}\)\.fill\(`会員\$\{random\.id\}`\);/);
  // 乱数はテストの初めに1回だけ作り、コメントの手順もコードと同じ書き方にする
  assert.equal(code.match(/const random = /g)?.length, 1);
  assert.match(code, /\/\/ 2\. メールアドレスに「\{\{random\.email\}\}」と入力/);
  assert.ok(!code.includes('user-abc') && !code.includes('k9x1'));
});

test('ロケータに {{env.NAME}} が入っていれば、書き出したコードは実行時に環境変数を読む', () => {
  assert.equal(locatorCode({ by: 'roleIn', container: 'li', hasText: '{{env.WORD}}', role: 'button', name: '削除' }), "(await rowOf(page.locator('li'), env('WORD'))).getByRole('button', { name: '削除', exact: true })");
  assert.equal(locatorCode({ by: 'role', role: 'link', name: '{{env.WORD}} さん' }), "page.getByRole('link', { name: `${env('WORD')} さん`, exact: true })");
});

test('区画・欄を指定した文字の確かめは、mikiwame と同じ読み方の関数を添えて書き出す', async () => {
  const { exportRun } = await import('../src/export.ts');
  const { SCOPED_TEXT_SOURCE } = await import('../src/text.ts');
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  // 添える関数は、そのまま JavaScript として読める
  assert.doesNotThrow(() => new Function(`return (${SCOPED_TEXT_SOURCE})`));
  const r: ScenarioResult = {
    name: '欄', file: 'scenarios/scope.yaml', url: '/', tags: [], status: 'passed', skipped: [], durationMs: 1,
    steps: [rec(0, '「状態」の欄に「完了」と表示されるまで60秒待つ', { via: 'direct' }), rec(1, '［審査の結果］に「未」が表示されていない', { via: 'direct' })],
  };
  const dir = mkdtempSync(join(tmpdir(), 'jev-export-scope-'));
  try {
    const [file] = exportRun({ scenarios: [r], model: 'm', startedAt: 't', baseUrl: 'http://x' } as never, dir);
    const code = readFileSync(file, 'utf8');
    assert.match(code, /import \{ test, expect, type Page, type Request, type Frame \} from '@playwright\/test';/);
    assert.match(code, /const readPage = /);
    assert.match(code, /await seeText\(page, '完了', \{ in: '状態', timeout: 60000 \}\);/);
    assert.match(code, /await noText\(page, '未', \{ in: '審査の結果' \}\);/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('画面や手順の文に改行の類（\\r・\\u2028・\\u2029・\\n）が入っていても、書き出したコードの注釈が切れてコードにならない', async () => {
  const { Script } = await import('node:vm');
  const { stripTypeScriptTypes } = await import('node:module');
  const evil = (sep: string) => `お知らせ${sep}INJECTED();//`;
  const r: ScenarioResult = {
    name: `購入${'\r'}INJECTED();//`, file: 'scenarios/x.yaml', url: '/', tags: [], status: 'passed', durationMs: 1,
    skipped: [evil('\n'), evil('\u2028')],
    steps: [
      rec(0, `「ログイン」をクリック${'\r'}INJECTED()//`, {
        strategy: { by: 'role', role: 'link', name: 'ログイン' },
        dismissals: [{ dialog: evil('\n'), dialogRole: 'dialog', button: '閉じる', strategy: { by: 'role', role: 'button', name: `閉じる${'\r'}x` } }],
      }),
      rec(1, `「次へ」をクリック${'\u2028'}INJECTED()//`, { strategy: { by: 'role', role: 'button', name: '次へ' } }),
      rec(2, `「戻る」をクリック${'\u2029'}INJECTED()//`, { strategy: { by: 'role', role: 'button', name: '戻る' } }),
    ],
  };
  const code = scenarioCode(r);
  // JavaScript の行の終わり（\r\n・\r・\n・\u2028・\u2029）で分けて、差し込んだ呼び出しで始まる行がないこと
  const lines = code.split(/\r\n|[\r\n\u2028\u2029]/);
  assert.deepEqual(lines.filter((l) => l.trim().startsWith('INJECTED')), [], code);
  // 書き出したコードは、そのまま構文として読める（実行はしない）
  assert.doesNotThrow(() => new Script(stripTypeScriptTypes(`(async () => { ${code} })`)), code);
});

const scenario = (steps: StepRecord[], extra: Partial<ScenarioResult> = {}): ScenarioResult => ({ name: 'x', file: 'scenarios/x.yaml', url: '/', tags: [], status: 'passed', skipped: [], durationMs: 1, steps, ...extra });

test('操作のあとは、次の手順の前にいつも、画面が落ち着くのを待つ。確かめが続くときは、1回だけ待つ', () => {
  const click = (i: number) => rec(i, '「次へ」をクリック', { strategy: { by: 'role', role: 'button', name: '次へ' } });
  const code = scenarioCode(scenario([click(0), click(1), rec(2, '「完了」と表示されている', { via: 'direct' }), rec(3, 'URLが「/done」を含む', { via: 'direct' })]));
  const lines = code.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//'));
  assert.deepEqual(lines.slice(1, -1).map((l) => (l.match(/settled|goto|click|seeText|readable/) ?? [l])[0]), ['goto', 'settled', 'click', 'settled', 'click', 'settled', 'seeText', 'readable']);
});

test('書き出せなかった手順があれば、動かさないテストにして、理由を書く', () => {
  const code = scenarioCode(scenario([rec(0, '「保存」が押せない', { via: 'model' }), rec(1, '「済」と表示されている', { via: 'direct' })]));
  assert.match(code, /^\/\/ 書き出せなかった手順があるので、動かさない（ロケータを書き足して、test に直す）: 1\. 「保存」が押せない（要素を1つに決めるロケータが、記録されていない）\ntest\.fixme\('x', /);
  assert.match(code, /\/\/ 書き出せなかった: 要素を1つに決めるロケータが、記録されていない/);
  assert.match(scenarioCode(scenario([rec(0, '「A」を「B」にドラッグする', { strategy: { by: 'css', selector: '#a' } })])), /test\.fixme\(.*[^]*書き出せなかった: 落とす先を1つに決めるロケータが、記録されていない/);
});

test('長く待つ手順があれば、テストの時間の上限を、待つぶんだけ延ばす', () => {
  const code = scenarioCode(scenario([rec(0, '「完了」と表示されるまで60秒待つ', { via: 'direct' }), rec(1, '3秒待つ', { via: 'direct' })]));
  assert.match(code, /if \(test\.info\(\)\.timeout\) test\.setTimeout\(test\.info\(\)\.timeout \+ 63000\);/);
  assert.doesNotMatch(scenarioCode(scenario([rec(0, '「完了」と表示されている', { via: 'direct' })])), /setTimeout/);
});

test('サイトの環境変数に道筋まで入っていても、「/… を開く」は、サイトの頭から開く', () => {
  const code = scenarioCode(scenario([rec(0, '/y を開く', { via: 'direct' })], { url: 'http://{{env.HOST}}/x' }));
  assert.match(code, /page\.goto\(destination\(page, '\/y', new URL\(`http:\/\/\$\{env\('HOST'\)\}\/x`, baseURL\)\)/);
});

test('一部だけ流して書き出すと、なくなるテストを知らせる。別のシナリオから書き出した同じ名前のファイルには、上書きしない', async () => {
  const { exportRun } = await import('../src/export.ts');
  const { readFileSync } = await import('node:fs');
  const { projectTmp } = await import('./project-tmp.ts');
  const dir = projectTmp('export-lost-');
  const said: string[] = [];
  const write = (file: string, names: string[]) => exportRun({ scenarios: names.map((name) => scenario([rec(0, '「済」と表示されている', { via: 'direct' })], { name, file })), model: 'm', startedAt: 't', baseUrl: 'http://x', viewport: { width: 800, height: 600 } } as never, dir, (l) => said.push(l));
  const [out] = write('a/login.yaml', ["it's", 'ログアウト', 'ログイン']);
  assert.deepEqual(said, []);
  assert.match(readFileSync(out, 'utf8'), /use\.locale と use\.viewport で記録時に合わせる（.*記録時: ja-JP、800x600）/);
  write('a/login.yaml', ['ログイン']);
  assert.match(said.join(), /login\.spec\.ts に前に書き出した2本（it's、ログアウト）は、今回の結果にないので、なくなった/);
  assert.throws(() => write('b/login.yaml', ['ログイン']), /login\.spec\.ts は、別のシナリオ（a\/login\.yaml）から書き出したファイルなので、上書きしない/);
});
