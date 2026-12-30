// 画像を頼み直す往復を数える道具（bench/detect/image-trips.ts）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageTrips } from '../bench/detect/image-trips.ts';

const at = (s: number) => new Date(Date.UTC(2026, 11, 26, 0, 0, s)).toISOString();
const use = (s: number, msg: string, id: string, name: string, input: object = {}) => ({ type: 'assistant', timestamp: at(s), message: { id: msg, content: [{ type: 'tool_use', id, name: `mcp__mikiwame__${name}`, input }] } });
const done = (s: number, id: string, images = 0) => ({ type: 'user', timestamp: at(s), message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: 'ok' }, ...Array.from({ length: images }, () => ({ type: 'image' }))] }] } });

test('操作の結果が返ってから、別の返事で画像を頼み、届くまでを、1つの往復として測る', () => {
  const r = imageTrips([
    use(0, 'm1', 'a', 'open_page', { url: '/' }), done(2, 'a'),
    use(4, 'm2', 'b', 'look', { image: true }), done(5, 'b', 1),
    use(8, 'm3', 'c', 'run_steps', { steps: ['x'] }), done(10, 'c'),
    use(12, 'm4', 'd', 'look', { image: true }), done(14, 'd', 2),
  ]);
  assert.deepEqual(r, { trips: [3, 4], together: 0, batched: 0, images: 3 });
});

test('同じ返事の中で続けて頼んだ画像と、操作に付けて頼んだ画像は、往復に数えない。画像でない look のあとも、数えない', () => {
  const r = imageTrips([
    use(0, 'm1', 'a', 'open_page', { url: '/', image: true }), done(2, 'a', 1),
    use(4, 'm2', 'b', 'run_steps', { steps: ['x'] }), use(4, 'm2', 'c', 'look', { image: true }), done(6, 'b'), done(7, 'c', 1),
    use(9, 'm3', 'd', 'look', { text: true }), done(10, 'd'),
    use(12, 'm4', 'e', 'look', { image: true }), done(13, 'e', 1),
    use(15, 'm5', 'f', 'run_steps', { steps: ['x'], image: true }), done(17, 'f'),
  ]);
  assert.deepEqual(r, { trips: [], together: 2, batched: 1, images: 3 });
});
