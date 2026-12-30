// mikiwame doctor：この機械で、この構成が動くかを確かめる
//
// 実行の前に済ませておきたい確認（Node、Chromium、Ollama、モデルが入っているか、同時に載るか）を順に行い、
// 動かせないときは、直し方と、この機械で動く設定を1行で出す。モデルを実際に読み込むので、
// 読み込み済みでなければ、モデルの大きさに応じて数秒〜数十秒かかる。

import { existsSync, statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { chromium } from 'playwright';
import { DEFAULT_LOAD_TIMEOUT_MS, createDecider, ollamaUrl } from './decider.ts';
import type { SystemOneDecider } from './decider.ts';
import { createEmbedder } from './embed.ts';
import { PreflightError, longerLoad, machineFacts, preflight } from './preflight.ts';
import type { LoadedModel } from './preflight.ts';

export type DoctorCheck = { key: string; status: 'ok' | 'warn' | 'fail'; text: string; fix?: string };
export type DoctorReport = {
  /** この構成で動かせるか（✗ が1つもない） */
  ok: boolean;
  model: string;
  embed: string | null;
  checks: DoctorCheck[];
  /** 最後の1行 */
  verdict: string;
  /** 動かせないとき、この機械で動く設定（コマンドラインの形） */
  recommend?: string;
};

/** 機械の事実の取り方（テストでは決まった値に差し替える） */
export type DoctorProbe = {
  nodeVersion: string;
  /** Playwright の Chromium の実行ファイル。入っていなければ undefined */
  chromiumPath(): string | undefined;
  machine(): { memGb: number; swapUsedGb?: number };
  /** ホームのあるディスクの空き。取れなければ undefined */
  diskFreeGb(): number | undefined;
};

/** ディスクの空きがこれ未満なら注意する。macOS のスワップは同じディスクを使うので、空きが少ないとモデルの読み込みが不安定になる */
const MIN_DISK_FREE_GB = 10;

const defaultProbe: DoctorProbe = {
  nodeVersion: process.versions.node,
  chromiumPath: () => {
    try {
      const p = chromium.executablePath();
      return p && existsSync(p) ? p : undefined;
    } catch {
      return undefined;
    }
  },
  machine: machineFacts,
  diskFreeGb: () => {
    try {
      const s = statfsSync(homedir());
      return (s.bavail * s.bsize) / 2 ** 30;
    } catch {
      return undefined;
    }
  },
};

const firstLine = (e: unknown) => String((e as Error)?.message ?? e).split('\n')[0];
const half = (ms?: number) => (ms === undefined ? undefined : ms / 2);

/** Ollama に届くか。届けば、分かる範囲で版も返す */
async function ollamaVersion(baseUrl: string): Promise<{ reachable: boolean; version?: string }> {
  let res: Response;
  try {
    res = await fetch(baseUrl + '/api/version', { signal: AbortSignal.timeout(5000) });
  } catch {
    return { reachable: false };
  }
  try {
    return { reachable: true, version: res.ok ? ((await res.json()) as { version?: string }).version : undefined };
  } catch {
    return { reachable: true };
  }
}

/** モデルが入っているか。確かめられないとき（Ollama 以外の相手など）は、入っているものとして先に進む（読み込みで分かる） */
async function installed(baseUrl: string, model: string): Promise<boolean> {
  try {
    const res = await fetch(baseUrl + '/api/show', { method: 'POST', body: JSON.stringify({ model }), signal: AbortSignal.timeout(5000) });
    return res.status !== 404 || !/not found/i.test(await res.text());
  } catch {
    return true;
  }
}

/** 1問だけ聞いて、かかった時間を返す。同じ問い合わせだと Ollama が前の答えをそのまま返すので、毎回ちがう文にする */
async function askOnce(stage: SystemOneDecider): Promise<number> {
  const t = performance.now();
  await stage.decide({ state: `doctor ${Date.now()} ${Math.random()}`, questions: { q: { type: 'noul', instructions: 'Is this a test request?' } } });
  return performance.now() - t;
}

export async function runDoctor(opts: { model: string; embed?: string; baseUrl?: string; timeoutMs?: number; loadTimeoutMs?: number; probe?: Partial<DoctorProbe>; /** 確認が1つ終わるたびに呼ぶ */ onCheck?: (c: DoctorCheck) => void }): Promise<DoctorReport> {
  const probe: DoctorProbe = { ...defaultProbe, ...opts.probe };
  const embed = opts.embed && opts.embed !== 'none' ? opts.embed : undefined;
  const checks: DoctorCheck[] = [];
  const add = (key: string, status: DoctorCheck['status'], text: string, fix?: string) => {
    const c: DoctorCheck = fix ? { key, status, text, fix } : { key, status, text };
    checks.push(c);
    opts.onCheck?.(c);
  };
  /** 意思決定モデルと埋め込みを、実行のときと同じ決まりで作る（埋め込みの待ち時間は半分） */
  const build = (model: string, withEmbed: boolean) => ({
    decider: createDecider(model, { baseUrl: opts.baseUrl, timeoutMs: opts.timeoutMs, loadTimeoutMs: opts.loadTimeoutMs }),
    embedder: withEmbed && embed ? createEmbedder(embed, { baseUrl: opts.baseUrl, timeoutMs: half(opts.timeoutMs), loadTimeoutMs: half(opts.loadTimeoutMs) }) : undefined,
  });

  if (Number(probe.nodeVersion.split('.')[0]) >= 24) add('node', 'ok', `Node ${probe.nodeVersion}`);
  else add('node', 'fail', `Node ${probe.nodeVersion}（24 以上が必要）`, 'Node 24 以上を入れる');
  if (probe.chromiumPath()) add('chromium', 'ok', 'Chromium（Playwright）が入っている');
  else add('chromium', 'fail', 'Chromium（Playwright）が入っていない', 'npx playwright install chromium');

  const { decider, embedder } = build(opts.model, true);
  const stages = decider.stages?.() ?? [];
  let recommend: string | undefined;

  /**
   * 段や埋め込みを減らした構成で点検をやり直し、通った最初のものを勧める。
   * bad は、読み込めなかった・1問が返らなかったモデル。それを含む構成は試さない
   * （通るはずがなく、読み込みの打ち切りを待つだけになる。1段目が原因なら、勧められる設定はない）
   */
  const recommendation = async (bad: string[]): Promise<string | undefined> => {
    const first = stages[0].name;
    const tries: { args: string; model: string; withEmbed: boolean }[] = [];
    // 埋め込みが原因なら、段はそのままで、埋め込みだけを外す
    if (embed && bad.includes(embed)) tries.push({ args: '--embed none', model: opts.model, withEmbed: false });
    if (stages.length > 1) tries.push({ args: `--model ${first}`, model: first, withEmbed: true });
    if (embed) tries.push({ args: `--model ${first} --embed none`, model: first, withEmbed: false });
    for (const t of tries) {
      const uses = [...(t.model === first ? [first] : stages.map((x) => x.name)), ...(t.withEmbed && embed ? [embed] : [])];
      if (uses.some((n) => bad.includes(n))) continue;
      const c = build(t.model, t.withEmbed);
      try {
        await preflight(c.decider, { embedder: c.embedder });
        return t.args;
      } catch (e) {
        if (!(e instanceof PreflightError)) throw e;
      }
    }
    return undefined;
  };

  /** モデルを1つずつ読み込み、同時に載るかを確かめる（実行の前の点検と同じ処理）。通れば、1問の応答時間も測る */
  const loadChecks = async () => {
    const loaded: LoadedModel[] = [];
    const sec = (ms: number) => (ms / 1000).toFixed(1);
    let reloaded: string[];
    try {
      reloaded = (await preflight(decider, { embedder, onLoaded: (m) => void loaded.push(m) })).reloaded;
    } catch (e) {
      if (!(e instanceof PreflightError)) throw e;
      const [first, ...rest] = e.message.split('\n');
      const why = first.replace(/^✗ /, '');
      for (const m of loaded) add(`latency:${m.name}`, 'ok', `${m.name}: 読み込み ${sec(m.loadMs)}秒`);
      if (e.reason === 'not-coloaded') add('coload', 'fail', why, rest.find((l) => l.includes('ほかのモデルが載っています: '))?.split(': ')[1]);
      else add(`latency:${e.model}`, 'fail', why, e.reason === 'load-timeout' ? `ほかのアプリを閉じてメモリを空けるか、待つ時間を延ばす（--load-timeout ${longerLoad(opts.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS)}）` : undefined);
      // 同時に載らないときは、原因が1つのモデルにあるわけではないので、どの構成も試す
      recommend = await recommendation(e.reason === 'not-coloaded' || !e.model ? [] : [e.model]);
      return;
    }
    const slow: string[] = [];
    for (const m of loaded) {
      try {
        const stage = stages.find((s) => s.name === m.name);
        const t = performance.now();
        const ms = m.kind === 'decider' && stage ? await askOnce(stage) : (await embedder!.query(`doctor ${Date.now()} ${Math.random()}`), performance.now() - t);
        add(`latency:${m.name}`, 'ok', `${m.name}: 読み込み ${sec(m.loadMs)}秒、${m.kind === 'decider' ? '1問' : '1回'} ${Math.round(ms)}ミリ秒`);
      } catch (e) {
        slow.push(m.name);
        add(`latency:${m.name}`, 'fail', firstLine(e));
      }
    }
    const together = `同時に載る: ${loaded.map((m) => m.name).join('、')}`;
    // 読み込み直して載った構成は動かせるが、メモリの余裕は少ない
    if (reloaded.length) add('coload', 'warn', `${together}（${reloaded.join('・')} は一度外れ、読み込み直して載った）`, '遅くなるときは、ほかのアプリを閉じる');
    else add('coload', 'ok', together);
    if (slow.length) recommend = await recommendation(slow);
  };

  /** Ollama の意思決定モデルを使わない構成（gen:、lexical）で、埋め込みだけを読み込んで確かめる */
  const embedOnlyChecks = async () => {
    if (embedder) {
      try {
        const t0 = performance.now();
        await embedder.warmup?.();
        const loadMs = performance.now() - t0;
        const t1 = performance.now();
        await embedder.query(`doctor ${Date.now()} ${Math.random()}`);
        add(`latency:${embedder.model}`, 'ok', `${embedder.model}: 読み込み ${(loadMs / 1000).toFixed(1)}秒、1回 ${Math.round(performance.now() - t1)}ミリ秒`);
      } catch (e) {
        add(`latency:${embedder.model}`, 'fail', firstLine(e), '埋め込みを使わない: --embed none');
      }
    }
    if (generative.length) add('unchecked', 'warn', `${generative.map((n) => `gen:${n}`).join('、')} の読み込みと応答は確かめていない（doctor が読み込んで確かめるのは、Ollama の意思決定モデルと埋め込みだけ）`);
  };

  // 生成モデル（gen:）と埋め込みも Ollama を使う。意思決定モデルがなくても、届くか・入っているかは確かめる
  const generative = opts.model.split('>').map((x) => x.trim()).filter((x) => x.startsWith('gen:')).map((x) => x.slice(4));
  if (stages.length || generative.length || embed) {
    const baseUrl = stages[0]?.baseUrl ?? ollamaUrl(opts.baseUrl);
    const v = await ollamaVersion(baseUrl);
    if (!v.reachable) add('ollama', 'fail', `Ollama に接続できない（${baseUrl}）`, 'ollama serve');
    else {
      add('ollama', 'ok', v.version ? `Ollama ${v.version}（${baseUrl}）` : `Ollama の版は不明（${baseUrl}）`);
      const names = [...stages.map((s) => s.name), ...generative, ...(embed ? [embed] : [])];
      const missing: string[] = [];
      for (const n of names) if (!(await installed(baseUrl, n))) missing.push(n);
      if (missing.length) add('installed', 'fail', `入っていないモデル: ${missing.join('、')}`, missing.map((n) => `ollama pull ${n}`).join(' && '));
      else {
        add('installed', 'ok', `モデルが入っている: ${names.join('、')}`);
        if (stages.length) await loadChecks();
        else await embedOnlyChecks();
      }
    }
  }

  const machine = probe.machine();
  add('memory', 'ok', `メモリ ${machine.memGb}GB${machine.swapUsedGb === undefined ? '' : `、スワップ使用 ${machine.swapUsedGb.toFixed(1)}GB`}`);
  const free = probe.diskFreeGb();
  if (free !== undefined) {
    if (free < MIN_DISK_FREE_GB) add('disk', 'warn', `ディスクの空き ${Math.floor(free)}GB（${MIN_DISK_FREE_GB}GB 未満）`, `不要なファイルを消して ${MIN_DISK_FREE_GB}GB 以上にする（macOS のスワップは同じディスクを使う）`);
    else add('disk', 'ok', `ディスクの空き ${Math.floor(free)}GB`);
  }

  const ok = !checks.some((c) => c.status === 'fail');
  const verdict = ok
    ? checks.some((c) => c.key === 'unchecked') ? '✓ 確かめた範囲では動かせます（⚠ の行は確かめていません）' : '✓ この構成で動かせます'
    : recommend
      ? `✗ この構成では動かせません。この機械で勧める設定: ${recommend}`
      : '✗ この構成では動かせません。上の ✗ を直してください';
  return { ok, model: opts.model, embed: embed ?? null, checks, verdict, ...(recommend ? { recommend } : {}) };
}

const MARK = { ok: '✓', warn: '⚠', fail: '✗' } as const;

export const doctorTitle = (model: string, embed?: string | null) => `mikiwame doctor（モデル ${model}、埋め込み ${embed && embed !== 'none' ? embed : 'なし'}）`;
/** 確認は1つ1行。直し方があれば、同じ行に「 → 直し方」で続ける */
export const formatCheck = (c: DoctorCheck) => `${MARK[c.status]} ${c.text}${c.fix ? ` → ${c.fix}` : ''}`;
