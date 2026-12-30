// 結果や画面の文に出す、短い書き方

/** n 文字までに切る（切ったら、終わりを … にする） */
export function clip(s: string, n = 70): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/** 改行を空白にして、1行にする */
export function oneLine(s: string): string {
  return s.replace(/\r\n|[\r\n\u2028\u2029]/g, ' ');
}

/** 確率（0〜1）を、百分率の文字にする。値がなければ空文字 */
export function pct(p: number | undefined): string {
  return p === undefined ? '' : `${Math.round(p * 100)}%`;
}

/** ミリ秒を、秒の文字にする（小数1桁まで。余分な0は付けない：0.3・8.2・30） */
export function seconds(ms: number): string {
  return String(Number((ms / 1000).toFixed(1)));
}

/** URL のうち、サイトの中の場所（パスと ? の後）。URL として読めなければ、そのまま */
export function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}
