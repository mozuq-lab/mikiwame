// モデルを使わない確かめ: 画面の文字、URL、ブラウザのダイアログ

import type { Page } from 'playwright';
import { seconds } from './format.ts';
import { normalize, normalizeShown } from './prune.ts';
import { StepError, warn } from './record.ts';
import type { BrowserDialog, StepRecord } from './record.ts';
import { clipMarked, readable } from './redact.ts';
import type { Hide } from './redact.ts';
import type { Step } from './steps.ts';
import { pause } from './pause.ts';
import { refusedEnv } from './origins.ts';
import { PAGE_TIMEOUT_MS, PageStuckError, answered, inPage } from './in-page.ts';
import type { InPage } from './in-page.ts';
import { SHORT_TEXT, quoteHits, readText, scopePhrase } from './text.ts';
import type { TextRead } from './text.ts';

type TextStep = Extract<Step, { kind: 'expectText' }>;

const unseenFrames = (n: number) => `中を見ていない埋め込みの枠が${n}個ある（許可していないサイトか、答えない枠）。その中の文字は、確かめに入っていない`;

/** 値の確かめで、欄が描画されるのを待つ時間。過ぎても見つからなければ、モデルに判定させる */
const VALUE_SCOPE_WAIT_MS = 1500;


/** 文字が画面（区画・欄を指定したときは、その中）にあるか、ないかを確かめる。違えば StepError */
export async function checkText(
  on: { page: Page; expectTimeout: number; pageTimeout: number; hide: Hide; signal?: AbortSignal; allowOrigins?: string[]; /** 探す文字が環境変数の値のとき、渡してよいサイト */ envSites?: readonly string[]; /** 欄が見つからないとき、文をモデルに判定させる */ judge(assertion: string): Promise<void> },
  step: TextStep,
  rec: StepRecord,
): Promise<void> {
  const { page } = on;
  // 記号は消さずに比べる（「¥1,280」が「¥12,800」の画面で通らないように）。空白・全角半角・大文字小文字の違いだけ無視する。
  // 見えない所の文字と、数の一部にしか当たらないものは、あるとは数えない（readText の hits に入らない）
  // 「…まで待つ」は、書いた上限まで待つ（出たら・消えたら、すぐ進む）。いつもの確かめは expectTimeout
  const deadline = performance.now() + (step.timeoutMs ?? on.expectTimeout);
  const waited = step.timeoutMs === undefined ? undefined : `${seconds(step.timeoutMs)}秒`;
  const where = step.scope ? `${scopePhrase(step.scope, step.text)}に` : '';
  const place = where.endsWith('区画に') ? '区画' : '欄';
  // 値の確かめ（「「数量」が「2」になっている」）で、その名前の欄が描画を待っても見つからなければ、これまでどおりモデルに判定させる
  const scopeDeadline = performance.now() + Math.min(VALUE_SCOPE_WAIT_MS, step.timeoutMs ?? on.expectTimeout);
  for (;;) {
    if (page.isClosed()) throw new StepError(`画面が閉じているので、「${step.value}」を確かめられない`, 'other');
    // 画面が切り替わる途中は、読めない瞬間がある（本文がまだない、読んでいる最中に切り替わった）。
    // 読めなかったのを「文字がない」と数えると、自分を読み込み直す画面で「消えるまで待つ」が通ってしまうので、あるともないとも決めずに次へ回す。
    // 区画・欄を指定したときは、それがまだ画面にないのも、読めない瞬間と同じに扱う（描画を待つ）
    // 環境変数の値を渡してはいけないサイトに移っている間も、読まずに待つ（別のサイトのログインを通って、戻ってくることがある）
    const refused = refusedEnv(page.url(), on.envSites);
    const read = refused ? null : await readText(page, step.scope, { ms: on.pageTimeout, value: step.value, whole: step.whole, allowOrigins: on.allowOrigins, envSites: on.envSites });
    const seen = read?.found ? read : null;
    const late = performance.now() > deadline;
    if (step.whole && read && !read.found && performance.now() > scopeDeadline) {
      return on.judge(step.text);
    }
    if (seen) {
      // 値の確かめは、値がほかの語・数の一部（「12」の「2」）でしかないなら、まだ通さない
      const has = (seen.hits ?? []).some((h) => h.bounded || !step.whole);
      // 「ない」と決めるのは、読み込みが済んだ画面でだけ（本文が届く途中の画面を、消えたと数えない）。時間切れのときは、読めたぶんで決める
      // 値の一部や、すぐ近くにあるものは、「ある」とも「ない」とも決められない
      if (has !== step.negate && (has || ((!seen.loading || late) && !seen.unsure))) {
        if (has) notePartial(seen, step, rec, on.hide);
        else if (seen.unread) warn(rec, unseenFrames(seen.unread));
        return;
      }
    }
    if (late) {
      if (refused) throw new StepError(refused);
      if (read && !read.found) throw new StepError(`「${step.scope}」という区画・欄が画面にない${waited ? `（${waited}待った）` : ''}。区画は画面の説明の［…］の名前、欄は項目名（「状態」など）で書く`, 'text-missing');
      if (!seen) throw new StepError(`画面の切り替わりが終わらず、読めないので、「${step.value}」を確かめられない${waited ? `（${waited}待った）` : ''}`, step.negate ? 'other' : 'text-missing');
      if (seen.unsure && (step.negate || seen.unsure.why === 'part') && !(seen.hits ?? []).some((h) => h.bounded)) {
        const found = clipMarked(on.hide(seen.unsure.text.replace(/\s+/g, ' ').trim()), 40);
        // 「ない」の確かめに、「ある」ことを確かめる書き方を勧めない（そのまま書くと、逆のことを確かめて通る）
        // 消した前の値や操作のリンクも並ぶ行では、行の全体を書いても通らない。勧める前に、その値で通るかを見る
        const shown = seen.unsure.text.replace(/\s+/g, ' ').trim();
        const holds = step.negate && seen.unsure.why === 'part' && (await readText(page, step.scope, { ms: on.pageTimeout, value: shown, whole: true, allowOrigins: on.allowOrigins, envSites: on.envSites }).catch(() => null))?.hits?.some((h) => h.bounded);
        const instead = step.negate ? (holds ? `いまの値を確かめるなら、「「${step.scope}」が「${found}」になっている」と書く` : `いまの値を確かめるなら、「「${step.scope}」が「…」になっている」と、画面に出ている、いまの値を書く`) : `値を確かめるなら、画面に出ている全体を書く（一部が入っていればよいなら、「「${step.scope}」の欄に「${step.value}」と表示されている」と書く）`;
        if (found.startsWith('（打ち消し線')) throw new StepError(`「${step.scope}」の欄の「${step.value}」は、打ち消し線で消してあるので、いまの値とは言えない。消した値が出ていることを確かめるなら、「「${step.scope}」の欄に「${step.value}」と表示されている」と書く`, step.negate ? 'text-present' : 'text-missing');
        if (seen.unsure.why === 'part') throw new StepError(`「${step.scope}」の欄の値は「${found}」で、「${step.value}」は、その一部。${instead}`, step.negate ? 'text-present' : 'text-missing');
        if (seen.unsure.why === 'silent') throw new StepError(`「${step.scope}」の欄の値は、名前が画面に文字で出ていないもの（絵や色だけ）なので、「${step.value}」ではないとは言い切れない。選んでいるものを確かめるなら、「「${step.scope}」で「…」が選ばれている」と、画面の説明に出る名前で書く`, 'text-present');
        if (seen.unsure.why === 'faint') throw new StepError(`${where}「${step.value}」がないとは言い切れない。画面の中に「${found}」があり、透明か、枠で切れているか、読み上げのためのもので、人に見えているか分からない`, 'text-present');
        throw new StepError(`${where}「${step.value}」がないとは言い切れない。読み取れた所にはないが、すぐ近くに「${found}」があり、その${place}のものかもしれない。その所に出ているはずの文字を「「${step.scope}」の${place}に「…」と表示されている」と書いて確かめる`, 'text-present');
      }
      if (step.whole && seen.unsure?.why === 'faint') throw new StepError(`「${step.scope}」の欄に「${clipMarked(on.hide(seen.unsure.text.replace(/\s+/g, ' ').trim()), 40)}」という文字はあるが、透明か、枠で切れているか、読み上げのためのもので、人に見えているか分からない`, 'text-missing');
      if (step.whole) {
        if (step.negate) throw new StepError(`「${step.scope}」の欄が「${step.value}」になっている${waited ? `（${waited}待っても変わらない）` : ''}`, 'text-present');
        const shown = clipMarked(on.hide(seen.text.replace(step.scope ?? '', ' ').replace(/\s+/g, ' ').trim()), 40);
        if (seen.unsure?.why === 'silent' && !/[\p{L}\p{N}]/u.test(shown)) throw new StepError(`「${step.scope}」の欄は、名前が画面に文字で出ていないもの（絵や色だけ）で、どれを選んであるのかを決められないので、「${step.value}」だとは言い切れない`, 'text-missing');
        throw new StepError(`「${step.scope}」の欄は「${shown}」で、「${step.value}」ではない${waited ? `（${waited}待った）` : ''}`, 'text-missing');
      }
      if (step.negate) throw new StepError(`${where}「${step.value}」が表示されている${waited ? `（${waited}待っても消えない）` : ''}${partialHint(seen, step, on.hide)}`, 'text-present');
      // 文字はあるが数えなかったときは、その理由を書く（画面を見て書いた手順が、なぜ通らないのかが分かるように）
      const [hidden, cut] = (['hidden', 'cut'] as const).map((why) => (seen.missed ?? []).filter((h) => h.why === why));
      const missed = seen.unsure?.why === 'near' ? `（すぐ近くに「${clipMarked(on.hide(seen.unsure.text.replace(/\s+/g, ' ').trim()), 40)}」があるが、その${place}のものか、決められない）` : seen.unsure?.why === 'faint' ? `（「${clipMarked(on.hide(seen.unsure.text.replace(/\s+/g, ' ').trim()), 40)}」という文字はあるが、透明か、枠で切れているか、読み上げのためのもので、人に見えているか分からない）` : hidden.length ? '（文字はあるが、透明・閉じた欄の中・画面の外で、見えていない）' : cut.length ? `（${quoteHits(cut, on.hide)}の、数の一部にだけある）` : '';
      const loose = !missed && normalize(seen.text).includes(normalize(step.value));
      const inside = step.scope ? `（中身: 「${clipMarked(on.hide(seen.text.replace(/\s+/g, ' ').trim()), 60)}」）` : '';
      throw new StepError(`${where}「${step.value}」が${step.scope ? '' : '画面に'}見つからない${waited ? `（${waited}待った）` : ''}${inside}${missed}${loose ? '（記号を無視すれば一致する箇所がある。画面の表記どおりに書いてください）' : ''}${seen.unread ? `（${unseenFrames(seen.unread)}）` : ''}`, 'text-missing');
    }
    await pause(150, on.signal);
  }
}

type UrlStep = Extract<Step, { kind: 'expectUrl' }>;

/**
 * URL の確かめの、正規表現としての中身（/…/ と書いたもの）。前後が / でも、正規表現の記号がなければ、パス（「/cart/」）なので undefined
 */
export function urlRegExp(pattern: string): string | undefined {
  return /^\/.*[\\^$*+()[\]{}|].*\/$/.test(pattern) ? pattern.slice(1, -1) : undefined;
}

export const trimSlash = (s: string) => s.replace(/\/+$/, '');

/**
 * URL が、書いたものと同じか。書いた分だけを比べる（? や # を書かなければ、その違いは見ない。サイトの部分（https://…）は、書いたときだけ比べる）。
 * 「/#/items」のように # で画面を分けるサイトでは、# の後ろも画面の違いとして見る（入口の「/#/」は、「/」と同じ）
 */
export function sameUrl(url: string, pattern: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url === pattern;
  }
  const want = trimSlash(readable(pattern));
  const [path, search, hash] = [u.pathname, u.search, u.hash].map(readable);
  const route = /^#!?\/./.test(hash);
  const tails = [...(route ? [] : ['', search]), hash, search + hash];
  const places = [path, path.slice(1), u.host + path, u.origin + path];
  // / だけの path は、後ろに ? や # が続くときは残し、終わりなら落とす（「https://example.com」と「https://example.com/」は同じ）
  return places.some((p) => tails.some((t) => trimSlash(p + t) === want || trimSlash(p) + t === want)) || [search, hash].some((t) => t && t === want);
}

/** URL が、書いた文字を含むか（exact なら同じか、/…/ の正規表現なら合うか）を確かめる。違えば StepError */
export async function checkUrl(page: Page, step: UrlStep, timeout: number, hide: Hide = (s) => s, signal?: AbortSignal): Promise<void> {
  const deadline = performance.now() + timeout;
  const source = urlRegExp(step.pattern);
  const re = source === undefined ? undefined : new RegExp(source);
  for (;;) {
    const url = readable(page.url());
    const hit = re ? re.test(url) : step.exact ? sameUrl(page.url(), step.pattern) : url.includes(readable(step.pattern));
    if (hit !== Boolean(step.negate)) return;
    if (performance.now() > deadline) {
      const how = step.exact ? (step.negate ? 'になっている' : 'になっていない') : re ? (step.negate ? 'に合っている' : 'に合わない') : step.negate ? 'を含んでいる' : 'を含んでいない';
      // 読める形に戻すと、伏せる値の書き方が変わるので、戻す前に伏せる
      throw new StepError(`URLが「${step.pattern}」${how}（今は ${readable(hide(page.url()))}）`, 'url-mismatch');
    }
    await pause(100, signal);
  }
}

// ブラウザ内で実行する関数。外部の変数を参照しないこと。
/** 画面の中のダイアログのうち、見えているもの。front は、裏の操作をさえぎるか、画面の中央に出ているもの（端に出る Cookie の帯や引き出しではない） */
function shownDialogs(lib: InPage): { text: string; front: boolean }[] {
  const onScreen = (e: Element) => {
    const r = e.getBoundingClientRect();
    return lib.visible(e) && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  };
  const centered = (e: Element) => {
    const r = e.getBoundingClientRect();
    return r.left <= innerWidth / 2 && r.right >= innerWidth / 2 && r.top <= innerHeight / 2 && r.bottom >= innerHeight / 2;
  };
  return lib.deepAll('dialog[open],[role=dialog],[role=alertdialog]').flatMap((d) => {
    if (lib.closest(d, '[aria-hidden=true]')) return [];
    // 自分は大きさを持たず、中身だけを画面に固定して置く作りもある
    const r = d.getBoundingClientRect();
    const parts = (r.width && r.height ? [d] : lib.deepAll('*', d)).filter(onScreen);
    if (!parts.length) return [];
    return [{ text: lib.norm(`${d.getAttribute('aria-label') ?? ''} ${lib.textOf(d)}`), front: d.matches('dialog:modal,[aria-modal=true],[role=alertdialog]') || parts.some(centered) }];
  });
}
const readDialogs = inPage(shownDialogs);
/**
 * いちばん手前に開いているダイアログ（最後のもの）の、役割・題・中の文。題は、画面の読み取り（snapshot.ts の modal）と同じもの。
 * mark なら、中のボタンを探せるように印（data-mikiwame-front）を付ける。marked は、前に印を付けたものか。choices は、中のボタンの名前の全部（文の中のリンクは除く）
 */
function frontModal(lib: InPage, mark: boolean): { role: string; title: string; text: string; marked: boolean; choices: string[] } | null {
  const d = lib.openModals().at(-1);
  if (!d) return null;
  const marked = d.hasAttribute('data-mikiwame-front');
  if (mark) {
    for (const old of lib.deepAll('[data-mikiwame-front]')) old.removeAttribute('data-mikiwame-front');
    d.setAttribute('data-mikiwame-front', '');
  }
  const choices = lib.deepAll('button,[role=button],input[type=submit],input[type=button],a[href]', d).filter((b) => lib.visible(b) && !(b.matches('a') && b.closest('p,li')));
  return { role: d.getAttribute('role') ?? 'dialog', title: lib.modalTitle(d), text: lib.norm(lib.textOf(d)), marked, choices: choices.map((b) => lib.norm(b.getAttribute('aria-label') ?? (b instanceof HTMLInputElement ? b.value : lib.textOf(b)))) };
}
/** 書き出したテストに添える、同じ読み方の関数 */
export const SHOWN_DIALOGS_SOURCE = readDialogs.toString();
export const readFrontModal = inPage(frontModal);
export const FRONT_MODAL_SOURCE = readFrontModal.toString();

/** ダイアログが出ないことを確かめるとき、遅れて出るのを待つ長さ（ミリ秒） */
const NO_DIALOG_MS = 500;

/**
 * 直前の操作で、その文のダイアログが出たか（negate なら、出ていないか）を確かめる。違えば StepError。
 * 出ていないことの確かめは、画面の中のダイアログも見る（どちらも、人には同じダイアログに見える）。文を書かなければ、前に出ているものだけを見る
 */
export async function checkDialog(page: Page, dialogs: () => BrowserDialog[], step: Extract<Step, { kind: 'expectDialog' }>, timeout: number, hide: Hide, signal?: AbortSignal): Promise<void> {
  // 操作のすぐあとに遅れて出るダイアログもあるので、いつもの確かめの時間までは待つ
  const want = normalizeShown(step.value);
  const has = (text: string) => normalizeShown(text).includes(want);
  const quote = (texts: string[]) => texts.map((t) => `「${clipMarked(hide(t), 40)}」`).join('、');
  const deadline = performance.now() + (step.negate ? Math.min(NO_DIALOG_MS, timeout) : timeout);
  for (;;) {
    const seen = dialogs().map((d) => d.message);
    if (step.negate) {
      // 読めない瞬間（画面の切り替わりの途中）は、次の回で見る
      const drawn = await answered(page.evaluate(readDialogs, undefined), PAGE_TIMEOUT_MS).catch((e) => {
        if (e instanceof PageStuckError || page.isClosed()) throw e;
        return [];
      });
      const shown = [...seen, ...drawn.filter((d) => want || d.front).map((d) => d.text)].filter(has);
      if (shown.length) throw new StepError(want ? `「${step.value}」というダイアログが出た（${quote(shown)}）` : `ダイアログが出た（${quote(shown)}）`, 'text-present');
      if (performance.now() > deadline) return;
    } else {
      if (seen.some(has)) return;
      if (performance.now() > deadline) throw new StepError(`「${step.value}」というダイアログは出ていない（直前の操作で出たダイアログ: ${seen.length ? quote(seen) : 'なし'}）`, 'text-missing');
    }
    await pause(100, signal);
  }
}

/**
 * 短い文字（「完了」）が、ほかの語（「完了条件」「完了は…という状態です」）の一部にしか当たらずに通ったら、注意を付ける。
 * 状態が変わる前に確かめが通ってしまうことがあるため（実際のアプリの動作確認で起きた）
 */
function notePartial(read: TextRead, step: TextStep, rec: StepRecord, hide: Hide) {
  if (normalizeShown(step.value).length > SHORT_TEXT) return;
  const hits = read.hits ?? [];
  if (!hits.length || hits.some((h) => h.bounded)) return;
  warn(rec, `「${step.value}」は、ほかの語の一部にしか当たっていない（${quoteHits(hits, hide)}）。状態の表示を確かめるなら、表示の文字全体か、欄を指定して書く（「状態」の欄に「${step.value}」と表示されている）`);
}

/** ないはずの短い文字が、ほかの語の一部にだけあって失敗したときに、エラーの文に添える */
function partialHint(read: TextRead, step: TextStep, hide: Hide): string {
  if (normalizeShown(step.value).length > SHORT_TEXT) return '';
  const hits = read.hits ?? [];
  if (!hits.length || hits.some((h) => h.bounded)) return '';
  return `（ほかの語の一部にだけある（${quoteHits(hits, hide)}）。表示そのものを確かめるなら、欄を指定して書く）`;
}
