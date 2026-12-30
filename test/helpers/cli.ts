// mikiwame のコマンドを、別のプロセスで動かす

import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const CLI = fileURLToPath(new URL('../../src/cli.ts', import.meta.url));

export type CliResult = { code: number; stdout: string; stderr: string };

/**
 * コマンドを dir で動かす。埋め込みは、--embed で指定したテストだけが使う。既定のままだと、Ollama が動いている機械では、
 * 本物の Ollama に問い合わせてしまう（ほかの計測の時間を乱し、モデルを読み込ませる）
 */
export function runCli(dir: string, args: string[], env: Record<string, string | undefined> = {}): Promise<CliResult> {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { cwd: dir, timeout: 60_000, env: { ...process.env, MIKIWAME_EMBED: 'none', ...env } }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr });
    });
  });
}
