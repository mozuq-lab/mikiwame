// デモサイトを相手にするテストの、共通の準備と片づけ

import { after, before } from 'node:test';
import { rmSync } from 'node:fs';
import { startDemoServer } from '../../demo-app/server.ts';
import type { DemoServer } from '../../demo-app/server.ts';
import { projectTmp } from '../project-tmp.ts';

/** デモサイトと作業用のフォルダを、ファイルのテストの前に用意し、終わったら片づける。返すものは、テストの中で読む */
export function withDemo(prefix: string): { readonly server: DemoServer; readonly dir: string } {
  let server: DemoServer | undefined;
  let dir = '';
  before(async () => {
    server = await startDemoServer(0);
    dir = projectTmp(prefix);
  });
  after(async () => {
    await server?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    get server() {
      return server!;
    },
    get dir() {
      return dir;
    },
  };
}
