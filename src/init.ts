// mikiwame init：使いはじめるのに要るファイルを、今いるプロジェクトに作る。
// もうあるファイルは書き換えない（.gitignore と .mcp.json には、足りない分だけ足す）

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = join(ROOT, 'bin', 'mikiwame.js');
const SKILL = join(ROOT, 'skills', 'mikiwame', 'SKILL.md');

/** 結果に残さないもの（ロケータのキャッシュ、レポート、ログインした状態のファイル） */
const IGNORE = ['.mikiwame-cache/', 'reports/', '*.state.json'];

export type InitOptions = { baseUrl?: string; server?: string };

// 値は引用符で囲む（コマンドの中の " や # や : が、YAML の記号として読まれないように。JSON の文字は、YAML でもそのまま読める）
const configText = (o: InitOptions) => `# mikiwame の設定（コマンドラインの指定が優先される）
baseUrl: ${JSON.stringify(o.baseUrl ?? 'http://localhost:3000')}
${o.server ? `server: ${JSON.stringify(o.server)}` : '# server: npm run dev'}   # 動作確認の前に起動するサーバー（baseUrl が応答していれば起動しない）
scenarios: [scenarios]
# storageState: auth.state.json   # ログインした状態（mikiwame run --save-storage-state で作る。リポジトリには入れない）
# allowOrigins: []                # ここに書いたサイトと baseUrl のほかへの移動を止める（決済や本番に出ないように）
# mask: []                        # MCP で Claude に返す文で伏せる文字（正規表現。メールアドレスなど）
# envAllow: []                    # MCP の手順で使える環境変数の名前（例: [TEST_PASSWORD]）。ほかの {{env.NAME}} は断る
# viewport: 390x844               # 画面の大きさ（既定 1280x900）
`;

/** 作ったファイルと、そのままにしたファイルを1行ずつ返す */
export function initProject(cwd: string, o: InitOptions): string[] {
  const out: string[] = [];
  const config = join(cwd, 'mikiwame.config.yaml');
  const existing = ['mikiwame.config.yaml', 'mikiwame.config.yml', 'mikiwame.config.json'].find((f) => existsSync(join(cwd, f)));
  if (existing) out.push(`そのまま: ${existing}（もうある）`);
  else {
    writeFileSync(config, configText(o));
    out.push('作った: mikiwame.config.yaml');
  }
  const configPath = join(cwd, existing ?? 'mikiwame.config.yaml');

  // .gitignore：足りない行だけを足す
  const gi = join(cwd, '.gitignore');
  const had = existsSync(gi) ? readFileSync(gi, 'utf8') : '';
  const missing = IGNORE.filter((l) => !had.split('\n').map((x) => x.trim()).includes(l));
  if (missing.length) {
    writeFileSync(gi, `${had}${had && !had.endsWith('\n') ? '\n' : ''}# mikiwame\n${missing.join('\n')}\n`);
    out.push(`${had ? '足した' : '作った'}: .gitignore（${missing.join(' ')}）`);
  } else out.push('そのまま: .gitignore（もう入っている）');

  // .mcp.json：Claude Code に mikiwame の MCP サーバーを登録する（ほかのサーバーの登録は残す）
  const mcpFile = join(cwd, '.mcp.json');
  let mcp: { mcpServers?: Record<string, unknown> } = {};
  let readable = true;
  const mcpExisted = existsSync(mcpFile);
  if (mcpExisted) {
    try {
      mcp = JSON.parse(readFileSync(mcpFile, 'utf8'));
    } catch {
      readable = false;
    }
  }
  if (!readable) out.push('そのまま: .mcp.json（JSON として読めないので触らない。mikiwame の登録は手で足す）');
  else if (mcp.mcpServers?.mikiwame) out.push('そのまま: .mcp.json（mikiwame はもう登録されている）');
  else {
    mcp.mcpServers = { ...mcp.mcpServers, mikiwame: { command: process.execPath, args: [BIN, 'mcp', '--config', configPath] } };
    writeFileSync(mcpFile, `${JSON.stringify(mcp, null, 2)}\n`);
    out.push(`${mcpExisted ? '足した' : '作った'}: .mcp.json（mikiwame の MCP サーバー）`);
  }

  // Claude Code のスキル：道具の使い方（画面の説明の例を写す、など）を Claude が最初に読む
  const skill = join(cwd, '.claude', 'skills', 'mikiwame', 'SKILL.md');
  if (existsSync(skill)) out.push('そのまま: .claude/skills/mikiwame/SKILL.md（もうある）');
  else {
    mkdirSync(dirname(skill), { recursive: true });
    writeFileSync(skill, readFileSync(SKILL, 'utf8'));
    out.push('作った: .claude/skills/mikiwame/SKILL.md');
  }
  return out;
}

export const NEXT_STEPS = `次にすること:
  1. mikiwame doctor で、この機械でモデルが動くかを確かめる
  2. アプリを起動して（設定に server を書いたなら不要）、mikiwame outline / で、画面の要素とシナリオに書くときの例を見る
  3. 例を写して、scenarios/ に手順の YAML を書き、mikiwame lint で読まれ方を確かめてから、mikiwame run で流す
  4. Claude Code をこのフォルダで開き直すと、mikiwame の MCP の道具とスキルが使える（.mcp.json の登録を許可する）`;
