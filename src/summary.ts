// 実行結果の要約（summary.json、run --json）
//
// results.json は1回の実行で100KBを超える。失敗の原因を探すのに要るのは、その一部だけなので、
// 失敗した手順、疑わしい手前の手順、失敗した画面の要素の一覧、確率の低いまま通った手順を抜き出す。
// シナリオを直す人（Claude を含む）が、最初に読むためのもの。

import { MODEL_JUDGED } from './record.ts';
import type { FailureKind, StepRecord } from './record.ts';
import { stageLabel, troubleLine } from './decider.ts';
import type { StageTrouble } from './decider.ts';
import { TARGETED } from './runner.ts';
import type { RunResult, RunStats, ScenarioResult } from './runner.ts';

export type SummaryStep = {
  /** 手順の番号（1から） */
  number: number;
  text: string;
  kind: string;
  via: StepRecord['via'];
  failure?: FailureKind;
  error?: string;
  chosen?: string;
  probability?: number;
  verdict?: number;
  /** 選んだ要素と次点（確率つき） */
  candidates?: { desc: string; p: number }[];
  locator?: string;
  /** 失敗した手順の実行中に起きたページの異常（JavaScript のエラーと500番台の応答） */
  incidents?: string[];
  /** 失敗した手順に付いた注意（2段目のモデルが答えなかった、など） */
  warnings?: string[];
};

export type Suspect = SummaryStep & { why: string[] };

export type ScenarioFailure = {
  scenario: string;
  file: string;
  step: SummaryStep;
  /** 次に何を確かめるか */
  hint: string;
  /** 最後に通った検証より後で、誤った要素を選んだかもしれない手順 */
  suspects: Suspect[];
  /** 失敗した画面の要素の一覧（書き方の例つき） */
  screen?: { url: string; title: string; lines: string[] };
  screenshot?: string;
  /** 実行しなかった手順の数 */
  skipped: number;
};

export type WeakPass = {
  scenario: string;
  file: string;
  number: number;
  text: string;
  why: string[];
  chosen?: string;
};

export type RunSummary = {
  ok: boolean;
  startedAt: string;
  baseUrl: string;
  model: string;
  durationMs: number;
  stats: RunStats;
  /** 実行全体の注意（2段目のモデルが答えなかった、キャッシュに書けなかった、など）。あったときだけ。failures より先に読む */
  notes?: string[];
  failures: ScenarioFailure[];
  /** 通ったが確かめたほうがよい手順（要素の確率0.8未満、判定の確率0.8未満、警告つき、ページの異常つき）。number が 0 のものは、最初に画面を開く間の異常 */
  weakPasses: WeakPass[];
};

/** 要素の確率がこれ未満の合格は、誤りが多く混じる（604問・候補12で、0.5〜0.8 は 48問中5問、0.8以上は 549問中4問が誤り） */
export const WEAK = 0.8;

// 切り捨てで表示する（0.797 を四捨五入して「80%」と書くと、しきい値0.8を超えて見える）
const pct = (p: number) => `${Math.floor(p * 100)}%`;
const round = (p: number) => Math.round(p * 1000) / 1000;

function stepInfo(r: StepRecord): SummaryStep {
  const s: SummaryStep = { number: r.index + 1, text: r.text, kind: r.kind, via: r.via };
  if (r.failure) s.failure = r.failure;
  if (r.error) s.error = r.error;
  if (r.chosen && r.kind !== 'expect') s.chosen = r.chosen;
  if (r.probability !== undefined) s.probability = round(r.probability);
  if (r.verdict !== undefined) s.verdict = round(r.verdict);
  if (r.chosen && r.alternatives?.length) s.candidates = [{ desc: r.chosen, p: round(r.probability ?? 0) }, ...r.alternatives.map((a) => ({ desc: a.desc, p: round(a.p) }))];
  if (r.locator) s.locator = r.locator;
  if (r.status === 'failed' && r.incidents) s.incidents = r.incidents.lines;
  if (r.status === 'failed' && r.warnings?.length) s.warnings = r.warnings;
  return s;
}

/**
 * モデルの答えで止まった手順に、下位の段が答えていない注意が付いていたら、書き直しより先に確かめることを返す。
 * 段が答えないと、手順と画面が正しくても確率が足りなくなる。そのまま書き直しにいくと、直らない
 */
function stageHint(r: StepRecord, troubles: StageTrouble[]): string {
  if (!r.failure || !MODEL_JUDGED.has(r.failure)) return '';
  const t = troubles.find((x) => r.warnings?.some((w) => w.includes(stageLabel(x))));
  return t ? `${stageLabel(t)}が答えていない（warnings）。手順を書き直す前に、mikiwame doctor で確かめ、直してから流し直す。それでも同じなら: ` : '';
}

function hint(r: Pick<StepRecord, 'failure' | 'chosen' | 'probability' | 'hiddenTarget'>): string {
  // 書き直しても選べないので、先に開かせる
  if (r.hiddenTarget) return '要素は閉じた欄の中にある（error を読む）。先にその欄を開く手順（タブ・メニュー・見出しのクリックなど）を入れてから、同じ手順を流す';
  switch (r.failure) {
    case 'text-missing':
      return '画面にその文字がない。screen の表記を確かめ、画面の表記どおりに書く。手前の操作が誤っていないかは suspects を見る';
    case 'text-present':
      return 'ないはずの文字が画面にある。手前の操作が効いていないかを suspects で確かめる';
    case 'state-mismatch':
      return '要素の状態（押せる・押せない・チェック）が違う。手前の入力や操作が効いていないかを suspects で確かめる。chosen が違う要素なら、画面の表記どおりに書き直す';
    case 'url-mismatch':
      return '画面が遷移していない。手前の操作が別の要素を押していないかを suspects で確かめる';
    case 'judged-false':
      return 'モデルが画面を条件に合わないと判定した。文字で確かめられるなら「…」と表示されている、に書き換える（モデルを使わず確実）。手前の操作は suspects を見る';
    case 'no-element':
      return '当てはまる要素がないとモデルが答えた。screen の表記で手順を書き直すか、手前の手順で画面が変わっていないかを確かめる';
    case 'low-confidence': {
      // エラー文（agent.ts）と同じく四捨五入で書く。同じ確率が 43% と 42% に分かれて見えないように
      const best = r.chosen ? `最有力は ${r.chosen}（${Math.round((r.probability ?? 0) * 100)}%）。` : '';
      return `${best}それが正しければ、画面の表記どおりに書き直す。同じ名前の要素が並ぶなら、行や商品の名前を添える`;
    }
    case 'no-option':
      return '選択肢の表記どおりに書く（error に選択肢の一覧がある）';
    case 'action-failed':
      return '要素は選べたが操作できなかった。error の「理由:」を読む。ほかの要素が重なっている、または操作できない状態（モーダルの裏など）なら、前に出ている案内やポップアップを閉じるか答える手順を先に入れる。理由がなければ、ポップアップに覆われていないか、無効になっていないかを screenshot で確かめる';
    case 'model-unreachable':
      return 'Ollama に繋がらない。ollama serve が動いているか、ollama ps でモデルを確かめる';
    case 'model-timeout':
      return 'Ollama は動いているが、モデルが時間内に答えなかった。メモリが足りず読み込めていない可能性がある。mikiwame doctor で確かめる';
    case 'page-error':
      return 'ページで JavaScript のエラーか500番台の応答が起きた。incidents を見て、アプリの不具合かを確かめる。無害なら --strict を外す';
    case 'unrequested-delete':
      return '手順にない「削除」などを押しそうになったので止めた。消すつもりなら手順に「削除」などと書く。違う要素なら、画面の表記どおりに書き直す';
    default:
      return '';
  }
}

function suspectsOf(sc: ScenarioResult, failedIndex: number): Suspect[] {
  let verified = -1;
  for (const s of sc.steps) if (s.index < failedIndex && s.status === 'passed' && s.kind.startsWith('expect')) verified = s.index;
  const out: Suspect[] = [];
  for (const s of sc.steps) {
    if (s.index <= verified || s.index >= failedIndex || s.status !== 'passed') continue;
    const why: string[] = [];
    if (TARGETED.has(s.kind)) {
      if (s.via === 'model' && s.probability !== undefined && s.probability < WEAK) why.push(`確率 ${pct(s.probability)} で選んだ`);
      if (s.healed) why.push('自己修復（保存済みのロケータが外れ、選び直した）');
      if (s.via === 'cache') why.push('キャッシュで特定（前の回に選んだ要素をそのまま使った）');
      for (const w of s.warnings ?? []) why.push(w);
    }
    // ページの異常は、要素を選ばない手順（キーを押す、など）で起きたものも手がかりになる
    for (const l of s.incidents?.lines ?? []) why.push(l);
    if (!why.length) continue;
    const info = stepInfo(s);
    // 次点の候補は、確率の低い手順にだけ添える（確信して選んだ手順まで並べると、読む量が増えるだけ）
    if (s.probability === undefined || s.probability >= WEAK) delete info.candidates;
    out.push({ ...info, why });
  }
  return out;
}

export function buildSummary(run: RunResult): RunSummary {
  const failures: ScenarioFailure[] = [];
  const weakPasses: WeakPass[] = [];
  for (const sc of run.scenarios) {
    // --strict で、画面を開く間の異常のために止めたシナリオでは、その異常は失敗の手がかり（failures）に入れる
    const stopped = sc.stoppedAtLoad;
    if (sc.loadIncidents && !stopped) weakPasses.push({ scenario: sc.name, file: sc.file, number: 0, text: '（画面を開く間）', why: sc.loadIncidents.lines });
    for (const s of sc.steps) {
      if (s.status !== 'passed') continue;
      const why: string[] = [];
      if (s.via === 'model' && TARGETED.has(s.kind) && s.probability !== undefined && s.probability < WEAK) why.push(`要素の確率 ${pct(s.probability)}`);
      if (s.verdict !== undefined && s.verdict < WEAK) why.push(`判定の確率 ${pct(s.verdict)}`);
      for (const w of s.warnings ?? []) why.push(w);
      for (const l of s.incidents?.lines ?? []) why.push(l);
      if (why.length) weakPasses.push({ scenario: sc.name, file: sc.file, number: s.index + 1, text: s.text, why, ...(s.chosen && s.kind !== 'expect' ? { chosen: s.chosen } : {}) });
    }
    if (sc.status !== 'failed') continue;
    const failed = sc.steps.find((s) => s.status === 'failed');
    if (!failed) {
      const step: SummaryStep = stopped
        ? { number: 0, text: '（画面を開く間）', kind: 'other', via: 'direct', failure: 'page-error', error: sc.error, incidents: sc.loadIncidents!.lines }
        : { number: 0, text: sc.steps.length ? '（手順の後）' : '（手順の前）', kind: 'other', via: 'direct', error: sc.error };
      failures.push({ scenario: sc.name, file: sc.file, step, hint: hint(step), suspects: [], skipped: sc.skipped.length, ...(sc.screenshot ? { screenshot: sc.screenshot } : {}) });
      continue;
    }
    failures.push({
      scenario: sc.name,
      file: sc.file,
      step: stepInfo(failed),
      hint: stageHint(failed, run.modelTroubles ?? []) + hint(failed),
      suspects: suspectsOf(sc, failed.index),
      ...(sc.failedScreen ? { screen: sc.failedScreen } : {}),
      ...(sc.screenshot ? { screenshot: sc.screenshot } : {}),
      skipped: sc.skipped.length,
    });
  }
  const notes = [...(run.modelTroubles ?? []).map(troubleLine), ...(run.cacheTrouble ? [run.cacheTrouble] : [])];
  return {
    ok: run.stats.failed === 0,
    startedAt: run.startedAt,
    baseUrl: run.baseUrl,
    model: run.model,
    durationMs: Math.round(run.durationMs),
    stats: run.stats,
    ...(notes.length ? { notes } : {}),
    failures,
    weakPasses,
  };
}
