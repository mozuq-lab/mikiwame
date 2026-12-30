// Claude Code の記録（claude -p --output-format stream-json）から、1回ごとの数字を出す。
// 記録の形は Agent SDK の SDKMessage（system/init、assistant、user の tool_result、result）。
// 10分で打ち切った記録には result の行がないので、そこまでの行から数える

import { conclusionOf } from './answer.ts';
import type { Conclusion } from './answer.ts';

export type StreamEvent = Record<string, unknown>;

/** 記録（1行に1つの JSON）を読む。JSON でない行は捨てる */
export function readEvents(text: string): StreamEvent[] {
  const events: StreamEvent[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const v: unknown = JSON.parse(line);
      if (v && typeof v === 'object' && !Array.isArray(v)) events.push(v as StreamEvent);
    } catch {
      // 途中で切れた行などは捨てる
    }
  }
  return events;
}

export type LocalStats = {
  /** run_steps を呼んだ回数 */
  runs: number;
  /** 実行した手順（通ったものと、失敗したもの） */
  steps: number;
  passed: number;
  modelCalls: number;
  seconds: number;
  failed: { text: string; error: string }[];
  /** 「注意:」の行の数 */
  notes: number;
  /** そのうち、モデルが答えなかったことを知らせるもの（文に「段目のモデル」を含む） */
  stageNotes: number;
};

/** mikiwame の run_steps が返した文（src/session.ts の act() の text）から、手元の側の数字を出す */
export function localStats(resultTexts: string[]): LocalStats {
  const s: LocalStats = { runs: resultTexts.length, steps: 0, passed: 0, modelCalls: 0, seconds: 0, failed: [], notes: 0, stageNotes: 0 };
  for (const text of resultTexts) {
    // 手順の結果は、集計の行（（N手順中…））まで。そのあとは画面の説明なので読まない
    const lines = text.split('\n');
    const end = lines.findIndex((l) => /^（\d+手順中\d+手順が通過、/.test(l));
    const total = end < 0 ? undefined : lines[end].match(/^（\d+手順中\d+手順が通過、([\d.]+)秒、モデル呼び出し(\d+)回/);
    if (total) {
      s.seconds += Number(total[1]);
      s.modelCalls += Number(total[2]);
    }
    const body = end < 0 ? lines : lines.slice(0, end);
    body.forEach((line, i) => {
      const step = line.match(/^([✓✗]) \d+\. (.*)$/);
      if (step) {
        s.steps++;
        if (step[1] === '✓') s.passed++;
        // 失敗した手順の次の行が、理由
        else s.failed.push({ text: step[2].split(' → ')[0], error: (body[i + 1] ?? '').startsWith('   ') ? body[i + 1].trim() : '' });
      } else if (line.startsWith('   注意: ')) {
        s.notes++;
        if (line.includes('段目のモデル')) s.stageNotes++;
      }
    });
  }
  s.seconds = Math.round(s.seconds * 10) / 10;
  return s;
}

export type SessionMetrics = {
  /** result の行があり、エラーでない */
  finished: boolean;
  model: string;
  turns: number;
  /** result の duration_ms。なければ 0 */
  durationMs: number;
  /** result の total_cost_usd（API での料金に換算した額）。なければ undefined */
  costUsd: number | undefined;
  /** partial: result がなく、応答ごとの値を足したもの */
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number; partial: boolean };
  /** 最初の応答の時点の入力（入力＋キャッシュの読み書き）。システムプロンプトと道具の説明の量 */
  baseTokens: number;
  /** 道具の呼び出しの合計 */
  toolCalls: number;
  /** ブラウザの道具（名前が browserPrefix で始まるもの）の呼び出し */
  browserCalls: number;
  /** その結果の文字数 */
  browserChars: number;
  /** その結果に入っていた画像の枚数 */
  browserImages: number;
  bashCalls: number;
  /** 許可がなく断られた呼び出し */
  denied: number;
  /** Read で読んだファイル。計測用のフォルダの外を読んでいないかを、計測スクリプトが確かめる */
  reads: string[];
  /** init の skills に mikiwame がある（置いたスキルが見つかっている） */
  skillListed: boolean;
  /** Skill の道具で、名前に mikiwame を含むスキルを読んだ */
  skillLoaded: boolean;
  /** init の時点でつながっていない MCP サーバーの名前 */
  mcpFailed: string[];
  byTool: Record<string, { calls: number; chars: number }>;
  /** 結果の大きい順に5つ */
  largest: { tool: string; chars: number }[];
  /** result の result。なければ、最後の応答の文字 */
  answer: string;
  conclusion: Conclusion | undefined;
  correct: boolean;
  /** 手元の側の数字（browserPrefix が mcp__mikiwame__ のとき） */
  local?: LocalStats;
};

type Block = { type?: string; id?: string; name?: string; input?: unknown; text?: string; tool_use_id?: string; content?: unknown; is_error?: boolean };
type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
type Message = { id?: string; content?: unknown; usage?: Usage };

const blocksOf = (e: StreamEvent): Block[] => {
  const content = (e.message as Message | undefined)?.content;
  return Array.isArray(content) ? (content as Block[]) : [];
};
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** 道具の結果の中身（文字か、文字や画像の配列）から、文字と、画像の枚数を取り出す */
function resultContent(content: unknown): { text: string; images: number } {
  if (typeof content === 'string') return { text: content, images: 0 };
  if (!Array.isArray(content)) return { text: '', images: 0 };
  const blocks = content as Block[];
  return { text: blocks.filter((b) => b?.type === 'text').map((b) => b.text ?? '').join('\n'), images: blocks.filter((b) => b?.type === 'image').length };
}

/** init の行で、つながっていない MCP サーバーの名前（status が connected でないもの）。計測スクリプトが、流している途中で使う */
export function mcpFailedOf(init: StreamEvent): string[] {
  const servers = Array.isArray(init.mcp_servers) ? (init.mcp_servers as { name?: string; status?: string }[]) : [];
  return servers.filter((s) => s.status !== 'connected').map((s) => String(s.name));
}

/** timedOut: 上限を過ぎて止めた回。そこまでの文に結論の行があっても、不正解にする */
export function sessionMetrics(events: StreamEvent[], opts: { browserPrefix: string; expected: Conclusion; timedOut?: boolean }): SessionMetrics {
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
  const result = events.findLast((e) => e.type === 'result');
  const assistants = events.filter((e) => e.type === 'assistant');

  // 道具の呼び出し。1回の応答が複数の行に分かれることがあるので、呼び出しの番号でまとめる
  const calls = new Map<string, { name: string; input: unknown }>();
  for (const e of assistants) for (const b of blocksOf(e)) if (b.type === 'tool_use' && b.id) calls.set(b.id, { name: String(b.name), input: b.input });
  const results = new Map<string, { text: string; images: number }>();
  for (const e of events) if (e.type === 'user') for (const b of blocksOf(e)) if (b.type === 'tool_result' && b.tool_use_id) results.set(b.tool_use_id, resultContent(b.content));

  const byTool: SessionMetrics['byTool'] = {};
  const sizes: { tool: string; chars: number }[] = [];
  let browserCalls = 0;
  let browserChars = 0;
  let browserImages = 0;
  const stepTexts: string[] = [];
  for (const [id, call] of calls) {
    const r = results.get(id) ?? { text: '', images: 0 };
    const t = (byTool[call.name] ??= { calls: 0, chars: 0 });
    t.calls++;
    t.chars += r.text.length;
    if (results.has(id)) sizes.push({ tool: call.name, chars: r.text.length });
    if (call.name.startsWith(opts.browserPrefix)) {
      browserCalls++;
      browserChars += r.text.length;
      browserImages += r.images;
    }
    if (call.name === 'mcp__mikiwame__run_steps' && results.has(id)) stepTexts.push(r.text);
  }

  // トークン。result があればその値、なければ、応答（message.id）ごとに1回ずつ足す。
  // 応答の行の usage は、書き始めの時点の値。足した結果は下限で、出力は終わりの値の1割ほどにしかならない（partial: true を付け、表では「以上」と書く）
  const perMessage = new Map<string, Usage>();
  assistants.forEach((e, i) => {
    const m = e.message as Message | undefined;
    if (m?.usage) perMessage.set(m.id ?? `#${i}`, m.usage);
  });
  const sum = (u: Usage[]) => ({
    input: u.reduce((n, x) => n + num(x.input_tokens), 0),
    output: u.reduce((n, x) => n + num(x.output_tokens), 0),
    cacheRead: u.reduce((n, x) => n + num(x.cache_read_input_tokens), 0),
    cacheWrite: u.reduce((n, x) => n + num(x.cache_creation_input_tokens), 0),
  });
  const total = result?.usage ? { ...sum([result.usage as Usage]), partial: false } : { ...sum([...perMessage.values()]), partial: true };
  const first = [...perMessage.values()][0];

  const lastText = assistants.flatMap((e) => blocksOf(e)).filter((b) => b.type === 'text' && b.text).at(-1)?.text ?? '';
  const answer = typeof result?.result === 'string' ? result.result : lastText;
  const conclusion = conclusionOf(answer);
  const skills = Array.isArray(init?.skills) ? (init.skills as unknown[]).map(String) : [];
  const all = [...calls.values()];

  return {
    finished: Boolean(result) && result?.is_error !== true,
    model: typeof init?.model === 'string' ? init.model : '',
    turns: result ? num(result.num_turns) : perMessage.size,
    durationMs: num(result?.duration_ms),
    costUsd: typeof result?.total_cost_usd === 'number' ? result.total_cost_usd : undefined,
    tokens: total,
    baseTokens: first ? num(first.input_tokens) + num(first.cache_read_input_tokens) + num(first.cache_creation_input_tokens) : 0,
    toolCalls: all.length,
    browserCalls,
    browserChars,
    browserImages,
    bashCalls: all.filter((c) => c.name === 'Bash').length,
    denied: Array.isArray(result?.permission_denials) ? result.permission_denials.length : 0,
    reads: all.filter((c) => c.name === 'Read').map((c) => String((c.input as { file_path?: unknown } | undefined)?.file_path ?? '')),
    skillListed: skills.includes('mikiwame'),
    skillLoaded: all.some((c) => c.name === 'Skill' && JSON.stringify(c.input ?? '').includes('mikiwame')),
    mcpFailed: init ? mcpFailedOf(init) : [],
    byTool,
    largest: sizes.sort((a, b) => b.chars - a.chars).slice(0, 5),
    answer,
    conclusion,
    correct: conclusion === opts.expected && !opts.timedOut,
    ...(opts.browserPrefix === 'mcp__mikiwame__' ? { local: localStats(stepTexts) } : {}),
  };
}
