// 実行結果の出力（ターミナル・JSON・HTML）

import { mkdirSync, writeFileSync } from 'node:fs';
import { pct } from './format.ts';
import { headOf } from './prune.ts';
import { buildSummary } from './summary.ts';
import { join } from 'node:path';
import { troubleLine } from './decider.ts';
import type { StepRecord } from './record.ts';
import type { RunResult, ScenarioResult } from './runner.ts';

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code: string) => (s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const green = c('32');
const red = c('31');
const gray = c('90');
const yellow = c('33');
const bold = c('1');

const ms = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${Math.round(n)}ms`);

function stepDetail(s: StepRecord): string {
  const bits: string[] = [];
  if (s.via === 'cache') bits.push('キャッシュ');
  if (s.via === 'label') bits.push('表記一致');
  if (s.via === 'model' && s.probability !== undefined) bits.push(`モデル ${pct(s.probability)}`);
  if (s.verdict !== undefined) bits.push(`判定 ${pct(s.verdict)}`);
  if (s.healed) bits.push('自己修復');
  if (s.waited) bits.push(`描画待ち${s.waited}回`);
  if (s.dismissed?.length) bits.push(`ポップアップ${s.dismissed.length}件を閉じた`);
  for (const d of s.browserDialogs ?? []) bits.push(`ダイアログ「${d.message.slice(0, 40)}」→ ${d.answer}`);
  bits.push(ms(s.totalMs));
  return bits.join('・');
}

/** dir はレポートの出力先。結果のファイルの場所はそこからのパスなので、端末やコマンドには、今いる場所からのパスにして出す */
export function formatScenario(r: ScenarioResult, verbose: boolean, dir = ''): string {
  const lines = [`${r.status === 'passed' ? green('✓') : red('✗')} ${bold(r.name)} ${gray(`(${r.file}, ${ms(r.durationMs)})`)}`];
  for (const l of r.loadIncidents?.lines ?? []) lines.push(yellow(`   ⚠ 画面を開く間: ${l}`));
  for (const s of r.steps) {
    const mark = s.status === 'passed' ? green('✓') : red('✗');
    const target = s.chosen && s.kind !== 'expect' ? gray(` → ${headOf(s.chosen)}`) : '';
    lines.push(`   ${mark} ${s.index + 1}. ${s.text} ${gray(`[${stepDetail(s)}]`)}${verbose || s.status === 'failed' ? target : ''}`);
    if (s.dismissed?.length && verbose) for (const d of s.dismissed) lines.push(gray(`        閉じたダイアログ: ${d}`));
    for (const w of s.warnings ?? []) lines.push(yellow(`        注意: ${w}`));
    for (const l of s.incidents?.lines ?? []) lines.push(yellow(`        ⚠ ${l}`));
    if (s.status === 'failed') {
      lines.push(red(`        ${s.error}`));
      for (const a of s.alternatives ?? []) lines.push(gray(`        次点: ${a.desc} (${pct(a.p)})`));
    }
  }
  for (const t of r.skipped) lines.push(gray(`   - ${t}（未実行）`));
  if (r.screenshot) lines.push(gray(`   スクリーンショット: ${join(dir, r.screenshot)}`));
  if (r.status === 'failed' && !r.steps.some((s) => s.status === 'failed') && r.error) lines.push(red(`   ${r.error}`));
  return lines.join('\n');
}

export function formatSummary(run: RunResult): string {
  const s = run.stats;
  const modelShare = run.durationMs ? s.modelMs / (run.durationMs * Math.max(1, Math.min(run.workers, s.scenarios))) : 0;
  const lines = [
    '',
    bold(`シナリオ ${s.scenarios} 件: ${green(`${s.passed} 成功`)}${s.failed ? '・' + red(`${s.failed} 失敗`) : ''}　手順 ${s.steps} 件　${ms(run.durationMs)}（並列 ${run.workers}）`),
    gray(`モデル ${run.model}: 呼び出し ${s.modelCalls} 回・合計 ${ms(s.modelMs)}（1回平均 ${ms(s.modelCalls ? s.modelMs / s.modelCalls : 0)}、全体の約${Math.round(modelShare * 100)}%）`),
    gray(`要素の特定: ${s.targetedSteps} 件中 キャッシュ ${s.cacheHits} 件・${s.labelHits ? `表記一致 ${s.labelHits} 件・` : ''}自己修復 ${s.healed} 件　ポップアップ対応 ${s.dismissed} 件`),
  ];
  if (s.incidents) {
    // すでに --strict で失敗にしている実行では、--strict を勧めない
    const strict = run.scenarios.some((r) => r.stoppedAtLoad || r.steps.some((st) => st.failure === 'page-error'));
    lines.push(yellow(`ページの異常 ${s.incidents} 件（JavaScript のエラーと500番台の応答${strict ? '' : '。--strict で失敗にできる'}）`));
  }
  for (const t of run.modelTroubles ?? []) lines.push(yellow(`⚠ ${troubleLine(t)}`));
  if (run.cacheTrouble) lines.push(yellow(`⚠ ${run.cacheTrouble}`));
  const rewrites = run.scenarios.flatMap((r) => r.steps.filter((st) => st.status === 'passed' && st.rewrite).map((st) => `  ${r.file} ${st.index + 1}. ${st.text}\n    → ${st.rewrite}`));
  if (rewrites.length) {
    lines.push(gray('モデルを使った手順の書き換えの案（画面の表記どおりにすると、次からモデルを呼ばずに決まる）:'));
    lines.push(...rewrites.slice(0, 10).map(gray));
    if (rewrites.length > 10) lines.push(gray(`  ほか ${rewrites.length - 10} 件（results.json の rewrite）`));
  }
  return lines.join('\n');
}

/** 空白の入ったパスは、コマンドにそのまま貼れるように囲む */
const shellPath = (p: string) => (/\s/.test(p) ? `"${p}"` : p);
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** 流した結果のファイル（要約の summary.json のほかに書くもの） */
export const REPORT_FILES = ['results.json', 'index.html'] as const;

export function writeReports(run: RunResult, dir: string): { html: string; json: string; summary: string } {
  mkdirSync(dir, { recursive: true });
  const json = join(dir, 'results.json');
  writeFileSync(json, JSON.stringify(run, null, 2));
  // 失敗の原因を探すのに要るところだけを抜き出した要約（results.json の数十分の一の大きさ）
  const summary = join(dir, 'summary.json');
  writeFileSync(summary, JSON.stringify(buildSummary(run), null, 2));
  const s = run.stats;
  const rows = (r: ScenarioResult) => r.steps.map((st) => `
      <tr class="${st.status}">
        <td>${st.index + 1}</td>
        <td>${esc(st.text)}${st.error ? `<div class="err">${esc(st.error)}</div>` : ''}${st.dismissed?.length ? `<div class="note">閉じたダイアログ: ${esc(st.dismissed.join(' / '))}</div>` : ''}${(st.warnings ?? []).map((w) => `<div class="warn">注意: ${esc(w)}</div>`).join('')}${(st.incidents?.lines ?? []).map((l) => `<div class="warn">⚠ ${esc(l)}</div>`).join('')}</td>
        <td><span class="via ${st.via}">${{ cache: 'キャッシュ', model: 'モデル', label: '表記一致', direct: '規則' }[st.via]}</span>${st.healed ? '<span class="via healed">自己修復</span>' : ''}</td>
        <td>${st.verdict !== undefined ? `判定 ${pct(st.verdict)}` : esc(st.chosen ?? '')}${st.probability !== undefined ? ` <b>${pct(st.probability)}</b>` : ''}
          ${st.alternatives?.length ? `<details><summary>次点</summary>${st.alternatives.map((a) => `<div>${esc(a.desc)} (${pct(a.p)})</div>`).join('')}</details>` : ''}
          ${st.locator ? `<code>${esc(st.locator)}</code>` : ''}</td>
        <td class="num">${ms(st.modelMs)}</td>
        <td class="num">${ms(st.totalMs)}</td>
      </tr>`).join('') + r.skipped.map((t) => `<tr class="skipped"><td></td><td>${esc(t)}</td><td colspan="4">未実行</td></tr>`).join('');

  const html = `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>mikiwame レポート</title>
<style>
body{font-family:"Hiragino Sans","Noto Sans JP",system-ui,sans-serif;margin:0;padding:24px 32px;color:#222;background:#fafafa}
h1{font-size:1.4rem;margin:0 0 4px}.meta{color:#666;font-size:.9rem;margin-bottom:16px}
.tiles{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:24px}.tile{background:#fff;border:1px solid #e3e3e3;border-radius:10px;padding:12px 16px;min-width:140px}
.tile b{display:block;font-size:1.5rem}.tile span{color:#666;font-size:.85rem}
details.sc{background:#fff;border:1px solid #e3e3e3;border-radius:10px;margin-bottom:10px;padding:8px 14px}
details.sc>summary{cursor:pointer;font-weight:600}.passed-mark{color:#1a7f37}.failed-mark{color:#cf222e}
table{border-collapse:collapse;width:100%;margin-top:8px;font-size:.88rem}th,td{border-bottom:1px solid #eee;padding:6px;text-align:left;vertical-align:top}
tr.failed{background:#fff1f0}tr.skipped{color:#999}.num{text-align:right;white-space:nowrap}
.err{color:#cf222e;margin-top:4px}.note{color:#8a6d00;margin-top:4px}.warn{color:#9a6700;font-weight:600;margin-top:4px}code{display:block;color:#555;font-size:.8rem;margin-top:2px}
.via{display:inline-block;border-radius:4px;padding:0 6px;font-size:.78rem;margin-right:4px}.via.cache{background:#ddf4ff}.via.model{background:#fff8c5}.via.label{background:#d3f4ee}.via.direct{background:#eee}.via.healed{background:#ffe2cc}
img{max-width:100%;border:1px solid #ddd;margin-top:8px}
</style></head><body>
<h1>mikiwame 実行レポート</h1>
<div class="meta">${esc(run.startedAt)}　${esc(run.baseUrl)}　モデル ${esc(run.model)}　並列 ${run.workers}</div>
<div class="tiles">
  <div class="tile"><b><span class="passed-mark">${s.passed}</span> / ${s.scenarios}</b><span>成功したシナリオ</span></div>
  <div class="tile"><b>${ms(run.durationMs)}</b><span>全体の実行時間</span></div>
  <div class="tile"><b>${s.steps}</b><span>手順</span></div>
  <div class="tile"><b>${s.modelCalls}</b><span>モデル呼び出し（平均 ${ms(s.modelCalls ? s.modelMs / s.modelCalls : 0)}）</span></div>
  <div class="tile"><b>${s.cacheHits} / ${s.targetedSteps}</b><span>キャッシュで特定した要素</span></div>
  <div class="tile"><b>${s.healed}</b><span>自己修復</span></div>
  <div class="tile"><b>${s.dismissed}</b><span>閉じたポップアップ</span></div>
</div>${(run.modelTroubles ?? []).map((t) => `\n<div class="warn">⚠ ${esc(troubleLine(t))}</div>`).join('')}
${run.scenarios.map((r) => `
<details class="sc"${r.status === 'failed' ? ' open' : ''}>
  <summary><span class="${r.status}-mark">${r.status === 'passed' ? '✓' : '✗'}</span> ${esc(r.name)} <small>${esc(r.file)}・${ms(r.durationMs)}</small></summary>
  ${r.error ? `<div class="err">${esc(r.error)}</div>` : ''}${(r.loadIncidents?.lines ?? []).map((l) => `<div class="warn">⚠ 画面を開く間: ${esc(l)}</div>`).join('')}
  <table><thead><tr><th>#</th><th>手順</th><th>方法</th><th>選んだ要素・判定</th><th>モデル</th><th>時間</th></tr></thead><tbody>${rows(r)}</tbody></table>
  ${r.screenshot ? `<img src="${esc(r.screenshot)}" alt="失敗時のスクリーンショット">` : ''}
  ${r.trace ? `<p>トレース: <code>npx playwright show-trace ${esc(shellPath(join(dir, r.trace)))}</code></p>` : ''}
</details>`).join('')}
</body></html>`;
  const htmlPath = join(dir, 'index.html');
  writeFileSync(htmlPath, html);
  return { html: htmlPath, json, summary };
}

