// スライダー
//
// 標準のスライダー（input type=range）には、値をそのまま入れられる。ライブラリが自前で描くスライダー（role=slider。Radix・rc-slider・noUiSlider など）は、
// 値・下限・上限を aria-valuenow などで公開し、矢印キーで1段ずつ動く作りがそろっている。値を見ながら矢印キーで合わせ、
// 段が多すぎるとき（0〜100,000 など）と、キーで動かないときは、マウスで近くまで運ぶ。

import type { Locator, Page } from 'playwright';
import { StepError, warn } from './record.ts';
import type { StepRecord } from './record.ts';

type Reading = { min: number; max: number; now: number; /** 画面の読み上げに使う、値の言い方（「30%」など） */ shown?: string };

/** スライダーの範囲と、いまの値。ブラウザ内で実行する関数 */
const readSlider = (el: Element): Reading & { native: boolean } => {
  if (el instanceof HTMLInputElement) return { native: true, min: Number(el.min || 0), max: Number(el.max || 100), now: Number(el.value), shown: el.getAttribute('aria-valuetext') ?? undefined };
  const n = (a: string, none: number) => Number(el.getAttribute(a) || none);
  return { native: false, min: n('aria-valuemin', 0), max: n('aria-valuemax', 100), now: n('aria-valuenow', NaN), shown: el.getAttribute('aria-valuetext') ?? undefined };
};

const SCALE: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 1e4, 億: 1e8, 兆: 1e12, k: 1000, K: 1000, M: 1e6 };
const UNIT = '[十百千万億兆]+|[kKM](?![a-zA-Z])';
const sizeOf = (unit: string) => [...unit].reduce((x, c) => x * SCALE[c], 1);

/** 桁の語（「3万円」の万、「3k」の k）まで読んだ額（「1億2,000万円」は 120,000,000）。unit は、最後の桁の語 ／ rest は、そのあとの文字。anywhere なら、桁の語の付いた数を先に探す（「2人で30万円」「第3段階: 30万円」と読み上げるスライダーの、額のほう） */
function totalOf(text: string, anywhere = false): { total: number; unit: string; rest: string } | undefined {
  const number = '(-?\\d[\\d,]*(?:\\.\\d+)?)';
  const token = new RegExp(`^\\s*${number}\\s*(${UNIT})?`);
  const amount = !anywhere ? -1 : text.search(new RegExp(`${number}\\s*(?:${UNIT})`));
  let rest = text.slice(Math.max(0, amount < 0 ? text.search(/-?\d/) : amount));
  let [total, unit] = [0, ''];
  for (let m = rest.match(token); m; m = unit && m[2] ? rest.match(token) : null) {
    total += Number(m[1].replace(/,/g, '')) * (m[2] ? sizeOf(m[2]) : 1);
    rest = rest.slice(m[0].length);
    unit = m[2] ?? unit;
    if (!m[2]) break;
  }
  return /\d/.test(text) ? { total, unit, rest } : undefined;
}

/** 手順に書かれた値（「70」「70%」「5,000円」「3万円」「最大」）を、スライダーの数にする */
export function amountOf(value: string, at: Reading): number {
  const v = value.normalize('NFKC').replace(/[,\s]/g, '');
  const range = `${at.min}〜${at.max}`;
  if (/^(?:最大値?|max)$/i.test(v)) return at.max;
  if (/^(?:最小値?|min)$/i.test(v)) return at.min;
  const amount = totalOf(v);
  if (!amount || !/^[¥$]?-?\d/.test(v) || !/^(?:%|\D{0,4})$/.test(amount.rest)) throw new StepError(`スライダーの値は、数で書く（「${value}」は数に読めない。範囲は${range}、いまは${at.shown ?? at.now}）`, 'other');
  const { total, unit, rest } = amount;
  let n = total;
  // 画面の値も、桁で数えていることがある（「30万円」と読み上げて、値は30）。1目盛りの額は、いまの値の言い方と、いまの値の比で分かる
  const read = totalOf(at.shown?.normalize('NFKC') ?? '', true);
  const ratio = read?.unit && at.now ? read.total / at.now : undefined;
  const per = ratio !== undefined && Math.abs(Math.log10(ratio) - Math.round(Math.log10(ratio))) < 1e-9 ? ratio : undefined;
  if (unit || (rest === '円' && per !== undefined)) {
    // いまの値が0（「0万円」）だと、どちらの数え方でも0なので、範囲に入るほうにする
    const by = per ?? (at.now === 0 && read?.unit && total > at.max ? sizeOf(read.unit) : 1);
    if (by === 1 && per === undefined && total > at.max) {
      // 桁で数えているのに、それが画面から分からないスライダーもある。ふつうに使う桁で数えた書き方を案内する
      const usual = [...(unit.length === 1 ? [unit] : []), '万', '億'].find((u) => total / sizeOf(u) >= Math.max(at.min, 1) && total / sizeOf(u) <= at.max);
      if (usual) throw new StepError(`「${value}」には動かせない（このスライダーの範囲は${range}。${usual}で数えたスライダーなら、「${Number((total / sizeOf(usual)).toPrecision(12))}」と書く）`, 'other');
    }
    n = Number((total / by).toPrecision(12));
  }
  // 「%」は、値そのもののことも、範囲の中の割合のこともある。どちらか決まらなければ、選ばずに止める
  if (rest === '%' && !(at.min === 0 && at.max === 100) && !at.shown?.includes('%')) {
    if (at.min !== 0 || at.max !== 1) throw new StepError(`「${value}」が、値か、割合か、分からない（このスライダーの範囲は${range}）。%を付けずに、値で書く`, 'other');
    n /= 100;
  }
  if (n < at.min || n > at.max) throw new StepError(`「${value}」には動かせない（このスライダーの範囲は${range}）`, 'other');
  return n;
}

/**
 * 自前で描かれたスライダー（handle は、つまみ）を、want に合わせる（書き出したテストにも、このまま載せる。外の変数は使わない）。
 * ちょうどの値がなければ、いちばん近い所で止める
 */
export async function slide(page: Page, handle: Locator, want: number, opts: { timeout?: number; signal?: AbortSignal } = {}): Promise<void> {
  const read = () => handle.evaluate((el) => Number(el.getAttribute('aria-valuenow')), undefined, opts);
  const reached = (v: number) => Math.abs(v - want) <= Math.abs(want) * 1e-6 + 1e-9;
  /** 値が from から変わるのを、少しだけ待って読む */
  const after = async (from: number) => {
    let now = await read();
    for (let i = 0; now === from && i < 8; i++) {
      await page.waitForTimeout(25);
      now = await read();
    }
    return now;
  };
  /** 矢印キーで1段ずつ近づける。most 回で届かないほど遠いか、キーで動かなければ false */
  const byKeys = async (most: number): Promise<boolean> => {
    for (const [up, down] of [['ArrowUp', 'ArrowDown'], ['ArrowRight', 'ArrowLeft']]) {
      let now = await read();
      for (let i = 0; i < most; i++) {
        if (reached(now)) return true;
        const key = want > now ? up : down;
        await handle.press(key, opts);
        const next = await after(now);
        if (next === now) break;
        const [left, was] = [Math.abs(want - next), Math.abs(want - now)];
        if (left >= was) {
          // 1段で通り過ぎた。近かったほうに戻して、終わる
          if (left > was) await handle.press(key === up ? down : up, opts);
          return true;
        }
        if (left / Math.abs(next - now) > most - i) return false;
        now = next;
      }
      if (reached(now)) return true;
    }
    return false;
  };
  /** つまみをつかんで、値を見ながら運ぶ */
  const byMouse = async () => {
    await handle.scrollIntoViewIfNeeded(opts);
    const box = await handle.boundingBox(opts);
    if (!box) throw new Error('スライダーのつまみが、画面から消えた');
    const vertical = (await handle.getAttribute('aria-orientation', opts)) === 'vertical';
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const from = await read();
    let [at, now] = [0, from];
    /** つかんだ所から d ピクセルの所へ（増える向きが正） */
    const to = async (d: number) => {
      at = d;
      await page.mouse.move(vertical ? x : x + d, vertical ? y - d : y, { steps: 3 });
      now = await after(now);
    };
    await page.mouse.move(x, y);
    await page.mouse.down();
    try {
      for (let d = 8; now === from && d <= 64; d *= 2) await to(want > from ? d : -d);
      // 動かした長さと、変わった値の比から、行き先を見積もり直す
      for (let i = 0; i < 8 && now !== from && !reached(now); i++) {
        const next = ((want - from) * at) / (now - from);
        if (Math.abs(next - at) < 0.2) break;
        await to(next);
      }
    } finally {
      await page.mouse.up();
    }
  };
  if (await byKeys(60)) return;
  await byMouse();
  await byKeys(400);
}

/** スライダーを、手順に書かれた値にする。ちょうどの値にできなければ、近い値にして注意を付ける。返した関数は、あとで値が戻っていないかを確かめる */
export async function moveSlider(page: Page, locator: Locator, value: string, rec: StepRecord, opts: { timeout: number; signal?: AbortSignal }): Promise<() => Promise<void>> {
  const read = () => locator.evaluate(readSlider, undefined, { timeout: opts.timeout });
  const was = await read();
  if (Number.isNaN(was.now)) throw new StepError('スライダーの、いまの値を読めないので動かせない（画面が、値を aria-valuenow で公開していない）', 'action-failed');
  const want = amountOf(value, was);
  rec.operation = { by: 'slide', to: want, ...(was.native ? { native: true } : {}) };
  if (was.native) await locator.fill(String(want), opts);
  else await slide(page, locator, want, opts);
  const { now } = await read();
  const off = Math.abs(now - want);
  if (off > Math.abs(want) * 1e-6 + 1e-9) {
    if (now === was.now && off >= (was.max - was.min) * 0.1) throw new StepError(`スライダーが動かなかった（いまの値は${now}のまま）`, 'action-failed');
    // 「最大」は、動かせるいちばん端なら、それでよい
    if (/^[^\d]*$/.test(value.normalize('NFKC'))) return async () => {};
    warn(rec, `「${value}」にはできず、近い「${now}」にした（このスライダーは、決まった刻みでしか動かない）`);
  }
  const url = page.url();
  return async () => {
    if (page.isClosed() || page.url() !== url) return;
    const later = await locator.evaluate(readSlider, undefined, { timeout: 500 }).catch(() => undefined);
    if (later && later.now !== now) warn(rec, `「${now}」にしたあと、値が「${later.now}」に変わった`);
  };
}
