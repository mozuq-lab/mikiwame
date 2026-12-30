// 結果に残す文から、環境変数の値を {{env.NAME}} に戻す（切り詰められて、先頭だけ残った値も）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { httpErrorText } from '../src/incidents.ts';
import { redactRecord } from '../src/play.ts';
import type { StepRecord } from '../src/record.ts';
import { createRedactor } from '../src/redact.ts';
import { parseStep } from '../src/steps.ts';

const KEY = 'sk-test-0123456789abcdefghijklmnopqrstuvwxyz-END';
const r = createRedactor(['KEY', 'WORD', 'SHORT'], { KEY, WORD: 'himitsu word@77', SHORT: 'abc' });

test('値の全体と、URL の中で % の形に書き換わった値を戻す。4字に満たない値は、誤って置き換えるので扱わない', () => {
  for (const f of [r.exact, r.text, r.clipped]) {
    assert.equal(f(`入力「${KEY}」`), '入力「{{env.KEY}}」');
    assert.equal(f('/products?q=himitsu%20word@77&x=himitsu+word%4077'), '/products?q={{env.WORD}}&x={{env.WORD}}');
    assert.equal(f('abc の画面'), 'abc の画面');
  }
});

test('URL の中での書き換わり方は、入れ方（フォーム・encodeURIComponent・そのまま）で違うので、どの形も戻す', () => {
  for (const v of ['fakePass!2026', "fake'Pass(9)~x*", 'fake Pass@9', 'ひみつ#の値&=+', 'a|b^c"d<e>`f', '100%の力']) {
    const to = createRedactor(['V'], { V: v });
    const u = (set: (u: URL) => void) => {
      const x = new URL('http://localhost/a');
      set(x);
      return x.href;
    };
    const urls = {
      form: u((x) => (x.search = new URLSearchParams([['q', v]]).toString())),
      component: u((x) => (x.search = `q=${encodeURIComponent(v)}`)),
      componentPath: u((x) => (x.pathname = `/p/${encodeURIComponent(v)}`)),
      hash: u((x) => (x.hash = `q=${encodeURIComponent(v)}`)),
      ...(/[#&]/.test(v) ? {} : { raw: u((x) => (x.search = `q=${v}`)), rawPath: u((x) => (x.pathname = `/p/${v}`)) }),
      rawHash: u((x) => (x.hash = `q=${v}`)),
    };
    for (const [how, url] of Object.entries(urls)) for (const f of [to.exact, to.text, to.clipped]) assert.match(f(url), /(q=|\/p\/)\{\{env\.V\}\}$/, `${v} ${how} ${url}`);
  }
});

test('「…」で切り詰められた値の先頭も戻す', () => {
  assert.equal(r.text(`入力済み: ${KEY.slice(0, 15)}… ／ メイン`), '入力済み: {{env.KEY}}… ／ メイン');
  assert.equal(r.text('GET /api?token=sk-t…（2回）'), 'GET /api?token={{env.KEY}}…（2回）');
  // ロケータに使う文字は、切り詰めていないので、画面の「…」をそのまま残す
  assert.equal(r.exact('sk-test…'), 'sk-test…');
});

test('印を付けずに切り詰めた値の先頭は、切れ目の形で終わる長いものだけを戻す', () => {
  assert.equal(r.clipped(`［入力済み: ${KEY.slice(0, 30)}］`), '［入力済み: {{env.KEY}}］');
  assert.equal(r.clipped(KEY.slice(0, 30)), '{{env.KEY}}');
  assert.equal(r.clipped('sk-test で始まる鍵'), 'sk-test で始まる鍵');
  assert.equal(r.clipped(`${KEY.slice(0, 20)}ZZZ`), `${KEY.slice(0, 20)}ZZZ`, '続きが違う文字は、別の値');
});

test('ほかの値を含む値は、長いほうから戻す', () => {
  const two = createRedactor(['USER', 'MAIL'], { USER: 'taro', MAIL: 'taro@example.com' });
  assert.equal(two.text('taro@example.com と taro'), '{{env.MAIL}} と {{env.USER}}');
});

test('環境変数でない秘密の値（Cookie）も、決めた印に戻す。切り詰められた先頭も同じ', () => {
  const c = createRedactor([], {}, [{ value: 'sess-0123456789abcdef', mark: '［伏せた値］' }]);
  assert.equal(c.clipped('Cookie: sess-0123456789abcdef です'), 'Cookie: ［伏せた値］ です');
  assert.equal(c.clipped('本文: sess-012…'), '本文: ［伏せた値］…');
  assert.equal(c.clipped('入力済み: sess-01234567'), '入力済み: ［伏せた値］');
});

test('手順の記録は、画面の文が入るどの項目からも値を消す。手順・種類を表す語・仮置きのロケータの実体は変えない', () => {
  const strategy = { by: 'role', role: 'option', name: KEY } as const;
  const rec: StepRecord = {
    index: 0, text: '「{{env.KEY}}」を選ぶ', kind: 'select', step: parseStep('「鍵」で「{{env.KEY}}」を選ぶ'), status: 'passed', via: 'model', modelCalls: 1, modelMs: 1, totalMs: 1,
    url: `/x?k=${KEY}`, chosen: `選択欄「鍵」 ／ 入力済み: ${KEY.slice(0, 15)}…`, strategy, locator: `role=${KEY}`, model: 'm', rewrite: `「${KEY}」をクリック`,
    operation: { by: 'pick', option: KEY, strategy, opened: true, typed: false },
    alternatives: [{ desc: `ボタン「${KEY}」`, p: 0.1 }], warnings: [`「${KEY}」を選んだ`], incidents: { lines: [`GET /?k=${KEY}`], count: 1 },
    browserDialogs: [{ type: 'prompt', message: KEY, answer: `OK（${KEY}）` }],
    dismissals: [{ dialog: KEY, dialogRole: 'dialog', button: KEY, strategy }],
  };
  redactRecord(rec, r);
  const out = JSON.stringify(rec);
  assert.ok(!out.includes(KEY.slice(0, 12)), out);
  assert.deepEqual(rec.operation, { by: 'pick', option: '{{env.KEY}}', strategy: { by: 'role', role: 'option', name: '{{env.KEY}}' }, opened: true, typed: false });
  assert.equal(strategy.name, KEY);
});

test('長いダイアログの文を切った所に、値の先頭が残っていても戻す', () => {
  const cut = `${'あ'.repeat(980)} ${KEY}`.slice(0, 1000);
  const step = parseStep('「開く」をクリック');
  const rec: StepRecord = { index: 0, text: step.text, step, kind: 'click', status: 'passed', via: 'model', totalMs: 1, modelCalls: 0, modelMs: 0, url: '/', name: KEY, dismissals: [{ dialog: cut, dialogRole: 'dialog', text: cut, button: '閉じる' }] };
  redactRecord(rec, r);
  assert.ok(!JSON.stringify(rec).includes(KEY.slice(0, 12)), JSON.stringify(rec).slice(-200));
  assert.equal(rec.name, '{{env.KEY}}');
});

test('値が道筋付きの URL でも、同じホストの別の画面の URL は書き換えない（値の全体に戻すと、別の URL になる）', () => {
  const r = createRedactor(['U'], { U: 'http://Shop.example.test:8080/app/login' });
  for (const f of [r.text, r.exact, r.clipped]) {
    assert.equal(f('a[href="http://shop.example.test:8080/cart"]'), 'a[href="http://shop.example.test:8080/cart"]');
    assert.equal(f('http://shop.example.test:8080/app/login を開けない'), '{{env.U}} を開けない');
  }
});

test('URL のホストに入れた値は、ブラウザが小文字にするので、ホストの所だけ、小文字になった形も戻す', () => {
  const opened = (v: string, url: string) => createRedactor(['H'], { H: v }).text(`${new URL(url).toString()} を開けない`);
  assert.equal(opened('Tenant-Himitsu42', 'http://Tenant-Himitsu42.example.test/a'), 'http://{{env.H}}.example.test/a を開けない');
  assert.equal(opened('Himitsu_Host.localhost:8080', 'http://Himitsu_Host.localhost:8080/a'), 'http://{{env.H}}/a を開けない');
  assert.equal(opened('http://Himitsu-Host.localhost:8080', 'http://Himitsu-Host.localhost:8080/a'), '{{env.H}}/a を開けない');
  assert.equal(opened('http://Himitsu-Host.localhost/', 'http://Himitsu-Host.localhost/'), '{{env.H}} を開けない');
  assert.equal(opened('ひみつ.example', 'http://ひみつ.example/a'), 'http://{{env.H}}/a を開けない');
  assert.equal(createRedactor(['H'], { H: 'Tenant-Himitsu42' }).exact(new URL('http://Tenant-Himitsu42.test/').origin), 'http://{{env.H}}.test');
  // ?next= の中の URL、切り詰めた URL、:// のない「ホスト/道筋」でも
  const host = createRedactor(['H'], { H: 'Tenant-Himitsu42' });
  assert.equal(host.text('/login?next=http%3A%2F%2Ftenant-himitsu42.example.test%3A8080%2Fa'), '/login?next=http%3A%2F%2F{{env.H}}.example.test%3A8080%2Fa');
  assert.equal(host.text('/login?next=http%253a%252f%252ftenant-himitsu42.example.test'), '/login?next=http%253a%252f%252f{{env.H}}.example.test');
  assert.equal(host.text('「http://tenant-himitsu4…」'), '「http://{{env.H}}…」');
  assert.equal(host.clipped('リンク先 http://tenant-himitsu4'), 'リンク先 http://{{env.H}}');
  assert.equal(host.text(httpErrorText(500, 'GET', 'http://Tenant-Himitsu42.example.test/api', 'http://localhost/')), 'HTTP 500: GET http://{{env.H}}.example.test/api');
  // ホストでない所にある、小文字の同じ語は、別の文字（ふつうの語を値にした環境変数で、ロケータを書き換えると、書き出したテストが落ちる）
  const admin = createRedactor(['U'], { U: 'Admin' });
  for (const text of ['admin', 'admin-menu', 'http://example.test/admin?x=admin', 'user@admin.example']) for (const f of [admin.text, admin.exact, admin.clipped]) assert.equal(f(text), text);
});

test('CSS で大文字や先頭だけ大文字に見せた値も戻す。ふつうの語だけの値は、画面のほかの語と区別できないので、そのままの形だけ', () => {
  const mail = createRedactor(['MAIL', 'ROLE'], { MAIL: 'hanako.yamada@example.test', ROLE: 'administrator' });
  assert.equal(mail.exact('HANAKO.YAMADA@EXAMPLE.TEST さん'), '{{env.MAIL}} さん');
  assert.equal(mail.exact('Hanako.Yamada@Example.Test さん'), '{{env.MAIL}} さん');
  assert.equal(mail.exact('Administrator の一覧'), 'Administrator の一覧');
  assert.equal(mail.exact('administrator の一覧'), '{{env.ROLE}} の一覧');
});

test('値が変数の名前と、大文字小文字だけの違いでも（TEST_USER=test_user）、もう入れた印を書き換えない。何度当てても同じ', () => {
  const r = createRedactor(['TEST_USER', 'TEST_USER_2', 'TEST_PASSWORD'], { TEST_USER: 'test_user', TEST_USER_2: 'test_user_2', TEST_PASSWORD: 'Test_Password' });
  for (const f of [r.exact, r.text, r.clipped]) {
    const once = f('test_user と test_user_2 と TEST_USER_2 と Test_Password と http://a.test/?u=test_user');
    assert.equal(once, '{{env.TEST_USER}} と {{env.TEST_USER_2}} と {{env.TEST_USER_2}} と {{env.TEST_PASSWORD}} と http://a.test/?u={{env.TEST_USER}}');
    assert.equal(f(once), once);
  }
  // 名前と、大文字小文字まで同じ値、ほかの変数の名前に含まれる値
  const same = createRedactor(['USER1', 'USER1_PW'], { USER1: 'USER1', USER1_PW: 'himitsu-77' });
  assert.equal(same.exact(same.exact('USER1 と himitsu-77')), '{{env.USER1}} と {{env.USER1_PW}}');
});

test('大文字小文字の違う形が切り詰められて、先頭だけ残っていても戻す', () => {
  const mail = createRedactor(['MAIL'], { MAIL: 'hanako.yamada@example.test' });
  assert.equal(mail.text('「HANAKO.YAMA…」'), '「{{env.MAIL}}…」');
  assert.equal(mail.clipped('入力済み: Hanako.Yamada@E'), '入力済み: {{env.MAIL}}');
});

test('JSON の形で書かれた値（引用符などの前に、逆斜線が付く）も戻す', () => {
  const v = 'pa"ss-w0rd\\77';
  const r = createRedactor(['PW'], { PW: v });
  assert.equal(r.text(`だめ ${JSON.stringify({ u: v })}`), 'だめ {"u":"{{env.PW}}"}');
});

test('切り詰めた名前から作った、書き方の案に、値の先頭が残るときは、案を出さない', () => {
  const step = parseStep('「開く」をクリック');
  const make = (rewrite: string): StepRecord => ({ index: 0, text: step.text, step, kind: 'click', status: 'passed', via: 'model', totalMs: 1, modelCalls: 0, modelMs: 0, url: '/', rewrite });
  const [cut, whole] = [make(`「${'あ'.repeat(50)} ${KEY.slice(0, 28)}」をクリック`), make(`「${KEY} を開く」をクリック`)];
  for (const rec of [cut, whole]) redactRecord(rec, r);
  assert.equal(cut.rewrite, undefined);
  assert.equal(whole.rewrite, '「{{env.KEY}} を開く」をクリック');
});
