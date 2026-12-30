// 設定ファイル（mikiwame.config.yaml / .yml / .json）の読み込みと、コマンドラインの指定の値の確かめ
//
// 誤った値を黙って受け取ると、しきい値が効かないまま操作したり、書いた設定が使われないまま通ったりする。
// そのため、知らないキー・違う型・範囲の外の数は、始める前に止める。

import { parseDocument } from 'yaml';
import { keepWrittenNumbers } from './scenario.ts';

/** 使い方の誤り（終了コード2で終わる） */
export class UsageError extends Error {}

/**
 *   baseUrl: http://localhost:3000
 *   model: strands-decider>d3:4b
 *   workers: 4
 *   cookies: { consent: all }
 *   block: [googlesyndication, doubleclick]
 *   scenarios: [scenarios]
 *   modelTimeout: 30   # 秒
 *   loadTimeout: 120   # 秒
 *   strict: true       # ページの異常が起きた手順を、失敗にする（run）
 *   server: npm run dev   # 動作確認の前に起動するサーバー（baseUrl が応答するまで待つ。応答していれば起動しない）
 *
 * 数は、書いたとおりの文字のことがある（読む側が numberIn で数にする）
 */
export type FileConfig = {
  baseUrl?: string; model?: string; workers?: number | string; cookies?: Record<string, string>; cacheFile?: string; report?: string;
  topK?: number | string; minMargin?: number | string; minProbability?: number | string; visionJudge?: boolean; scenarios?: string[]; maxPages?: number | string;
  embed?: string; block?: string[]; modelTimeout?: number | string; loadTimeout?: number | string; strict?: boolean;
  storageState?: string; viewport?: string | { width: number; height: number }; allowOrigins?: string[]; mask?: string[];
  /** mcp の手順で使える環境変数の名前 */
  envAllow?: string[];
  /** 動作確認の前に起動するサーバー（コマンドか { command, timeout }。timeout は秒） */
  server?: string | { command: string; timeout?: number | string };
};

type Kind = { says: string; ok: (v: unknown) => boolean };
const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const TEXT: Kind = { says: '文字で書いてください', ok: (v) => typeof v === 'string' };
const FLAG: Kind = { says: 'true か false で書いてください', ok: (v) => typeof v === 'boolean' };
const LIST: Kind = { says: 'リスト（[…]）で書いてください', ok: (v) => Array.isArray(v) && v.every((x) => typeof x === 'string') };
// 数は、範囲といっしょに numberIn で確かめる
const NUMBER: Kind = { says: '数で書いてください', ok: (v) => typeof v === 'number' || typeof v === 'string' };

const KEYS: Record<keyof FileConfig, Kind> = {
  baseUrl: TEXT, server: { says: 'コマンドの文か、{ command: コマンド, timeout: 秒 } で書いてください', ok: (v) => typeof v === 'string' || (isMap(v) && typeof v.command === 'string' && Object.keys(v).every((k) => k === 'command' || k === 'timeout')) },
  model: TEXT, embed: TEXT, workers: NUMBER, scenarios: LIST,
  cookies: { says: '名前と値の組（{ 名前: 値 }）で書いてください', ok: (v) => isMap(v) && Object.values(v).every((x) => !isMap(x) && !Array.isArray(x)) },
  block: LIST, cacheFile: TEXT, report: TEXT, topK: NUMBER, minProbability: NUMBER, minMargin: NUMBER, modelTimeout: NUMBER, loadTimeout: NUMBER,
  strict: FLAG, visionJudge: FLAG, maxPages: NUMBER, storageState: TEXT,
  viewport: { says: '「幅x高さ」（例: 390x844）か { width, height } で書いてください', ok: (v) => typeof v === 'string' || (isMap(v) && 'width' in v && 'height' in v) },
  allowOrigins: LIST, mask: LIST, envAllow: LIST,
};
export const CONFIG_KEYS = Object.keys(KEYS);

/**
 * 読めなかった理由から、ファイルの中身（Cookie の値など）を除き、何が誤りかと場所だけを残す。
 * YAML は「理由: 中身 at line 1, column 5:」、JSON は「理由, ..."中身"... is not valid JSON」の形で、中身を付けることがある
 */
function reasonOnly(message: string): string {
  const [first] = message.split('\n');
  const at = first.match(/ at line \d+, column \d+/);
  const says = (at ? first.slice(0, at.index) : first).replace(/, (?:\.{3})?".*$/, '').split(': ')[0];
  return says + (at?.[0] ?? '');
}

const camel = (s: string) => s.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());

/** 設定ファイルの文を読む。options は、コマンドラインのオプションの名前（設定に書けないものを、そう知らせるため） */
export function parseConfig(text: string, file: string, options: string[] = []): FileConfig {
  let raw: unknown;
  try {
    if (file.endsWith('.json')) raw = JSON.parse(text.replace(/^\uFEFF/, ''));
    else {
      const doc = parseDocument(text);
      if (doc.errors.length) throw doc.errors[0];
      keepWrittenNumbers(doc);
      raw = doc.toJS();
    }
  } catch (e) {
    throw new UsageError(`設定ファイルを読めません: ${file}（${reasonOnly((e as Error).message)}）`);
  }
  // 空のファイルや、すべて注釈にしたファイル
  if (raw === null || raw === undefined) return {};
  if (!isMap(raw)) throw new UsageError(`設定ファイルは「キー: 値」の形で書いてください: ${file}`);
  const cfg: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    const kind = Object.hasOwn(KEYS, key) ? KEYS[key as keyof FileConfig] : undefined;
    if (!kind) {
      if (Object.hasOwn(KEYS, camel(key))) throw new UsageError(`設定ファイル（${file}）の ${key} は、${camel(key)} と書く`);
      const option = options.find((o) => camel(o) === camel(key));
      if (option) throw new UsageError(`設定ファイル（${file}）の ${key} は、設定ファイルには書けません（コマンドラインで --${option} を付ける）`);
      throw new UsageError(`設定ファイルに知らないキーがあります: ${key}（${file}。書けるキー: ${CONFIG_KEYS.join('・')}）`);
    }
    // 値を書いていないキー（baseUrl: だけの行）は、書いていないのと同じ
    if (value === null) continue;
    if (!kind.ok(value)) throw new UsageError(`設定ファイル（${file}）の ${key} は、${kind.says}${key === 'cookies' ? '' : `: ${JSON.stringify(value)}`}`);
    cfg[key] = value;
  }
  if (cfg.cookies) cfg.cookies = Object.fromEntries(Object.entries(cfg.cookies).map(([k, v]) => [k, String(v ?? '')]));
  return cfg as FileConfig;
}

/** min 以上（above なら、min より大きい）、max 以下。int は整数だけ */
export type Range = { min: number; max?: number; above?: boolean; int?: boolean; unit?: string };

/** 数の指定を読む。数でない・範囲の外なら UsageError。NaN のまま進むと、しきい値との比較がどれも成り立たず、止めるべき操作を止められない */
export function numberIn(name: string, value: string | number, r: Range): number {
  const n = typeof value === 'string' && !value.trim() ? NaN : Number(value);
  const low = r.above ? n > r.min : n >= r.min;
  if (Number.isFinite(n) && low && n <= (r.max ?? Infinity) && (!r.int || Number.isInteger(n))) return n;
  const kind = `${r.int ? '整数' : '数'}${r.unit ? `（${r.unit}）` : ''}`;
  const range = r.above ? `${r.min}より大きい${kind}` : r.max === undefined ? `${r.min}以上の${kind}` : `${r.min}から${r.max}までの${kind}`;
  throw new UsageError(`${name} は、${range}で指定してください: ${value}`);
}

/** 対象の URL に書いた、Basic 認証のユーザー名とパスワード。origin のサイトにだけ送る */
export type Login = { username: string; password: string; origin: string };

/** URL から、ユーザー名とパスワード（http://user:pw@host）を分ける。URL に残すと、結果やレポートや端末にそのまま出る */
export function splitLogin(url: string): { url: string; login?: Login } {
  const u = new URL(url);
  if (!u.username && !u.password) return { url };
  return {
    url: url.replace(/^(https?:\/\/)[^/?#]*@/i, '$1'),
    login: { username: decoded(u.username), password: decoded(u.password), origin: u.origin },
  };
}

/** % の形になった文字を戻す。% をそのまま書いたもの（100%pw）は、書いたとおりに読む */
function decoded(s: string): string {
  return s.replace(/(?:%[0-9a-f]{2})+/gi, (x) => {
    try {
      return decodeURIComponent(x);
    } catch {
      return x;
    }
  });
}

/** http(s) の URL かを確かめて返す。「localhost:3000」は、localhost: という種類の URL と読まれてしまう */
export function httpUrl(name: string, value: string): string {
  if (/^https?:\/\//i.test(value) && URL.canParse(value)) return value;
  throw new UsageError(`${name} は、http:// か https:// で始まる URL で指定してください: ${value.replace(/^((?:[a-z][\w+.-]*:)?\/+)?.*@/i, '$1…@')}`);
}
