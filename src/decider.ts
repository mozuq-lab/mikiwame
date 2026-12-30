// 意思決定モデル（Jev形式 /v1/systemone）のクライアント
//
// Decider は「状態テキスト＋名前付きの質問」を受け取り、質問ごとの答えを確率付きで返す。
// Ollama / LM Studio の意思決定モデル、比較用の生成LLM、二段構え（カスケード）を同じ形で扱う。

import { clip, oneLine, seconds } from './format.ts';

export type ChoiceQuestion = { type: 'choice'; instructions: string; criteria: Record<string, string> };
export type NoulQuestion = { type: 'noul'; instructions: string; criteria?: { true?: string; false?: string } };
export type ScoreQuestion = { type: 'score'; instructions: string; criteria: string[] };
export type Question = ChoiceQuestion | NoulQuestion | ScoreQuestion;

export type ChoiceAnswer = { type: 'choice'; choice: string; probabilities: Record<string, number>; confidence: number };
export type NoulAnswer = { type: 'noul'; noul: number };
export type ScoreAnswer = { type: 'score'; score: number; probabilities: Record<string, number>; confidence: number };
export type Answer = ChoiceAnswer | NoulAnswer | ScoreAnswer;

export type DecisionRequest = {
  state: string;
  questions: Record<string, Question>;
  /** PNG/JPEG/WebPの生base64（data URLではない）。画像対応モデルのみ */
  images?: string[];
};

export type DecisionResult = {
  answers: Record<string, Answer>;
  /** 判断にかかった時間（ミリ秒） */
  ms: number;
  inputTokens?: number;
  /** 実際に答えたモデル（カスケード時に下位モデルへ回った場合も分かるように） */
  model: string;
  /** 答えは出たが、いつもと違う経路だったときの注意（2段目が答えず、1段目の答えで進めた、など）。手順の警告になる */
  notes?: string[];
  /** 下位の段に聞くべき問いが、答えを得られないまま（聞けずに）手前の段の答えになっている */
  unconfirmed?: boolean;
};

export interface Decider {
  readonly name: string;
  readonly vision: boolean;
  /** 画面についての記述が正しいかを判定できるか。書かなければ、できる */
  readonly judges?: boolean;
  decide(req: DecisionRequest): Promise<DecisionResult>;
  /** 状態テキストに使えるおおよそのトークン数（分かる場合） */
  readonly contextTokens?: number;
  /** モデルを読み込んでおく（初回呼び出しの遅延を本番の計測から外すため） */
  warmup?(): Promise<void>;
  /** 使う Ollama の意思決定モデル（1段目から順に）。始める前の点検で、1つずつ読み込んで確かめるのに使う */
  stages?(): SystemOneDecider[];
  /** 答えないので呼ぶのをやめていた下位のモデルを、また試すようにする（モデルを読み込み直したあとに呼ぶ） */
  resetHealth?(): void;
  /** 答えなかった下位の段（数え直してから起きたもの）。なければ空 */
  troubles?(): StageTrouble[];
}

/** 答えなかった下位の段。実行のあとで、要約・端末の集計・計測のスクリプトが読む */
export type StageTrouble = {
  /** 何段目か（2から） */
  stage: number;
  model: string;
  /** 聞いたが、答えなかった回数 */
  unanswered: number;
  /** 呼ぶのをやめたあと、聞かずに、手前の段までの答えで進めた回数 */
  notAsked: number;
  /** いま、呼ぶのをやめているか */
  off: boolean;
};

/** 「2段目のモデル（d3:4b）」。注意の文をこれで始め、要約は、これを含む注意を「その段の話」と見分ける */
export const stageLabel = (t: Pick<StageTrouble, 'stage' | 'model'>): string => `${t.stage}段目のモデル（${t.model}）`;

/** 答えなかった段があった、と実行のあとで知らせる1行 */
export function troubleLine(t: StageTrouble): string {
  const kept = t.stage === 2 ? '1段目の答え' : `${t.stage - 1}段目までの答え`;
  return t.off
    ? `${stageLabel(t)}が${t.unanswered}回答えなかったので、途中から呼ぶのをやめた（そのあと、${kept}だけで進めた問いが${t.notAsked}回）。mikiwame doctor で確かめる`
    : `${stageLabel(t)}が${t.unanswered}回答えなかった（その問いは、${kept}で進めた）。続くなら mikiwame doctor で確かめる`;
}

/** 読み込みが済んだあとの問い合わせを待つ時間。これを超えたら、モデルが答えなかったものとして扱う */
export const DEFAULT_TIMEOUT_MS = 30_000;
/** モデルの読み込み（最初の1問）を待つ時間 */
export const DEFAULT_LOAD_TIMEOUT_MS = 120_000;

export class DeciderError extends Error {
  /** HTTP のエラーのときの状態コード */
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

/** Ollama につながらない */
export class DeciderUnreachableError extends DeciderError {}

/** つながったが、時間内に答えが返らない（メモリが足りず、モデルを読み込めていないときに起きる） */
export class DeciderTimeoutError extends DeciderError {}

/** Ollama の接続先。指定がなければ、環境変数 MIKIWAME_OLLAMA_URL、それもなければ手元の既定のポート */
export const ollamaUrl = (baseUrl?: string): string => (baseUrl ?? process.env.MIKIWAME_OLLAMA_URL ?? 'http://127.0.0.1:11434').replace(/\/$/, '');

/**
 * 打ち切りの時間を、AbortSignal.timeout が受け取れる値にする（整数のミリ秒、1 〜 2^31-1）。
 * 小数（16.1秒 = 16100.000000000002ミリ秒）や 2^32 以上は例外になり、「接続できない」と見分けがつかなくなる。
 * 2^31 以上は、Node が1ミリ秒として扱い、すぐに時間切れになる
 */
export function timeoutOf(ms: number): number {
  return Math.min(2 ** 31 - 1, Math.max(1, Math.round(ms)));
}

/** 選択肢の確率を降順に並べる */
export function ranked(a: ChoiceAnswer): [string, number][] {
  return Object.entries(a.probabilities).sort((x, y) => y[1] - x[1]);
}

/** 1位と2位の確率の差。確信度の指標として confidence（エントロピー由来）より扱いやすい */
export function margin(a: ChoiceAnswer): number {
  const r = ranked(a);
  return (r[0]?.[1] ?? 0) - (r[1]?.[1] ?? 0);
}

type ModelInfo = { contextTokens: number; vision: boolean };

/** 既知の意思決定モデルの性質（ollama ps の CONTEXT と /api/show の capabilities の値）。warmup で実際の値に更新する */
const KNOWN_MODELS: Record<string, ModelInfo> = {
  'strands-decider': { contextTokens: 4096, vision: false },
  'tev1': { contextTokens: 2048, vision: false },
  'tev1:0.8b': { contextTokens: 2048, vision: false },
  'nimble': { contextTokens: 8192, vision: false },
  'd1-omni:600m': { contextTokens: 16384, vision: true },
  'd3:2b': { contextTokens: 8192, vision: true },
  'd3:4b': { contextTokens: 8192, vision: true },
  'pplx-decider-flash': { contextTokens: 32768, vision: true },
  'clef-flash': { contextTokens: 8192, vision: true },
};

export function modelInfo(model: string): ModelInfo {
  return KNOWN_MODELS[model] ?? KNOWN_MODELS[model.replace(/:latest$/, '')] ?? { contextTokens: 4096, vision: false };
}

/** モデルに聞いて、答えの本文を返す。答えない・つながらない・HTTP のエラーは、それぞれの例外にする */
async function postJson(name: string, url: string, body: unknown, timeoutMs: number): Promise<string> {
  let res: Response;
  let text: string;
  try {
    // 本文を読み終えるまでを、1つの打ち切りで囲む（答えの途中で止まった場合も、同じ時間で切り上げる）
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    text = await res.text();
  } catch (e) {
    if ((e as Error).name === 'TimeoutError') {
      throw new DeciderTimeoutError(`${name} が ${seconds(timeoutMs)} 秒以内に答えません（Ollama には接続できています）。メモリが足りず、モデルを読み込めていない可能性があります。mikiwame doctor で確かめられます`);
    }
    throw new DeciderUnreachableError(`意思決定モデルに接続できません（${url}）: ${(e as Error).message}`);
  }
  if (!res.ok) throw new DeciderError(`${name}: HTTP ${res.status} ${text.slice(0, 300)}`, res.status);
  return text;
}

/** モデルの返事を読む。JSON でないものと、答えの代わりの失敗の知らせは、返事の文を添えて止める */
function readReply<T>(name: string, text: string): Partial<T> {
  let out: (Partial<T> & { error?: unknown }) | null;
  try {
    out = JSON.parse(text) as typeof out;
  } catch {
    throw new DeciderError(`モデル ${name} の返事を読めない（${text.trim() ? `「${clip(oneLine(text), 60)}」` : '空'}）`);
  }
  const error = out?.error;
  const why = error && typeof error === 'object' ? ((error as { message?: unknown }).message ?? JSON.stringify(error)) : error;
  if (why) throw new DeciderError(`モデル ${name} が、答えの代わりに失敗を返した（${clip(oneLine(String(why)), 200)}）`);
  return out ?? {};
}

/** 問いの答えが、使える形で返っているか */
function isAnswer(q: Question, answer: Answer | null | undefined): boolean {
  const a = answer as Partial<Omit<ChoiceAnswer, 'type'> & Omit<NoulAnswer, 'type'> & Omit<ScoreAnswer, 'type'>> | null | undefined;
  if (q.type === 'choice') return typeof a?.choice === 'string' && Object.hasOwn(q.criteria, a.choice) && !!a.probabilities;
  return typeof (q.type === 'noul' ? a?.noul : a?.score) === 'number';
}

/** Ollama / LM Studio の /v1/systemone を呼ぶ */
export class SystemOneDecider implements Decider {
  readonly name: string;
  vision: boolean;
  contextTokens: number;
  /** Ollama の URL（末尾の / なし） */
  readonly baseUrl: string;
  private readonly url: string;
  private readonly timeoutMs: number;
  /** 読み込み（最初の1問）を待つ時間 */
  readonly loadTimeoutMs: number;
  private readonly visionForced: boolean;
  /**
   * 使わない間もモデルを読み込んだままにしておく時間（Ollama の keep_alive）。
   * Ollama の既定の5分だと、結果を読んで手順を直している間に外れ、読み込み直しに d3:4b で16秒かかる
   */
  private readonly keepAlive: string;

  constructor(model: string, opts: { baseUrl?: string; timeoutMs?: number; loadTimeoutMs?: number; vision?: boolean; keepAlive?: string } = {}) {
    this.name = model;
    const info = modelInfo(model);
    this.vision = opts.vision ?? info.vision;
    this.visionForced = opts.vision !== undefined;
    this.contextTokens = info.contextTokens;
    this.baseUrl = ollamaUrl(opts.baseUrl);
    this.url = this.baseUrl + '/v1/systemone';
    this.timeoutMs = timeoutOf(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    this.loadTimeoutMs = timeoutOf(opts.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS);
    this.keepAlive = opts.keepAlive ?? process.env.MIKIWAME_KEEP_ALIVE ?? '30m';
  }

  /** Ollama の /api/show から、読み込み時のコンテキスト長と画像対応かを読む（LM Studio では失敗してよい） */
  async describeModel(): Promise<void> {
    try {
      const res = await fetch(this.baseUrl + '/api/show', { method: 'POST', body: JSON.stringify({ model: this.name }), signal: AbortSignal.timeout(5000) });
      if (!res.ok) return;
      const d = (await res.json()) as { parameters?: string; capabilities?: string[]; model_info?: Record<string, unknown> };
      const numCtx = d.parameters?.match(/num_ctx\s+(\d+)/)?.[1];
      const trained = Object.entries(d.model_info ?? {}).find(([k]) => k.endsWith('context_length'))?.[1];
      // num_ctx の指定がなければ Ollama の既定（多くの環境で 4096〜8192）になるので、控えめに見積もる
      const ctx = numCtx ? Number(numCtx) : Math.min(Number(trained) || 8192, 8192);
      if (ctx > 0) this.contextTokens = ctx;
      if (!this.visionForced && d.capabilities) this.vision = d.capabilities.includes('vision');
    } catch {
      // 取れなければ既知の値のまま
    }
  }

  decide(req: DecisionRequest): Promise<DecisionResult> {
    return this.ask(req, this.timeoutMs);
  }

  private async ask(req: DecisionRequest, timeoutMs: number): Promise<DecisionResult> {
    const body: Record<string, unknown> = { model: this.name, state: req.state, questions: req.questions, keep_alive: this.keepAlive };
    if (req.images?.length) {
      if (!this.vision) throw new DeciderError(`${this.name} は画像入力に対応していません`);
      body.images = req.images;
    }
    const t0 = performance.now();
    const text = await postJson(this.name, this.url, body, timeoutMs);
    const ms = performance.now() - t0;
    const json = readReply<{ answers: Record<string, Answer>; usage: { input_tokens?: number } }>(this.name, text);
    const answers = json.answers;
    if (!answers || !Object.entries(req.questions).every(([k, q]) => isAnswer(q, answers[k]))) throw new DeciderError(`モデル ${this.name} の答えを読めない（返事: 「${clip(oneLine(text), 60)}」）`);
    return { answers, ms, inputTokens: json.usage?.input_tokens, model: this.name };
  }

  /** 読み込みを伴う最初の1問は、ふだんの問い合わせより長く待つ */
  async warmup(): Promise<void> {
    await this.describeModel();
    await this.ask({
      state: 'warmup',
      questions: { w: { type: 'noul', instructions: 'Is this a warmup request?' } },
    }, this.loadTimeoutMs);
  }

  stages(): SystemOneDecider[] {
    return [this];
  }
}

/**
 * 比較用：普通の生成LLM（Ollama /api/chat）に同じ質問を答えさせる。
 * 確率は取れないので、選んだ答えを 1.0 とする。
 */
class GenerativeDecider implements Decider {
  /** 指定と同じ書き方の名前（gen:qwen3.5:4b）。意思決定モデルと見分けられるように */
  readonly name: string;
  private readonly model: string;
  readonly vision = false;
  private readonly url: string;
  private readonly timeoutMs: number;
  private readonly loadTimeoutMs: number;
  /** 1回でも答えたか（最初の1問は、モデルの読み込みを待つ） */
  private answered = false;

  constructor(model: string, opts: { baseUrl?: string; timeoutMs?: number; loadTimeoutMs?: number } = {}) {
    this.name = `gen:${model}`;
    this.model = model;
    this.url = ollamaUrl(opts.baseUrl) + '/api/chat';
    this.timeoutMs = timeoutOf(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    this.loadTimeoutMs = timeoutOf(opts.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS);
  }

  async decide(req: DecisionRequest): Promise<DecisionResult> {
    const t0 = performance.now();
    const answers: Record<string, Answer> = {};
    for (const [name, q] of Object.entries(req.questions)) {
      let prompt = `状態:\n${req.state}\n\n質問: ${q.instructions}\n`;
      let schema: Record<string, unknown>;
      if (q.type === 'choice') {
        prompt += '選択肢:\n' + Object.entries(q.criteria).map(([k, v]) => `- ${k}: ${v}`).join('\n') + '\n選択肢のキーを1つだけ answer に入れて答えてください。';
        schema = { type: 'object', properties: { answer: { type: 'string', enum: Object.keys(q.criteria) } }, required: ['answer'] };
      } else if (q.type === 'noul') {
        prompt += 'true か false で answer に答えてください。';
        schema = { type: 'object', properties: { answer: { type: 'boolean' } }, required: ['answer'] };
      } else {
        prompt += '段階（低い順）:\n' + q.criteria.map((c, i) => `${i}: ${c}`).join('\n') + '\n段階の番号を answer に入れて答えてください。';
        schema = { type: 'object', properties: { answer: { type: 'integer' } }, required: ['answer'] };
      }
      const body = { model: this.model, stream: false, think: false, format: schema, options: { temperature: 0 }, messages: [{ role: 'user', content: prompt }] };
      const text = await postJson(this.model, this.url, body, this.answered ? this.timeoutMs : this.loadTimeoutMs);
      this.answered = true;
      const content = readReply<{ message: { content?: string } }>(this.name, text).message?.content ?? '';
      let answer: unknown;
      try {
        answer = (JSON.parse(content) as { answer?: unknown } | null)?.answer;
      } catch {
        // 下で、読めない答えとして止める
      }
      // 読めない答えを、先頭の選択肢や「いいえ」とみなすと、確信のある答えとして、違う要素を押してしまう
      const unread = () => new DeciderError(`モデル ${this.name} の答えを読めない（返事: ${content ? `「${clip(oneLine(content), 60)}」` : '空'}）`);
      if (q.type === 'choice') {
        const keys = Object.keys(q.criteria);
        const choice = String(answer);
        if (!keys.includes(choice)) throw unread();
        answers[name] = { type: 'choice', choice, probabilities: Object.fromEntries(keys.map((k) => [k, k === choice ? 1 : 0])), confidence: 1 };
      } else if (q.type === 'noul') {
        if (typeof answer !== 'boolean') throw unread();
        answers[name] = { type: 'noul', noul: answer ? 1 : 0 };
      } else {
        if (typeof answer !== 'number' || !Number.isInteger(answer) || answer < 0 || answer >= q.criteria.length) throw unread();
        answers[name] = { type: 'score', score: answer, probabilities: { [String(answer)]: 1 }, confidence: 1 };
      }
    }
    return { answers, ms: performance.now() - t0, model: this.name };
  }
}

/** 2段目がこの回数だけ続けて答えなかったら、その実行では以降は2段目を呼ばない */
const FALLBACK_FAILURES_TO_SKIP = 2;

/** 下位のモデルが「答えなかった」とみなす失敗。入力が長すぎる（HTTP 400・413）などは含めない（呼び出し側が候補を減らして聞き直す） */
function noAnswer(e: unknown): boolean {
  return e instanceof DeciderTimeoutError || e instanceof DeciderUnreachableError || (e instanceof DeciderError && (e.status ?? 0) >= 500);
}

/**
 * 二段構え：まず速いモデルに聞き、迷っている答えだけ大きいモデルに聞き直す。
 * - choice: 1位と2位の差が minMargin 未満
 * - noul:   確率が uncertain の幅に入っている
 *
 * 2段目が答えないとき（時間切れ・接続できない・HTTP 500番台）は、エラーにする。
 * continueOnNoAnswer を指定すると、1段目の答えをそのまま返して注意を付ける。確率が足りなければ、呼び出し側が止める。
 * 続けて答えなければ、以降は2段目を呼ばない（メモリが足りずにモデルが外れたときに、手順のたびに打ち切りの時間を待たないため）。
 * 続けるのは、注意（notes）か troubles() を利用者に見せる呼び出し側だけにする。計測のスクリプトのように答えだけを
 * 数える呼び出し側が続けると、1段目だけの答えが、二段構えの結果として黙って数えられる
 */
export type CascadeOptions = {
  minMargin?: number;
  uncertain?: [number, number];
  /** 下位の段が答えないとき、手前の段までの答えで続ける（既定は、エラーにする） */
  continueOnNoAnswer?: boolean;
};

export class CascadeDecider implements Decider {
  readonly name: string;
  readonly vision: boolean;
  /** 2段目に回した回数（答えなかった回も含む） */
  escalations = 0;
  /** 2段目が続けて答えなかった回数 */
  private fallbackFailures = 0;
  /** 2段目を呼ぶのをやめているか */
  private fallbackOff = false;
  /** 2段目が答えなかった回数（数え直すまでの合計） */
  private fallbackUnanswered = 0;
  /** 2段目を呼ぶのをやめたあと、聞かずに1段目の答えで進めた回数 */
  private fallbackNotAsked = 0;
  private readonly primary: Decider;
  private readonly fallback: Decider;
  private readonly opts: CascadeOptions;

  constructor(primary: Decider, fallback: Decider, opts: CascadeOptions = {}) {
    this.primary = primary;
    this.fallback = fallback;
    this.opts = opts;
    this.name = `${primary.name}→${fallback.name}`;
    this.vision = primary.vision && fallback.vision;
  }

  get contextTokens(): number | undefined {
    const a = this.primary.contextTokens;
    const b = this.fallback.contextTokens;
    return a && b ? Math.min(a, b) : (a ?? b);
  }

  async decide(req: DecisionRequest): Promise<DecisionResult> {
    const first = await this.primary.decide(req);
    // 公開の練習用サイト（604問）で、0.5 だと 96.9%・中央値201ms・2段目25%、
    // 0.7 だと 98.0%・219ms・39%、0.85 だと 98.3%・431ms・57% だった
    const minMargin = this.opts.minMargin ?? DEFAULT_MIN_MARGIN;
    const [lo, hi] = this.opts.uncertain ?? [0.2, 0.8];
    const unsure = Object.entries(first.answers).filter(([, a]) =>
      (a.type === 'choice' && margin(a) < minMargin) || (a.type === 'noul' && a.noul > lo && a.noul < hi),
    ).map(([k]) => k);
    if (!unsure.length) return first;
    if (this.fallbackOff) {
      this.fallbackNotAsked++;
      return { ...first, unconfirmed: true };
    }
    this.escalations++;
    const t0 = performance.now();
    let second: DecisionResult;
    try {
      second = await this.fallback.decide({
        ...req,
        questions: Object.fromEntries(unsure.map((k) => [k, req.questions[k]])),
      });
    } catch (e) {
      if (!this.opts.continueOnNoAnswer || !noAnswer(e)) throw e;
      // 並列の問い合わせが同時に失敗しても、「以降は呼ばない」と知らせるのは、切り替えた1回だけ
      const wasOff = this.fallbackOff;
      this.fallbackUnanswered++;
      if (++this.fallbackFailures >= FALLBACK_FAILURES_TO_SKIP) this.fallbackOff = true;
      const stage = this.stage;
      const who = stageLabel({ stage, model: this.fallback.name });
      const kept = stage === 2 ? '1段目の答え' : `${stage - 1}段目までの答え`;
      const note = !wasOff && this.fallbackOff
        ? `${who}が${FALLBACK_FAILURES_TO_SKIP}回続けて答えなかったので、${kept}で進めた。この実行では、以降は${stage}段目を呼ばない`
        : `${who}が答えなかったので、${kept}で進めた`;
      return { ...first, ms: first.ms + (performance.now() - t0), notes: [...(first.notes ?? []), note], unconfirmed: true };
    }
    this.fallbackFailures = 0;
    const notes = [...(first.notes ?? []), ...(second.notes ?? [])];
    return {
      answers: { ...first.answers, ...second.answers },
      ms: first.ms + second.ms,
      inputTokens: (first.inputTokens ?? 0) + (second.inputTokens ?? 0),
      model: `${first.model}→${second.model}`,
      ...(notes.length ? { notes } : {}),
      ...(second.unconfirmed ? { unconfirmed: true } : {}),
    };
  }

  /** 1つずつ順に読み込む（同時に読み込むと、メモリが足りないときに、どのモデルで詰まったかが分からない） */
  async warmup(): Promise<void> {
    await this.primary.warmup?.();
    await this.fallback.warmup?.();
    this.resetHealth();
  }

  resetHealth(): void {
    this.fallbackFailures = 0;
    this.fallbackOff = false;
    this.fallbackUnanswered = 0;
    this.fallbackNotAsked = 0;
    this.primary.resetHealth?.();
    this.fallback.resetHealth?.();
  }

  /** 下位のモデルが何段目か。1段目が二段構えなら、その段の数も数える（Ollama を使わない段も1つと数える） */
  private get stage(): number {
    return (this.primary instanceof CascadeDecider ? this.primary.stage : Math.max(1, this.primary.stages?.().length ?? 1)) + 1;
  }

  troubles(): StageTrouble[] {
    const own = this.fallbackUnanswered || this.fallbackNotAsked
      ? [{ stage: this.stage, model: this.fallback.name, unanswered: this.fallbackUnanswered, notAsked: this.fallbackNotAsked, off: this.fallbackOff }]
      : [];
    return [...(this.primary.troubles?.() ?? []), ...own];
  }

  stages(): SystemOneDecider[] {
    return [...(this.primary.stages?.() ?? []), ...(this.fallback.stages?.() ?? [])];
  }
}

/**
 * モデルを使わず、文字のバイグラム一致だけで答える（Ollamaのない環境での配線確認と、比較の基準用）。
 * 画面判定（noul）は検証文の文字が画面にどれだけ含まれるかで近似するだけなので、当てにしないこと。
 */
export class LexicalDecider implements Decider {
  readonly name: string = 'lexical';
  readonly vision = false;
  /** 同じ文字がどれだけあるかしか見ないので、「完了していません」の画面でも「完了している」が高い点になる */
  readonly judges: boolean = false;

  async decide(req: DecisionRequest): Promise<DecisionResult> {
    const grams = (s: string) => {
      const n = s.normalize('NFKC').toLowerCase().replace(/[\s「」『』、。・:：()（）]+/g, '');
      const out = new Set<string>();
      for (let i = 0; i < n.length - 1; i++) out.add(n.slice(i, i + 2));
      return out;
    };
    const cover = (q: Set<string>, t: Set<string>) => {
      if (!q.size) return 0;
      let hit = 0;
      for (const b of q) if (t.has(b)) hit++;
      return hit / q.size;
    };
    const answers: Record<string, Answer> = {};
    for (const [k, q] of Object.entries(req.questions)) {
      if (q.type === 'choice') {
        const dismiss = /ダイアログを閉じる/.test(q.instructions);
        const op = grams((q.instructions.match(/操作「(.+)」/)?.[1] ?? q.instructions).replace(/(を|に|で)?(クリック|押す|入力|選択|選ぶ|する|ボタン|リンク)/g, ''));
        const scores = Object.entries(q.criteria).filter(([id]) => id !== 'none').map(([id, desc]) => {
          const [head, ...restParts] = desc.split(' ／ ');
          const role = head.match(/^(\S+?)「/)?.[1] ?? '';
          let s = dismiss ? (/閉じる|同意|OK|許可|×|キャンセル/.test(head) ? 1 : 0) : cover(op, grams(head)) + 0.4 * cover(op, grams(restParts.join(' ')));
          if (/ボタン/.test(q.instructions) && role === 'ボタン') s += 0.1;
          if (/入力/.test(q.instructions) && /入力欄/.test(role)) s += 0.3;
          return [id, s] as const;
        });
        const total = scores.reduce((n, [, s]) => n + Math.exp(4 * s), 0);
        const probabilities = Object.fromEntries(scores.map(([id, s]) => [id, Math.exp(4 * s) / total]));
        const choice = scores.reduce((a, b) => (b[1] > a[1] ? b : a), ['none', -1] as const)[0];
        answers[k] = { type: 'choice', choice, probabilities, confidence: probabilities[choice] ?? 0 };
      } else if (q.type === 'noul') {
        const claim = q.instructions.match(/「(.+)」/)?.[1] ?? q.instructions;
        answers[k] = { type: 'noul', noul: cover(grams(claim), grams(req.state)) };
      } else {
        answers[k] = { type: 'score', score: 0, probabilities: { '0': 1 }, confidence: 0 };
      }
    }
    return { answers, ms: 0, model: this.name };
  }
}

/** 二段構えで、1段目の1位と2位の確率の差がこれ未満なら2段目に聞く */
export const DEFAULT_MIN_MARGIN = 0.7;

/** "strands-decider" / "strands-decider>clef-flash" / "gen:qwen3.5:4b" / "lexical" の形式からDeciderを作る */
export function createDecider(spec: string, opts: { baseUrl?: string; minMargin?: number; timeoutMs?: number; loadTimeoutMs?: number; continueOnNoAnswer?: boolean } = {}): Decider {
  const parts = spec.split('>').map((s) => s.trim()).filter(Boolean);
  const one = (s: string): Decider => (s === 'lexical' ? new LexicalDecider() : s.startsWith('gen:') ? new GenerativeDecider(s.slice(4), opts) : new SystemOneDecider(s, opts));
  if (parts.length === 1) return one(parts[0]);
  return parts.slice(1).reduce<Decider>((acc, s) => new CascadeDecider(acc, one(s), { minMargin: opts.minMargin, continueOnNoAnswer: opts.continueOnNoAnswer }), one(parts[0]));
}
