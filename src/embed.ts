// 埋め込みモデルによる「意味の近さ」で候補を並べる
//
// 字句（文字のバイグラム）の一致だけでは、言い換え（「サインインする」と「ログイン」）や
// 日本語の手順と英語の画面（「カートに入れる」と「Add to cart」）を結びつけられない。
// 候補が多くてモデルに全部を見せられない画面では、絞り込みの段階で正解を落とさないよう、
// 多言語の埋め込みモデルで手順の文と各要素の説明の近さを測って字句の点に足す。

import { ollamaUrl, timeoutOf } from './decider.ts';
import { seconds } from './format.ts';
import { marksOf } from './prune.ts';
import type { Candidate } from './snapshot.ts';

export type Embedder = {
  model: string;
  /** 手順の文（検索の問い合わせ側）を埋め込む */
  query(text: string): Promise<Float32Array>;
  /** 要素の説明（検索される文書側）をまとめて埋め込む */
  documents(texts: string[]): Promise<Float32Array[]>;
  /** モデルを読み込んでおく。読み込めなければ投げる */
  warmup?(): Promise<void>;
};

// モデルごとの、問い合わせ側・文書側に付ける前置き（付けないと精度が落ちるモデルがある）
const PREFIX: { re: RegExp; query: (t: string) => string; doc: (t: string) => string }[] = [
  {
    re: /qwen3-embedding/,
    query: (t) => `Instruct: Given a test step for a web page, retrieve the UI element that the step operates on\nQuery: ${t}`,
    doc: (t) => t,
  },
  { re: /embeddinggemma/, query: (t) => `task: search result | query: ${t}`, doc: (t) => `title: none | text: ${t}` },
];

function unit(v: number[]): Float32Array {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return Float32Array.from(v, (x) => x / n);
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** 読み込みが済んだあとの埋め込みを待つ時間 */
export const DEFAULT_EMBED_TIMEOUT_MS = 15_000;
/** モデルの読み込み（最初の1回）を待つ時間 */
export const DEFAULT_EMBED_LOAD_TIMEOUT_MS = 60_000;

export class EmbedError extends Error {
  /** unreachable: Ollama につながらない ／ timeout: 時間内に答えが返らない ／ http: HTTP のエラー */
  readonly reason: 'unreachable' | 'timeout' | 'http';
  readonly status?: number;

  constructor(message: string, reason: 'unreachable' | 'timeout' | 'http', status?: number) {
    super(message);
    this.reason = reason;
    this.status = status;
  }
}

export class OllamaEmbedder implements Embedder {
  readonly model: string;
  /** Ollama の URL（末尾の / なし） */
  readonly baseUrl: string;
  private readonly url: string;
  private readonly timeoutMs: number;
  /** 読み込み（最初の1回）を待つ時間 */
  readonly loadTimeoutMs: number;
  /**
   * 直前の失敗。次の読み込み（warmup）が通るまで、Ollama を呼ばずにこれを投げる。
   * 答えないモデルを手順のたびに待つと、1回ごとに打ち切りの時間がかかるため
   */
  private failed: EmbedError | undefined;
  private readonly cache = new Map<string, Float32Array>();
  private readonly cacheSize: number;
  private readonly prefix: (typeof PREFIX)[number] | undefined;
  /** 1回でも答えが返ったか（返るまでは、モデルの読み込みを含むものとして長く待つ） */
  private answered = false;
  /** 呼び出し回数と所要時間（ベンチマーク・レポート用） */
  calls = 0;
  ms = 0;

  constructor(model: string, opts: { baseUrl?: string; cacheSize?: number; timeoutMs?: number; loadTimeoutMs?: number } = {}) {
    this.model = model;
    this.baseUrl = ollamaUrl(opts.baseUrl);
    this.url = this.baseUrl + '/api/embed';
    this.timeoutMs = timeoutOf(opts.timeoutMs ?? DEFAULT_EMBED_TIMEOUT_MS);
    this.loadTimeoutMs = timeoutOf(opts.loadTimeoutMs ?? DEFAULT_EMBED_LOAD_TIMEOUT_MS);
    this.cacheSize = opts.cacheSize ?? 20000;
    this.prefix = PREFIX.find((p) => p.re.test(model));
  }

  private async request(input: string[], timeoutMs: number): Promise<number[][]> {
    let res: Response;
    let text: string;
    try {
      res = await fetch(this.url, {
        method: 'POST',
        body: JSON.stringify({ model: this.model, input, keep_alive: '30m', truncate: true }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await res.text();
    } catch (e) {
      if ((e as Error).name === 'TimeoutError') throw new EmbedError(`埋め込みモデル ${this.model} が ${seconds(timeoutMs)} 秒以内に答えない`, 'timeout');
      throw new EmbedError(`埋め込みモデル ${this.model} に接続できない: ${(e as Error).message}`, 'unreachable');
    }
    if (!res.ok) throw new EmbedError(`埋め込みモデル ${this.model}: HTTP ${res.status} ${text.slice(0, 200)}`, 'http', res.status);
    this.answered = true;
    return (JSON.parse(text) as { embeddings: number[][] }).embeddings;
  }

  private async embed(texts: string[]): Promise<Float32Array[]> {
    if (this.failed) throw this.failed;
    // まだ1回も答えていなければ、この問い合わせでモデルを読み込むことがある（始める前の点検を通らない
    // inspect や計測のスクリプト）。読み込みの時間まで待つ
    // 返すものは手元に持つ（同時に走る別の呼び出しや、下の片付けが、覚えたものを捨てても困らないように）
    const got = new Map<string, Float32Array>();
    for (const t of texts) if (this.cache.has(t)) got.set(t, this.cache.get(t)!);
    const missing = [...new Set(texts.filter((t) => !got.has(t)))];
    for (let i = 0; i < missing.length; i += 128) {
      const batch = missing.slice(i, i + 128);
      const t0 = performance.now();
      let vectors: number[][];
      try {
        vectors = await this.request(batch, this.answered ? this.timeoutMs : this.loadTimeoutMs);
      } catch (e) {
        this.failed = e as EmbedError;
        throw e;
      }
      this.calls++;
      this.ms += performance.now() - t0;
      vectors.forEach((e, k) => {
        got.set(batch[k], unit(e));
        this.cache.set(batch[k], got.get(batch[k])!);
      });
    }
    if (this.cache.size > this.cacheSize) {
      // 古いものから捨てる（Map は挿入順）
      for (const k of [...this.cache.keys()].slice(0, this.cache.size - this.cacheSize)) this.cache.delete(k);
    }
    return texts.map((t) => got.get(t)!);
  }

  async query(text: string): Promise<Float32Array> {
    return (await this.embed([this.prefix ? this.prefix.query(text) : text]))[0];
  }

  async documents(texts: string[]): Promise<Float32Array[]> {
    return this.embed(this.prefix ? texts.map(this.prefix.doc) : texts);
  }

  /** キャッシュを通さずに1件を埋め込んで、モデルを読み込む。通れば、止めていた呼び出しを再開する */
  async warmup(): Promise<void> {
    await this.request(['warmup'], this.loadTimeoutMs);
    this.failed = undefined;
  }
}

export function createEmbedder(model: string, opts: { baseUrl?: string; timeoutMs?: number; loadTimeoutMs?: number } = {}): Embedder {
  return new OllamaEmbedder(model, opts);
}

/** 埋め込みに使う要素の説明（ページごとに変わりにくい部分だけにして、キャッシュに当たりやすくする） */
export function embedText(c: Candidate): string {
  const parts = [c.name || '(no name)'];
  const marks = marksOf(c);
  if (marks.length) parts.push(marks.join(' '));
  if (c.context && c.context !== c.name) parts.push(c.context.slice(0, 60));
  if (c.section) parts.push(c.section.slice(0, 30));
  if (c.href && !c.href.startsWith('（')) parts.push(c.href.slice(0, 30));
  if (c.options?.length) parts.push(c.options.slice(0, 4).join(' / '));
  return `${c.role}: ${parts.join(' | ')}`;
}

/** 手順の文と各候補の近さ（コサイン類似度）。キーは候補の id */
export async function semanticScores(embedder: Embedder, query: string, candidates: Candidate[]): Promise<Map<string, number>> {
  const [q, docs] = await Promise.all([embedder.query(query), embedder.documents(candidates.map(embedText))]);
  return new Map(candidates.map((c, i) => [c.id, cosine(q, docs[i])]));
}

/**
 * 意味の近さを、字句の点に足す点に直す。ページ内の候補の中での偏差（z値）に重みを掛ける。
 * コサイン類似度の絶対値はモデルや文の長さで変わるので、ページ内の相対的な近さだけを使う
 */
export function semanticBoost(cos: Map<string, number>, weight: number): Map<string, number> {
  const xs = [...cos.values()];
  const mean = xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length || 1)) || 1;
  return new Map([...cos].map(([id, v]) => [id, (weight * (v - mean)) / sd]));
}
