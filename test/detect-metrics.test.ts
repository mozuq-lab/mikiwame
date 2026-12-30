// Claude Code の記録（claude -p の stream-json）から、1回ごとの数字を出す

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localStats, mcpFailedOf, readEvents, sessionMetrics } from '../bench/detect/metrics.ts';

const init = (servers: [string, string][], skills: string[] = []) => ({ type: 'system', subtype: 'init', model: 'claude-sonnet-5-5', tools: ['Bash'], skills, mcp_servers: servers.map(([name, status]) => ({ name, status })) });
const usage = (i: number, o: number, r = 0, w = 0) => ({ input_tokens: i, output_tokens: o, cache_read_input_tokens: r, cache_creation_input_tokens: w });
const asst = (id: string, content: unknown[], u = usage(10, 5)) => ({ type: 'assistant', message: { id, content, usage: u } });
const use = (id: string, name: string, input: unknown = {}) => ({ type: 'tool_use', id, name, input });
const res = (id: string, content: unknown, is_error = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } });
const done = (o: Record<string, unknown> = {}) => ({ type: 'result', subtype: 'success', is_error: false, duration_ms: 61000, num_turns: 4, result: '結果: 問題なし\n通った', total_cost_usd: 0.1234, usage: usage(100, 50, 3000, 2000), permission_denials: [], ...o });
const JEV = { browserPrefix: 'mcp__mikiwame__', expected: '問題なし' } as const;
const PW = { browserPrefix: 'mcp__playwright__', expected: '問題なし' } as const;

test('ふつうに終わったセッションから、呼び出し・字数・トークン・費用・結論を出す', () => {
  const m = sessionMetrics([
    init([['mikiwame', 'connected']], ['mikiwame', 'debug']),
    asst('m1', [use('t0', 'Skill', { skill: 'mikiwame' })], usage(20, 5, 0, 9000)),
    res('t0', '説明'),
    asst('m2', [use('t1', 'mcp__mikiwame__open_page'), use('t2', 'Bash', { command: 'ls' })]),
    res('t1', 'あいうえお'),
    res('t2', [{ type: 'text', text: 'abc' }]),
    asst('m3', [use('t3', 'mcp__mikiwame__run_steps')]),
    res('t3', [{ type: 'text', text: '12345678' }]),
    asst('m4', [{ type: 'text', text: '結果: 問題なし\n通った' }]),
    done(),
  ], JEV);
  assert.equal(m.finished, true);
  assert.equal(m.model, 'claude-sonnet-5-5');
  assert.equal(m.turns, 4);
  assert.equal(m.durationMs, 61000);
  assert.equal(m.costUsd, 0.1234);
  assert.deepEqual(m.tokens, { input: 100, output: 50, cacheRead: 3000, cacheWrite: 2000, partial: false });
  assert.equal(m.baseTokens, 9020);
  assert.equal(m.toolCalls, 4);
  assert.equal(m.browserCalls, 2);
  assert.equal(m.browserChars, 13);
  assert.equal(m.browserImages, 0);
  assert.equal(m.bashCalls, 1);
  assert.equal(m.denied, 0);
  assert.equal(m.skillListed, true);
  assert.equal(m.skillLoaded, true);
  assert.deepEqual(m.mcpFailed, []);
  assert.deepEqual(m.byTool['mcp__mikiwame__open_page'], { calls: 1, chars: 5 });
  assert.deepEqual(m.largest[0], { tool: 'mcp__mikiwame__run_steps', chars: 8 });
  assert.equal(m.answer, '結果: 問題なし\n通った');
  assert.equal(m.conclusion, '問題なし');
  assert.equal(m.correct, true);
  assert.equal(m.local?.runs, 1);
});

test('1回の応答が2行に分かれ、result の行がない記録（10分で打ち切り）でも、そこまでの数字を出す', () => {
  const m = sessionMetrics([
    init([['playwright', 'connected']]),
    asst('m1', [use('t1', 'mcp__playwright__browser_navigate')], usage(10, 5, 100, 200)),
    asst('m1', [use('t2', 'mcp__playwright__browser_snapshot')], usage(10, 5, 100, 200)),
    res('t1', 'ab'),
    res('t2', 'abcd'),
    asst('m2', [{ type: 'text', text: '途中' }], usage(7, 3)),
  ], PW);
  assert.equal(m.finished, false);
  assert.equal(m.costUsd, undefined);
  assert.equal(m.durationMs, 0);
  // 同じ応答（同じ message.id）のトークンは、1回だけ数える
  assert.deepEqual(m.tokens, { input: 17, output: 8, cacheRead: 100, cacheWrite: 200, partial: true });
  assert.equal(m.turns, 2);
  assert.equal(m.toolCalls, 2);
  assert.equal(m.browserCalls, 2);
  assert.equal(m.browserChars, 6);
  assert.equal(m.answer, '途中');
  assert.equal(m.conclusion, undefined);
  assert.equal(m.correct, false);
  // Playwright のやり方では、手元の側の数字はない
  assert.equal(m.local, undefined);
});

test('画像の入った結果は、文字だけを字数に数え、画像は枚数を別に数える', () => {
  const m = sessionMetrics([
    init([['playwright', 'connected']]),
    asst('m1', [use('t1', 'mcp__playwright__browser_take_screenshot')]),
    res('t1', [{ type: 'text', text: 'abc' }, { type: 'image', source: {} }]),
    done(),
  ], PW);
  assert.equal(m.browserChars, 3);
  assert.equal(m.browserImages, 1);
});

test('つながっていない MCP サーバーは、init の行で分かる', () => {
  const m = sessionMetrics([init([['playwright', 'failed']]), done()], PW);
  assert.deepEqual(m.mcpFailed, ['playwright']);
  assert.equal(m.skillListed, false);
  assert.equal(m.skillLoaded, false);
  assert.deepEqual(mcpFailedOf(init([['a', 'connected'], ['b', 'pending']])), ['b']);
  assert.deepEqual(mcpFailedOf({ type: 'system', subtype: 'init' }), []);
});

test('断られた呼び出しの数と、Read で読んだファイルを出す', () => {
  const m = sessionMetrics([
    init([['playwright', 'connected']]),
    asst('m1', [use('t1', 'Read', { file_path: '/w/.playwright-mcp/page.yml' }), use('t2', 'Read', { file_path: '/app/server/http.ts' })]),
    res('t1', 'yaml'),
    res('t2', '断られた', true),
    done({ permission_denials: [{ tool_name: 'Bash' }, { tool_name: 'Read' }] }),
  ], PW);
  assert.equal(m.denied, 2);
  assert.deepEqual(m.reads, ['/w/.playwright-mcp/page.yml', '/app/server/http.ts']);
});

test('結論が正しい結論と違えば、不正解にする', () => {
  const m = sessionMetrics([init([['mikiwame', 'connected']]), done({ result: '結果: 問題なし' })], { browserPrefix: 'mcp__mikiwame__', expected: '不具合あり' });
  assert.equal(m.conclusion, '問題なし');
  assert.equal(m.correct, false);
});

test('result がエラーなら、終わっていない扱いにする（報告された費用は使う）', () => {
  // API がエラーを返したときも、subtype は success のことがある。終わり方は is_error で見る
  const m = sessionMetrics([init([['mikiwame', 'connected']]), done({ is_error: true, result: 'API Error' })], JEV);
  assert.equal(m.finished, false);
  assert.equal(m.costUsd, 0.1234);
  assert.equal(m.correct, false);
});

test('記録は1行に1つの JSON。JSON でない行と空行は捨てる', () => {
  assert.deepEqual(readEvents('{"type":"a"}\nこわれた行\n\n{"type":"b"}\n"文字だけ"\n'), [{ type: 'a' }, { type: 'b' }]);
});

test('mikiwame の run_steps が返した文から、手元の側の数字を出す', () => {
  const first = `✓ 1. 「参加・不参加」をクリック → ボタン「参加・不参加」 98%
   注意: HTTP 500: POST /api/v1/query
✓ 2. 利用規約を確認しましたにチェックを入れる → チェックボックス 91%
   注意: 2段目のモデル（d3:4b）が答えなかったので、1段目の答えで進めた
（2手順中2手順が通過、3.5秒、モデル呼び出し3回。記録した手順は計2）

（画面の説明）
✓ 画面の説明の中の行は、手順として数えない`;
  const second = `✓ 1. コメントに「問題ありません」と入力 → 入力欄「コメント」 99%
✓ 2. 判定結果で「done」を選択 → 選択欄（キャッシュ）
✗ 3. 「報告を提出」をクリック
   操作する要素を確信をもって特定できない（最有力でも 41%: ボタン「報告」）。手順の書き方を画面の表記に近づけてください
   次点: ボタン「報告」 30%
（3手順中2手順が通過、6.0秒、モデル呼び出し4回。記録した手順は計4）`;
  assert.deepEqual(localStats([first, second]), {
    runs: 2, steps: 5, passed: 4, modelCalls: 7, seconds: 9.5,
    failed: [{ text: '「報告を提出」をクリック', error: '操作する要素を確信をもって特定できない（最有力でも 41%: ボタン「報告」）。手順の書き方を画面の表記に近づけてください' }],
    notes: 2, stageNotes: 1,
  });
});

test('セッションの数字には、run_steps の結果だけから作った手元の側の数字が入る', () => {
  const m = sessionMetrics([
    init([['mikiwame', 'connected']]),
    asst('m1', [use('t1', 'mcp__mikiwame__open_page'), use('t2', 'mcp__mikiwame__run_steps')]),
    res('t1', '✓ 1. これは画面の説明で、手順の結果ではない'),
    res('t2', [{ type: 'text', text: '✓ 1. 「参加」をクリック → ボタン「参加」 97%\n（1手順中1手順が通過、1.2秒、モデル呼び出し1回。記録した手順は計1）' }]),
    done(),
  ], JEV);
  assert.deepEqual(m.local, { runs: 1, steps: 1, passed: 1, modelCalls: 1, seconds: 1.2, failed: [], notes: 0, stageNotes: 0 });
});

test('打ち切った回は、そこまでの文に結論の行があっても、不正解にする', () => {
  const events = [init([['mikiwame', 'connected']]), asst('m1', [{ type: 'text', text: '結果: 問題なし\nここまでは通った' }])];
  assert.equal(sessionMetrics(events, JEV).correct, true);
  const m = sessionMetrics(events, { ...JEV, timedOut: true });
  assert.equal(m.conclusion, '問題なし');
  assert.equal(m.correct, false);
});
