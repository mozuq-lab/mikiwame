// 手順の記録（1手順の結果）と、失敗の種類

import type { JSHandle } from 'playwright';
import type { Strategy } from './cache.ts';
import { DeciderError, DeciderTimeoutError, DeciderUnreachableError } from './decider.ts';
import type { Incidents } from './incidents.ts';
import type { Step, StepKind } from './steps.ts';

/** 手順の間に出たブラウザのダイアログ。answer は押した答え（OK・キャンセル・OK（入れた値）） */
export type BrowserDialog = { type: string; message: string; answer: string };

/** 要素に実際にした操作。同じ手順でも、当たった要素によって変わる（コード書き出し用） */
export type Operation =
  | { by: 'click' | 'fill' | 'hover' }
  /** スライダーを to に合わせた。native は、標準のスライダー（値をそのまま入れた） */
  | { by: 'slide'; to: number; native?: true }
  /** チェックボックス・ラジオボタンを on の状態にした。inner は、当たった要素の中にあるもの。label は、本体が見えないので、ラベルを押すもの。skin は、本体が透明なので、見た目を描いている箱（何段上の親か）を押すもの */
  | { by: 'toggle'; on: boolean; inner?: boolean; label?: boolean; skin?: number }
  /** 作り込んだ切り替え（role=switch など）を on の状態にした。attr は、状態を持つ属性 */
  | { by: 'switch'; on: boolean; attr: string }
  /** <select> の選択肢を選んだ */
  | { by: 'select'; option: string; /** いくつも選べる欄で、残した前の選択 */ also?: string[] }
  /** 作り込んだ選択欄（role=combobox など）の一覧から選んだ。opened は押して開いた、typed は値を打って候補を出した */
  | { by: 'pick'; option: string; strategy?: Strategy; opened: boolean; typed: boolean; /** 選んだものをもう一度押すと外れる選択肢（選んであれば、押していない） */ keeps?: true }
  /** 作り込んだ切り替えの状態や、役割のない要素が押せないこと（aria-disabled）を確かめた。attr は、状態を持つ属性 */
  | { by: 'state'; attr: string }
  /** 別の要素の上に落とした。from はつかんだ位置、at は落とした位置（それぞれの要素の左上からの距離。なければ真ん中） */
  | { by: 'drag'; to?: Strategy; from?: { x: number; y: number }; at?: { x: number; y: number } }
  /** ファイルを送った（ファイルの欄に入れた・押して開いたファイルの選択に入れた） */
  | { by: 'upload'; via: 'input' | 'chooser' };

export type StepRecord = {
  index: number;
  text: string;
  kind: StepKind;
  status: 'passed' | 'failed';
  error?: string;
  /** cache: 保存済みロケータで実行 / model: モデルで要素を選んだ / label: 手順の「」の表記と名前が同じ要素が1つだけだったので、モデルを呼ばずに選んだ / direct: 要素の特定が不要な手順 */
  via: 'cache' | 'model' | 'label' | 'direct';
  model?: string;
  probability?: number;
  margin?: number;
  chosen?: string;
  alternatives?: { desc: string; p: number }[];
  considered?: number;
  total?: number;
  locator?: string;
  /** 操作に使ったロケータ（コード書き出し用） */
  strategy?: Strategy;
  /** 操作した要素の、操作する前の名前（コード書き出し用。testid や id が同じまま、別のボタンに変わっていないかを確かめる） */
  name?: string;
  /** 変数を置き換えた後の手順（環境変数から入れた値は {{env.NAME}} のまま） */
  step: Step;
  /** 環境変数と乱数を {{…}} のまま残した手順（コードの書き出し用） */
  source?: Step;
  /** 要素に実際にした操作 */
  operation?: Operation;
  /** 保存済みロケータが外れ、選び直した（モデルか、「」の表記の一致で） */
  healed?: boolean;
  /** 要素が見つからず、画面の描画を待ってから選び直した回数 */
  waited?: number;
  dismissed?: string[];
  /** この手順の操作で新しいタブが開き、以降はそのタブを操作した */
  openedTab?: boolean;
  /** 操作していたタブが閉じたので、開いた元のタブに戻った。before は、手順を始める前（前の手順のあとで遅れて閉じた） */
  closedTab?: 'before' | 'after';
  /** モデルで決めた手順を、次からモデルを呼ばずに同じ要素に決まる書き方にしたもの（画面の説明の例の形） */
  rewrite?: string;
  /** この手順の間に出たブラウザのダイアログ（confirm・prompt・alert）と、押した答え */
  browserDialogs?: BrowserDialog[];
  /** 閉じたダイアログと、閉じるのに押したボタン（コード書き出し用） */
  dismissals?: { dialog: string; dialogRole: string; /** 中の文（1,000字まで） */ text?: string; button: string; /** 押したボタンの、読み上げに使われる名前 */ name?: string; /** 中のボタンの名前の全部 */ choices?: string[]; strategy?: Strategy }[];
  /** 操作した要素があった、画面の中のダイアログの題（自動で閉じたダイアログと同じなら、書き出したテストは、開いてすぐには閉じない） */
  inDialog?: string;
  /** 検証文の判定確率 */
  verdict?: number;
  /** 失敗の種類（失敗したときだけ） */
  failure?: FailureKind;
  /** 失敗した手順の要素が、閉じた欄（メニュー・タブ・折りたたみ）の中にあった */
  hiddenTarget?: boolean;
  /** 通ったが、書かれた操作をしていないかもしれない（クリックと解釈した手順が選択欄に当たった、など） */
  warnings?: string[];
  /** クリックしたが、前後で画面が何も変わらなかった（効いていない可能性）。警告にも NO_EFFECT を付ける */
  noEffect?: boolean;
  /** この手順の実行中に起きたページの異常（JavaScript のエラーと500番台の応答）。何も起きなければ、付かない */
  incidents?: Incidents;
  modelCalls: number;
  modelMs: number;
  totalMs: number;
  url: string;
};

/**
 * 失敗の種類。
 * text-missing: 文字が見つからない ／ text-present: ないはずの文字がある ／ url-mismatch: URLが違う ／
 * judged-false: 自然文の検証が偽 ／ no-element: モデルが「該当なし」と答えた ／ low-confidence: 確率が足りず操作しなかった ／
 * no-option: 選択肢がない ／ action-failed: 操作がタイムアウトした・要素に届かない ／ model-unreachable: モデルに繋がらない ／ model-timeout: 繋がったが、時間内に答えが返らない ／
 * unrequested-delete: 手順の文が頼んでいない「削除」などを押しそうになったので止めた ／ other: そのほか
 */
export type FailureKind = 'text-missing' | 'text-present' | 'state-mismatch' | 'url-mismatch' | 'judged-false' | 'no-element' | 'low-confidence' | 'no-option' | 'action-failed' | 'model-unreachable' | 'model-timeout' | 'page-error' | 'unrequested-delete' | 'other';

/** クリックの前後で画面が何も変わらなかったときの注意 */
export const NO_EFFECT = '押したが画面が変わらなかった（効いていない可能性）';

/** ドラッグで、落としたのに画面が変わらなかった */
export const NO_DROP = '落としたが画面が変わらなかった（効いていない可能性）';

/** 効き目のない右クリックに添える説明 */
export const NO_MENU = 'その画面に専用のメニューがないときは、ブラウザのメニューだけが出る';

export class StepError extends Error {
  readonly kind: FailureKind;
  /** 手順の要素が、閉じた欄（メニュー・タブ・折りたたみ）の中にある */
  readonly hiddenTarget: boolean;
  /** 選んだ要素を、手順に書いた名前や行と違うので退けた */
  readonly refused: boolean;
  constructor(message: string, kind: FailureKind = 'other', { hiddenTarget = false, refused = false } = {}) {
    super(message);
    this.kind = kind;
    this.hiddenTarget = hiddenTarget;
    this.refused = refused;
  }
}

/** 選んだ要素が、操作する前に画面からなくなった（画面に入れたら、中身が変わったなど）。いまの画面で選び直せる */
export class TargetMoved extends StepError {
  /** 選んでいた要素と、その祖先（近い順）。画面から外れたものも含む */
  trail?: JSHandle<Element[]>;
}

/** モデルの答えで決まる失敗。下位の段が答えていないと、手順や画面が正しくても起きる */
export const MODEL_JUDGED: ReadonlySet<FailureKind> = new Set<FailureKind>(['low-confidence', 'no-element', 'judged-false']);

/** 例外から失敗の種類を決める */
export function failureOf(e: unknown): FailureKind {
  if (e instanceof StepError) return e.kind;
  if (e instanceof DeciderUnreachableError) return 'model-unreachable';
  if (e instanceof DeciderTimeoutError) return 'model-timeout';
  if (e instanceof DeciderError) return 'other';
  return /Timeout|intercepts pointer|not visible|detached|not an <|not attached|outside of the viewport/i.test(String((e as Error)?.message ?? e)) ? 'action-failed' : 'other';
}

/** 手順の記録に警告を足す（ポップアップを閉じて操作し直したときに、同じ警告を重ねない） */
export function warn(rec: StepRecord, message: string) {
  if (!(rec.warnings ??= []).includes(message)) rec.warnings.push(message);
}

/** depth 段上の親を指すロケータ（本体が透明なチェックボックスの、見えている箱） */
export const skinPath = (depth: number): string => `xpath=${Array(depth).fill('..').join('/')}`;
