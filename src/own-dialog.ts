// 画面の前に出ているダイアログが、手順の操作で開いたものか、ひとりでに出たもの（お知らせ・Cookie の案内）か。
//
// ひとりでに出たものは、操作の邪魔なので閉じてよい。手順で開いたもの（「支払いますか？」の確認、編集の画面）は、どう答えるかを手順に書くもの。
// どのボタンが「やめる」ほうかは、名前や文からは決められないことが多い（「予約をキャンセルしますか？」の「キャンセルする」）。
// そこで、手順で開いたものは、閉じるボタンしかない知らせ（「保存しました」）のほかは、閉じずに止まる。
//
// 見分け方: 押す直前にはなく、押してすぐか、押して始まった通信の返事のすぐあとに出たものを、手順で開いたものとみなす。
// 文の言葉では分けない（「メルマガを配ります。よろしいですか？」は確認で、「お困りですか？」は時間で出る案内）。
// 時間で出る案内が、たまたま押してすぐ出たときは、見分けられないので止まる。
// 押して別の画面に移ったなら、そこに出たものは、ひとりでに出たもの。どちらとも言えないときは、手順で開いたもの（止まるほう）とみなす。

import type { JSHandle, Page } from 'playwright';
import { answered, inPage } from './in-page.ts';
import { pause } from './pause.ts';
import { ASKS } from './guard.ts';

/** 押してから（または返事が来てから）、この長さ（ミリ秒）までに出たものを、そのことで開いたものとみなす。覆いを薄く出してから中身を出す部品は、0.15〜0.2秒かかる */
const SOON_MS = 300;

/** 画面の側に置く記録。画面を読み込み直すと、なくなる。時刻は performance.now() */
type Sorted = {
  own: Set<Element>;
  other: Set<Element>;
  url: string;
  heads: string[];
  /** 手順の操作を始めた時刻と、いまも操作の途中か */
  since: number;
  acting: boolean;
  /** めったにダイアログを開かない操作か。たずねる文のあるものだけを、その操作で開いたものとみなす */
  asks: boolean;
  /** 操作が画面に届いた、最後の時刻 */
  pressed: number;
  /** 前の操作。返事が遅いと、次の操作のあとで、前の操作の確認が出る */
  past: Act[];
  /** 開いているダイアログが、出た時の範囲（前に見た時から、見つけた時まで）。画面が固まっている間は見られないので、いつ出たかは、この間のどこかとしか分からない */
  shown: Map<Element, { from: number; to: number }>;
  /** 前に見た時刻 */
  looked: number;
  /** 操作を始めてからの通信の、始まりと終わり。閉じたダイアログ（「処理中」の箱）が出ていた間も入れる。消えてから、次の確認が出ることがある */
  calls: { start: number; end: number }[];
  /** 開いているダイアログを見て、出た時刻を記録する */
  see: () => void;
};
/** 手順の操作（始めた時刻、画面に届いた時刻、めったにダイアログを開かない操作か） */
type Act = { since: number; at: number; asks: boolean };
/** 前に出ているダイアログ */
export type Front = { own: boolean; title: string; /** 題とボタンの名前を除いた文 */ said: string; /** 中のボタンの名前。名前のないものは、アイコンの名前 */ buttons: string[]; /** 入力や選択の欄、枠がある */ fields: boolean; /** 読み込み中の印がある */ busy: boolean };

/** 画面に、出た時刻の記録を仕掛ける */
const watchDialogs = inPage((lib): Sorted => {
  const s: Sorted = { own: new Set(), other: new Set(), url: '', heads: [], since: Infinity, acting: false, asks: false, pressed: -Infinity, past: [], shown: new Map(), looked: 0, calls: [], see: () => {
    const open = lib.openModals();
    const to = performance.now();
    for (const [d, { from }] of s.shown) if (!open.includes(d)) {
      s.shown.delete(d);
      s.calls.push({ start: from, end: to });
    }
    // 続けて見ていないときは、いま見つけたものを、いま出たものとみなす
    for (const d of open) if (!s.shown.has(d)) s.shown.set(d, { from: looking ? s.looked : to, to });
    s.looked = to;
  } };
  const look = () => {
    const at = performance.now();
    s.see();
    // 押してから15秒まで見る。重い画面では、間をあける
    const cost = performance.now() - at;
    if (s.acting || at - Math.max(s.since, s.pressed) < 15_000) setTimeout(look, Math.max(50, cost * 20));
    else looking = false;
  };
  let looking = false;
  const act = (e: Event) => {
    if (!s.acting) return;
    // 出てきたものがマウスの下に来ても、乗ったことになる。乗せるだけの手順の、初めの1回だけを数える
    if (e.type === 'mouseover' && s.pressed >= s.since) return;
    s.pressed = performance.now();
    if (!looking) { looking = true; setTimeout(look, 0); }
  };
  for (const type of ['pointerdown', 'click', 'contextmenu', 'keydown', 'input', 'change', 'mouseover', 'drop']) addEventListener(type, act, true);
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as PerformanceResourceTiming[]) if (e.startTime >= (s.past[0]?.since ?? s.since) && !['img', 'css', 'beacon'].includes(e.initiatorType)) s.calls.push({ start: e.startTime, end: e.responseEnd });
  }).observe({ type: 'resource' });
  return s;
});

/** いま開いているダイアログを、手順で開いたものと、そうでないものに分ける。step は、手順の操作のすぐ前（before）か、すぐあと（after）か。出たばかりで決められないとき（again でないとき）は、分けずに true を返す */
const sortDialogs = inPage((lib, { state: s, step, asks, asking, soon, again }: { state: Sorted; step?: 'before' | 'after'; /** たずねる文の形 */ asks: string; asking: boolean; soon: number; again: boolean }): boolean => {
  const open = lib.openModals();
  // ダイアログが出ると、うしろの画面が inert や aria-hidden になることがある。見えてはいるので、ここでは数える
  const heads = lib.deepAll('h1,h2').filter((h) => h.checkVisibility({ visibilityProperty: true }) && !open.some((d) => lib.within(d, h))).map((h) => lib.norm(h.textContent ?? ''));
  // 読み込み直さずに画面を替えるサイトで、URL も見出しも替わったら、別の画面に移っている
  const moved = s.url !== '' && s.url !== location.href && s.heads.length > 0 && !s.heads.some((h) => heads.includes(h));
  if (moved) Object.assign(s, { since: Infinity, past: [], calls: [] });
  s.see();
  /** 手順で開いたものが、いまはない（中身を読み込んで、作り直されたのかもしれない） */
  const gone = [...s.own].some((d) => !open.includes(d));
  for (const set of [s.own, s.other]) for (const d of set) if (!open.includes(d)) set.delete(d);
  const now = performance.now();
  // 画面に届いたのが分からない操作（枠の中を押したなど）は、終わるまでに出たものを、その操作で開いたものとみなす
  if (step === 'after' && s.pressed < s.since) s.pressed = now;
  /** 操作と、それで始まった通信の返事の時刻。返事を見て、続けて聞くこともある */
  const acts: Act[] = [...s.past, ...(s.pressed < s.since ? [] : [{ since: s.since, at: s.pressed, asks: s.asks }])];
  const causes = [...acts];
  for (const c of [...s.calls].sort((a, b) => a.start - b.start)) {
    const by = causes.filter((a) => c.start - a.at < soon && c.start >= a.since - 50);
    if (by.length) causes.push({ since: c.end, at: c.end, asks: by.every((a) => a.asks) });
  }
  const caused = (d: Element) => {
    const { from, to } = s.shown.get(d) ?? { from: now, to: now };
    const asksIt = new RegExp(asks).test(lib.textOf(d));
    // 入力などのあとに出たものは、前のクリックの返事と時が合っても、たずねる文のあるものだけ。時間で出る案内が、たまたま合うことのほうが多い
    return to >= s.since && causes.some((a) => to > a.since - 50 && from - a.at < soon && (asksIt || (!a.asks && !s.asks)));
  };
  // 通信が終わった記録は、少し遅れて届く。返事を見てすぐ出たものは、まだ、ひとりでに出たように見える
  if (!again && !moved && !gone && open.some((d) => !s.own.has(d) && !s.other.has(d) && !caused(d) && now - (s.shown.get(d)?.from ?? now) < 200)) return true;
  for (const d of open) if (!s.own.has(d) && !s.other.has(d)) (!moved && (gone || caused(d)) ? s.own : s.other).add(d);
  if (step === 'before') Object.assign(s, { past: acts.filter((a) => now - a.at < 15_000), calls: s.calls.filter((c) => now - c.end < 15_000), since: now, acting: true, asks: asking });
  if (step === 'after') s.acting = false;
  Object.assign(s, { url: location.href, heads });
  return false;
});

const readFront = inPage((lib, state: Sorted): Front | null => {
  const d = lib.openModals().at(-1);
  if (!d) return null;
  const shown = (selector: string) => lib.deepAll(selector, d).filter(lib.visible);
  const buttons = shown('button,[role=button],input[type=submit],input[type=button],input[type=image],a,[onclick]').filter((b) => !(b.matches('a') && b.closest('p,li')))
    .map((b) => lib.norm(b.getAttribute('aria-label') ?? (b instanceof HTMLInputElement ? b.value : lib.textOf(b))) || lib.norm(b.getAttribute('title') ?? '') || lib.iconWords(b).join(' '));
  const title = lib.modalTitle(d);
  let said = lib.saidIn(d);
  for (const head of [title, ...lib.headingsOf(d).map((h) => lib.norm(lib.textOf(h)))]) said = said.replace(head, ' ');
  return {
    own: state.own.has(d),
    title,
    said: lib.norm(said),
    buttons,
    fields: shown('input:not([type=hidden],[type=submit],[type=button],[type=image]),select,textarea,iframe,[contenteditable],[role=textbox],[role=combobox],[role=listbox],[role=checkbox],[role=radio],[role=switch],[role=slider],[role=spinbutton]').length > 0,
    busy: d.matches('[aria-busy=true]') || shown('[aria-busy=true],[role=progressbar],progress').length > 0 || lib.deepAll('[aria-busy=true]', d).length > 0,
  };
});

/** 閉じるだけのボタンの名前 */
const CLOSES = /^[^\p{L}\p{N}]*(?:(?:この)?(?:(?:ダイアログ|モーダル|ウィンドウ|ポップアップ|お知らせ)を)?(?:閉じる|とじる)|close(?: (?:this )?(?:dialog|modal|window|popup|alert|message))?|dismiss|[x×✕✖✗]|(?:close|times|xmark|x)(?:-icon)?)?[^\p{L}\p{N}]*$/iu;
/** 読んだと答えるだけのことも、進める答えのこともあるボタンの名前 */
const READ = /^[^\p{L}\p{N}]*(?:ok|okay|了解|(?:確認|理解|了解|承知)(?:し|いたし)ました|(?:分|わ)かりました|got it)[^\p{L}\p{N}]*$/iu;
const LOADING = /読み?込み?|ロード中|取得中|処理中|お待ち|loading|please wait/i;
/** 中身の続きを見せるだけのリンク */
const MORE = /^[^\p{L}\p{N}]*(?:(?:もっと|さらに)?詳し[くい].*|詳細(?:を見る|はこちら)?|learn more|read more|(?:see |view )?details)[^\p{L}\p{N}]*$/iu;
/** もう済んだことを言う文 */
const DONE = /ました|完了|済み(?:です|。|$)|ありがとう|成功|失敗|エラー|thank|success|(?<![a-z])(?:saved|sent|done|completed?|added|updated|deleted|created|submitted|failed|error)(?![a-z])/i;
/** これからすることや、元に戻せないことを言う文（「お知らせを送信します。」の「OK」は、進める答え） */
const WILL_DO = /(?<!(?:て|で)(?:い|おり)?|すぎ|違い)ます|ません|(?<![a-z])will(?![a-z])|['’]ll(?![a-z])|going to|about to|(?:can|could)(?:no|['’])t|replaces?|overwrit|charged|permanent|課金|請求|引き落と|[0-9]\s*円|[¥￥$]\s*[0-9]/i;
/** 言うだけで、何もしない「します」「なります」 */
const JUST_SAYS = /お知らせ(?:いた)?します|(?:ご案内|ご連絡)(?:いた)?します|お願い(?:いた)?します|感謝(?:いた)?します|(?:あり|ござい|見つかり|分かり|休みとなり|休みになり)ます|(?:あり|ござい|見つかり|できてい|届いてい|登録されてい|入力されてい|正しく(?:あり|ござい))ません/g;
/** 相手に送ることを言う文（「全会員にお知らせします」） */
const TO_THEM = /(?:員|名|者|様|客|先|全て|すべて|みんな|全体|全社)(?:に|へ)[^。]*(?:お知らせ|ご?案内|ご?連絡|通知)/;
/** 押すと進むことを言う文 */
const IF_PRESSED = /(?:押す|クリックする|選ぶ|進む|続ける|閉じる|確認する|承認する)と|(?:OK|はい|了解)で|if you|once you|by (?:click|press|continu)/i;

/** その文だけで、済んだと分かる言い方。「ありがとうございます」や、文の途中の「失敗した分を…」「エラーのある行を…」は、済んだことの知らせとは限らない */
const SAID_DONE = new RegExp(String.raw`ました|ませんでした|(?:完了|終了|成功|失敗|済み|エラー)(?:です|[:：]?\s*[0-9,]+\s*件)?$|(?<![a-z]|(?:the|your|all|an?|every|be) )(?:saved|sent|done|completed?|added|updated|deleted|created|submitted|failed|error|copied|expired|placed|received|went wrong|lost|success(?:ful(?:ly)?)?)(?![a-z])`
  + String.raw`|(?<!(?<![a-z])(?:be|being|to|is|are|not) )(?<![a-z])(?!(?:select|requir|need|affect|expect|includ|remain)ed)[a-z]+[^e\W]ed(?: out| successfully)?$`, 'i');
/** 済んだのは準備だけで、このあとに進めることがある（「入力が完了しました」「在庫を確認しました」「3件を選びました」） */
const PREPARED = /(?:入力|確認|選択|準備|計算|集計|照会|照合|検証|審査|点検|チェック)(?:[がはを]|も?すべて)*(?:完了|終わ|終え|済み|でき|し|いたし)|(?:選び|選ばれ|そろい)ました|(?<![a-z])(?:selected|checked|checks?|verified|validated|calculated|entered|prepared)(?![a-z])/i;
/** 済んだあとに、ひとりでに起きることや、できるようになったことを言う文（「一覧に戻ります」「確認のメールをお送りします」「翌日から適用されます」「あとから変更できます」） */
const AFTERWARDS = /(?:(?:お送り|ご?連絡|ご?返信|お知らせ|ご?案内|お届け|お伝え|お?電話)(?:いた)?し|差し上げ|届き|戻り|移動し|移り|かかり|なり|(?:反映|表示)され|(?:から|後に|以降|次回|順次|自動(?:で|的に)?|まで(?:に)?)[^をへ]*され|でき|られ|(?:使|買|戻|選|読|書|行|開|試|直|いただ|もら)[えせべめけ])ます$|(?:receipt|confirmation|e-?mail|copy)\b.*\bwill be sent|\bwill (?:take|appear|reload|be (?:redirected|refunded))\b|\b(?:we|you)(?: will|['’]ll) (?:get back|contact|reply|be in touch|receive|get|e-?mail|notify|let you know)\b/i;
/** いまの様子や、入れ方を言う文 */
const AS_IS = /(?<!ようとし)(?:て|で)(?:い|おり)ます$|(?:すぎ|違い)ます$|です$|(?<!(?:確認|確かめて|お読み|ご覧))ください(?:ませ)?$|(?:切れ|なし|不足|満席|未入力|[^途]中|待ち|(?<![0-9,])0\s*件)$|ありがとう|(?<![a-z])(?:is|are|isn['’]t|aren['’]t|no|not|don['’]t|please|invalid|already|too|must|thank|thanks|welcome)(?![a-z])/i;
/** やり直せないことと、お金のこと。済んだと言っていない箱では、これからのこと */
const NO_WAY_BACK = /(?:取り消|戻|直|やり直)せ(?:ません|なく)|cannot be undone|can['’]t be undone|課金|請求|引き落と|[0-9]\s*円|[¥￥$]\s*[0-9]/i;
/** ［OK］を押すように、書いてある内容で進めるように頼む文と、押したあとのことを言う文 */
const GO_ON = /(?:OK|okay|了解)[」"'”]?(?:ボタン)?を(?:押|クリック|タップ|選)|(?:press|click|tap|hit|select|choose|push)(?:ing)? (?:the )?["'“]?ok(?:ay)?(?![a-z])|(?:この|以下の|下記の|上記の|次の)(?:内容|条件|設定)で(?!は)|確定(?:後|すると)|(?<![a-z])(?:to be (?:[a-z]+ed|sent|paid)|this (?!is|was|has)[a-z]+s)(?![a-z])/i;
/** これからすることを言う題（「注文を確定します」「削除の確認」「Delete project」）と、英語の文 */
const TO_DO = /(?<!(?:て|で)(?:い|おり)?)ます$|(?:[のへをに])(?:確認|確定|実行|手続き|反映|公開|送信|削除|解約|送金|支払い)$|^(?:delete|remove|place|submit|send|confirm|cancel|publish|transfer|pay|reset|notify|archive|start)(?![a-z])/i;

/**
 * ［OK］だけの箱が、知らせと分かるか。済んだと言っている箱は、残りの文に、これから手をくだすことがないとき。言っていない箱は、どの文も、いまの様子と分かるときだけ。
 * 「ご入力ありがとうございます。この内容で注文を確定します。」のように、お礼や途中までの報告のあとに、これからすることを言う箱は、［OK］が進める答え
 */
function toldOnly(title: string, said: string): boolean {
  const lines = said.split(/(?<=[。！？!?])|(?<=\.)\s+|(?<=(?:ました|ます|です|ません|ください|[0-9]\s*件))\s+/).map((l) => l.replace(/[。．.！!\s]+$/, '').trim()).filter((l) => /[\p{L}\p{N}]/u.test(l));
  const rest = (l: string) => l.replace(JUST_SAYS, '');
  const done = (l: string) => SAID_DONE.test(l.replace(/ありがとうございました/g, '')) && !WILL_DO.test(rest(l).replace(/[0-9]\s*円.*ました$/, 'ました'));
  const finished = [title.trim(), ...lines].some((l) => done(l) && !PREPARED.test(l));
  // 題が「注文を確定します」で、中身がお礼だけの箱
  if (TO_DO.test(title.trim()) && !finished && !lines.some((l) => /ください$/.test(l))) return false;
  return lines.every((l) => {
    if (done(l)) return true;
    if (GO_ON.test(l)) return false;
    const later = AFTERWARDS.test(l);
    if (finished) {
      if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(l)) return later || rest(l) !== l || /(?:です|ません|ください(?:ませ)?|(?:て|で)(?:い|おり)ます)$/.test(l) || !/ます$|を|[うくぐすつぬぶむる]$/.test(l);
      return later || !TO_DO.test(l) && !/(?<![a-z])will(?![a-z])|['’]ll(?![a-z])|going to|about to/i.test(l);
    }
    if (NO_WAY_BACK.test(l)) return false;
    // お礼だけの箱（「お問い合わせありがとうございます。確認のメールをお送りします」）は、済んだとまでは言っていないので、「…になります」は通さない
    if (WILL_DO.test(rest(l))) return [title, ...lines].some((x) => /ありがとう|thank/i.test(x)) && later && !/なります$/.test(l);
    return AS_IS.test(l) || rest(l) !== l;
  });
}

/** 閉じるボタンしかない、知らせるだけのダイアログか。中身がまだ出ていないものは、分からないので、違うとみなす */
export function isNotice(f: Omit<Front, 'own'>): boolean {
  if (f.fields || f.busy || !f.buttons.length || LOADING.test(f.said)) return false;
  // 題だけのもの（「保存しました」と「OK」）は、済んだことを言う題のときだけ、中身が出ているとみなす
  if (!/[\p{L}\p{N}]/u.test(f.said) && !(DONE.test(f.title) && !LOADING.test(f.title))) return false;
  const buttons = f.buttons.filter((b) => !MORE.test(b));
  if (buttons.length && buttons.every((b) => CLOSES.test(b))) return true;
  if (!buttons.length || !buttons.every((b) => CLOSES.test(b) || READ.test(b))) return false;
  const all = `${f.title} ${f.said}`;
  if (ASKS.test(all) || TO_THEM.test(all) || IF_PRESSED.test(all)) return false;
  return (DONE.test(all) || !WILL_DO.test(all.replace(JUST_SAYS, ''))) && toldOnly(f.title, f.said);
}

/** 手順で開いたダイアログを見分けるための、画面の記録。1つのブラウザの操作役（Agent）に1つ */
export class OwnDialogs {
  private state?: JSHandle<Sorted>;
  private readonly ms: number;
  /** ms: 画面の答えを待つ長さ */
  constructor(ms: number) {
    this.ms = ms;
  }

  /** 手順の操作のすぐ前に呼ぶ。asking は、めったにダイアログを開かない操作（入力・チェックなど）か */
  before(page: Page, asking = false): Promise<void> {
    return this.sort(page, 'before', asking);
  }

  /** 手順の操作のすぐあとに呼ぶ */
  after(page: Page): Promise<void> {
    return this.sort(page, 'after');
  }

  /** いま開いているダイアログを分ける */
  async sort(page: Page, step?: 'before' | 'after', asking = false): Promise<void> {
    const once = (state: JSHandle<Sorted>, again: boolean) => answered(page.evaluate(sortDialogs, { state, step, asks: ASKS.source, asking, soon: SOON_MS, again }), this.ms);
    const run = async (state: JSHandle<Sorted>) => {
      if (!(await once(state, false))) return;
      await pause(100);
      await once(state, true);
    };
    // 別の画面に移ったあとは、前の画面の記録を渡せない。そのとき開いているものは、ひとりでに出たもの
    if (this.state && (await run(this.state).then(() => true, () => false))) return;
    void this.state?.dispose().catch(() => {});
    this.state = await answered(page.evaluateHandle(watchDialogs, undefined), this.ms).catch(() => undefined);
    if (this.state) await run(this.state).catch(() => {});
  }

  /** 前に出ている、手順で開いたダイアログ（知らせるだけのものは除く）。なければ undefined */
  async front(page: Page): Promise<Front | undefined> {
    await this.sort(page);
    const f = this.state && (await answered(page.evaluate(readFront, this.state), this.ms).catch(() => null));
    return f && f.own && !isNotice(f) ? f : undefined;
  }
}
