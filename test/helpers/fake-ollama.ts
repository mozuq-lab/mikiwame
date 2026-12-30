// テスト用の偽の Ollama。応答の形は実物（0.40.24）に合わせてある
//
// 入っているモデル、同時に載せておける数、答えないモデル、エラーを返すモデルを指定して、
// 「読み込むと別のモデルが外れる」「読み込みが返らない」といった場面を再現する。

import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

type SystemOneBody = { model: string; state: string; questions: Record<string, { type: string; criteria?: unknown }> };

/** answer がこれを返すと、その問い合わせには答えを返さない */
export const HANG = Symbol('答えない');

export type FakeOllamaOptions = {
  /** 入っているモデル。省くと、聞かれたモデルはすべて入っている扱い */
  installed?: string[];
  /** 同時に載せておける数。超えると、外せるもののうち先に載せたものが外れる */
  capacity?: number;
  /** 最初から載っていて、外れないモデル（ほかの利用者のモデル） */
  pinned?: string[];
  /** このモデルを新しく載せるときにだけ、いっしょに外れるモデル。外れたものを載せ直しても、このモデルは外れない（実機のメモリ16GBで起きた） */
  evictsOnLoad?: Record<string, string[]>;
  /** 問い合わせに答えを返さないモデル */
  hang?: string[];
  /** 読み込み（warmup）には答えるが、そのあとの問い合わせには答えを返さないモデル */
  hangAfterLoad?: string[];
  /** HTTP 500 を返すモデル */
  broken?: string[];
  /** 答えるまでの遅れ（ミリ秒） */
  delayMs?: number;
  /** /api/ps を 404 にする（LM Studio や古い Ollama） */
  noPs?: boolean;
  /** 載っているモデルの一覧（/api/ps）に、頼んだ名前とは別の名前で載せる（別名で入れたモデル） */
  listAs?: Record<string, string>;
  /** 質問への答え。省くと、choice は先頭の選択肢が 0.9、noul は 0.9。HANG を返すと、答えを返さない */
  answer?: (model: string, body: SystemOneBody) => Record<string, unknown> | typeof HANG;
};

export type FakeOllama = {
  url: string;
  /** 届いた問い合わせ（順に） */
  calls: { path: string; model?: string }[];
  /** POST の本文（順に） */
  bodies: Record<string, unknown>[];
  /** いま載っているモデル（載せた順） */
  loaded: string[];
  /** 途中で条件を変える */
  set(o: Partial<FakeOllamaOptions>): void;
  close(): void;
};

/** 「:latest」の有無を無視して比べる（Ollama は、タグのない名前を :latest として扱う） */
const bare = (name: string) => name.replace(/:latest$/, '');
const tagged = (name: string) => (name.includes(':') ? name : `${name}:latest`);
const has = (list: string[] | undefined, name: string) => !!list?.some((x) => bare(x) === bare(name));

function defaultAnswers(body: SystemOneBody): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body.questions ?? {}).map(([k, q]) => {
    if (q.type !== 'choice') return [k, { type: 'noul', noul: 0.9 }];
    const keys = Object.keys((q.criteria ?? {}) as Record<string, string>);
    const rest = keys.length > 1 ? 0.1 / (keys.length - 1) : 0;
    return [k, { type: 'choice', choice: keys[0], probabilities: Object.fromEntries(keys.map((id, i) => [id, i === 0 ? 0.9 : rest])), confidence: 0.9 }];
  }));
}

export async function fakeOllama(opts: FakeOllamaOptions = {}): Promise<FakeOllama> {
  let o: FakeOllamaOptions = { ...opts };
  const calls: FakeOllama['calls'] = [];
  const bodies: Record<string, unknown>[] = [];
  const loaded: string[] = [...(opts.pinned ?? [])];

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  };
  const list = (names: string[]) => ({ models: names.map((n) => ({ name: tagged(n), model: tagged(n) })) });
  const load = (model: string) => {
    if (!has(loaded, model)) {
      for (const out of o.evictsOnLoad?.[bare(model)] ?? []) {
        const i = loaded.findIndex((m) => bare(m) === bare(out));
        if (i >= 0) loaded.splice(i, 1);
      }
      loaded.push(model);
    }
    while (o.capacity !== undefined && loaded.length > o.capacity) {
      const out = loaded.findIndex((m) => bare(m) !== bare(model) && !has(o.pinned, m));
      if (out < 0) break;
      loaded.splice(out, 1);
    }
  };

  const server = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0];
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      if (req.method === 'GET') {
        calls.push({ path });
        if (path === '/api/version') return json(res, 200, { version: '0.40.24' });
        if (path === '/api/tags') return json(res, 200, list(o.installed ?? loaded));
        if (path === '/api/ps') return o.noPs ? json(res, 404, { error: 'not found' }) : json(res, 200, list(loaded.map((m) => o.listAs?.[m] ?? m)));
        return json(res, 404, { error: 'not found' });
      }
      const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
      const model = String(body.model ?? '');
      calls.push({ path, model });
      bodies.push(body);
      const missing = o.installed !== undefined && !has(o.installed, model);
      if (path === '/api/show') {
        return missing ? json(res, 404, { error: `model '${model}' not found` }) : json(res, 200, { capabilities: ['decision'], model_info: {} });
      }
      if (path !== '/v1/systemone' && path !== '/api/embed') return json(res, 404, { error: 'not found' });
      if (missing) return json(res, 404, { error: `model '${model}' not found` });
      if (has(o.hang, model)) return; // 答えを返さない（接続は close() まで開いたまま）
      const warmup = path === '/api/embed' ? JSON.stringify(body.input) === '["warmup"]' : body.state === 'warmup';
      if (has(o.hangAfterLoad, model) && !warmup) return;
      if (has(o.broken, model)) return json(res, 500, { error: 'llama runner process has terminated' });
      load(model);
      const reply = () => {
        if (path === '/api/embed') {
          const input = Array.isArray(body.input) ? body.input : [body.input];
          return json(res, 200, { embeddings: input.map(() => [1, 0]) });
        }
        const b = body as unknown as SystemOneBody;
        const answers = o.answer ? o.answer(model, b) : defaultAnswers(b);
        if (answers !== HANG) json(res, 200, { answers, usage: { input_tokens: 10 } });
      };
      if (o.delayMs) setTimeout(reply, o.delayMs);
      else reply();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    bodies,
    loaded,
    set: (next) => {
      o = { ...o, ...next };
    },
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** だれも待ち受けていない URL（接続できない場合の再現） */
export async function deadUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((r) => server.close(() => r()));
  return `http://127.0.0.1:${port}`;
}
