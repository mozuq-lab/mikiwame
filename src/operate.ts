// 要素への操作（クリック・入力・選択・チェック・アップロード）と、要素の状態の確かめ
//
// 書かれたとおりに操作できたことまでを見る。似ているだけの選択肢を選んだり、開いただけ・押しただけで通したりしない。
// 押したあとの画面の移動を待つのと、邪魔なポップアップを閉じるのは、呼び出し側（agent.ts）が受け持つ。

import { existsSync } from 'node:fs';
import type { ElementHandle, Locator, Page } from 'playwright';
import { buildStrategies, elementOf } from './cache.ts';
import { oneLine } from './format.ts';
import { deleteRefusal, unrequestedDelete } from './guard.ts';
import { projectPath, uploadRefusal } from './paths.ts';
import { PageStuckError, answered, onElement } from './in-page.ts';
import { keptAs } from './kept.ts';
import { pause } from './pause.ts';
import { headOf, normalizeShown, roleJa, shownLabel } from './prune.ts';
import { StepError, skinPath, warn } from './record.ts';
import type { StepRecord } from './record.ts';
import { clipMarked } from './redact.ts';
import type { Hide } from './redact.ts';
import { moveSlider } from './slider.ts';
import { nameOf, shownTextOf, waitForChange } from './snapshot.ts';
import type { Candidate, PageSnapshot } from './snapshot.ts';
import { LONG_PRESS_MS, outsideQuotes } from './steps.ts';
import type { Step } from './steps.ts';
import { FLIPS, FOCUSES, NEGATIVE, OFF, ON, OPENS, OPENS_EN, PRESS, SAYS_ON, TURN_OFF, TURN_ON, UNCHECK, isActionOf } from './wording.ts';

/** 操作に要る、呼び出し側の道具と設定 */
export type Hands = {
  page: Page;
  /** 途中でやめる合図 */
  signal?: AbortSignal;
  actionTimeout: number;
  expectTimeout: number;
  /** 画面の答えを待つ長さの上限 */
  pageTimeout: number;
  /** 操作する要素の、ほかの指し方。押すと作り直される要素を、押したあとで探し直すのに使う */
  again: Locator[];
  /** アップロードで、git が無視するファイルを送らない */
  refuseIgnoredUploads?: boolean;
  /** アップロードで送らない、秘密の値を書いたファイル */
  secretFiles?: string[];
  /** 注意やエラーの文で、伏せる文字を印に替える処理（切り詰める前に当てる） */
  hide: Hide;
  /** いまの画面を読む */
  look(): Promise<PageSnapshot>;
  /** 画面が落ち着くのを待つ */
  settled(): Promise<void>;
  /** 画面の指紋（読めなければ undefined） */
  print(): Promise<string | undefined>;
  /** 新しいタブが開いたことを知らせる */
  opened(page: Page): void;
  /** 手順が環境変数の値を使うとき、要素のある画面と枠が、渡してよいサイトかを確かめる（だめなら投げる） */
  mayHand?(el: ElementHandle): Promise<void>;
  /** 手順が環境変数の値を使い、それを渡してはいけないサイトの枠が、画面にあるか */
  watchedByOthers(): boolean;
};

/** 新しいタブが開くのを待つ長さ（ミリ秒） */
const NEW_TAB_MS = 5000;


/** 操作のあとの確かめ。押したことで始まった画面の移動と描画が、落ち着いてから呼ぶ */
export type After = () => Promise<void>;

/** 押しながらクリックするキー。Mac では、Control を押しながらのクリックは右クリックになるので、Ctrl は Command にする（ほかの OS では Control） */
export const MODIFIER = { ctrl: 'ControlOrMeta', shift: 'Shift' } as const;

/**
 * 要素を押す（click は押し方）。押す直前に画面が動いて、ほかの要素に当たりそうになると、Playwright は届く前に止めて、押し直す。
 * noWaitAfter を付けると、止めたことを知らせずに終わり、押せていないのに通るので、付けない。付けないと、押して始まった画面の移動も待つ。
 * 応答の遅い画面なら、押せているのに時間切れや取り消しになるので、そのときは押せたとみなす（移動と取り消しは withNavigation が見る）
 */
export async function press(click: Promise<void>): Promise<void> {
  try {
    await click;
  } catch (e) {
    const said = String((e as Error)?.message ?? e);
    if (!/Timeout .*exceeded|aborted/.test(said) || !said.includes('waiting for scheduled navigations to finish')) throw e;
  }
}

/** 「「削除」ボタンを把握する」のように、動かす意味の動詞がない文では、当たった要素の動作がその動詞のとき（「リンクをコピーする」で、ボタン「リンクをコピー」）だけ押す */
export async function refuseUnknownVerb(step: Extract<Step, { kind: 'click' }>, locator: Locator): Promise<void> {
  if (step.verb === undefined) return;
  const name = await nameOf(locator);
  if (isActionOf(name, step.verb)) return;
  throw new StepError(`押す意味の言葉がない文（「${step.verb}」）なので、押さずに止めた（当たったのは「${name.trim().slice(0, 40)}」）。これを押すなら「…をクリック」、確かめるなら「…が押せる」や「…と表示されている」と書く`, 'other');
}

/** 操作を行い、実際にした操作を記録に入れる。書かれた状態になったかを、あとで確かめるものは、その処理を返す */
export async function operate(hands: Hands, step: Extract<Step, { target: string }>, locator: Locator, rec: StepRecord): Promise<After | void> {
  if (step.kind === 'expectState') return checkState(hands, step, locator, rec);
  if (step.kind === 'upload') return upload(hands, step, locator, rec);
  const t = { timeout: hands.actionTimeout, signal: hands.signal };
  // 押し方の違うクリックは、要素の種類によらず、書かれたとおりに押す（チェックボックスの右クリックは、値を変えない）
  if (step.kind === 'click' && step.how) {
    rec.operation = { by: 'click' };
    if (step.how === 'double') return press(locator.dblclick(t));
    if (step.how === 'long') {
      const delay = step.holdMs ?? LONG_PRESS_MS;
      return press(locator.click({ ...t, timeout: t.timeout + delay, delay }));
    }
    const how = step.how;
    return press(locator.click(how === 'right' ? { ...t, button: 'right' } : { ...t, modifiers: [MODIFIER[how]] }));
  }
  const info = await locator.evaluate((el) => ({
    tag: el.tagName.toLowerCase(),
    inputType: el.tagName === 'INPUT' ? (el as HTMLInputElement).type : undefined,
    role: el.getAttribute('role') ?? '',
    slider: el.matches('input[type=range],[role=slider]'),
    entry: el.matches('select,[role=combobox],[role=listbox],[aria-haspopup=listbox]') ? ('choice' as const)
      : el.matches('input[type=date],input[type=time],input[type=datetime-local],input[type=month],input[type=week]') ? ('date' as const)
      : el.matches('textarea,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=searchbox],[role=spinbutton]')
        || (el instanceof HTMLInputElement && !/^(?:checkbox|radio|range|file|button|submit|reset|image|hidden)$/.test(el.type)) ? ('text' as const) : undefined,
    switch: el.matches('[role=switch][aria-checked],[role=checkbox][aria-checked]'),
    // 新しいタブで開くリンク（または送信先が新しいタブのフォームのボタン）
    newTab: Boolean(el.closest('a[target=_blank],a[target=_new]')) || (el as HTMLButtonElement).form?.target === '_blank',
  }), undefined, t);
  const toggle = info.tag === 'input' && (info.inputType === 'checkbox' || info.inputType === 'radio');
  // 押すとは書いていない文（「「備考」の内容を消す」）が欄に当たったら、押すだけでは書かれた操作にならない。したことにせずに止める
  if (step.kind === 'click' && !step.how && info.entry && !saysOpen(step.text, info.entry)) throw new StepError(NOT_A_CLICK[info.entry], 'other');
  // 「フォーカスする」「カーソルを置く」は、欄なら押せばよいが、ボタンやリンクでは、頼まれていない操作になる
  if (step.kind === 'click' && !info.entry && FOCUSES.test(outsideQuotes(step.text).trim()) && !PRESS.test(outsideQuotes(step.text))) {
    throw new StepError('カーソルを置く手順が、入力欄ではない要素に当たったので、押さずに止めた。マウスを載せるなら「「…」にマウスを乗せる」、押すなら「「…」をクリック」と書く', 'other');
  }
  // クリックしただけでは書かれた操作にならない要素。黙って通さず、結果に残す
  if (step.kind === 'click' && info.tag === 'select') warn(rec, 'クリックと解釈した手順が選択欄（<select>）に当たった。選ぶなら「〜で「選択肢」を選ぶ」と書く');
  if (step.kind === 'click' && info.inputType === 'file') warn(rec, 'ファイル選択の欄をクリックしただけ。ファイルを送るなら「〜で「ファイルのパス」をアップロードする」と書く');
  // スライダーを押すと、押した所（真ん中）の値に変わる。「「音量」を上げる」のような文を、違う値のまま通さない
  if (step.kind === 'click' && info.slider) {
    const how = '値を変えるなら「「音量」を「70」にする」のように、値を書く';
    if (!PRESS.test(outsideQuotes(step.text))) throw new StepError(`手順がスライダーに当たった。${how}`, 'other');
    warn(rec, `スライダーをクリックしたので、押した所の値に変わることがある。${how}`);
  }
  switch (step.kind) {
    case 'click':
      if (toggle && info.inputType === 'radio') return setToggle(hands, locator, !UNCHECK.test(outsideQuotes(step.text)), rec);
      if (toggle) return setToggle(hands, locator, flips(step.text) ? !(await locator.isChecked(t)) : await turnsOn(step.text, locator), rec);
      // 切り替えを押すと、いまの状態と逆になる。「有効にする」「無効にする」「同意する」は、その状態に合わせる
      if (info.switch && !step.how && !PRESS.test(outsideQuotes(step.text)) && !flips(step.text) && !(await onlyNames(step.text, locator))) return setSwitch(hands, locator, await turnsOn(step.text, locator), rec);
      rec.operation = { by: 'click' };
      if (info.newTab) {
        // 新しいタブが開く通知はクリックより遅れて届くことがあるので、開くまで待つ
        const opened = hands.page.waitForEvent('popup', { timeout: NEW_TAB_MS }).catch(() => undefined);
        await press(locator.click(t));
        const p = await opened;
        if (p) hands.opened(p);
        else if (!hands.page.isClosed()) warn(rec, `新しいタブで開く要素を押したが、${NEW_TAB_MS / 1000}秒待っても新しいタブが開かなかった（移動先が応答しないことがある）。元のタブのまま進めた`);
      } else await press(locator.click(t));
      return;
    case 'fill':
      // 「Set "Wi-Fi" to "Off"」。切り替えには、値を入れられない
      if (toggle || info.switch) {
        const on = new RegExp(`^(?:${ON}|true|有効|入)$`, 'i').test(step.value.trim());
        if (!on && !new RegExp(`^(?:${OFF}|false|無効|切)$`, 'i').test(step.value.trim())) throw new StepError(`チェックボックスや切り替えには、「${step.value}」を入れられない。「…にチェックを入れる」か「…のチェックを外す」と書く`, 'other');
        return toggle ? setToggle(hands, locator, on, rec) : setSwitch(hands, locator, on, rec);
      }
      if (info.slider) return moveSlider(hands.page, locator, step.value, rec, { timeout: hands.actionTimeout, signal: hands.signal });
      if (step.slide) throw new StepError(`当たった要素は、スライダーではないので、「${step.value}」まで動かせない（入力欄なら「…に「70」と入力」、選択欄なら「…で「…」を選ぶ」と書く）`, 'other');
      if (info.tag === 'select') return selectNative(hands, locator, step.value, rec);
      rec.operation = { by: 'fill' };
      await fillIn(hands, locator, step.value);
      return confirmFilled(hands, locator, step.value, info.inputType === 'password' || ('value' in rec.step && rec.step.value !== step.value), rec);
    case 'select':
      if (info.tag === 'select') return selectNative(hands, locator, step.value, rec);
      if (toggle) return setToggle(hands, locator, true, rec);
      return selectCustom(hands, step, locator, rec);
    case 'check':
      return toggle ? setToggle(hands, locator, step.checked, rec) : setSwitch(hands, locator, step.checked, rec);
    case 'hover':
      rec.operation = { by: 'hover' };
      return locator.hover(t);
  }
}

/** クリックに読んだ文が、欄を押すだけでよいものか（押す・開く・カーソルを置く、欄の名前だけ） */
function saysOpen(text: string, entry: 'text' | 'date' | 'choice'): boolean {
  const said = outsideQuotes(text).replace(/[（(][^）)]*[）)]/g, '').trim();
  // 欄の名前だけ（「備考欄」「Email」）
  if (!/[をにへ]|[ぁ-ん]$|\s\S*[a-z]$|(?:変更|修正|編集|削除|追加|更新|クリア|設定|入力)$/i.test(said)) return true;
  // 選択欄では、「選び直す」も値を変える文
  return OPENS_EN.test(said) || (entry === 'choice' ? /(?:クリック|タップ|押|開|フォーカス|表示|出す|展開|広げ)[^をにへ]*$/ : OPENS).test(said);
}

const NOT_A_CLICK = {
  text: 'この文はクリックに読まれて、入力欄に当たった。押すだけでは値が変わらないので、止めた。値を入れるなら「…に「値」と入力」（前の値は置き換わる）、消すなら「…を空にする」、押すだけなら「…をクリック」と書く',
  date: 'この文はクリックに読まれて、日付や時刻の欄に当たった。押すだけでは値が変わらないので、止めた。値を入れるなら「…に「2026-12-25」と入力」（時刻は「09:30」）、消すなら「…を空にする」、押すだけなら「…をクリック」と書く',
  choice: 'この文はクリックに読まれて、選択欄に当たった。押すだけでは値が変わらないので、止めた。選ぶなら「…で「選択肢」を選ぶ」、押すだけなら「…をクリック」と書く',
};

const WORDS = /[\p{L}\p{N}]/u;
/** いまと逆の状態にする文か。「オンに切り替える」は、その状態にする文 */
const flips = (text: string) => ((said) => FLIPS.test(said) && !TURN_OFF.test(said) && !TURN_ON.test(said))(outsideQuotes(text));
/** 切り替えの名前だけを書いた文（「「ダークモード」」「ダークモード」）か。動きの言葉で終わる名前（「規約に同意する」）は、その状態にする文と読む */
async function onlyNames(text: string, locator: Locator): Promise<boolean> {
  const said = outsideQuotes(text).trim();
  return !WORDS.test(said) || (!/[ぁ-ん]$/.test(said) && normalizeShown(text) === normalizeShown(await nameOf(locator)));
}

/**
 * チェックボックスや切り替えに当たった文が、オンにするものか（オフなら false）。どちらとも読めなければ止める。
 * 「セール情報の配信を断る」をオンと読むように、反対にしてしまうと、押したあとでは気づけない
 */
async function turnsOn(text: string, locator: Locator): Promise<boolean> {
  // 「」の中（画面の表記「オフィス家具」など）は、外す指示とみなさない
  const said = outsideQuotes(text).trim();
  if (/外す|外して|uncheck|untick|deselect|unselect/i.test(said)) return false;
  const full = await nameOf(locator);
  // 切り替えの名前に、いまの状態が付いていることがある（「Night mode Off」）
  const bare = full.replace(/[\s:：]+(?:on|off|オン|オフ|入|切|有効|無効)$/i, '');
  const written = bare && !normalizeShown(text).includes(normalizeShown(full)) && normalizeShown(text).includes(normalizeShown(bare)) ? bare : full;
  const [name, whole] = [written, text.replace(/[。.]\s*$/, '')].map(normalizeShown);
  // 名前だけの文と、名前をそのまま書いた文（「利用規約に同意する」「アカウントを無効にする」）は、それを選ぶ
  if (!WORDS.test(said) || (name && (name.includes(whole) || (said === text.trim() && TURN_OFF.test(name) && whole.includes(name))))) return true;
  const off = TURN_OFF.test(said);
  if (PRESS.test(said) && !off) return true;
  if (!NEGATIVE.test(written)) {
    if (off) return false;
    if (SAYS_ON.test(said) && !NEGATIVE.test(said)) return true;
    // 「プロフィールを公開」の欄に、「プロフィールを公開する」
    if (name && whole.includes(name) && /^(?:を)?(?:に)?(?:する|します)?$/.test(whole.split(name).join(''))) return true;
  }
  throw new StepError(`オンにするのか、オフにするのか、決まらない（欄の名前は「${clipMarked(written, 30)}」）。「…にチェックを入れる」か「…のチェックを外す」と書く`, 'other');
}

/** <select> の選択肢を選ぶ。同じ表記のものがなければ、値を含む選択肢が1つだけのときに限って選び、注意を付ける */
async function selectNative(hands: Hands, locator: Locator, value: string, rec: StepRecord): Promise<After> {
  const timeout = hands.actionTimeout;
  const { items, multiple } = await locator.evaluate((s) => ({
    items: Array.from((s as HTMLSelectElement).options).map((o) => ({ text: o.text, label: o.label, value: o.value, selected: o.selected })),
    multiple: (s as HTMLSelectElement).multiple,
  }), undefined, { timeout });
  const options = items.map((o) => o.text);
  const { index, exact } = pickOption(options, value);
  const same = items.filter((o) => normalizeShown(o.text) === normalizeShown(options[index]) && o.value !== items[index].value).length;
  if (same) warn(rec, `「${value}」という選択肢が${same + 1}つあり、先頭のものを選んだ`);
  if (!exact) warn(rec, `選択肢に「${value}」と同じ表記のものがないので、それを含む「${clipMarked(hands.hide(options[index].trim()), 40)}」を選んだ`);
  // いくつも選べる欄では、前に選んだものを残して足す
  const kept = multiple ? items.flatMap((o, i) => (o.selected && i !== index ? [i] : [])) : [];
  // 書き出したテストの selectOption は、見えている文字ではなく label で探す（<option label="…">）
  rec.operation = { by: 'select', option: items[index].label, ...(kept.length ? { also: kept.map((i) => items[i].label) } : {}) };
  await locator.selectOption([...kept, index].map((i) => ({ index: i })), { timeout, signal: hands.signal });
  const url = hands.page.url();
  return async () => {
    if (hands.page.isClosed() || hands.page.url() !== url) return;
    const now = await onCurrent(hands, locator, (l) => l.evaluate((s) => Array.from((s as HTMLSelectElement).selectedOptions).map((o) => o.text), undefined, { timeout: 500 }));
    if (now && !now.includes(options[index])) warn(rec, `「${clipMarked(hands.hide(options[index].trim()), 40)}」を選んだが、${now.length ? `「${clipMarked(hands.hide(now.join(' / ').trim()), 40)}」` : '選ばれていない状態'}に変わった`);
  };
}

/**
 * 欄に値を入れる。locator の fill は、欄が使えるようになるのを待つ間に画面が移ると、移った先の同じ名前の欄に入れる。環境変数の値は、
 * サイトを確かめた欄そのものにだけ入れ、欄が作り直されたら、探し直して、もう一度確かめる
 */
async function fillIn(hands: Hands, locator: Locator, value: string): Promise<void> {
  if (!value || !hands.mayHand) return locator.fill(value, { timeout: hands.actionTimeout });
  const end = performance.now() + hands.actionTimeout;
  for (let gone = false; ; gone = true) {
    const left = () => ({ timeout: Math.max(1, Math.ceil(end - performance.now())) });
    const el = (await locator.elementHandle(left()).catch((e) => {
      throw gone && /Timeout/.test(String(e)) ? new Error(`locator.fill: Timeout ${hands.actionTimeout}ms exceeded. 理由: 操作する前に画面から消えた`) : e;
    }))!;
    try {
      await hands.mayHand(el);
      return await typeInto(hands, el, value, left());
    } catch (e) {
      if (performance.now() >= end || !/not attached|context was destroyed|frame (?:was|got) detached/i.test(String(e))) throw e;
    } finally {
      void el.dispose().catch(() => {});
    }
    await pause(50);
  }
}

/**
 * 欄（el）に値を入れる。Playwright の fill は、欄にカーソルを置いてから、キー入力として値を送る。その間に、ほかのサイトの枠がカーソルを奪うと、
 * 値がそちらに入る。渡してはいけない枠があるときは、カーソルを置くのと値を入れるのを、画面の中で一続きに行う
 */
async function typeInto(hands: Hands, el: ElementHandle<Node>, value: string, t: { timeout: number }): Promise<void> {
  if (!hands.watchedByOthers()) return el.fill(value, t);
  // 日付などの欄には、fill もキー入力を使わない。入力できない要素（チェックボックス、枠だけの role=textbox）と、数でない値の number は、fill が理由を付けて止める
  const typed = await el.evaluate((el, v) => {
    const at = (el as HTMLLabelElement).control ?? el;
    if (at instanceof HTMLInputElement) return /^(?:text|password|email|search|tel|url)$/.test(at.type) || (at.type === 'number' && v.trim() !== '' && !Number.isNaN(Number(v)));
    return at instanceof HTMLTextAreaElement || (at as HTMLElement).isContentEditable;
  }, value);
  if (!typed) return el.fill(value, t);
  // 書ける状態になるのを待つのと、ならないときの理由は、fill に任せる
  if (!(await el.isEditable().catch(() => false))) await el.fill('', t);
  await el.evaluate((el, v) => {
    // fill と同じく、ラベルを指していたら、その欄に入れる
    const at = ((el as HTMLLabelElement).control ?? el) as HTMLElement;
    at.focus();
    if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) at.select();
    else getSelection()?.selectAllChildren(at);
    // execCommand は beforeinput を出さない。これを見て、自分で値を入れる・断る欄がある
    if (at.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: v, bubbles: true, cancelable: true, composed: true }))) at.ownerDocument.execCommand('insertText', false, v);
  }, value);
}

/**
 * 入力した値が残っているかを、画面が落ち着いてから確かめる処理を返す。長さの上限で切れた、画面が消した、などは、わざと試していることもあるので、
 * 失敗にせず知らせる。画面が整えただけの違いは知らせない（keptAs）。欄を離れたときに変える画面では、まだ変わっていないので、気づけない。
 * secret なら、いまの値を文に出さない（切れた秘密の値は、伏せる処理に当たらない）
 */
function confirmFilled(hands: Hands, locator: Locator, value: string, secret: boolean, rec: StepRecord): After {
  const url = hands.page.url();
  return async () => {
    if (hands.page.isClosed() || hands.page.url() !== url) return;
    const now = await onCurrent(hands, locator, (l) => l.evaluate((of) => {
      // fill と同じく、ラベルを指していたら、その欄を見る
      const el = (of as HTMLLabelElement).control ?? of;
      return ('value' in el ? String(el.value) : (el as HTMLElement).innerText ?? el.textContent ?? '');
    }, undefined, { timeout: 500 }));
    if (now === undefined || keptAs(now, value)) return;
    warn(rec, `入力した値が、書いたとおりに入っていない（${!now ? 'いまは空' : secret ? `いまは${now.length}文字` : `いまの値:「${clipMarked(hands.hide(now), 40)}」`}）`);
  };
}

/**
 * 値に当たる選択肢を選ぶ。同じ表記のものがあれば、それ。なければ、値を含む選択肢が1つだけのときに限って、それ。
 * 似ているだけの選択肢は選ばない（「1」で「10個」を、「関東」で「東京都」を選ぶと、違う操作のまま通ってしまう）
 */
function pickOption(options: string[], value: string): { index: number; exact: boolean } {
  const want = normalizeShown(value);
  const shown = options.map(normalizeShown);
  const same = shown.indexOf(want);
  if (same >= 0) return { index: same, exact: true };
  // 数の一部（「10個」の「1」、「1,280円」の「280」）は、含むとみなさない
  const digit = (c: string | undefined) => c !== undefined && /[\d.,]/.test(c);
  const has = (o: string) => {
    for (let i = o.indexOf(want); want && i >= 0; i = o.indexOf(want, i + 1)) {
      const cutsLeft = /^\d/.test(want) && digit(o[i - 1]);
      const cutsRight = /\d$/.test(want) && digit(o[i + want.length]);
      if (!cutsLeft && !cutsRight) return true;
    }
    return false;
  };
  const hits = shown.flatMap((o, i) => (has(o) ? [i] : []));
  if (hits.length === 1) return { index: hits[0], exact: false };
  const list = options.map((o) => o.trim()).filter(Boolean);
  throw new StepError(hits.length ? `「${value}」を含む選択肢が${hits.length}つあり、どれを選ぶのか決められない（${hits.map((i) => options[i].trim()).join(' / ')}）` : `選択肢に「${value}」がない（${list.join(' / ')}）`, 'no-option');
}

/**
 * もう選んであるもの（押すと外れる）なら、その印の属性。なければ undefined。
 * 1つだけ選ぶ一覧の aria-selected は、いま当たっている行の印のこともあるので見ない
 */
const chosen = onElement((el): string | undefined => {
  if (el.getAttribute('aria-checked') === 'true') return 'aria-checked';
  if (el.getAttribute('aria-pressed') === 'true') return 'aria-pressed';
  if (el.getAttribute('aria-selected') === 'true' && el.closest('[aria-multiselectable=true]')) return 'aria-selected';
  const box = el.matches('input[type=checkbox]') ? el : (el.closest('label') as HTMLLabelElement | null)?.control ?? el.querySelector('input[type=checkbox]');
  return box instanceof HTMLInputElement && box.type === 'checkbox' && box.checked ? 'checked' : undefined;
});
/** 選んだものを、もう一度押すと外れる選択肢か */
const manyIn = onElement((el): boolean => el.hasAttribute('aria-checked') || el.closest('[aria-multiselectable=true]') !== null || el.matches('input[type=checkbox]') || (el.closest('label') ?? el).querySelector('input[type=checkbox]') !== null);

/** 開いた一覧の選択肢になる役割 */
const OPTION_ROLES = new Set(['option', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'treeitem']);

/**
 * 作り込んだ選択欄（role=combobox や、押すと一覧が開くボタン）で選ぶ。押して一覧を開き、その名前の選択肢を押す。
 * 当たった要素そのものが選ぶもの（「プレミアム」のカードやボタン）なら、押すだけでよい
 */
async function selectCustom(hands: Hands, step: Extract<Step, { kind: 'select' }>, locator: Locator, rec: StepRecord): Promise<After | void> {
  const t = { timeout: hands.actionTimeout, signal: hands.signal };
  const want = normalizeShown(step.value);
  const at = await locator.evaluate((el) => ({
    lists: /^(combobox|listbox)$/.test(el.getAttribute('role') ?? '') || el.hasAttribute('aria-haspopup'),
    expands: el.hasAttribute('aria-expanded'),
    open: el.getAttribute('aria-expanded') === 'true',
    types: el.matches('input,textarea'),
  }), undefined, t);
  if (!at.lists) {
    const own = [await nameOf(locator), await shownTextOf(locator)].map(normalizeShown);
    // 開閉するカードは、名前が値そのもののときだけ、選ぶ対象とみなす（「色」のボタンで「赤」を選ぶなら、一覧を開く）
    if (own.some((n) => n === want || (n.includes(want) && !(at.expands && step.target))) || (!at.expands && !step.target)) {
      // もう選んであるものを押すと、外れてしまう
      const on = await locator.evaluate(chosen, undefined, t);
      // 次に流したとき、もう選んであるかもしれない。書き出したテストでも、外さないように、状態を見て押す
      const attr = on ?? await locator.evaluate((el) => (el.hasAttribute('aria-pressed') ? 'aria-pressed' : el.hasAttribute('aria-checked') ? 'aria-checked' : el.hasAttribute('aria-selected') && el.closest('[aria-multiselectable=true]') ? 'aria-selected' : undefined), undefined, t);
      rec.operation = attr ? { by: 'switch', on: true, attr } : { by: 'click' };
      return on ? undefined : press(locator.click(t));
    }
  }

  const boxText = async () => (await onCurrent(hands, locator, (l) => l.evaluate((el) => (el as HTMLInputElement).value || (el as HTMLElement).innerText || '', undefined, { timeout: 500 }))) ?? '';
  const before = { text: normalizeShown(await boxText()), print: await hands.print() };
  let seen: string[] = [];
  /** 一覧を開く前から画面にあった要素（いちばん新しい画面での id） */
  let old: Set<string> | undefined;
  /**
   * 選ぶ値と同じ表記の選択肢。開いて初めて出た要素と、選択欄の中・選択欄が指す一覧（aria-controls）の中の要素だけを見る
   * （ナビの「東京」のリンクを、勤務地の選択肢と取り違えない）
   */
  const find = async (): Promise<Candidate | undefined> => {
    const all = (await hands.look()).candidates;
    const before = old;
    const isNew = (c: Candidate) => before !== undefined && !(c.was !== undefined && before.has(c.was));
    old = new Set(all.filter((c) => !isNew(c)).map((c) => c.id));
    const inside = new Set(await locator.evaluate((el) => {
      const root = el.getRootNode() as Document | ShadowRoot;
      const lists = `${el.getAttribute('aria-controls') ?? ''} ${el.getAttribute('aria-owns') ?? ''}`.split(/\s+/).filter(Boolean).map((id) => root.getElementById(id));
      return [el, ...lists].flatMap((b) => Array.from(b?.querySelectorAll('[data-jev-id]') ?? [])).map((e) => e.getAttribute('data-jev-id')!);
    }, undefined, { timeout: 500 }).catch(() => [] as string[]));
    // まだ開いていないうちは、新しく出たかを決められない。初めから開いている一覧の選択肢（role=option）だけを見る
    const from = all.filter((c) => c.name && (isNew(c) || inside.has(c.id) || (!before && at.open && c.role === 'option' && !c.blocked)));
    const listed = from.filter((c) => OPTION_ROLES.has(c.role));
    if (listed.length) seen = listed.map((c) => shownLabel(c, c.name, hands.hide));
    // 役割の書かれていない一覧（div や li を並べただけのもの）は、役割のある選択肢が出ていないときだけ見る
    const hits = (listed.length ? listed : from.filter((c) => c.tag !== 'select')).filter((c) => normalizeShown(c.name) === want);
    if (hits.length > 1) throw new StepError(`「${step.value}」という選択肢が${hits.length}つあり、どれを選ぶのか決められない`, 'no-option');
    return hits[0];
  };
  const wait = async () => {
    const end = performance.now() + hands.actionTimeout;
    for (;;) {
      await hands.settled();
      const hit = await find();
      const left = end - performance.now();
      if (hit || left < 100 || !(await waitForChange(hands.page, Math.min(left, 1000)))) return hit;
    }
  };
  const first = await find();
  let hit = at.open ? first : undefined;
  if (at.open && !hit) {
    // 開いている一覧の中に見分けられないときは、いちど閉じて開き直し、出てきたものを見る
    await press(locator.click(t));
    await hands.settled();
    hit = await find();
  }
  const opened = !hit;
  if (!hit) {
    await press(locator.click(t));
    hit = await wait();
  }
  // 文字を打つと候補が出る欄
  const typed = !hit && at.types;
  if (typed) {
    await fillIn(hands, locator, step.value);
    hit = await wait();
  }
  if (!hit) throw new StepError(seen.length ? `選択肢に「${step.value}」がない（${seen.join(' / ')}）` : `押しても、選択肢「${step.value}」が出てこない`, 'no-option');
  const label = unrequestedDelete(step.text, hit.name, hit.hints, hit.shown);
  if (label !== undefined) throw new StepError(deleteRefusal(shownLabel(hit, label, hands.hide), roleJa(hit.role)), 'unrequested-delete');
  rec.operation = { by: 'pick', option: hit.name, strategy: (await buildStrategies(hands.page, hit, step.value))[0], opened, typed };
  const name = shownLabel(hit, hit.name, hands.hide);
  // いくつも選べる一覧で、もう選んであるものを押すと、外れてしまう。書き出したテストにも、選んでないかを見てから押させる
  if (await elementOf(hands.page, hit).evaluate(manyIn, undefined, t)) rec.operation.keeps = true;
  if (await elementOf(hands.page, hit).evaluate(chosen, undefined, t)) {
    rec.operation.keeps = true;
    return;
  }
  const listOpen = await hands.print();
  await press(elementOf(hands.page, hit).click(t));
  return async () => {
    if (hands.page.isClosed()) return;
    const now = await hands.print();
    if (now === undefined) return;
    // 押しても何も起きないか、一覧が閉じただけで、選択欄の表示も画面も開く前と同じ
    const shown = await boxText();
    const text = normalizeShown(shown);
    if (now === listOpen || (now === before.print && text === before.text && !text.includes(want))) warn(rec, `選択肢「${clipMarked(name, 30)}」を押したが、画面が変わらなかった。選ばれていないかもしれない`);
    // 別の値に変わった。選んだものの一部だけを出す欄と、件数を出す欄（「2件選択中」「未処理 +1」）は、書かない
    else if (text && text !== before.text && !text.includes(want) && !want.includes(text) && !/\d\s*(?:件|個|つ|項目|名|人|items?\b|selected\b)|\+\s*\d/i.test(text)) warn(rec, `選択肢「${clipMarked(name, 30)}」を押したが、選択欄の表示は「${clipMarked(hands.hide(oneLine(shown)), 30)}」になった`);
  };
}

/** 押すと調べる・✓が付くボタンの名前（「在庫をチェックする」「チェックを付ける」「Check availability」「✓」）。「在庫をチェックする」は、これを押す文。「チェックアウト」「チェック済みを削除」「Check out」は違う */
const CHECKS = /チェック(?:する|を(?:付|つ)ける|を入れる|済みにする)?\s*[›>→»]?$|^check\b(?!.*\b(?:out|in|and|delete|remove)\b)|^[✓✔☑☐□○◯\s]+$/i;

/** 状態を表す属性 */
const STATE_ATTRS = ['aria-checked', 'aria-pressed', 'aria-selected'];

/** 作り込んだチェックボックスや切り替え（role=switch、aria-pressed のボタンなど）を want の状態にする */
async function setSwitch(hands: Hands, locator: Locator, want: boolean, rec: StepRecord): Promise<After | void> {
  const t = { timeout: hands.actionTimeout, signal: hands.signal };
  const attr = await locator.evaluate((el, names) => names.find((n) => el.hasAttribute(n)), STATE_ATTRS, t);
  if (attr === undefined) {
    // 状態を持つのが、中のチェックボックスのこともある
    const inner = (l: Locator) => l.locator('input[type=checkbox],input[type=radio]');
    if ((await answered(inner(locator).count(), hands.pageTimeout)) === 1) return setToggle({ ...hands, again: hands.again.map(inner) }, inner(locator), want, rec, true);
    // 「「削除」ボタンをチェックする」は、見て確かめるつもりのことがある。手順がボタンの名前そのもの（「Check in」）なら、押す
    const name = rec.step.kind === 'check' && rec.step.maybeLook ? (await nameOf(locator)).trim() : undefined;
    if (name !== undefined && !CHECKS.test(name) && normalizeShown(name) !== normalizeShown(rec.step.text)) throw new StepError('当たったのは、チェックを入れるものと決められない要素（ボタンやリンクなど）なので、押さずに止めた。確かめるなら「確認: …が表示されている」や「…が押せる」、押すなら「…をクリック」、チェックを入れるなら、文で「…にチェックを入れる」と書く', 'other');
    if (!want && !(rec.step.kind === 'check' && rec.step.loose)) throw new StepError('チェックの状態を読めない要素なので、外したかどうかを確かめられない', 'action-failed');
    warn(rec, `チェックの状態を読めない要素なので、押しただけで、${want ? '入った' : '外れた'}かどうかは確かめていない`);
    rec.operation = { by: 'click' };
    return press(locator.click(t));
  }
  rec.operation = { by: 'switch', on: want, attr };
  // 一部だけ選ばれている（mixed）ものは、入っているとも、外れているとも言えない
  const on = (v: string | null) => (v === 'mixed' ? !want : v === 'true');
  const read = (l: Locator) => l.getAttribute(attr, { timeout: 1000 }).then(on);
  const now = await locator.getAttribute(attr, t);
  if (on(now) === want) return;
  await press(locator.click(t));
  if (now === 'mixed') await fromMixed(hands, locator, want, async (l) => ((v) => (v === 'mixed' ? undefined : v === 'true'))(await l.getAttribute(attr, { timeout: 1000 })), () => press(locator.click(t)));
  return confirmState(hands, locator, want, read, rec);
}

/** 一部だけ選ばれたものを押したあと、頼んだのと反対の状態になっていたら、もう一度押す（全部入れてから外す作りが多い）。state は、まだ一部だけなら undefined */
async function fromMixed(hands: Hands, locator: Locator, want: boolean, state: (l: Locator) => Promise<boolean | undefined>, again: () => Promise<unknown>): Promise<void> {
  for (const end = performance.now() + 1000; performance.now() < end; await pause(50)) {
    const now = await onCurrent(hands, locator, state);
    if (now === want) return;
    if (now !== undefined) return void (await again());
  }
}

/** 本体が透明なチェックボックスの、見た目を描いている箱が、何段上の親か（なければ undefined） */
const skinDepth = onElement((el, lib): number | undefined => lib.skinOf(el)?.depth);

/** 押すラベルに付ける目印の番号 */
let labelMarks = 0;

/**
 * チェックボックスとラジオボタンを want の状態にする。本体を見えなくしてラベルを押させる作りでは、
 * 本体を Playwright で押せないので、ラベルを押す
 */
async function setToggle(hands: Hands, locator: Locator, want: boolean, rec: StepRecord, inner = false): Promise<After | void> {
  const t = { timeout: hands.actionTimeout, signal: hands.signal };
  const operation = { by: 'toggle' as const, on: want, ...(inner ? { inner } : {}) };
  rec.operation = operation;
  const shown = await answered(locator.isVisible(), hands.pageTimeout);
  if (!shown) rec.operation = { ...operation, label: true };
  const skin = shown ? await locator.evaluate(skinDepth, undefined, t) : undefined;
  if (skin) rec.operation = { ...operation, skin };
  /** 入っているか。一部だけ選ばれている（indeterminate）なら undefined */
  const state = (l: Locator, o: { timeout: number } = { timeout: 1000 }) => l.evaluate((el) => ((el as HTMLInputElement).indeterminate ? undefined : (el as HTMLInputElement).checked), undefined, o);
  const read = (l: Locator) => state(l).then((v) => v ?? !want);
  const now = await state(locator, t);
  if (now === want) return;
  const hit = () => pressToggle(hands, locator, { shown, skin });
  await hit();
  if (now === undefined) await fromMixed(hands, locator, want, state, hit);
  return confirmState(hands, locator, want, read, rec);
}

/** チェックボックスかラジオボタンを、1回押す。shown: 本体が見えている、skin: 見た目を描いている箱が何段上か */
async function pressToggle(hands: Hands, locator: Locator, { shown, skin }: { shown: boolean; skin?: number }): Promise<void> {
  const t = { timeout: hands.actionTimeout, signal: hands.signal };
  if (skin) await press(locator.locator(skinPath(skin)).click(t));
  else if (shown) await press(locator.click(t));
  else {
    // 目印は毎回変える。押したあとに画面が固まると消しきれずに残ることがあり、同じ目印だと、次に押すラベルと見分けられない
    const mark = String(++labelMarks);
    const marked = await locator.evaluate((el, m) => {
      const label = (el as HTMLInputElement).labels?.[0];
      label?.setAttribute('data-jev-label', m);
      return Boolean(label);
    }, mark, t);
    if (!marked) throw new StepError('チェックボックスが見えず、押せるラベルもない', 'action-failed');
    // 埋め込みの枠の中なら、その枠の中から探す
    const home = (await locator.elementHandle(t).then((h) => h?.ownerFrame()).catch(() => null)) ?? hands.page;
    const label = home.locator(`[data-jev-label="${mark}"]`);
    try {
      // ラベルの中のリンク（「利用規約に同意する」の「利用規約」など）を押すと、そちらに移ってしまう
      const at = await label.evaluate(spotOutsideLinks, undefined, t);
      if (at) await press(label.click({ ...t, ...(at === 'any' ? {} : { position: at }) }));
      else await label.evaluate((el) => (el as HTMLElement).click(), undefined, t);
    } finally {
      await label.evaluate((el) => el.removeAttribute('data-jev-label'), undefined, { timeout: 200 }).catch(() => {});
    }
  }
}

/** ラベルの中で、リンクやボタンに当たらずに押せる場所（左上から）。中にリンクがなければ 'any'、どこを押してもリンクなら undefined。ブラウザ内で実行する */
function spotOutsideLinks(label: Element): { x: number; y: number } | 'any' | undefined {
  const LINKS = 'a[href],button,[role=link],[role=button]';
  if (!label.querySelector(LINKS)) return 'any';
  label.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  const r = label.getBoundingClientRect();
  const cs = getComputedStyle(label);
  const [dx, dy] = [Math.max(3, r.width / 60), Math.max(3, r.height / 20)];
  for (let y = r.top + dy; y < r.bottom; y += dy) {
    for (let x = r.left + dx; x < r.right; x += dx) {
      const hit = (label.getRootNode() as Document | ShadowRoot).elementFromPoint(x, y);
      if (hit && label.contains(hit) && !hit.closest(LINKS)) return { x: x - r.left - parseFloat(cs.borderLeftWidth), y: y - r.top - parseFloat(cs.borderTopWidth) };
    }
  }
  return undefined;
}

/**
 * 操作した要素を、いまの画面で見つけて use を当てる。押すと要素を作り直す画面や、押すと移る画面では、つけた印が消えるので、
 * ほかの指し方（hands.again）でも探す。見つからなければ undefined
 */
async function onCurrent<T>(hands: Hands, locator: Locator, use: (l: Locator) => Promise<T>): Promise<T | undefined> {
  for (const l of [locator, ...hands.again]) {
    try {
      if ((await answered(l.count(), hands.pageTimeout)) === 1) return await use(l);
    } catch (e) {
      if (e instanceof PageStuckError) throw e;
      // 読んでいる間に、作り直されたか、画面が移った。次の指し方で探す
    }
  }
  return undefined;
}

/** 切り替えを押したあと、want の状態になったことを確かめる処理を返す */
async function confirmState(hands: Hands, locator: Locator, want: boolean, read: (l: Locator) => Promise<boolean>, rec: StepRecord): Promise<After> {
  const state = () => onCurrent(hands, locator, read);
  // 押した直後の状態。画面がすぐに元に戻したときに、押せていなかったのと区別する（画面が移り始めていると答えないので、長くは待たない）
  const reached = (await answered(state(), 300).catch(() => undefined)) === want;
  return async () => {
    const end = performance.now() + hands.actionTimeout;
    for (;;) {
      const now = hands.page.isClosed() ? undefined : await state();
      // 取り消されたら、押したことは変わらないので、待たずに終える
      if (now === want || hands.signal?.aborted) return;
      if (performance.now() > end || hands.page.isClosed()) {
        if (now === undefined) return warn(rec, `押したら、その要素が画面からなくなったので、チェックが${want ? '入った' : '外れた'}かどうかは確かめていない`);
        throw new StepError(reached ? `チェックを${want ? '入れた' : '外した'}が、画面がすぐに元に戻った` : `押したが、チェックが${want ? '入らない' : '外れない'}`, 'action-failed');
      }
      await pause(50);
    }
  };
}

/**
 * ファイルを選んで送る。ファイルの欄ならそのまま入れ、ボタンやラベル（中に隠れたファイルの欄がある）なら、
 * 押して開いたファイルの選択に入れる
 */
async function upload(hands: Hands, step: Extract<Step, { kind: 'upload' }>, locator: Locator, rec: StepRecord): Promise<void> {
  // 送れるのはプロジェクトのフォルダの中のファイルだけ（~/.ssh の鍵や .env を画面に送らない）。外のパスは、あるかどうかも言わない
  let file: string;
  try {
    file = projectPath(step.value, { purpose: '送るファイル' });
  } catch (e) {
    throw new StepError((e as Error).message, 'other');
  }
  if (!existsSync(file)) throw new StepError(`送るファイルがない: ${step.value}（相対のパスは、実行した場所から読む）`, 'other');
  const refused = uploadRefusal(file, { gitIgnored: hands.refuseIgnoredUploads, secretFiles: hands.secretFiles });
  if (refused) throw new StepError(`${refused}: ${step.value}`, 'other');
  const t = { timeout: hands.actionTimeout, signal: hands.signal };
  if (await locator.evaluate((el) => el instanceof HTMLInputElement && el.type === 'file', undefined, t)) {
    await locator.setInputFiles(file, t);
    rec.operation = { by: 'upload', via: 'input' };
    return;
  }
  rec.operation = { by: 'upload', via: 'chooser' };
  // 押す前から待つ。押せなかったときに、待ちが拾われないまま失敗して、処理ごと落ちないよう、先に受け止めておく
  const chooser = hands.page.waitForEvent('filechooser', t).catch(() => undefined);
  await press(locator.click(t));
  const picked = await chooser;
  if (!picked) throw new StepError('押してもファイルの選択が開かなかった。ファイルの欄か、ファイルを選ぶボタンを指す', 'action-failed');
  await picked.setFiles(file);
}

/** 要素の状態（押せる・押せない・チェック）を、いつもの確かめの時間まで待って確かめる（モデルは使わない） */
async function checkState(hands: Hands, step: Extract<Step, { kind: 'expectState' }>, locator: Locator, rec: StepRecord): Promise<void> {
  const deadline = performance.now() + hands.expectTimeout;
  const read = () => locator.evaluate((el, names) => {
    const box = el as HTMLInputElement;
    const aria = (n: string) => el.getAttribute(n) ?? el.closest(`[${n}]`)?.getAttribute(n) ?? null;
    const disabled = box.disabled === true || el.matches(':disabled') || aria('aria-disabled') === 'true';
    const checked = typeof box.checked === 'boolean' && (box.type === 'checkbox' || box.type === 'radio') ? box.checked : el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-selected') === 'true';
    // チェックの状態を持たない要素（ただのリンクなど）を、「チェックが入っていない」と数えない
    const native = el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type);
    const attrs = names.filter((n) => el.hasAttribute(n));
    // 役割のない要素の aria-disabled は、書き出したテストの toBeDisabled では見ない
    const byAria = !(box.disabled === true || el.matches(':disabled')) && el.getAttribute('aria-disabled') === 'true';
    const mixed = box.indeterminate === true || el.getAttribute('aria-checked') === 'mixed' || el.getAttribute('aria-pressed') === 'mixed';
    const toggle = el.matches('input[type=checkbox],[role=switch],[role=checkbox]');
    return { disabled, byAria, toggle, checked, mixed, checkable: native || attrs.length > 0, attr: native ? undefined : attrs.find((n) => el.getAttribute(n) === 'true') ?? attrs[0] };
  }, STATE_ATTRS, { timeout: 1000 });
  // チェックや切り替えの「有効になっている」は、オンのこと。「押せる」と読むと、オフでも通ってしまう
  const saysOn = step.state === 'enabled' && /有効|enabled/i.test(outsideQuotes(step.text));
  const want = (s: { disabled: boolean; checked: boolean; mixed: boolean; checkable: boolean; toggle: boolean }) => (saysOn && s.toggle && (!s.checked || s.mixed) ? false : (step.state === 'checked' || step.state === 'unchecked') && (!s.checkable || s.mixed) ? false : step.state === 'disabled' ? s.disabled : step.state === 'enabled' ? !s.disabled : step.state === 'checked' ? s.checked : !s.checked);
  for (;;) {
    const s = await read().catch(() => undefined);
    if (s && want(s)) {
      if (s.attr && (step.state === 'checked' || step.state === 'unchecked')) rec.operation = { by: 'state', attr: s.attr };
      else if (saysOn && s.toggle) rec.operation = { by: 'state', attr: s.attr ?? 'checked' };
      else if (step.state === 'disabled' && s.byAria) rec.operation = { by: 'state', attr: 'aria-disabled' };
      return;
    }
    if (performance.now() > deadline) {
      const name = (rec.chosen ? headOf(rec.chosen) : step.target);
      if (s?.toggle && !s.disabled && !s.checked && (saysOn || (step.state === 'disabled' && /無効|disabled/i.test(outsideQuotes(step.text))))) {
        throw new StepError(`${name}は、オフになっている（押せる）。${saysOn ? '押せることを確かめるなら「押せる」と書く' : 'オフになっていることを確かめるなら「オフになっている」と書く'}`, 'state-mismatch');
      }
      const now = !s ? '状態を読めない' : step.state === 'disabled' || step.state === 'enabled' ? (s.disabled ? '押せない（無効）' : '押せる') : !s.checkable ? 'チェックの状態を持たない要素' : s.mixed ? '一部だけ選ばれている（入っているとも、外れているとも言えない）' : s.checked ? 'チェックが入っている' : 'チェックが入っていない';
      throw new StepError(`${name}は${now}`, 'state-mismatch');
    }
    await pause(100, hands.signal);
  }
}
