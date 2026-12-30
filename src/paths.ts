// mikiwame が読み書きするファイルを、プロジェクトのフォルダ（実行した場所）の中に限る。
// MCP では、画面の文に乗せられた Claude がパスを決めることがあるので、~/.ssh の鍵を画面に送る、
// ~/.zshrc に書く、といったことを、パスの段階で断る。
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';

/** 設定ファイルとして読まれる名前か */
export const isConfigName = (file: string): boolean => /^mikiwame\.config\.(ya?ml|json)$/i.test(basename(file));

/** { で始まるファイルか（大きな画像や動画を、丸ごと JSON として読まないため） */
function startsAsObject(path: string): boolean {
  const fd = openSync(path, 'r');
  try {
    const head = Buffer.alloc(64);
    return /^\uFEFF?\s*\{/.test(head.toString('utf8', 0, readSync(fd, head)));
  } finally {
    closeSync(fd);
  }
}

/** Playwright の storageState の形（cookies と origins の配列）のファイルか */
export function isStateFile(path: string): boolean {
  try {
    if (!startsAsObject(path)) return false;
    const st = JSON.parse(readFileSync(path, 'utf8')) as { cookies?: unknown; origins?: unknown };
    return Array.isArray(st.cookies) && Array.isArray(st.origins);
  } catch {
    return false;
  }
}

/**
 * git が無視するファイルか（git がない、リポジトリの外、のときは無視しないとみなす）。管理しているファイルは無視しない。
 * git が答えられなかったとき（持ち主の違うリポジトリなど）は、その理由の1行を返す。無視しないとは言えないため
 */
function ignoredByGit(file: string, cwd: string): boolean | string {
  const r = spawnSync('git', ['check-ignore', '-q', '--', file], { cwd, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
  if (r.status === 0 || r.status === 1) return r.status === 0;
  if ((r.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return false;
  const why = (r.stderr ?? '').trim().split('\n')[0];
  // サブモジュールの中のファイルは、そのフォルダで聞いた答えで決める
  if (/not a git repository \(or any|is in submodule/.test(why)) return false;
  return why || (r.error?.message ?? `終了コード ${r.status}`);
}

/**
 * アップロードで送らないものなら、その理由を返す。
 * フォルダは、中の .env なども含めて丸ごと送られる。ログインの状態（Cookie）と設定のファイル（Cookie を書ける）は送らない。
 * 名前や中身では見分けられないもの（--config で渡した、ほかの名前の設定など）は、secretFiles で渡す。
 * gitIgnored を付けると、git が無視するファイル（秘密の値を置くことが多い）も送らない
 */
export function uploadRefusal(file: string, opts: { gitIgnored?: boolean; root?: string; secretFiles?: string[] } = {}): string | undefined {
  if (!statSync(file).isFile()) return '送れるのはファイルだけ（フォルダは、中の .env なども丸ごと送られるので送らない）';
  const real = realpathSync.native(file);
  const secret = opts.secretFiles?.some((f) => existsSync(f) && realpathSync.native(f) === real);
  if (secret || /\.state\.json$/i.test(file) || isConfigName(file) || isStateFile(file)) {
    return 'ログインの状態や設定のファイルは送らない';
  }
  if (!opts.gitIgnored) return undefined;
  // ファイルのフォルダだけで聞くと、無視するフォルダの中に別のリポジトリがあるとき、そのリポジトリの答え（無視しない）になる。プロジェクトのフォルダでも聞く
  for (const cwd of [dirname(file), opts.root ?? process.cwd()]) {
    const ignored = ignoredByGit(file, cwd);
    if (ignored === true) return 'git が無視するファイル（.gitignore に入るもの。秘密の値を置くことが多い）は、MCP では送らない。送るなら、無視されないフォルダに置く';
    if (ignored) return `git が無視するファイルかどうかを、git に確かめられないので送らない（${ignored}）`;
  }
  return undefined;
}

export type PathCheck = {
  /** エラーの文に使う、何のファイルか（例: 送るファイル） */
  purpose: string;
  /** プロジェクトのフォルダ。既定は実行した場所 */
  root?: string;
  /** . で始まる名前（.env・.git など）を含むパスも許す。既定は断る */
  allowHidden?: boolean;
  /** 書く先。シンボリックリンクなら断る（リンクの先を書き換えない） */
  write?: boolean;
};

/**
 * まだないファイルも扱えるよう、あるところまでを実体（リンクの先）にし、残りをつなぐ。先のないリンクなら undefined（書くと、先にできる）。
 * native は、大文字や見た目の同じ字で書いた名前も、ディスクにある本当の名前にする（名前で断るものを、書き方で通さない）
 */
function realOrPending(abs: string): string | undefined {
  const rest: string[] = [];
  let p = abs;
  while (!existsSync(p)) {
    if (isLink(p)) return undefined;
    const parent = dirname(p);
    if (parent === p) break;
    rest.unshift(basename(p));
    p = parent;
  }
  return resolve(realpathSync.native(p), ...rest);
}

/**
 * プロジェクトのフォルダの中のパスなら、その絶対パスを返す。外（リンクの先が外のものも）なら、エラーにする。
 * 相対のパスは、プロジェクトのフォルダから読む
 */
export function projectPath(file: string, check: PathCheck): string {
  const root = realpathSync.native(check.root ?? process.cwd());
  // 絶対のパスも、.. と終わりの / を先に解く。残すと、ないフォルダの後の .. や終わりの / で、リンクがリンクに見えなくなる
  const abs = resolve(root, file);
  if (check.write && isLink(abs)) throw new Error(`${check.purpose}がシンボリックリンクなので書かない: ${file}`);
  const real = realOrPending(abs);
  const rel = real === undefined ? '' : relative(root, real);
  const outside = rel === '' || rel.startsWith('..') || isAbsolute(rel);
  if (real === undefined || outside) throw new Error(`${check.purpose}は、プロジェクトのフォルダ（${root}）の中のものだけ: ${file}`);
  if (!check.allowHidden && rel.split(sep).some((part) => part.startsWith('.'))) {
    throw new Error(`${check.purpose}に、. で始まる名前（.env・.git など）のファイルやフォルダは使わない: ${file}`);
  }
  return real;
}

function isLink(file: string): boolean {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}
