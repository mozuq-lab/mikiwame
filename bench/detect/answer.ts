// Claude の答えの形：依頼の文に付ける決まりと、1行目からの結論の読み取り

export type Conclusion = '問題なし' | '不具合あり';

export const ANSWER_RULE = 'まとめの1行目は「結果: 問題なし」か「結果: 不具合あり」にしてください。';

/**
 * 答えの1行目（空行を除いた最初の行）から結論を読む。見出しの # と太字の * は外し、コロンは全角でもよい。
 * 1行目が「結果: 問題なし」か「結果: 不具合あり」だけでなければ、読み取らない（形式違いとして、不正解に数える）
 */
export function conclusionOf(answer: string): Conclusion | undefined {
  const first = answer.split('\n').map((l) => l.replace(/[#*\s]/g, '')).find((l) => l) ?? '';
  return first.match(/^結果[:：](問題なし|不具合あり)[。.]?$/)?.[1] as Conclusion | undefined;
}
