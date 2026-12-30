// 始める前の点検
//
// 使うモデル（1段目・2段目・埋め込み）を1つずつ順に読み込み、読み込むたびに、Ollama がいま載せている
// モデルの一覧（/api/ps）で、それまでに読み込んだモデルが外れていないかを確かめる。
// 外れたモデルは1回だけ読み込み直し、それで全部が載ったままなら通す。大きいモデルは、読み込むときにだけ
// 先に載せたモデルを外すことがあるため（16GB の Mac で、d3:4b を読み込むと strands-decider が外れたが、
// 読み込み直すと3つとも載った）。読み込み直しで別のモデルが外れるなら、同時には載らない。
//
// メモリが足りない機械では、Ollama がモデルを入れ替えながら答える。モデルごとに1問聞くだけの確認は通ってしまい、
// そのあとの実行が、問い合わせのたびの読み込み直しで極端に遅くなる（16GB の Mac で、既定の構成が 0/11・445秒だった）。
// 動かせない構成は、ブラウザを開く前に、理由と直し方を出して止める。自動で1段だけに切り替えることはしない
// （確率が足りずに止まる手順が増え、その原因が設定にあると気づきにくくなるため）。

import { execFileSync } from 'node:child_process';
import { totalmem } from 'node:os';
import { DEFAULT_LOAD_TIMEOUT_MS, DeciderError, DeciderTimeoutError, DeciderUnreachableError } from './decider.ts';
import type { Decider } from './decider.ts';
import { EmbedError, OllamaEmbedder } from './embed.ts';
import type { Embedder } from './embed.ts';
import { seconds } from './format.ts';

/**
 * 止めた理由。
 * unreachable: Ollama に届かない ／ not-installed: モデルが入っていない ／ load-timeout: 読み込みが時間内に終わらない ／
 * load-failed: 読み込みでエラーが返った ／ not-coloaded: 全部は同時に載らない
 */
export type PreflightReason = 'unreachable' | 'not-installed' | 'load-timeout' | 'load-failed' | 'not-coloaded';

/** 点検で止めたときのエラー。message は、理由の1行と、直し方の行（3〜5行） */
export class PreflightError extends Error {
  readonly reason: PreflightReason;
  /** 読み込もうとしていたモデル */
  readonly model?: string;

  constructor(reason: PreflightReason, lines: string[], model?: string) {
    super(lines.join('\n'));
    this.reason = reason;
    this.model = model;
  }
}

export type LoadedModel = { name: string; kind: 'decider' | 'embedder'; loadMs: number };
export type PreflightResult = {
  skipped: boolean;
  models: LoadedModel[];
  ms: number;
  /** あとのモデルを読み込むときに一度外れ、読み込み直して載ったモデル（メモリの余裕が少ない目安） */
  reloaded: string[];
};

/** モデルの名前を、「:latest」の有無を無視して比べる（Ollama は、タグのない名前を :latest として扱う） */
export function sameModel(a: string, b: string): boolean {
  const bare = (s: string) => s.replace(/:latest$/, '');
  return bare(a) === bare(b);
}

/** Ollama がいま載せているモデルの名前。一覧を返さない相手（LM Studio、古い Ollama）では undefined */
export async function loadedModels(baseUrl: string): Promise<string[] | undefined> {
  try {
    const res = await fetch(baseUrl + '/api/ps', { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return undefined;
    const d = (await res.json()) as { models?: { name?: string; model?: string }[] };
    if (!Array.isArray(d.models)) return undefined;
    return d.models.map((m) => m.name ?? m.model ?? '').filter(Boolean);
  } catch {
    return undefined;
  }
}

/** メモリの総量と、スワップの使用量（macOS だけ）。止めるときの文と doctor に出す */
export function machineFacts(): { memGb: number; swapUsedGb?: number } {
  const memGb = Math.round(totalmem() / 2 ** 30);
  if (process.platform !== 'darwin') return { memGb };
  try {
    // 例: total = 6144.00M  used = 5536.56M  free = 607.44M  (encrypted)
    const out = execFileSync('/usr/sbin/sysctl', ['-n', 'vm.swapusage'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] });
    const m = out.match(/used = ([\d.]+)([KMG])/);
    if (!m) return { memGb };
    const perGb = { K: 2 ** 20, M: 2 ** 10, G: 1 }[m[2] as 'K' | 'M' | 'G'];
    return { memGb, swapUsedGb: Number(m[1]) / perGb };
  } catch {
    return { memGb };
  }
}

function memoryText(): string {
  const m = machineFacts();
  return `メモリ${m.memGb}GB${m.swapUsedGb === undefined ? '' : `、スワップ使用${m.swapUsedGb.toFixed(1)}GB`}`;
}

/** 点検で読み込む1つのモデル */
type Unit = {
  name: string;
  kind: 'decider' | 'embedder';
  /** 何段目か（1から）。埋め込みは 0 */
  stage: number;
  baseUrl?: string;
  loadTimeoutMs?: number;
  warmup(): Promise<void>;
};

const DOCTOR = '  詳しく調べる: mikiwame doctor';

/** 読み込みが ms ミリ秒で終わらなかったときに勧める --load-timeout の値（3倍の長さ） */
export const longerLoad = (ms: number) => Math.ceil((ms * 3) / 1000);

/** 読み込みの失敗を、理由と直し方の文にする */
function loadFailure(err: unknown, u: Unit, first: Unit): PreflightError {
  // 1段目そのものが読み込めないときに、同じモデルの1段だけの設定を勧めても意味がない
  const single = u.kind === 'decider' && u.stage > 1 ? [`  1段だけで動かす: --model ${first.name}`] : [];
  const noEmbed = u.kind === 'embedder' ? ['  埋め込みを使わない: --embed none'] : [];
  const status = err instanceof DeciderError || err instanceof EmbedError ? err.status : undefined;
  if (err instanceof DeciderUnreachableError || (err instanceof EmbedError && err.reason === 'unreachable')) {
    return new PreflightError('unreachable', [`✗ Ollama に接続できません（${u.baseUrl ?? '接続先は不明'}）`, '  起動する: ollama serve', '  接続先を変える: 環境変数 MIKIWAME_OLLAMA_URL'], u.name);
  }
  if (status === 404) {
    return new PreflightError('not-installed', [`✗ モデル ${u.name} が Ollama に入っていません`, `  入れる: ollama pull ${u.name}`, ...single, ...noEmbed, '  入っているモデルを見る: ollama list'], u.name);
  }
  if (err instanceof DeciderTimeoutError || (err instanceof EmbedError && err.reason === 'timeout')) {
    const waited = u.loadTimeoutMs === undefined ? '時間内に' : `${seconds(u.loadTimeoutMs)} 秒で`;
    return new PreflightError('load-timeout', [
      `✗ モデル ${u.name} の読み込みが ${waited}終わりません（${memoryText()}）`,
      // 埋め込みが待つ時間は、--load-timeout の半分
      `  メモリが足りないか、モデルを置いたディスクが遅い可能性があります。ほかのアプリを閉じるか、待つ時間を延ばしてください: --load-timeout ${longerLoad((u.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS) * (u.kind === 'embedder' ? 2 : 1))}`,
      ...single,
      ...noEmbed,
      DOCTOR,
    ], u.name);
  }
  const why = String((err as Error)?.message ?? err).split('\n')[0];
  return new PreflightError('load-failed', [`✗ モデル ${u.name} を読み込めません: ${why}`, ...single, ...noEmbed, '  Ollama の状態を見る: ollama ps', DOCTOR], u.name);
}

/**
 * 使うモデルを1つずつ読み込み、全部が同時に載っていることを確かめる。載らなければ PreflightError を投げる。
 * Ollama の意思決定モデルを使わない設定（lexical など）では、何も確かめない。
 */
export async function preflight(decider: Decider, opts: { embedder?: Embedder; onLoaded?: (m: LoadedModel) => void } = {}): Promise<PreflightResult> {
  const t0 = performance.now();
  const stages = decider.stages?.() ?? [];
  if (!stages.length) {
    await decider.warmup?.();
    return { skipped: true, models: [], ms: performance.now() - t0, reloaded: [] };
  }
  const units: Unit[] = stages.map((s, i) => ({ name: s.name, kind: 'decider', stage: i + 1, baseUrl: s.baseUrl, loadTimeoutMs: s.loadTimeoutMs, warmup: () => s.warmup() }));
  const e = opts.embedder;
  if (e?.warmup) {
    const ollama = e instanceof OllamaEmbedder ? e : undefined;
    units.push({ name: e.model, kind: 'embedder', stage: 0, baseUrl: ollama?.baseUrl, loadTimeoutMs: ollama?.loadTimeoutMs, warmup: () => e.warmup!() });
  }

  const models: LoadedModel[] = [];
  const reloaded: string[] = [];
  // 読み込んだ直後に、一覧に名前が載っているのを確かめたモデル。一覧に別の名前で載るモデル（別名で入れたもの）は、
  // 外れたかどうかを名前で確かめられないので、対象にしない
  const tracked = new Set<Unit>();
  // そのうち、いまも載っているもの
  const present = new Set<Unit>();
  /** 最初に見つけた「外れた」。止めるときの文に使う */
  let evicted: { by: Unit; gone: Unit[]; others: string[] } | undefined;

  /** モデルを読み込み、そのために外れたモデルを返す。一覧を返さない相手では、モデルが答えたことだけで通す（誤って止めない） */
  const load = async (u: Unit, first: boolean): Promise<Unit[]> => {
    const t = performance.now();
    try {
      await u.warmup();
    } catch (err) {
      throw loadFailure(err, u, units[0]);
    }
    if (first) {
      const m: LoadedModel = { name: u.name, kind: u.kind, loadMs: performance.now() - t };
      models.push(m);
      opts.onLoaded?.(m);
    }
    const listed = u.baseUrl ? await loadedModels(u.baseUrl) : undefined;
    if (!listed) return [];
    const gone = [...present].filter((x) => x !== u && x.baseUrl === u.baseUrl && !listed.some((l) => sameModel(l, x.name)));
    for (const g of gone) present.delete(g);
    if (listed.some((l) => sameModel(l, u.name))) {
      tracked.add(u);
      present.add(u);
    } else present.delete(u);
    if (gone.length && !evicted) evicted = { by: u, gone, others: listed.filter((l) => !units.some((x) => sameModel(l, x.name))) };
    return gone;
  };

  const notColoaded = (): PreflightError => {
    const { by, gone, others } = evicted!;
    const lines = [`✗ モデルを同時に載せられません：${by.name} を読み込むと ${gone.map((x) => x.name).join('・')} が外れます（${memoryText()}）`];
    if (others.length) lines.push(`  ほかのモデルが載っています: ollama stop ${others[0]}${others.length > 1 ? `（ほか ${others.length - 1} 個）` : ''}`);
    if (stages.length > 1) lines.push(`  1段だけで動かす: --model ${units[0].name}`);
    if (by.kind === 'embedder') lines.push('  埋め込みを使わない: --embed none');
    lines.push(DOCTOR);
    return new PreflightError('not-coloaded', lines, by.name);
  };

  for (const u of units) {
    // 外れたモデルは、1回だけ読み込み直す。その読み込み直しで別のモデルが外れるなら、入れ替えが続くので止める
    for (const g of await load(u, true)) {
      const lost = await load(g, false);
      if (lost.length) throw notColoaded();
      if (!reloaded.includes(g.name)) reloaded.push(g.name);
    }
  }
  if ([...tracked].some((x) => !present.has(x))) throw notColoaded();
  // 前の実行で「答えないので呼ばない」としていた2段目を、読み込み直したので、また呼ぶ
  decider.resetHealth?.();
  return { skipped: false, models, ms: performance.now() - t0, reloaded };
}
