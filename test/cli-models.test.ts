// コマンドラインの、モデルの点検と待ち時間（偽の Ollama を使う）

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from './helpers/cli.ts';
import { HANG, fakeOllama } from './helpers/fake-ollama.ts';

let dir: string;
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'mikiwame-cli-'));
});
after(() => rmSync(dir, { recursive: true, force: true }));

const cli = (args: string[], env: Record<string, string> = {}) => runCli(dir, args, env);

function yaml(name: string, body: string): string {
  const f = join(dir, name);
  writeFileSync(f, body);
  return f;
}

const LOGIN = `name: ログインする
url: /
cookies: { consent: all }
steps:
  - ヘッダーのログインをクリック
  - メールアドレスに「taro@example.com」と入力
  - パスワードに「password123」と入力
  - ログインボタンを押す
  - 「存在しない文字列XYZ」と表示されている
`;

test('モデルを同時に載せられない構成では、理由と直し方を出して、実行せずに終了コード1で止まる', async () => {
  const o = await fakeOllama({ capacity: 1 });
  try {
    const f = yaml('pre.yaml', LOGIN);
    const t0 = Date.now();
    const r = await cli(['run', f, '--demo', '--model', 'm1>m2', '--embed', 'none', '--report', join(dir, 'pre')], { MIKIWAME_OLLAMA_URL: o.url });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /✗ モデルを同時に載せられません：m2 を読み込むと m1 が外れます/);
    assert.match(r.stderr, /1段だけで動かす: --model m1/);
    assert.ok(Date.now() - t0 < 15_000);
    assert.ok(!existsSync(join(dir, 'pre', 'results.json')), '実行していない');
  } finally {
    o.close();
  }
});

test('run --json では、点検で止まった理由を標準出力の JSON でも返す', async () => {
  const o = await fakeOllama({ capacity: 1 });
  try {
    const r = await cli(['run', yaml('pre2.yaml', LOGIN), '--demo', '--model', 'm1>m2', '--embed', 'none', '--report', join(dir, 'pre2'), '--json'], { MIKIWAME_OLLAMA_URL: o.url });
    assert.equal(r.code, 1);
    const out = JSON.parse(r.stdout);
    assert.equal(out.ok, false);
    assert.match(out.error, /モデルを同時に載せられません/);
  } finally {
    o.close();
  }
});

test('点検で止まったら、前の回の要約を残さず、止まった理由を summary.json に書く（--json を付けなくても）', async () => {
  const o = await fakeOllama({ capacity: 1 });
  try {
    // 前の回は全部通っていた
    const report = join(dir, 'pre-stale');
    mkdirSync(report, { recursive: true });
    writeFileSync(join(report, 'summary.json'), JSON.stringify({ ok: true, failures: [], weakPasses: [] }));
    const r = await cli(['run', yaml('pre-stale.yaml', LOGIN), '--demo', '--model', 'm1>m2', '--embed', 'none', '--report', report], { MIKIWAME_OLLAMA_URL: o.url });
    assert.equal(r.code, 1);
    const s = JSON.parse(readFileSync(join(report, 'summary.json'), 'utf8'));
    assert.equal(s.ok, false);
    assert.match(s.error, /^✗ モデルを同時に載せられません：m2 を読み込むと m1 が外れます/);
    assert.match(s.error, /詳しく調べる: mikiwame doctor/);
  } finally {
    o.close();
  }
});

test('--load-timeout で、読み込みを待つ時間を変えられる', async () => {
  const o = await fakeOllama({ hang: ['m1'] });
  try {
    const r = await cli(['run', yaml('pre3.yaml', LOGIN), '--demo', '--model', 'm1', '--embed', 'none', '--load-timeout', '1', '--report', join(dir, 'pre3')], { MIKIWAME_OLLAMA_URL: o.url });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /✗ モデル m1 の読み込みが 1 秒で終わりません/);
  } finally {
    o.close();
  }
});

test('--model-timeout で、読み込みが済んだあとの問い合わせを待つ時間を変えられる', async () => {
  // 読み込み（最初の1問）には答え、そのあとの問い合わせには答えないモデル
  const o = await fakeOllama({ answer: (_m, body) => (body.state === 'warmup' ? { w: { type: 'noul', noul: 0.9 } } : HANG) });
  try {
    const f = yaml('slow.yaml', 'name: 答えないモデル\nurl: /\ncookies: { consent: all }\nsteps:\n  - ヘッダーのログインをクリック\n');
    const r = await cli(['run', f, '--demo', '--model', 'm1', '--embed', 'none', '--model-timeout', '1', '--no-cache', '--json', '--report', join(dir, 'slow')], { MIKIWAME_OLLAMA_URL: o.url });
    assert.equal(r.code, 1);
    const [failure] = JSON.parse(r.stdout).failures;
    assert.equal(failure.step.failure, 'model-timeout');
    assert.match(failure.step.error, /m1 が 1 秒以内に答えません/);
  } finally {
    o.close();
  }
});

test('--model-timeout 16.1 のような小数の秒や、--load-timeout 9999999 のような長い秒でも、「接続できません」にならない', async () => {
  const o = await fakeOllama();
  try {
    const r = await cli(['doctor', '--model', 'm1>m2', '--embed', 'emb', '--model-timeout', '16.1', '--load-timeout', '9999999', '--json'], { MIKIWAME_OLLAMA_URL: o.url });
    assert.equal(JSON.parse(r.stdout).ok, true, r.stdout + r.stderr);
    assert.equal(r.code, 0);
  } finally {
    o.close();
  }
});

test('run は、2段目が答えなくても1段目の答えで続け、通った手順の注意と、実行全体の注意を要約に出す', async () => {
  // 1段目は先頭の候補を 0.6 で選び（迷っているので2段目に回る）、2段目は読み込みのあとは答えない
  const o = await fakeOllama({
    answer: (model, body) => {
      if (body.state === 'warmup') return { w: { type: 'noul', noul: 0.9 } };
      if (model === 'm2') return HANG;
      return Object.fromEntries(Object.entries(body.questions).map(([k, q]) => {
        const keys = Object.keys((q.criteria ?? {}) as Record<string, string>);
        return [k, { type: 'choice', choice: keys[0], probabilities: Object.fromEntries(keys.map((id, i) => [id, i === 0 ? 0.6 : 0.4 / (keys.length - 1)])), confidence: 0.6 }];
      }));
    },
  });
  try {
    const f = yaml('goes-on.yaml', 'name: 2段目が答えない\nurl: /login\ncookies: { consent: all }\nsteps:\n  - メールの欄に「taro@example.com」と入力\n');
    const r = await cli(['run', f, '--demo', '--model', 'm1>m2', '--embed', 'none', '--model-timeout', '1', '--no-cache', '--json', '--report', join(dir, 'goes-on')], { MIKIWAME_OLLAMA_URL: o.url });
    const s = JSON.parse(r.stdout);
    assert.equal(s.ok, true, r.stdout + r.stderr);
    assert.deepEqual(s.weakPasses[0].why.filter((w: string) => w.startsWith('2段目')), ['2段目のモデル（m2）が答えなかったので、1段目の答えで進めた']);
    assert.deepEqual(s.notes, ['2段目のモデル（m2）が1回答えなかった（その問いは、1段目の答えで進めた）。続くなら mikiwame doctor で確かめる']);
    assert.match(r.stderr, /⚠ 2段目のモデル（m2）が1回答えなかった/);
  } finally {
    o.close();
  }
});

test('doctor は、動かせるとき終了コード0、動かせないとき1。--json で同じ内容を返す', async () => {
  const good = await fakeOllama();
  const bad = await fakeOllama({ capacity: 1 });
  try {
    const a = await cli(['doctor', '--model', 'm1>m2', '--embed', 'emb', '--json'], { MIKIWAME_OLLAMA_URL: good.url });
    assert.equal(a.code, 0, a.stderr + a.stdout);
    assert.equal(JSON.parse(a.stdout).ok, true);
    const b = await cli(['doctor', '--model', 'm1>m2', '--embed', 'emb'], { MIKIWAME_OLLAMA_URL: bad.url });
    assert.equal(b.code, 1);
    assert.match(b.stdout, /✗ この構成では動かせません。この機械で勧める設定: --model m1 --embed none/);
    assert.ok(b.stdout.trim().split('\n').length <= 20);
  } finally {
    good.close();
    bad.close();
  }
});

test('outline --after と inspect も、始める前にモデルを読み込んで確かめる（読み込みに時間がかかっても、最初の問いを打ち切らない）', async () => {
  const o = await fakeOllama({ installed: [] });
  try {
    const f = yaml('after-pre.yaml', 'name: 点検\nurl: /\ncookies: { consent: all }\nsteps:\n  - ヘッダーのログインをクリック\n');
    for (const args of [['outline', '--demo', '--model', 'm1', '--embed', 'none', '--no-cache', '--after', f], ['inspect', 'http://127.0.0.1:9/', '「保存」をクリック', '--model', 'm1', '--embed', 'none']]) {
      const r = await cli(args, { MIKIWAME_OLLAMA_URL: o.url });
      assert.equal(r.code, 1, args[0]);
      assert.match(r.stderr, /ollama pull m1/, args[0]);
      assert.ok(!r.stderr.includes('    at '), r.stderr);
    }
  } finally {
    o.close();
  }
});
