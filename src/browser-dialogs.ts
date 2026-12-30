// ブラウザのダイアログ（confirm・prompt・alert・離れる前の確かめ）に答え、出たものを記録する

import type { Dialog } from 'playwright';
import { asksToDelete, confirmsDelete } from './guard.ts';
import { refusedEnvIn } from './origins.ts';
import { normalizeShown } from './prune.ts';
import type { BrowserDialog } from './record.ts';
import { maskQuotes } from './steps.ts';
import { DIALOG_ANSWER, DIALOG_BUTTON, IN_DIALOG, MARK } from './wording.ts';

export type DialogPlan = { accept: boolean; value?: string; /** value が環境変数の値なら、渡してよいサイト */ sites?: readonly string[] };

/** 同じ答えの、日本語と英語の名前 */
const SAME_ANSWERS = [['はい', 'Yes'], ['いいえ', 'No'], ['キャンセル', 'Cancel'], ['閉じる', 'Close', '×', '✕', '✖']];

/** ダイアログへの答えを書いた文で、押すことになるボタンの名前。「」で囲んだものはその名前、囲んでいない答え方（「キャンセルを押す」「承諾する」）は、その言葉のもの */
export function answersIn(stepText: string): string[] {
  const { masked, restore } = maskQuotes(stepText);
  const quoted = [...masked.matchAll(new RegExp(MARK, 'g'))].map((m) => restore(m[0]).normalize('NFKC').replace(/^[「『"“]|[」』"”]$/g, '').trim());
  const bare = masked.normalize('NFKC').match(DIALOG_ANSWER)?.[0].replace(/^を\s*/, '');
  if (!bare) return quoted;
  return [...quoted, ...(SAME_ANSWERS.find((l) => l.some((n) => n.toLowerCase() === bare.toLowerCase())) ?? [bare, `${bare}する`])];
}

export class BrowserDialogs {
  /** 次に出るダイアログへの答え（「次の確認ダイアログでキャンセルを押す」）。続けて書いたら、出た順に使う。使ったら消す */
  plans: DialogPlan[] = [];
  /** 決めた答えを使うはずの操作で、ダイアログが出なかったか。次の操作までは、遅れて出たものに使う */
  private unused = false;
  /** いまの手順の間に出たダイアログ */
  log: BrowserDialog[] = [];
  /** 直前の操作で出たダイアログ（「…というダイアログが出る」で確かめる）。操作のあと、待つ手順や確かめの間に出たものも入れる */
  last: BrowserDialog[] = [];
  /** 手順の文に消す指示がないので、キャンセルした消す操作の確かめ（手順の終わりに注意にする） */
  refused?: string;
  /** 環境変数の値を渡してよいサイトではないので、キャンセルしたときの理由（手順の終わりに注意にする） */
  withheld?: string;
  /** 実行中の（待つ・確かめる手順の間は、その前の）操作の手順の文。消す操作の確かめに答えてよいかを見る */
  private stepText = '';

  /** 次に出るダイアログへの答えを決める */
  plan(plan: DialogPlan) {
    this.dropUnused();
    this.plans.push(plan);
  }

  private dropUnused() {
    if (this.unused) this.plans = [];
    this.unused = false;
  }

  /** 決めた答えを使うはずの操作が、終わった。使わなかった答えの、最初のものを返す */
  leftover(): DialogPlan | undefined {
    this.unused = this.plans.length > 0;
    return this.plans[0];
  }

  /** ダイアログへの答えを書いた文（「確認ダイアログでキャンセルを押す」）なら、直前の操作で出て、もう答えたブラウザのダイアログ */
  answered(stepText: string): BrowserDialog | undefined {
    const { masked, restore } = maskQuotes(stepText);
    const names = [...masked.matchAll(new RegExp(MARK, 'g'))].map((m) => restore(m[0]).normalize('NFKC').trim());
    if (!DIALOG_ANSWER.test(masked.normalize('NFKC')) && !names.some((n) => DIALOG_BUTTON.test(n))) return undefined;
    const asked = this.last.filter((d) => d.type !== 'alert');
    if (IN_DIALOG.test(masked)) return asked.at(-1);
    // 「「本当に削除しますか？」でキャンセルを押す」のように、ダイアログの文で指したもの
    return /^[「『"“]/.test(masked) ? asked.findLast((d) => normalizeShown(d.message) === normalizeShown(names[0] ?? '')) : undefined;
  }

  /** 手順の始め。acts は、画面を操作する手順か */
  begin(stepText: string, acts: boolean) {
    if (acts) this.dropUnused();
    this.last = acts ? [] : [...this.last, ...this.log];
    this.log = [];
    this.refused = undefined;
    this.withheld = undefined;
    if (acts) this.stepText = stepText;
  }

  /** 手順の終わり。この手順の間に出たダイアログを返す */
  end(): BrowserDialog[] {
    const log = this.log;
    this.last = [...this.last, ...log];
    this.log = [];
    return log;
  }

  /**
   * ブラウザのダイアログに答える。決めた答え（「次の確認ダイアログでキャンセルを押す」）がなければ OK を押す。
   * ただし、消す操作の確かめ（「本当に削除しますか？」）は、手順の文に消す指示がなければキャンセルする（押さずに止める guard と同じ考え）
   */
  readonly answer = async (d: Dialog): Promise<void> => {
    const type = d.type();
    // alert は知らせるだけで、答えを選べない。決めておいた答えは、次の確かめのために残す
    const plan = type === 'alert' ? undefined : this.plans.shift();
    const refuse = !plan && type !== 'beforeunload' && confirmsDelete(d.message()) && !asksToDelete(this.stepText);
    if (refuse) this.refused = d.message();
    // どの枠が出したダイアログかは分からないので、渡してはいけないサイトの枠が1つでもあれば、答えない
    const withheld = plan?.value === undefined ? undefined : refusedEnvIn(d.page(), plan.sites);
    if (withheld) this.withheld = withheld;
    const accept = !withheld && (plan?.accept ?? !refuse);
    const typed = type === 'prompt' && plan?.value !== undefined;
    this.log.push({ type, message: d.message(), answer: accept ? (typed ? `OK（${plan!.value}）` : 'OK') : 'キャンセル' });
    await (accept ? d.accept(type === 'prompt' ? (plan?.value ?? d.defaultValue()) : undefined) : d.dismiss()).catch(() => {});
  };
}
