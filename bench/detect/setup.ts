// Claude に操作させる計測の組み立て（何も起動しない）：claude の引数、MCP の設定、子プロセスの環境変数、1回の費用

export type Condition = 'mikiwame' | 'playwright';

/**
 * 手元の意思決定モデルの構成と、埋め込みのモデル。mikiwame の既定（src/cli.ts）と同じ値を、ここで決めて渡す
 * （計測が、MIKIWAME_MODEL などの環境変数や設定ファイルに左右されないように）
 */
export const DECIDER = 'strands-decider>d3:4b';
export const EMBED = 'embeddinggemma';
/** 1回のセッションの上限（10分） */
export const SESSION_LIMIT_MS = 600_000;
/** 費用（Claude Code が報告する、API での料金に換算した額）の合計の上限。練習と測り直しも入れる */
export const BUDGET_USD = 10;

/** ブラウザの道具の名前の先頭 */
export const BROWSER_PREFIX: Record<Condition, string> = { 'mikiwame': 'mcp__mikiwame__', playwright: 'mcp__playwright__' };

/** MCP の設定。やり方ごとに、サーバーは1つだけ。origin は対象の URL。mask は、mikiwame に伏せさせる文字（正規表現） */
export function mcpConfig(c: Condition, o: { cli: string; decider: string; embed: string; cacheFile: string; origin: string; mask?: string[] }): { mcpServers: Record<string, { command: string; args: string[] }> } {
  if (c === 'mikiwame') {
    return { mcpServers: { 'mikiwame': { command: 'node', args: [o.cli, 'mcp', '--base-url', o.origin, '--model', o.decider, '--embed', o.embed, '--cache-file', o.cacheFile, ...(o.mask ?? []).flatMap((m) => ['--mask', m])] } } };
  }
  // 利用者の環境のプラグインと同じ定義に、2つを足す。
  // --isolated：回ごとにブラウザの状態を持ち越さず、利用者のふだんのプロファイルにも書かない。
  // --headless：ブラウザの画面を出さない（既定は出す）。mikiwame の側も出さずに動くので、そろえる。人のいない機械の画面に、回ごとに窓を出さないためでもある
  return { mcpServers: { playwright: { command: 'npx', args: ['@playwright/mcp@latest', '--isolated', '--headless'] } } };
}

/**
 * claude -p の引数。どちらのやり方も、組み込みの道具は Read・Skill だけ（Bash は渡さない）。
 * 確認なしで通るのは、MCP の道具と Skill だけ。Read は入れない（入れると、どこでも読める。
 * 入れなければ、作業フォルダの中だけが確認なしで読め、外は断られる）。deny は、読ませないフォルダ（絶対パス）。
 * effort は考える量（省くと、Claude Code の既定）
 */
export function claudeArgs(c: Condition, o: { prompt: string; model: string; effort?: string; mcpConfigFile: string; deny: string[] }): string[] {
  return [
    '-p', o.prompt,
    '--model', o.model, ...(o.effort ? ['--effort', o.effort] : []),
    '--output-format', 'stream-json', '--verbose',
    // MCP は、指定したものだけ。設定は、作業フォルダのものだけ（利用者の設定・プラグイン・フックを読み込まない）
    '--strict-mcp-config', '--mcp-config', o.mcpConfigFile,
    '--setting-sources', 'project',
    '--tools', 'Read,Skill',
    '--allowedTools', c === 'mikiwame' ? 'mcp__mikiwame' : 'mcp__playwright', 'Skill',
    // 絶対パスは、先頭の / を2つにして書く決まり
    '--disallowedTools', ...o.deny.map((d) => `Read(/${d}/**)`),
    '--permission-prompts', 'none',
    '--no-session-persistence',
  ];
}

/** 計測する Claude Code に、いまのセッションの設定を引き継がせない（CLAUDE で始まる環境変数を落とす） */
export function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('CLAUDE')));
}

export type Spent = { condition: Condition; costUsd: number; estimated: boolean };

/** 打ち切りなどで費用が報告されなかった回の見積もり：同じやり方の、報告された額の最大。なければ1ドル */
export function estimateCost(c: Condition, spent: Spent[]): number {
  const reported = spent.filter((s) => s.condition === c && !s.estimated).map((s) => s.costUsd);
  return reported.length ? Math.max(...reported) : 1;
}

/**
 * その回の費用。始まらずに止めた回（mcp・start）は0。報告があれば、その額。
 * 報告がない回（打ち切り、途中で止めた回）は、使った分が分からないので、同じやり方の最大で見積もって、合計に入れる
 */
export function sessionCost(c: Condition, o: { aborted?: 'mcp' | 'start' | 'interrupted'; costUsd?: number }, spent: Spent[]): Spent {
  if (o.aborted === 'mcp' || o.aborted === 'start') return { condition: c, costUsd: 0, estimated: false };
  if (o.costUsd !== undefined) return { condition: c, costUsd: o.costUsd, estimated: false };
  return { condition: c, costUsd: estimateCost(c, spent), estimated: true };
}
