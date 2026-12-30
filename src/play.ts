// 手順を順に流す（シナリオの実行、画面の一覧を取る前の準備、MCP の run_steps で共通）

import { createHash } from 'node:crypto';
import type { Page } from 'playwright';
import { Agent } from './agent.ts';
import type { AgentOptions, Memo } from './agent.ts';
import { addCookies, openPage } from './browser.ts';
import type { Decider } from './decider.ts';
import { refusedOrigin, refusedScheme } from './origins.ts';
import type { StepRecord } from './record.ts';
import { PLAIN_WORD, SHORT_NUMBER, createRedactor, mapStrings } from './redact.ts';
import type { Redactor } from './redact.ts';
import type { Scenario } from './scenario.ts';
import { settle } from './snapshot.ts';
import { ENV_REF, needsTarget, newRandom, resolveStep, substitute } from './steps.ts';
import type { RandomValues, Step, SubstituteOptions } from './steps.ts';

/**
 * 流す手順。template は変数を置き換える前の文、step は実行に使う手順、
 * shown は記録と画面に出す手順（環境変数の値は {{env.NAME}} のまま）、source は書き出し用の手順（環境変数と乱数を {{…}} のまま）、
 * memo は、選んだ要素の覚え方
 */
export type PlannedStep = { template: string; step: Step; shown: Step; source: Step; memo: Memo };

/**
 * 選んだ要素を覚えるキー。要素を決める言葉（対象と、選ぶ値）に変数があれば、値まで入れる（値が違えば、別の要素のことがある）。
 * 乱数は、回ごとに変わるので覚えない（undefined）。環境変数は、値が変わったら別のキーになるよう、値の代わりに短い指紋を入れる。
 * 入力する値にだけ変数があるなら、どの値でも同じ欄なので、書いたままの文をキーにする
 */
function memoKey(s: { template: string; step: Step }, vars: Record<string, string>): string | undefined {
  if (!needsTarget(s.step)) return s.template;
  const names = s.step.kind === 'select' ? `${s.step.target}\n${s.step.value}` : s.step.target;
  if (!names.includes('{{')) return s.template;
  const keep = { keepEnv: true, keepRandom: true };
  const filled = substitute(names, vars, keep);
  if (filled.includes('{{random.')) return undefined;
  const env = [...new Set([...filled.matchAll(ENV_REF)].map((m) => m[1]))].map((name) => ` ${name}#${createHash('sha256').update(process.env[name] ?? '').digest('hex').slice(0, 8)}`);
  return substitute(s.template, vars, keep) + env.join('');
}

/** 手順の変数を置き換える。乱数は、渡した1組（省略すると、新しく1組作る）をどの手順にも使う */
export function planSteps(steps: { template: string; step: Step }[], vars: Record<string, string>, random: RandomValues = newRandom()): PlannedStep[] {
  return steps.map((s) => {
    const shown = resolveStep(s.step, vars, { random, keepEnv: true });
    return {
      memo: { key: memoKey(s, vars), once: random.id, env: Object.values(shown).some((v) => typeof v === 'string' && v.match(ENV_REF) !== null) },
      template: s.template,
      step: resolveStep(s.step, vars, { random }),
      shown,
      source: resolveStep(s.step, vars, { keepEnv: true, keepRandom: true }),
    };
  });
}

/**
 * 手順を順に実行し、1つずつ onRecord に渡す。番号（index）は first から振る。
 * 続けて並んだ検証文は、1回の問い合わせでまとめて判定する。失敗したら（onRecord が失敗に変えたときも）、そのまとまりで止める。
 * agent.signal で取り消されたら、次の手順の前で止める。ran は、実行した手順の数
 */
export async function runSteps(agent: Agent, steps: PlannedStep[], first: number, onRecord: (r: StepRecord) => void): Promise<{ ran: number; failed?: StepRecord }> {
  for (let i = 0; i < steps.length; ) {
    if (agent.signal?.aborted) return { ran: i };
    let end = i + 1;
    if (steps[i].step.kind === 'expect') while (end < steps.length && steps[end].step.kind === 'expect') end++;
    const group = steps.slice(i, end);
    const records = steps[i].step.kind === 'expect'
      ? await agent.runExpectations(group.map((s, k) => ({ step: s.step as Extract<Step, { kind: 'expect' }>, index: first + i + k, shown: s.shown })))
      : [await agent.run(steps[i].step, steps[i].template, first + i, steps[i].shown, steps[i].memo)];
    for (const r of records) {
      r.source = steps[r.index - first].source;
      onRecord(r);
    }
    i = end;
    const failed = records.find((r) => r.status === 'failed');
    if (failed) return { ran: i, failed };
  }
  return { ran: steps.length };
}

/** シナリオの cookies の {{…}} を、手順と同じように値に置き換えたもの */
export function cookiesOf(sc: Scenario, opts: SubstituteOptions = {}): Record<string, string> {
  return Object.fromEntries(Object.entries(sc.cookies).map(([name, value]) => [name, substitute(value, sc.vars, opts)]));
}

const envRefs = (t: string) => [...t.matchAll(ENV_REF)].map((m) => m[1]);
const textsOf = (sc: Scenario) => [sc.url, ...sc.steps.map((s) => JSON.stringify(s.step)), ...Object.values(sc.vars), ...Object.values(sc.cookies)];
/** シナリオの URL・手順・変数（vars）・cookies に出てくる環境変数の値を {{env.NAME}} に戻す道具。envNames は、シナリオの外（設定の cookies）で使った環境変数の名前 */
export function redactorOf(sc: Scenario, envNames: string[] = []): Redactor {
  return createRedactor([...envNames, ...textsOf(sc).flatMap(envRefs)]);
}

/**
 * 同じ回のほかのシナリオの環境変数の値も戻す道具（ログインの状態を使い回すと、値を書いていないシナリオの画面にも出る）。
 * ふつうの1語だけの値（admin）と、短い数字だけの値（店番の 1234）は、画面にもともとある同じ文字まで変数に替えると、書き出したテストが、値の違う環境で落ちるので、戻さない
 */
export function redactorOfAll(scenarios: Scenario[]): Redactor {
  return createRedactor(scenarios.flatMap(textsOf).flatMap(envRefs).filter((n) => !PLAIN_WORD.test(process.env[n] ?? '') && !SHORT_NUMBER.test(process.env[n] ?? '')));
}

/** 記録のうち、mikiwame が決めた語だけの項目と、{{env.NAME}} のまま残した手順。画面の文は入らない */
const OWN_WORDS: ReadonlySet<string> = new Set(['kind', 'status', 'via', 'model', 'failure', 'closedTab', 'text', 'step', 'source']);
/** 切り詰めずに持つ項目。ロケータや書き換えの案は、値の先頭と似ているだけの文字を置き換えると、使えなくなるので、値の全体だけを戻す */
const UNCUT: ReadonlySet<string> = new Set(['strategy', 'locator', 'rewrite', 'operation', 'dialog', 'name', 'choices']);
/** 「」の区切り（書き方の案の中の、名前の終わり） */
const QUOTE_ENDS = /[「」]/;
/** 画面の読み取りが、ダイアログの題と文を切る長さ */
const DIALOG_CUT = 1000;
/** ロケータや操作の、種類を表す項目 */
const TYPES: ReadonlySet<string> = new Set(['by', 'role', 'dialogRole', 'type', 'attr', 'via']);

/**
 * 手順の記録の、画面から読み取った文に入った環境変数の値を {{env.NAME}} に戻す。項目を挙げて直すと、あとから足した項目で漏れるので、
 * 画面の文が入らない項目のほうを挙げる。ロケータは、キャッシュに仮置きしたものと同じ実体なので、書き換えずに写しを入れる。
 * others は、同じ回のほかのシナリオの環境変数も戻す道具
 */
export function redactRecord(r: StepRecord, own: Redactor, random?: RandomValues, others?: Redactor): void {
  const exact = (s: string) => others?.exact(own.exact(s)) ?? own.exact(s);
  const clipped = (s: string) => others?.clipped(own.clipped(s)) ?? own.clipped(s);
  // 書き出したテストが使うロケータは、この回だけの値（{{random.id}}）のままだと、次に流したときに見つからない
  const again = (s: string) => (random ? s.split(random.email).join('{{random.email}}').split(random.id).join('{{random.id}}') : s);
  const walk = (v: unknown, uncut: boolean): unknown => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return Array.isArray(v) ? v.map((x) => walk(x, uncut)) : mapStrings(v, uncut ? exact : clipped);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, TYPES.has(k) ? x : walk(x, uncut || UNCUT.has(k))]));
  };
  // 長い題と文は、読むときに切ってあるので、切れ目に残った値の先頭も戻す
  for (const d of r.dismissals ?? []) for (const k of ['dialog', 'text'] as const) if (d[k] !== undefined) d[k] = (d[k].length >= DIALOG_CUT ? clipped : exact)(d[k]);
  // 書き方の案は、80字で切った名前から作るので、終わりに値の先頭が残ることがある。それを印に替えると、使えない案になるので、出さない
  if (r.rewrite !== undefined && r.rewrite.split(QUOTE_ENDS).some((s) => clipped(s) !== exact(s))) delete r.rewrite;
  for (const [k, v] of Object.entries(r)) if (!OWN_WORDS.has(k)) (r as Record<string, unknown>)[k] = walk(v, UNCUT.has(k));
  if (r.strategy) r.strategy = mapStrings(r.strategy, again);
  if (r.operation) r.operation = mapStrings(r.operation, again);
  if (r.name !== undefined) r.name = again(r.name);
  // 題に、この回だけの値が入るポップアップ（「ようこそ、user-…さん」）もある
  if (r.dismissals) r.dismissals = mapStrings(r.dismissals, again);
  if (r.inDialog !== undefined) r.inDialog = again(r.inDialog);
}

/**
 * シナリオの最初の画面の URL。{{…}} は、手順と同じように値に置き換える（random は、手順と同じ1組）。
 * 「/… を開く」も、この画面のサイトで開く（url に、baseUrl と違うサイトを書いたシナリオもある）
 */
export const startOf = (sc: Scenario, baseUrl: string | undefined, random: RandomValues): string => new URL(substitute(sc.url, sc.vars, { random }), baseUrl).toString();

/**
 * シナリオの最初の画面を開いて、落ち着くのを待つ。http(s) でない URL と、許可していないサイトは開かない。
 * 許可していないサイトへ転送されたときも、手順を始めない。opened は、画面が開いた（読める）ときに呼ぶ
 */
export async function openStart(page: Page, sc: Scenario, start: string, opts: Partial<Pick<AgentOptions, 'allowOrigins' | 'navTimeout' | 'signal'>> = {}, opened: () => void = () => {}): Promise<void> {
  const refused = refusedScheme(start) ?? refusedOrigin(start, opts.allowOrigins);
  if (refused) throw new Error(refused);
  await openPage(page, start, opts.navTimeout, opts.signal);
  opened();
  await settle(page);
  const landed = refusedOrigin(page.url(), opts.allowOrigins);
  if (landed) throw new Error(`${landed}（${sc.url} が転送した）`);
}

/**
 * シナリオの手順を、渡したページでそのまま実行する（画面の一覧を取る前にシナリオを途中まで進める、など）。
 * upTo を指定すると、その番号（1から）の手順までで止める。失敗した手順があればそこで止め、failed に入れて返す。
 * page は、流し終えたときに操作していたタブ
 */
export async function playSteps(page: Page, sc: Scenario, baseUrl: string, decider: Decider, opts: { upTo?: number; agent?: Partial<Omit<AgentOptions, 'decider'>>; envNames?: string[] } = {}): Promise<{ records: StepRecord[]; failed?: StepRecord; page: Page }> {
  // {{random.*}} は、Cookie と手順で同じ値を使う
  const random = newRandom();
  await addCookies(page.context(), cookiesOf(sc, { random }), baseUrl);
  const to = redactorOf(sc, opts.envNames);
  let agent: Agent;
  try {
    const start = startOf(sc, baseUrl, random);
    agent = new Agent(page, { baseUrl: start, ...opts.agent, decider, hide: to.clipped });
    await agent.ready();
    await openStart(page, sc, start, opts.agent);
  } catch (e) {
    // 開けなかった URL には、置き換えたあとの環境変数の値が入っている
    (e as Error).message = to.text((e as Error).message);
    throw e;
  }
  const records: StepRecord[] = [];
  const steps = planSteps(sc.steps, sc.vars, random).slice(0, opts.upTo ?? sc.steps.length);
  const { failed } = await runSteps(agent, steps, 0, (r) => {
    redactRecord(r, to);
    records.push(r);
  });
  return { records, failed, page: agent.page };
}

/**
 * シナリオの手順を、渡したページでそのまま実行する（トリアージの前にログインしておく、などの準備用）。
 * 失敗した手順があれば例外を投げる。
 */
export async function playScenario(page: Page, sc: Scenario, baseUrl: string, decider: Decider, agent?: Partial<Omit<AgentOptions, 'decider'>>, envNames?: string[]): Promise<StepRecord[]> {
  const { records, failed } = await playSteps(page, sc, baseUrl, decider, { agent, envNames });
  if (failed) throw new Error(`準備のシナリオ「${sc.name}」の手順 ${failed.index + 1}「${failed.text}」が失敗: ${failed.error}`);
  return records;
}
