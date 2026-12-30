// コマンドラインのオプションと、設定ファイル・環境変数を合わせて、1つの指定にする

import { parseArgs } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { CONFIG_KEYS, UsageError, numberIn, parseConfig } from './config.ts';
import type { FileConfig, Range } from './config.ts';
import { DEFAULT_LOAD_TIMEOUT_MS, DEFAULT_MIN_MARGIN, DEFAULT_TIMEOUT_MS } from './decider.ts';
import { DEFAULT_GROUND } from './ground.ts';

// strands-decider は Apple Silicon（MLX）専用なので、それ以外では d3:2b を1段目にする
// 公開の練習用サイトで比べた3つ（embeddinggemma・qwen3-embedding:0.6b・bge-m3）のうち、絞り込みの再現率が最も高く、最も小さい
export const DEFAULT_EMBED = 'embeddinggemma';
const DEFAULT_MODEL = process.platform === 'darwin' && process.arch === 'arm64' ? 'strands-decider>d3:4b' : 'd3:2b>d3:4b';

export const HELP = `mikiwame — 意思決定モデル（Ollama /v1/systemone）とPlaywrightで動くWebシステムテストエージェント

使い方:
  mikiwame init                 使いはじめるファイル（設定・.gitignore・Claude Code の .mcp.json とスキル）を作る
                                （--base-url・--server を書き込む。もうあるファイルは書き換えない）
  mikiwame run [パス...]        シナリオ（YAML）を実行する（既定: scenarios/）
  mikiwame triage <URL>         同じサイト内の画面を巡回し、異常のありそうな画面を仕分ける
  mikiwame inspect <URL> <手順> モデルに見せる候補と、モデルの選択を表示する
  mikiwame outline [URL]        画面の要素の一覧と、シナリオに書くときの例を表示する
  mikiwame lint [パス...]       シナリオの手順をどう解釈するかと、誤りやすい書き方を実行前に表示する
  mikiwame mcp                  開いたままのブラウザに手順を足していく MCP サーバーを起動する（Claude Code から使う）
  mikiwame export [results.json] 実行結果を Playwright Test のコードに書き出す（--out 出力先、既定: exported/）
  mikiwame doctor               この機械で動くかを確かめ、動かないときは変える設定を出す（--model・--embed の構成で。--json も使える）
  mikiwame demo                 テスト対象のデモサイト（こもれび雑貨店）を起動する
  mikiwame usage                run と mcp で使った量（手順・モデル呼び出し・Claude に返した文字数）を集計する
                                （--days 期間、既定30日。数だけを手元の ~/.mikiwame/usage.jsonl に残している。
                                 残さないなら、環境変数 MIKIWAME_USAGE=off）

run のオプション:
  --config <パス>       設定ファイル（既定: mikiwame.config.yaml / .yml / .json）。コマンドライン、環境変数、設定ファイルの順に優先する
                       設定ファイルに書けるキー: ${CONFIG_KEYS.join('・')}
  --base-url <URL>     テスト対象のURL（既定: 環境変数 MIKIWAME_BASE_URL）
  --server <コマンド>   動作確認の前に起動するサーバー（npm run dev など）。--base-url が応答するまで待ち、終わったら止める。
                       もう応答していれば、起動せずにそれを使う
  --server-timeout <秒> サーバーが応答するまで待つ時間（既定: 120）
  --demo               デモサイトをその場で起動して対象にする
  --model <指定>        意思決定モデル（環境変数 MIKIWAME_MODEL でも指定できる。既定: ${DEFAULT_MODEL}）
                       "a>b" で二段構え（a が迷ったときだけ b に聞く）、"gen:モデル" で生成LLM
  --workers <数>        並列に動かすシナリオ数（既定: 4）
  --grep <文字>         名前・タグ・ファイル名に含むシナリオだけ実行
  --cookie <名前=値>    全シナリオに設定するCookie（複数可）
  --block <正規表現>     URLがこれに一致する通信を止める（広告や解析タグなど。複数可）
  --no-cache           ロケータのキャッシュを使わない（毎回モデルで要素を選ぶ）
  --clear-cache        キャッシュを消してから実行する
  --cache-file <パス>   キャッシュの保存先（既定: .mikiwame-cache/locators.json）
  --report <ディレクトリ> レポートの出力先（既定: reports/latest）
  --top-k <数>          モデルに見せる候補の数（既定: ${DEFAULT_GROUND.topK}、最大25）
  --embed <モデル|none>  候補が多い画面で、絞り込みに使う多言語の埋め込みモデル（環境変数 MIKIWAME_EMBED でも指定できる。既定: ${DEFAULT_EMBED}）
                       入っていなければ、始める前に止まる（ollama pull ${DEFAULT_EMBED}。使わないなら none）
  --min-probability <値> 要素を選んだ確率がこれ未満なら操作せずに止める（既定: 0.5）
  --min-margin <値>      二段構えで、1位と2位の差がこれ未満なら2段目に聞く（既定: ${DEFAULT_MIN_MARGIN}）
  --model-timeout <秒>   モデルの答えを待つ時間（既定: ${DEFAULT_TIMEOUT_MS / 1000}。埋め込みはその半分）。超えたら、答えなかったものとして扱う
  --load-timeout <秒>    始める前の点検で、モデルの読み込みを待つ時間（既定: ${DEFAULT_LOAD_TIMEOUT_MS / 1000}。埋め込みはその半分）
  --strict             ページで JavaScript のエラーか500番台の応答が起きた手順を、失敗にする（既定は、⚠ で知らせるだけ）
  --vision-judge       画面判定にスクリーンショットも渡す（画像対応モデルのみ）
  --trace              Playwrightのトレースを保存する
  --headed             ブラウザを表示する
  --show               見せるモード。ブラウザを表示し、操作する要素を枠で囲んで、手順と選び方（モデルか
                       キャッシュか、確率）を画面に出してから操作する。並列は1になる
  --show-ms <ミリ秒>    見せるモードで、表示してから操作するまでの時間（既定: 1500）
  --video              シナリオごとに画面を録画する（レポートの出力先の videos/ に保存）
  --storage-state <パス> 始める前に、残しておいたブラウザの状態（ログインした状態など）を読み込む
  --save-storage-state <パス> シナリオが通ったら、そのときのブラウザの状態を残す（シナリオが1つのときだけ）
  --viewport <幅x高さ>   画面の大きさ（既定: 1280x900。スマホの幅なら 390x844 など）
  --mask <正規表現>      mcp で Claude に返す文のうち、これに合う文字を「［伏せた値］」にする（複数可。メールアドレスなど）。
                       手順に書いた {{env.NAME}} の値は、指定しなくても {{env.NAME}} に戻して返す
  --env-allow <名前>     mcp の手順（run_steps・run_scenario）で使える環境変数（複数可）。ほかの {{env.NAME}} を使う手順は断る。
                       開く URL には、許した名前でも使えない（画面の文に乗せられた Claude が、秘密の値を外へ送らないように）
  --allow-origin <URL>  移ってよいサイト（複数可。対象のサイトはいつも含む）。指定すると、ほかのサイトへの画面の移動を
                       止めて、その手順を失敗にする（決済や本番のサイトに出ないように。画像などの読み込みは止めない）
  --verbose            成功した手順の詳細も表示する
  --json               標準出力に、実行結果の要約（summary.json と同じもの）だけを出す。経過は標準エラーに出す

outline のオプション（--base-url・--demo・--cookie・--block・--model・--no-cache・--headed も使える）:
  --after <YAML>[:N]   シナリオを N 番目の手順まで進めてから一覧を取る（N を省くと最後まで）。途中の手順が失敗したら終了コード 1。
                       ログインした後やカートに入れた後の画面を見るときに使う。キャッシュは読むだけで書き換えない
  --json               一覧を JSON で出す

mcp のオプション（--base-url・--demo・--cookie・--block・--model・--cache-file・--no-cache・--headed・--show・--show-ms も使える）:
  --http               標準入出力ではなく HTTP で待ち受ける（127.0.0.1 のみ）。別々のクライアントが同じブラウザを使える
  --port <番号>        --http の待ち受けポート（既定: 4180、0 で空いているポート）

lint のオプション:
  --json               点検の結果を JSON で出す。エラー（未定義の変数など）があれば終了コード 1

triage のオプション（--model・--cookie・--workers・--report も使える）:
  --max-pages <数>      巡回する画面数の上限（既定: 40）
  --seed <パス>         巡回の起点に加える画面（複数可。リンクからたどれない画面に）
  --setup <YAMLファイル> 巡回の前に実行するシナリオ（ログインなど）。Cookieは巡回に引き継がれる
`;

const OPTIONS = {
  config: { type: 'string' },
  'base-url': { type: 'string' },
  demo: { type: 'boolean' },
  model: { type: 'string' },
  workers: { type: 'string' },
  grep: { type: 'string' },
  cookie: { type: 'string', multiple: true },
  block: { type: 'string', multiple: true },
  'no-cache': { type: 'boolean' },
  'clear-cache': { type: 'boolean' },
  'cache-file': { type: 'string' },
  report: { type: 'string' },
  'top-k': { type: 'string' },
  embed: { type: 'string' },
  'min-margin': { type: 'string' },
  'min-probability': { type: 'string' },
  'model-timeout': { type: 'string' },
  'load-timeout': { type: 'string' },
  setup: { type: 'string' },
  seed: { type: 'string', multiple: true },
  'vision-judge': { type: 'boolean' },
  strict: { type: 'boolean' },
  trace: { type: 'boolean' },
  headed: { type: 'boolean' },
  show: { type: 'boolean' },
  'show-ms': { type: 'string' },
  video: { type: 'boolean' },
  verbose: { type: 'boolean' },
  'max-pages': { type: 'string' },
  port: { type: 'string' },
  out: { type: 'string' },
  json: { type: 'boolean' },
  http: { type: 'boolean' },
  after: { type: 'string' },
  'storage-state': { type: 'string' },
  'allow-origin': { type: 'string', multiple: true },
  mask: { type: 'string', multiple: true },
  'env-allow': { type: 'string', multiple: true },
  server: { type: 'string' },
  days: { type: 'string' },
  'server-timeout': { type: 'string' },
  'save-storage-state': { type: 'string' },
  viewport: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const satisfies NonNullable<Parameters<typeof parseArgs>[0]>['options'];

/** 使えるオプションの名前 */
export const OPTION_NAMES = Object.keys(OPTIONS);

/** 書かれたままのオプション */
export type Given = ReturnType<typeof parseCommandLine>['values'];

/** 引数の並びを読む。知らないオプションと、値のないオプションは、使い方の誤りにする */
export function parseCommandLine(args: string[]) {
  try {
    return parseArgs({ args, allowPositionals: true, options: OPTIONS });
  } catch (e) {
    throw new UsageError(`オプションの指定が誤っています: ${(e as Error).message}\n使えるオプションは mikiwame --help で見られます`);
  }
}

/** 書き誤りがあっても読めるところだけを読む。誤りを、どこへどの形で知らせるか（--report・--json）を決めるため */
export function roughCommandLine(args: string[]): { command?: string; help: boolean; json: boolean; report?: string; config?: string } {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, strict: false, options: OPTIONS });
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
  return { command: positionals[0], help: Boolean(values.help), json: Boolean(values.json), report: text(values.report), config: text(values.config) };
}

/** 読んだ設定ファイル。なければ、file も values も空 */
export type Config = { file: string; values: FileConfig };
export const NO_CONFIG: Config = { file: '', values: {} };

/** 設定ファイルを読む。given（--config）を省くと、今いる場所の mikiwame.config.*（なければ、設定なし） */
export function loadConfig(given?: string): Config {
  const file = given ?? ['mikiwame.config.yaml', 'mikiwame.config.yml', 'mikiwame.config.json'].find((f) => existsSync(f));
  if (!file) return NO_CONFIG;
  if (!existsSync(file)) throw new UsageError(`設定ファイルが見つかりません: ${file}`);
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    throw new UsageError(`設定ファイルを読めません: ${file}（${(e as Error).message}）`);
  }
  return { file, values: parseConfig(text, file, Object.keys(OPTIONS)) };
}

/** 移ってよいサイトの指定をオリジンにそろえる。URL として読めなければ、使い方の誤りとして終わる */
function originsOf(list: string[]): string[] {
  return list.map((u) => {
    try {
      const url = new URL(u);
      if (!/^https?:$/.test(url.protocol)) throw new Error();
      return url.origin;
    } catch {
      throw new UsageError(`--allow-origin は、http(s) の URL で指定してください: ${u}`);
    }
  });
}

/** 正規表現の指定を確かめる。読めない正規表現は、使い方の誤りとして終わる */
function patternsOf(option: string, list: string[], flags = ''): string[] {
  for (const m of list) {
    try {
      new RegExp(m, flags);
    } catch (e) {
      throw new UsageError(`${option} の正規表現が読めません: ${m}（${(e as Error).message}）`);
    }
  }
  return list;
}

/** モデルの指定（a か a>b）を確かめる。名前が空のまま進むと、空の名前のモデルを Ollama に探しに行く */
function modelOf(spec: string): string {
  if (spec.split('>').some((name) => !name.trim())) throw new UsageError(`--model は、モデルの名前で指定してください（二段構えは a>b）: ${JSON.stringify(spec)}`);
  return spec;
}

/** MCP の手順で使える環境変数の名前を確かめる。名前の形でなければ、使い方の誤りとして終わる */
function envNamesOf(list: string[]): string[] {
  for (const n of list) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) throw new UsageError(`--env-allow は、環境変数の名前（英数字と _）で指定してください: ${n}`);
  }
  return [...new Set(list)];
}

/** 画面の大きさ（「390x844」か { width, height }）。読めなければ、使い方の誤りとして終わる */
function viewportOf(v: string | { width: number; height: number } | undefined): { width: number; height: number } | undefined {
  if (v === undefined) return undefined;
  const m = typeof v === 'string' ? v.match(/^(\d+)\s*[x×*]\s*(\d+)$/i) : null;
  const [width, height] = typeof v === 'string' ? [Number(m?.[1]), Number(m?.[2])] : [Number(v.width), Number(v.height)];
  if (!(width > 0) || !(height > 0)) throw new UsageError(`--viewport は「幅x高さ」（例: 390x844）で指定してください: ${JSON.stringify(v)}`);
  return { width, height };
}

function parseCookies(list: string[]): Record<string, string> {
  return Object.fromEntries(list.map((kv) => {
    const i = kv.indexOf('=');
    if (i < 1) throw new UsageError('--cookie は 名前=値 の形で指定してください');
    return [kv.slice(0, i), kv.slice(i + 1)];
  }));
}

const SECONDS: Range = { min: 0, above: true, unit: '秒' };
const COUNT: Range = { min: 1, int: true };
const SHARE: Range = { min: 0, max: 1 };
const PORT: Range = { min: 0, max: 65535, int: true };

/** レポートの出力先の既定 */
export const DEFAULT_REPORT = 'reports/latest';

export type Options = ReturnType<typeof readOptions>;

/** コマンドライン・環境変数・設定ファイル・既定の順に選んだ指定。誤った値は、書いた場所の名前を挙げて、使い方の誤りにする */
export function readOptions(cli: Given, config: Config = NO_CONFIG, env: Record<string, string | undefined> = process.env) {
  const cfg = config.values;
  const number = (option: keyof typeof OPTIONS, key: string, inConfig: string | number | undefined, fallback: number, range: Range): number => {
    const given = cli[option] as string | undefined;
    return given !== undefined ? numberIn(`--${option}`, given, range) : numberIn(`設定ファイル（${config.file}）の ${key}`, inConfig ?? fallback, range);
  };
  return {
    demo: cli.demo ?? false,
    baseUrl: cli['base-url'] ?? env.MIKIWAME_BASE_URL ?? cfg.baseUrl,
    /** 対象の URL を、どこで指定したか（誤りを知らせるため） */
    baseUrlFrom: cli['base-url'] !== undefined ? '--base-url' : env.MIKIWAME_BASE_URL !== undefined ? '環境変数 MIKIWAME_BASE_URL' : `設定ファイル（${config.file}）の baseUrl`,
    server: cli.server ?? (typeof cfg.server === 'string' ? cfg.server : cfg.server?.command),
    serverTimeoutMs: number('server-timeout', 'server.timeout', typeof cfg.server === 'object' ? cfg.server.timeout : undefined, 120, SECONDS) * 1000,
    model: modelOf(cli.model ?? env.MIKIWAME_MODEL ?? cfg.model ?? DEFAULT_MODEL),
    // 見せるモードでは、1つのウィンドウで順に見られるよう並列を1にする
    workers: cli.show ? 1 : number('workers', 'workers', cfg.workers, 4, COUNT),
    grep: cli.grep,
    cookies: { ...(cfg.cookies ?? {}), ...parseCookies(cli.cookie ?? []) },
    /** cookies のうち、--cookie で渡したもの（設定ファイルのものと違って、どのサイトを開くときも付ける） */
    givenCookies: parseCookies(cli.cookie ?? []),
    block: patternsOf('--block', [...(cfg.block ?? []), ...(cli.block ?? [])]),
    noCache: cli['no-cache'] ?? false,
    clearCache: cli['clear-cache'] ?? false,
    cacheFile: cli['cache-file'] ?? cfg.cacheFile ?? '.mikiwame-cache/locators.json',
    report: cli.report ?? cfg.report ?? DEFAULT_REPORT,
    topK: number('top-k', 'topK', cfg.topK, DEFAULT_GROUND.topK, { min: 1, max: 25, int: true }),
    embed: cli.embed ?? env.MIKIWAME_EMBED ?? cfg.embed ?? DEFAULT_EMBED,
    minMargin: number('min-margin', 'minMargin', cfg.minMargin, DEFAULT_MIN_MARGIN, SHARE),
    minProbability: number('min-probability', 'minProbability', cfg.minProbability, 0.5, SHARE),
    modelTimeoutMs: number('model-timeout', 'modelTimeout', cfg.modelTimeout, DEFAULT_TIMEOUT_MS / 1000, SECONDS) * 1000,
    loadTimeoutMs: number('load-timeout', 'loadTimeout', cfg.loadTimeout, DEFAULT_LOAD_TIMEOUT_MS / 1000, SECONDS) * 1000,
    visionJudge: cli['vision-judge'] ?? cfg.visionJudge ?? false,
    strict: cli.strict ?? cfg.strict ?? false,
    trace: cli.trace ?? false,
    headed: (cli.headed || cli.show) ?? false,
    show: cli.show ?? false,
    showMs: number('show-ms', '', undefined, 1500, { min: 0 }),
    video: cli.video ?? false,
    verbose: cli.verbose ?? false,
    json: cli.json ?? false,
    maxPages: number('max-pages', 'maxPages', cfg.maxPages, 40, COUNT),
    port: cli.port === undefined ? undefined : numberIn('--port', cli.port, PORT),
    days: number('days', '', undefined, 30, { min: 0, above: true }),
    scenarios: cfg.scenarios ?? ['scenarios'],
    storageState: cli['storage-state'] ?? cfg.storageState,
    saveStorageState: cli['save-storage-state'],
    viewport: viewportOf(cli.viewport ?? cfg.viewport),
    allowOrigins: originsOf([...(cfg.allowOrigins ?? []), ...(cli['allow-origin'] ?? [])]),
    mask: patternsOf('--mask', [...(cfg.mask ?? []), ...(cli.mask ?? [])], 'u'),
    envAllow: envNamesOf([...(cfg.envAllow ?? []), ...(cli['env-allow'] ?? [])]),
  };
}
