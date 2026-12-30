// 見つける力の計測（bench/detect/）の課題：不具合が全部入っていること、依頼の文が手がかりを漏らさないこと、Claude に渡すもの

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DETECT_TASKS, IMAGE_NOTE, promptFor, tallyByConclusion } from '../bench/detect/tasks.ts';
import { claudeArgs, mcpConfig } from '../bench/detect/setup.ts';
import { DEFECTS } from '../demo-app/defects.ts';

test('仕込んだ不具合は、どれも1回ずつ課題になり、流れごとに不具合なしの版がある', () => {
  const defects = DETECT_TASKS.flatMap((t) => (t.defect ? [t.defect] : []));
  assert.deepEqual([...defects].sort(), Object.keys(DEFECTS).sort());
  const flows = new Set(DETECT_TASKS.map((t) => t.flow));
  assert.deepEqual(DETECT_TASKS.filter((t) => !t.defect).map((t) => t.flow).sort(), [...flows].sort());
  assert.ok(DETECT_TASKS.every((t) => t.expected === (t.defect ? '不具合あり' : '問題なし')));
});

test('依頼の文は、不具合の有無で変わらず、不具合の名前を含まない', () => {
  for (const t of DETECT_TASKS) {
    const clean = DETECT_TASKS.find((x) => x.flow === t.flow && !x.defect)!;
    const prompt = promptFor(t, 'http://127.0.0.1:5000');
    assert.equal(prompt, promptFor(clean, 'http://127.0.0.1:5000'));
    assert.ok(prompt.includes('http://127.0.0.1:5000'), t.id);
    assert.ok(!prompt.includes('{'), `埋め残しがある: ${prompt}`);
    for (const d of Object.keys(DEFECTS)) assert.ok(!prompt.includes(d), `${t.id} の文に ${d} がある`);
  }
});

test('Claude に渡す道具は、そのやり方のブラウザと Read・Skill だけで、リポジトリは読ませない', () => {
  const args = claudeArgs('mikiwame', { prompt: 'p', model: 'm', mcpConfigFile: '/x/mcp.json', deny: ['/repo'] });
  const after = (flag: string) => args.slice(args.indexOf(flag) + 1);
  assert.equal(after('--tools')[0], 'Read,Skill');
  assert.ok(!args.some((a) => a.includes('Bash')));
  assert.equal(after('--allowedTools')[0], 'mcp__mikiwame');
  assert.equal(after('--disallowedTools')[0], 'Read(//repo/**)');
  assert.ok(args.includes('--strict-mcp-config'));
});

test('mikiwame の MCP サーバーには、その回のデモサイトの URL を渡す', () => {
  const args = mcpConfig('mikiwame', { cli: 'cli.ts', decider: 'd', embed: 'e', cacheFile: 'c', origin: 'http://127.0.0.1:5000' }).mcpServers.mikiwame.args;
  assert.equal(args[args.indexOf('--base-url') + 1], 'http://127.0.0.1:5000');
});

test('結論の行だけで数える：不具合ありの版は「不具合あり」、なしの版は「問題なし」が合い。結論の行がない回は、別に数える', () => {
  const row = (defect: boolean, conclusion?: '問題なし' | '不具合あり') => ({ defect, conclusion });
  assert.deepEqual(tallyByConclusion([row(true, '不具合あり'), row(true, '問題なし'), row(true), row(false, '問題なし'), row(false, '不具合あり')]), { flagged: 1, missed: 1, clean: 1, falseAlarm: 1, unread: 1 });
});

test('Playwright MCP に付ける「画像で見る」の指示は、mikiwame のスキルの2文と、道具の名前のほかは同じ', () => {
  const skill = readFileSync(new URL('../skills/mikiwame/SKILL.md', import.meta.url), 'utf8');
  const two = skill.match(/^5\. (.+?。.+?。)/m)?.[1].replace('`look` の `image: true` で画像を見ます', 'スクリーンショットで画像を見ます');
  assert.ok(two?.includes('スクリーンショット'), two);
  assert.equal(IMAGE_NOTE, `ブラウザでの動作確認では、${two}\n`);
});
