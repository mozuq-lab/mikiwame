// save_scenario: 記録したあとに人が手で直したシナリオを、上書きして消さない
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LexicalDecider } from '../src/decider.ts';
import { BrowserSession } from '../src/session.ts';
import { openSite } from './helpers/agent-page.ts';
import type { Site } from './helpers/agent-page.ts';
import { projectTmp } from './project-tmp.ts';

let site: Site;
before(async () => { site = await openSite(); });
after(() => site.close());

test('手で手順を足したシナリオには、上書きして保存しない。手を入れていなければ、保存し直せる', async (t) => {
  site.pages['/'] = '<h1>入口</h1><p>ようこそ</p>';
  const s = new BrowserSession({ baseUrl: site.base, decider: new LexicalDecider(), agent: {} });
  t.after(() => s.close());
  const file = join(projectTmp('edited-'), 'a.yaml');
  await s.open('/');
  await s.act(['「入口」と表示されている']);
  s.save('一', file);
  await s.act(['「ようこそ」と表示されている']);
  assert.equal(s.save('一', file).steps, 2);
  const saved = readFileSync(file, 'utf8');
  writeFileSync(file, `${saved}  - 「大事な確かめ」と表示されている\n`);
  assert.throws(() => s.save('一', file), /記録したあとに書き換えられているので、上書きしない/);
  assert.match(readFileSync(file, 'utf8'), /大事な確かめ/);
  // 前の版が書いたファイル（印がない）は、これまでどおり上書きできる
  writeFileSync(file, saved.replace(/、印 \w+/, ''));
  s.save('一', file);
});
