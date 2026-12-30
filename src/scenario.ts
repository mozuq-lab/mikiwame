// シナリオファイル（YAML）の読み込み
//
// name: 会員がログインして商品を購入する
// url: /                      # baseUrl からの相対パス
// tags: [smoke, checkout]
// cookies: { consent: all }   # 開始前に設定するCookie
// vars: { email: taro@example.com }
// steps:
//   - ヘッダーのログインをクリック
//   - メールアドレスに「{{email}}」と入力
//   - { fill: パスワード, value: "{{env.PASSWORD}}" }
//   - 確認: マイページが表示されている
//
// 1ファイルに複数のシナリオを書くときは YAML の文書区切り（---）で分ける。

import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, relative, sep } from 'node:path';
import { isMap, parseAllDocuments, visit } from 'yaml';
import type { Document } from 'yaml';
import { parseStep } from './steps.ts';
import type { Step } from './steps.ts';

export type Scenario = {
  name: string;
  file: string;
  url: string;
  tags: string[];
  cookies: Record<string, string>;
  vars: Record<string, string>;
  steps: { template: string; step: Step }[];
};

function templateOf(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : JSON.stringify(raw);
}

/** シナリオに書けるキー。description は、読む人のための説明（使わない） */
const KEYS = ['name', 'url', 'tags', 'cookies', 'vars', 'steps', 'description'];

/** 名前と値の組（vars・cookies）を読む。値の書き忘れを「null」という文字にしない */
function pairs(raw: unknown, key: string, file: string): Record<string, string> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${file}: ${key} は、名前と値の組（{ 名前: 値 }）で書く`);
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => {
    if (v === null) throw new Error(`${file}: ${key} の ${k} に値がない（空の文字なら "" と書く）`);
    if (typeof v === 'object') throw new Error(`${file}: ${key} の ${k} は、文字か数で書く`);
    return [k, String(v)];
  }));
}

/**
 * 囲まずに書いた数字を、書いたとおりの文字にする。YAML は 09012345678 を数の 9012345678 と読むので、
 * そのままだと、電話番号や郵便番号の先頭の 0 と、1.0 の .0 が、知らせもなく消える。
 * 秒数などの数がほしいところは、読む側が文字から数にする。数字だけの手順（- 123）は、手順として読めないと断るために、数のまま残す
 */
export function keepWrittenNumbers(doc: Document): void {
  const steps = isMap(doc.contents) ? doc.get('steps', true) : undefined;
  visit(doc, {
    Scalar(_key, node, path) {
      if (typeof node.value === 'number' && node.source !== undefined && path.at(-1) !== steps) node.value = node.source;
    },
  });
}

export function parseScenarioDocs(source: string, file: string): Scenario[] {
  const docs = parseAllDocuments(source);
  const out: Scenario[] = [];
  docs.forEach((doc, i) => {
    if (doc.errors.length) throw new Error(`${file}: YAMLの書式エラー: ${doc.errors[0].message}`);
    keepWrittenNumbers(doc);
    const d = doc.toJS() as Record<string, unknown> | null;
    if (!d) return;
    const unknown = typeof d === 'object' && !Array.isArray(d) ? Object.keys(d).find((k) => !KEYS.includes(k)) : undefined;
    if (unknown !== undefined) throw new Error(`${file}: 知らないキーがあります: ${unknown}（書けるキー: ${KEYS.join('・')}）`);
    if (!Array.isArray(d.steps)) throw new Error(`${file}: steps がありません`);
    if (!d.steps.length) throw new Error(`${file}: 手順が1つもありません（steps に、1つは確かめる手順を書く）`);
    const steps = (d.steps as unknown[]).map((raw, n) => {
      try {
        return { template: templateOf(raw), step: parseStep(raw) };
      } catch (e) {
        throw new Error(`${file}: ${n + 1}番目の手順: ${(e as Error).message}`);
      }
    });
    out.push({
      name: String(d.name ?? `${file}#${i + 1}`),
      file,
      url: String(d.url ?? '/'),
      tags: Array.isArray(d.tags) ? d.tags.map(String) : d.tags ? String(d.tags).split(',').map((t) => t.trim()).filter(Boolean) : [],
      cookies: pairs(d.cookies, 'cookies', file),
      vars: pairs(d.vars, 'vars', file),
      steps,
    });
  });
  return out;
}

/**
 * ファイルまたはディレクトリ（再帰）から .yaml / .yml を集めて読む。
 * ディレクトリの中に、その外を指すリンクがあれば止める（MCP の run_scenario が、プロジェクトの外のファイルを読まないように）。
 * 黙って飛ばすと、流したつもりのシナリオが流れないので、エラーにする。
 * allow は、読む前に1つずつ確かめる関数（読んではいけないファイルならエラーを投げ、よければ読むパスを返す）
 */
export function loadScenarios(paths: string[], cwd = process.cwd(), allow: (file: string) => string = (f) => f): Scenario[] {
  const files: string[] = [];
  /** parents は、ここまでにたどったフォルダ（リンクをたどった後のパス） */
  const walk = (p: string, root: string, parents: string[] = []) => {
    const real = realpathSync(p);
    if (lstatSync(p).isSymbolicLink() && !within(root, real)) {
      throw new Error(`フォルダの外を指すリンクは読まない: ${p}（流すなら、リンクの先のパスを直に渡す）`);
    }
    if (statSync(p).isDirectory()) {
      // 自分や親のフォルダを指すリンクは、中をもう読んでいる（たどると終わらない）
      if (parents.includes(real)) return;
      for (const f of readdirSync(p).sort()) walk(join(p, f), root, [...parents, real]);
    } else if (['.yaml', '.yml'].includes(extname(p).toLowerCase())) files.push(allow(p));
  };
  for (const p of paths) {
    if (!existsSync(p)) throw new Error(`シナリオのファイルもフォルダもありません: ${p}（手順を書いた YAML を、ここに作ってください。画面の要素と、手順に書くときの例は、mikiwame outline で見られます）`);
    // 渡されたパスそのものは、リンクでも読む。中のリンクは、リンクをたどった先のフォルダと比べる
    walk(p, realpathSync(p));
  }
  return files.flatMap((f) => parseScenarioDocs(readFileSync(f, 'utf8'), relative(cwd, f)));
}

/** real が root そのものか、その中にあるか（どちらもリンクをたどった後のパス） */
function within(root: string, real: string): boolean {
  const rel = relative(root, real);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
