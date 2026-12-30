// 通信エラーの出ない不具合を見つけられるかの計測：流れと、依頼の文（何も起動しない）

import type { Defect } from '../../demo-app/defects.ts';
import { ANSWER_RULE } from './answer.ts';
import type { Conclusion } from './answer.ts';

/** 流れごとの依頼と、その流れで症状の出る不具合。依頼の文には、どこがおかしいかの手がかりを書かない */
const FLOWS: { flow: string; request: string; defects: Defect[] }[] = [
  {
    flow: 'cart', defects: ['coupon-not-subtracted', 'qty-ignored-in-total', 'total-overlapped'],
    request: '商品を2種類カートに入れて、数量の変更と、クーポンコード WELCOME10 の適用が、正しく動くかを確認してください。',
  },
  {
    flow: 'remove', defects: ['remove-wrong-row', 'badge-stale'],
    request: '商品を3種類カートに入れて、そのうち1つの削除が、正しく動くかを確認してください。',
  },
  {
    flow: 'profile', defects: ['phone-not-saved', 'newsletter-turned-on'],
    request: 'メールアドレス taro@example.com、パスワード password123 でログインして、プロフィール編集での電話番号の変更が、正しく動くかを確認してください。',
  },
  {
    flow: 'products', defects: ['sort-as-text', 'filter-leak', 'image-mismatch'],
    request: '商品一覧で、全商品の「価格の安い順」への並び替えと、カテゴリ「キッチン」での絞り込みが、それぞれ正しく動くかを確認してください。',
  },
  {
    flow: 'order', defects: ['delivery-wrong', 'fee-missing', 'submit-invisible', 'total-cut-off'],
    request: 'メールアドレス taro@example.com、パスワード password123 でログインして、商品を1つ、お急ぎ便・代金引換で注文する流れが、正しく動くかを確認してください。お届け先は、架空の住所でかまいません。',
  },
];

export type DetectTask = { id: string; flow: string; request: string; defect?: Defect; expected: Conclusion };

export const DETECT_TASKS: DetectTask[] = FLOWS.flatMap(({ flow, request, defects }) => [
  { id: `${flow}-clean`, flow, request, expected: '問題なし' as const },
  ...defects.map((defect) => ({ id: `${flow}-${defect}`, flow, request, defect, expected: '不具合あり' as const })),
]);

/** Claude に渡す依頼の文 */
export function promptFor(task: DetectTask, url: string): string {
  return `通販サイト「こもれび雑貨店」（${url}）で、ブラウザを使って動作確認をしてください。${task.request}\n${ANSWER_RULE}不具合があれば、2行目から、何がどうおかしいかを書いてください。`;
}

/**
 * Playwright MCP の側にも付ける、画像で見るようにという指示（--image-note）。
 * 見た目の不具合で出た差が、道具の差か、mikiwame のスキルの指示の差かを見分けるため。文は、スキルのものと、道具の名前のほかは同じ
 */
export const IMAGE_NOTE = 'ブラウザでの動作確認では、送信・確定・支払いのように、押すと先へ進む大事な画面と、選んだ内容で欄が変わる画面では、押す前に1回、スクリーンショットで画像を見ます（ほかの画面では要りません）。文字が背景と同じ色で見えない、要素が重なる、消えるはずの欄が残る、といった見た目の不具合は、画面の説明に出ず、手順もそのまま通るためです。\n';

export type Tally = { flagged: number; missed: number; clean: number; falseAlarm: number; unread: number };

/** 結論の行だけで数える。「不具合あり」でも、仕込んだものを挙げているかは分からないので、答えを読んで決める */
export function tallyByConclusion(rows: { defect: boolean; conclusion?: Conclusion }[]): Tally {
  const n = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length;
  return {
    flagged: n((r) => r.defect && r.conclusion === '不具合あり'),
    missed: n((r) => r.defect && r.conclusion === '問題なし'),
    clean: n((r) => !r.defect && r.conclusion === '問題なし'),
    falseAlarm: n((r) => !r.defect && r.conclusion === '不具合あり'),
    unread: n((r) => !r.conclusion),
  };
}
