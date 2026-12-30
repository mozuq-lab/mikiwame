// 書き出したテストに添える関数。使っているものだけを、ファイルの頭に入れる。
// 画面の文字と URL の比べ方は、mikiwame が使っている関数を、そのまま文字にして添える（読み方が食い違わないように）

import { oneLine } from './format.ts';
import { EFFECT_PENDING_MAX_MS, EFFECT_WAIT_MS, LATE_DIALOG_MS } from './agent.ts';
import { HAS_WORDS_SOURCE, sameLabel, steady, steadyWords } from './cache.ts';
import { FRONT_MODAL_SOURCE, SHOWN_DIALOGS_SOURCE, sameUrl, trimSlash } from './checks.ts';
import { carry } from './drag.ts';
import { slide } from './slider.ts';
import { frameFacts } from './frames.ts';
import { ASKS, CONFIRM_PARTS, GOES_ON, JUST_CLOSES, confirmsDelete } from './guard.ts';
import { normalizeShown } from './prune.ts';
import { readable } from './redact.ts';
import { NAMELESS_ROLES, UNREAD, namePattern, readParts } from './role-check.ts';
import { readEntry } from './empty-check.ts';
import { nameOf } from './snapshot.ts';
import { SCOPED_TEXT_SOURCE } from './text.ts';

/** 型を取り除いたあとに残る空白を詰めた、関数のコード */
const sourceOf = (fn: (...args: never[]) => unknown) => fn.toString().replace(/ +(?=[,)])/g, '').replace(/\) +(?=\{|=>)/g, ') ');

/** 関数のコードに、引数と戻り値の型を付け直す。元の関数の書き方が変わって当たらなくなったら、気づけるように止める */
function typed(code: string, types: Record<string, string>): string {
  for (const [bare, full] of Object.entries(types)) {
    if (!code.includes(bare)) throw new Error(`書き出す関数に、型を付ける所がない: ${bare}`);
    code = code.replace(bare, () => full);
  }
  return code;
}

/** 文字を、コードの中の '…' にする */
export const q = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}'`;

const ENV = `
// 環境変数を読む。ないときに空の文字で進めると、文字の確かめがどの画面でも通ってしまうので、止める
function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(\`環境変数 \${name} が設定されていない\`);
  return value;
}
`;

const SETTLED = `
// 始まった通信が終わり、画面の変化が止まるまで待つ。mikiwame と同じく、画面を開いたあとと、操作のたびに待つ
// （待たずに進むと、変わる前の画面で確かめが通ったり、次の画面にもある同じ名前のボタンを、前の画面で2回押したりする）
const loading = new Map<Request, number>();
/** 前に待ち終わったときの、画面の中身と時刻 */
let [screen, waited] = ['', 0];
test.beforeEach(({ context }) => {
  loading.clear();
  [screen, waited] = ['', 0];
  context.on('request', (r) => {
    if (['document', 'script', 'xhr', 'fetch'].includes(r.resourceType())) loading.set(r, Date.now());
  });
  context.on('requestfinished', (r) => void loading.delete(r));
  context.on('requestfailed', (r) => void loading.delete(r));
  // 自分で閉じた窓（ログインの窓など）の通信は、終わりの知らせが来ないことがある
  context.on('page', (p) => p.on('close', () => {
    for (const r of loading.keys()) if (pageOf(r) === p) loading.delete(r);
  }));
});
function pageOf(r: Request): Page | undefined {
  try {
    return r.frame().page();
  } catch {
    return undefined;
  }
}
/** 待ったぶん（start から）は、テストの時間の上限に数えない */
const extend = (start: number) => void (test.info().timeout && test.setTimeout(test.info().timeout + Date.now() - start));
/** いまの画面の中身 */
const contentOf = (page: Page): Promise<string> => page.evaluate(() => \`\${document.readyState} \${location.href} \${document.body?.innerHTML}\`).catch(() => '');
/** 画面の中の枠（iframe）の通信か。新しいタブの最初の通信では、枠がまだないので、読めない */
function inFrame(r: Request): boolean {
  try {
    return Boolean(r.frame().parentFrame());
  } catch {
    return false;
  }
}
/** pressed: クリックかドラッグのあと。画面がまだ何も変わっていなければ、変わり始めるのを${EFFECT_WAIT_MS / 1000}秒まで待つ（サーバーに聞いてから変わる画面など） */
async function settled(page: Page, pressed = false): Promise<void> {
  const start = Date.now();
  const [was, from] = [screen, waited];
  // 動き続ける画面（時計など）は、2.5秒で待つのをやめる。前に待ち終わったときに、もう始まっていた通信は、待たない。画面の移動と通信があれば、終わって1秒たつまで待つ（15秒まで）。
  // 決まった間隔で聞き続ける画面を待ち続けないように、待ち始めてからの通信は、2.5秒までに始まった、同じ所への2つ目まで
  const met = new Map<string, Request[]>();
  const early = (r: Request, at: number): boolean => {
    if (at <= start) return true;
    const to = r.url().split(/[?#]/)[0];
    const same = met.get(to) ?? [];
    met.set(to, same);
    if (!same.includes(r)) same.push(r);
    return at < start + 2500 && same.indexOf(r) < 2;
  };
  let end = start + 2500;
  let last = '';
  for (let since = start; Date.now() < end; await page.waitForTimeout(50)) {
    // 画面の移動のほかは、5秒たっても終わらない通信（知らせが届くのを待ち続けるものなど）を、待たない
    const moving = (r: Request) => r.isNavigationRequest() && r.resourceType() === 'document' && !inFrame(r);
    const waits = [...loading].filter(([r, at]) => moving(r) || (at >= from && Date.now() - at < 5000));
    const busy = waits.length > 0;
    if (waits.filter(([r, at]) => early(r, at) || moving(r)).length) end = Math.min(start + 15_000, Math.max(end, Date.now() + 1000));
    const now = await contentOf(page);
    if (busy || !now || now !== last) since = Date.now();
    else if (Date.now() - since >= 300 && !(pressed && now === was && Date.now() - start < ${EFFECT_WAIT_MS})) break;
    last = now;
  }
  [screen, waited] = [last, Date.now()];
  extend(start);
}
`;

const TEXT = `
// 画面の文字の確かめ（mikiwame と同じ読み方。空白・全角半角・大文字小文字の違いは無視する。
// 透明・閉じた欄の中・画面の外にある文字と、「11,280円」の中の「1,280円」のような数の一部は、あるとは数えない）
const readPage = ${SCOPED_TEXT_SOURCE};
// in: 見る区画・欄の名前 ／ whole: 値が、ほかの語や数の一部（「12」の「2」）ではなく、それだけで書かれている
type Where = { in?: string; whole?: boolean; /** ほかの語の一部は、あるとは数えない */ word?: boolean; timeout?: number };
// 見えている埋め込みの枠（iframe）と、その題。枠の中の枠も見る
const frameFacts = ${sourceOf(frameFacts)};
// いつまでも読み込みが終わらない枠は、0.5秒で見るのをやめる
const soon = <T>(what: Promise<T>) => Promise.race([what.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 500))]);
// outer: いちばん外の画面の枠のうち、何番目の中か
async function framesIn(parent: Frame, outer?: number): Promise<{ frame: Frame; name: string; outer: number }[]> {
  const found: { frame: Frame; name: string; outer: number }[] = [];
  for (const frame of parent.childFrames()) {
    const facts = await frame.frameElement().then((el) => el.evaluate(frameFacts)).catch(() => null);
    if (!facts?.shown) continue;
    found.push({ frame, name: facts.label || (await soon(frame.title())) || facts.name, outer: outer ?? facts.index }, ...(await framesIn(frame, outer ?? facts.index)));
  }
  return found;
}
async function look(page: Page, value: string, { in: scope, whole, word }: Where): Promise<string> {
  const read = (at: Page | Frame, scope?: string) => at.evaluate(readPage, { scope, value, whole, clip: 24 }).catch(() => null);
  const has = (r: { hits: { bounded: boolean }[] }) => r.hits.some((h) => h.bounded || !(whole || word));
  const top = await read(page, scope);
  if (!top) return '画面の切り替わりの途中で、読めない';
  if (top.found && has(top)) return 'ある';
  const reads = [top];
  for (const { frame, name, outer } of await framesIn(page.mainFrame())) {
    const got = await soon(read(frame, scope));
    const all = scope && !got?.found && (name === scope || top.embeds?.includes(outer)) ? await soon(read(frame)) : undefined;
    // 読んだ区画の中に枠があって、枠のどこかにその文字があれば、その区画にないとは言わない
    reads.push(all === undefined ? got : name === scope ? all : all?.hits.length ? { ...top, unsure: true } : got);
  }
  const found = reads.filter((r) => r?.found);
  if (!found.length) return \`「\${scope}」という区画・欄が、画面にない\`;
  if (found.some(has)) return 'ある';
  // 値の一部としてだけあるか、読んだ所のすぐ近くにあって、その欄のものか分からない
  if (found.some((r) => r.unsure)) return '決められない';
  return found.some((r) => r.loading) ? '読み込みの途中' : 'ない';
}
async function seeText(page: Page, value: string, where: Where = {}): Promise<void> {
  await expect.poll(() => look(page, value, where), { message: \`「\${value}」と表示されている\`, ...(where.timeout ? { timeout: where.timeout } : {}) }).toBe('ある');
}
async function noText(page: Page, value: string, where: Where = {}): Promise<void> {
  await expect.poll(() => look(page, value, where), { message: \`「\${value}」が表示されていない\`, ...(where.timeout ? { timeout: where.timeout } : {}) }).toBe('ない');
}
`;

const ROLE = `
// 役割と名前の合う部品が、見えているか（mikiwame と同じ見方。中が空のお知らせの欄は、出ているとは数えない）
const readParts = ${readParts.toString()} as (els: Element[], role: string) => { yes: number; unsure: number };
${typed(sourceOf(namePattern), { '(name, part)': '(name: string, part: boolean): RegExp', '(c)': '(c: string)' })}
// yes: 見えている ／ unsure: 見えているか決められない（透明な文字、枠で切れた文字）
async function countRole(page: Page, role: string, name?: RegExp): Promise<{ yes: number; unsure: number }> {
  const count = (at: Page | Frame) => {
    const by = role as Parameters<Page['getByRole']>[0];
    // 読み上げから外した所（ダイアログの裏など）にも、見えている部品がある
    return at.getByRole(by, { name }).or(at.getByRole(by, { name, includeHidden: true }).and(at.locator('${UNREAD}'))).evaluateAll(readParts, role);
  };
  // 画面の切り替わりの途中で読めなければ、あるともないとも決めない
  const top = await count(page).catch(() => ({ yes: 0, unsure: 1 }));
  const inner = await Promise.all((await framesIn(page.mainFrame())).map(({ frame }) => soon(count(frame))));
  return inner.reduce<{ yes: number; unsure: number }>((a, b) => ({ yes: a.yes + (b?.yes ?? 0), unsure: a.unsure + (b?.unsure ?? 0) }), top);
}
async function seeRole(page: Page, role: string, name: string): Promise<void> {
  await expect.poll(async () => (await countRole(page, role, namePattern(name, false))).yes, { message: \`「\${name}」（\${role}）が表示されている\` }).toBeGreaterThan(0);
}
async function noRole(page: Page, role: string, name: string): Promise<void> {
  await expect.poll(() => countRole(page, role, namePattern(name, true)), { message: \`「\${name}」（\${role}）が表示されていない\` }).toEqual({ yes: 0, unsure: 0 });
  // 名前の付いていないお知らせやダイアログは、頼んだものかもしれない
  const all = async (name?: RegExp) => countRole(page, role, name).then((n) => n.yes + n.unsure);
  if (${JSON.stringify(NAMELESS_ROLES)}.includes(role)) await expect.poll(async () => (await all()) - (await all(/\\S/)), { message: \`名前の付いていない \${role} が出ていない\` }).toBe(0);
  await noText(page, name, { word: true });
}
`;

const ENTRY = `
// 欄の値（mikiwame と同じ読み方）。欄のまわりに、選んだ値かもしれない文字（札など）があれば undefined
const readEntry = ${readEntry.toString()} as (el: Element, label: string) => { value: string; unread: boolean } | undefined;
async function noEntry(box: Locator, label: string): Promise<void> {
  await expect.poll(() => box.evaluate(readEntry, label).then((e) => (e ? (e.unread ? '読めない文字が入っている' : e.value) : '欄の外に文字があり、空欄か決められない')), { message: \`「\${label}」が空欄である\` }).toBe('');
}
`;

const URLS = `
// URL を、読める文字に戻して比べる（mikiwame と同じ比べ方）
${typed(sourceOf(readable), { '(url)': '(url: string): string' })}
const trimSlash = ${sourceOf(trimSlash).replace(/^\(?s\)?/, '(s: string)')};
// 書いた分だけを比べて、同じ URL か（? や # を書かなければ、その違いは見ない）
${typed(sourceOf(sameUrl), { '(url, pattern)': '(url: string, pattern: string): boolean' })}
`;

const DESTINATION = `
// 開く画面の URL。/ で始まれば最初の画面（start）のサイトの中、それ以外は、いまの画面から見た場所（mikiwame と同じ）
const destination = (page: Page, url: string, start: URL): string => new URL(url, url.startsWith('/') ? start : page.url()).href;
`;

const ROW = `
// 行やカード（rows）のうち、text を語として含むもの（mikiwame と同じ見分け方。「商品1」で「商品10」の行を選ばない）
const hasWords = ${HAS_WORDS_SOURCE};
async function rowOf(rows: Locator, text: string): Promise<Locator> {
  const near = rows.filter({ hasText: text });
  const found: number[] = [];
  await expect.poll(async () => {
    found.length = 0;
    for (const [i, row] of (await near.all()).entries()) if (await row.evaluate(hasWords, text).catch(() => false)) found.push(i);
    return found.length;
  }, { message: \`「\${text}」の行が1つある\` }).toBe(1);
  return near.nth(found[0]);
}
`;

const DIALOGS = `
// 消す操作の確かめの文か（mikiwame と同じ見分け方）
const LOOKALIKE: Record<string, string> = ${JSON.stringify(CONFIRM_PARTS.LOOKALIKE)};
const PASSWORD = ${CONFIRM_PARTS.PASSWORD};
const RENEW = ${CONFIRM_PARTS.RENEW};
const JA_DESTRUCTIVE = ${JSON.stringify(CONFIRM_PARTS.JA_DESTRUCTIVE)};
const EN_DESTRUCTIVE = ${CONFIRM_PARTS.EN_DESTRUCTIVE};
const WILL_DELETE = ${CONFIRM_PARTS.WILL_DELETE};
const plain = ${typed(sourceOf(CONFIRM_PARTS.plain), { '(text) =>': '(text: string): string =>' })};
const hasDestructiveWord = ${typed(sourceOf(CONFIRM_PARTS.hasDestructiveWord), { '(text) =>': '(text: string): boolean =>' })};
${typed(sourceOf(confirmsDelete), { '(message) {': '(message: string): boolean {' })}
// ブラウザのダイアログ（confirm・prompt・alert）に、mikiwame と同じ決まりで答える。決めた答え（plan）がなければ OK を押す。
// ただし、消す操作の確かめは、手順が消すことを頼んでいなければ（begin の deletes）、キャンセルする
function answerDialogs(page: Page) {
  type Plan = { accept: boolean; value?: string };
  let deletes = false;
  /** 決めた答え（出た順に使う）と、それを使うはずの操作で確認が出なかったか */
  let [plans, unused] = [[] as Plan[], false];
  const dropUnused = () => {
    if (unused) plans = [];
    unused = false;
  };
  const state = {
    /** 次に出る確認への答えを決める */
    plan(plan: Plan) {
      dropUnused();
      plans.push(plan);
    },
    /** 直前の操作で出たダイアログの文 */
    seen: [] as string[],
    /** 操作を始めた時刻 */
    from: 0,
    /** 操作の始め */
    begin(opts: { deletes?: boolean } = {}) {
      state.from = Date.now();
      state.seen.length = 0;
      dropUnused();
      deletes = opts.deletes === true;
    },
    /**
     * 答えを決めた操作のあと。確認は、少し遅れて出ることもあるので、操作で始まった通信が終わるのを${EFFECT_PENDING_MAX_MS / 1000}秒まで待ち、そのあと${LATE_DIALOG_MS / 1000}秒まで待つ。
     * 出なければ、決めた答えは、次の操作の前までに出たものに使う（次の操作で出たものには使わない）
     */
    async used(): Promise<void> {
      const start = Date.now();
      for (let end = start + ${LATE_DIALOG_MS}; plans.length && Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
        if (Date.now() < state.from + ${EFFECT_PENDING_MAX_MS} && [...loading.values()].some((at) => at >= state.from)) end = Date.now() + ${LATE_DIALOG_MS};
      }
      unused = plans.length > 0;
      extend(start);
    },
  };
  page.context().on('dialog', async (d) => {
    // お知らせ（alert）は OK しか押せないので、決めた答えは次の confirm・prompt に取っておく
    const plan = d.type() === 'alert' ? undefined : plans.shift();
    state.seen.push(d.message());
    const refused = !plan && d.type() !== 'beforeunload' && !deletes && confirmsDelete(d.message());
    if (plan ? !plan.accept : refused) await d.dismiss();
    else await d.accept(d.type() === 'prompt' ? (plan?.value ?? d.defaultValue()) : undefined);
  });
  return state;
}
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\\s+/g, '');
`;

const NO_DIALOG = `
// 画面の中のダイアログのうち、見えているもの（front は、裏の操作をさえぎるか、画面の中央に出ているもの）
const readDialogs = ${SHOWN_DIALOGS_SOURCE};
// ブラウザのダイアログ（seen）も、画面の中のダイアログも出ていない（text があれば、その文を含むものだけを見る）
async function noDialog(page: Page, seen: string[], text = ''): Promise<void> {
  const shown = async () => {
    const drawn: { text: string; front: boolean }[] = await page.evaluate(readDialogs, undefined);
    return [...seen, ...drawn.filter((d) => text || d.front).map((d) => d.text)].filter((s) => norm(s).includes(norm(text)));
  };
  // 閉じる動きの途中のダイアログは、消えるのを待つ（出てから自分で消えるお知らせを見落とさないように、1秒だけ）
  await expect.poll(shown, { timeout: 1000 }).toEqual([]);
  // 少し遅れて出るものもあるので、mikiwame と同じく、しばらく見続ける
  for (const end = Date.now() + 500; Date.now() < end; await page.waitForTimeout(100)) expect(await shown()).toEqual([]);
}
`;

const POPUP = `
// いちばん手前に開いているダイアログの、役割・題・中の文（題は、mikiwame と同じ読み方）。mark なら、中のボタンを探せるように印を付ける
const frontModal = ${FRONT_MODAL_SOURCE};
/** 出たら閉じるダイアログ。own は、このシナリオで閉じたもの。buttons は、記録したときに押した順の、閉じるボタンとその名前（box は、そのダイアログ） */
type Popup = { role: 'dialog' | 'alertdialog'; title: string; text?: string; own?: boolean; /** 記録したときの、中のボタンの名前の全部 */ choices?: string[]; buttons: (box: Locator) => [button: Locator, name?: string][] };
/** 押しても閉じるだけのボタンの名前 */
const JUST_CLOSES = ${JUST_CLOSES};
/** 先に進める答えのボタンの名前 */
const GOES_ON = ${GOES_ON};
/** 答えを聞いている文か（「注文を確定しますか？」） */
const ASKS = ${ASKS};
/** 中の文を比べる形（長い文は、記録では1,000字まで）。日付や件数は、出るたびに変わる */
const wordsOf = (s: string) => steadyWords(s.slice(0, 1000)).slice(0, 500);
/** ボタンの顔ぶれを比べる形 */
const lineUp = (names: string[]) => JSON.stringify(names.map((n) => steadyWords(n)).sort());
// popups にあるダイアログが、いちばん手前に出たら、中のボタンを押して閉じる。題が違うもの（題を途中に含むだけ、中の見出しが同じだけ）は、
// 手順で答える確認（「OK」で消すもの）のことがあるので、閉じない。題が同じで、中の文が違うものは、「閉じる」など閉じるだけのボタンか、
// 記録したときと同じ顔ぶれのボタンのうち、先に進める答えでないものだけを押す（ボタンが「OK」1つで、何も聞いていなければ、押してよい）
async function closePopups(page: Page, popups: Popup[]): Promise<void> {
  const look = (mark: boolean): Promise<{ role: string; title: string; text: string; marked: boolean; choices: string[] } | null> => page.evaluate(frontModal, mark);
  // 箱が大きさを持たず、中身だけを画面に固定して置く作りもあるので、中の見えているものでも気づく
  const boxes = ':is(dialog[open], [role=dialog][aria-modal=true], [role=alertdialog][aria-modal=true])';
  await page.addLocatorHandler(page.locator(\`\${boxes}:visible, \${boxes} :visible\`).first(), async () => {
    // 閉じると次のお知らせが出るものや、「次へ」で進むものも、なくなるまで続ける
    for (let i = 0; i < 10; i++) {
      const front = await look(true).catch(() => null);
      // 長い題は、記録では1,000字まで
      if (!front) return;
      const known = popups.filter((p) => (p.role === 'alertdialog') === (front.role === 'alertdialog') && p.title.slice(0, 1000) === front.title.slice(0, 1000));
      const alike = (p: Popup) => p.choices !== undefined && lineUp(p.choices) === lineUp(front.choices);
      const same = known.filter((p) => (p.text === undefined ? p.choices === undefined || alike(p) : wordsOf(p.text) === wordsOf(front.text)));
      let button: Locator | undefined;
      for (const p of same.length ? same : known.filter((x) => x.own)) for (const [b, name] of p.buttons(page.locator('[data-mikiwame-front]'))) {
        const safe = same.length > 0 || (name !== undefined && (JUST_CLOSES.test(name) || (alike(p) && (!GOES_ON.test(name) || (front.choices.length === 1 && !ASKS.test(front.text))))));
        if (button || !safe || !(await b.first().isVisible())) continue;
        // testid などが同じまま、別のボタンに変わっていることがある
        if (name === undefined || sameLabel(await nameOf(b.first()), name, '')) button = b.first();
      }
      if (!button) return;
      await button.click();
      // 消える動きの途中でもう一度押さないように、なくなるか、中の文が変わるまで待つ
      await expect.poll(async () => {
        const now = await look(false).catch(() => undefined);
        return now === null || (now !== undefined && (!now.marked || now.text !== front.text));
      }, { message: \`ダイアログ「\${front.title}」が閉じる\`, timeout: 10_000 }).toBe(true);
      // 閉じたぶんの違いを、このあとのクリックで変わったものとみなさない
      screen = await contentOf(page);
    }
  }, { noWaitAfter: true });
}
`;

const LABEL = `
// 要素の、読み上げに使われる名前と、その比べ方（mikiwame と同じ）
${typed(sourceOf(nameOf), { '(locator)': '(locator: Locator): Promise<string>' })}
${typed(sourceOf(normalizeShown), { '(s)': '(s: string): string' })}
${typed(sourceOf(steady), { "steady(s, step = '')": "steady(s: string, step = ''): string" })}
const steadyWords = ${typed(sourceOf(steadyWords), { "(s, step = '') =>": "(s: string, step = ''): string =>" })};
${typed(sourceOf(sameLabel), { 'sameLabel(now, was, step)': 'sameLabel(now: string, was: string, step: string): boolean', 'timed = (s) =>': 'timed = (s: string): boolean =>', 'numbers = (s) =>': 'numbers = (s: string): string[] =>' })}
`;

const NAMED = `
// 操作する前に、記録したときと同じ要素かを、名前（names のどれか）で確かめる。testid や id が同じまま、別のボタンに変わっていることがある
async function named(target: Locator, names: string[], step: string): Promise<void> {
  // まだ画面にない要素は、名前のない要素と見分けられないので、出るのを待つ
  await expect(target).toBeAttached();
  await expect.poll(async () => {
    const now = await nameOf(target);
    return names.some((n) => sameLabel(now, n, step)) ? names[0] : now;
  }, { message: '要素の名前が、記録したときと同じ' }).toBe(names[0]);
}
`;

/** 切り替えた要素が、画面から消えたか、まだ変わらないときに待つ長さ（ミリ秒。mikiwame の、操作の時間の上限と同じ） */
const TOGGLE_WAIT_MS = 3000;
const SWITCH = `
// 切り替えたあと、画面が落ち着いてから、want の状態かを見る（先に入れて見せ、通信が失敗すると元に戻す画面がある）。
// 画面から消えて、${TOGGLE_WAIT_MS / 1000}秒たっても戻らなければ、見ない（mikiwame と同じ）
async function stays(page: Page, read: () => Promise<boolean | null>, want: boolean): Promise<void> {
  await settled(page);
  const look = () => read().catch(() => null);
  const start = Date.now();
  let now = await look();
  while (now !== want && Date.now() < start + ${TOGGLE_WAIT_MS}) {
    await new Promise((r) => setTimeout(r, 100));
    now = await look();
  }
  extend(start);
  if (now !== null) expect(now, \`切り替えが\${want ? '入る' : '外れる'}\`).toBe(want);
}
/** チェックボックスとラジオを want の状態にする。press は、押し方（本体が見えないものは、ラベルなどを押す） */
async function setCheck(target: Locator, want: boolean, press: (box: Locator) => Promise<void> = (box) => box.click()): Promise<void> {
  // 裏を隠しているお知らせがあれば、先に閉じる
  await expect(target).toBeAttached();
  // 入れると出る窓の裏になって、名前では探せなくなることがあるので、押した要素そのものを見る
  const el = await target.elementHandle();
  // 一部だけ選ばれている（indeterminate）ものは、どちらでもない。1回押して反対になったら、もう1回押す
  const mixed = () => target.evaluate((e) => (e as HTMLInputElement).indeterminate);
  const part = await mixed();
  if (!part && (await target.isChecked()) === want) return;
  await press(target);
  if (part) {
    await expect.poll(mixed).toBe(false);
    if ((await target.isChecked()) !== want) await press(target);
  }
  await stays(target.page(), async () => {
    const own = await el?.evaluate((e) => e.isConnected).catch(() => false);
    return own ? el!.isChecked() : (await target.count()) === 1 ? target.isChecked({ timeout: 1000 }) : null;
  }, want);
}
/** 切り替え（role=switch、aria-pressed のボタンなど）を want の状態にする。押すと名前が変わるものもあるので、押した要素そのものを見る */
async function setSwitch(target: Locator, attr: string, want: boolean): Promise<void> {
  await expect(target).toBeAttached();
  const el = await target.elementHandle();
  const was = await el?.getAttribute(attr);
  if (was !== 'mixed' && (was === 'true') === want) return;
  await target.click();
  if (was === 'mixed') {
    await expect(target).not.toHaveAttribute(attr, 'mixed');
    if (((await target.getAttribute(attr)) === 'true') !== want) await target.click();
  }
  await stays(target.page(), async () => {
    const own = await el?.evaluate((e, a) => (e.isConnected ? (e.getAttribute(a) ?? '') : null), attr).catch(() => null);
    const now = own ?? ((await target.count()) === 1 ? await target.getAttribute(attr, { timeout: 1000 }) : null);
    return now === null ? null : now === 'true';
  }, want);
}
`;

/** 書き出したテストの判定で使えないモデル（/v1/systemone に答えないもの） */
const NO_JUDGE = /^(?:gen:|lexical$)/;
/** 記録したときのモデルに、判定で使えない段があるときの注釈。model は、実行したときの名前（段の間は →） */
const droppedNote = (model: string): string => {
  const dropped = model.split('→').filter((m) => NO_JUDGE.test(m));
  return dropped.length ? `\n// 記録したときのモデルは ${oneLine(model.replaceAll('→', '>'))}。${oneLine(dropped.join('、'))} は、書き出したテストの判定では使えないので、抜いて聞く` : '';
};

const JUDGE = (model: string) => `
// 自然文の検証を意思決定モデル（Ollama /v1/systemone）に判定させる。
// "a>b" と書くと、a の答えが 0.2〜0.8 で迷っているときだけ b に聞き直す（mikiwame と同じ。3段以上も書ける）${droppedNote(model)}
const DECIDER_URL = process.env.MIKIWAME_OLLAMA_URL ?? 'http://127.0.0.1:11434';
const DECIDER_MODEL = process.env.MIKIWAME_MODEL?.trim() || ${q(model.replaceAll('→', '>'))};
const DECIDER_MODELS = DECIDER_MODEL.split('>').map((m) => m.trim()).filter((m) => m && !${NO_JUDGE}.test(m));
// mikiwame の実行時に近い形で画面を要約する（見出し、入力欄の値、本文）
async function pageState(page: Page): Promise<string> {
  return page.evaluate(() => {
    const norm = (s: string | null | undefined) => (s ?? '').replace(/\\s+/g, ' ').trim();
    const main = document.querySelector('main') ?? document.body;
    const headings = Array.from(document.querySelectorAll('h1,h2')).map((h) => norm((h as HTMLElement).innerText)).filter(Boolean).slice(0, 4);
    const alerts = Array.from(document.querySelectorAll('[role=alert],[role=status]')).map((h) => norm((h as HTMLElement).innerText)).filter(Boolean).slice(0, 5);
    // 本文の外（ヘッダーやナビゲーション）にある項目の名前。ログインしているかどうかなどの手がかりになる
    const menu: string[] = [];
    document.querySelectorAll('header a, header button, nav a, nav button').forEach((n) => {
      const t = norm((n as HTMLElement).innerText || n.getAttribute('aria-label'));
      if (t && t.length <= 24 && !menu.includes(t) && menu.length < 15 && !main.contains(n)) menu.push(t);
    });
    const values: string[] = [];
    main.querySelectorAll('input,select,textarea').forEach((n) => {
      const el = n as HTMLInputElement;
      const label = norm(el.labels?.[0]?.innerText ?? el.getAttribute('aria-label') ?? el.name);
      if (el.type === 'password' || el.type === 'hidden') return;
      if (el.type === 'checkbox' || el.type === 'radio') {
        if (el.checked) values.push(\`\${label}: \${el.type === 'radio' ? '選択' : 'オン'}\`);
      } else if (n.tagName === 'SELECT') {
        const s = n as HTMLSelectElement;
        if (s.selectedIndex > 0) values.push(\`\${label}=\${norm(s.selectedOptions[0]?.text)}\`);
      } else if (el.value) values.push(\`\${label}=\${el.value.slice(0, 30)}\`);
    });
    return [
      \`画面: \${document.title}（\${location.pathname}）\`,
      headings.length ? \`見出し: \${headings.join(' / ')}\` : '',
      alerts.length ? \`通知: \${alerts.join(' / ')}\` : '',
      menu.length ? \`メニュー: \${menu.join(' / ')}\` : '',
      \`本文: \${values.length ? \`［入力値］\${values.join(' ／ ').slice(0, 400)}\\n\` : ''}\${norm(main.innerText).slice(0, 2000)}\`,
    ].filter(Boolean).join('\\n');
  });
}

async function ask(model: string, state: string, claim: string): Promise<number> {
  const res = await fetch(\`\${DECIDER_URL}/v1/systemone\`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, state, questions: { q: { type: 'noul', instructions: \`この画面について次の記述は正しいか: 「\${claim}」\` } } }),
  });
  if (!res.ok) throw new Error(\`モデル \${model} が答えない（\${DECIDER_URL}、\${res.status}）\`);
  return ((await res.json()) as { answers: { q: { noul: number } } }).answers.q.noul;
}

async function judge(page: Page, claim: string, threshold = 0.5) {
  if (!DECIDER_MODELS.length) throw new Error(\`モデル（\${DECIDER_MODEL}）は、書き出したテストの判定では使えない。環境変数 MIKIWAME_MODEL に、意思決定モデルを指定する\`);
  // 初めの1回は、モデルの読み込みで長くかかることがある
  await expect.poll(async () => {
    const state = await pageState(page);
    let p = 0.5;
    for (const model of DECIDER_MODELS) if (p > 0.2 && p < 0.8) p = await ask(model, state, claim);
    return p;
  }, { message: claim, timeout: 20_000, intervals: [500, 1000] }).toBeGreaterThanOrEqual(threshold);
}
`;

// 要素をつかんで、別の要素の上に落とす関数。型は実行時に消えているので、引数の型だけを付け直す
const DRAG = `
/** 要素をつかんで、drop に落とす。from と at は、つかむ所と落とす所（それぞれの要素の左上からの位置。なければ真ん中） */
${carry.toString().replace(/^async function carry\([^]*?= \{\}\)\s*(?=\{)/, 'async function dragTo(page: Page, source: Locator, drop: Locator, spots: { from?: { x: number; y: number }; at?: { x: number; y: number } } = {}, opts = {}): Promise<void> ')}
`;

// 自前で描かれたスライダーを、値に合わせる関数
const SLIDE = `
/** スライダー（handle は、つまみ）を want に合わせる。矢印キーで近づけ、遠ければマウスで運ぶ */
${slide.toString().replace(/^async function slide\([^]*?= \{\}\)\s*(?=\{)/, 'async function slideTo(page: Page, handle: Locator, want: number, opts = {}): Promise<void> ')}
`;

/** 添える関数の一覧（この順に書く）。use は、テストのコードで使っている印。types は、@playwright/test から読む型 */
const HELPERS: { use: RegExp; source: string | ((model: string) => string); types: string[] }[] = [
  { use: /await judge\(/, source: JUDGE, types: ['Page'] },
  { use: /\benv\('/, source: ENV, types: [] },
  { use: /await (?:settled|setCheck|setSwitch|closePopups)\(|dialogs\.used\(/, source: SETTLED, types: ['Page', 'Request'] },
  { use: /await (?:seeText|noText|seeRole|noRole)\(/, source: TEXT, types: ['Page', 'Frame'] },
  { use: /await (?:seeRole|noRole)\(/, source: ROLE, types: ['Page', 'Frame'] },
  { use: /await (?:noEntry)\(/, source: ENTRY, types: ['Locator'] },
  { use: /\b(?:sameUrl|readable)\(page/, source: URLS, types: [] },
  { use: /\(destination\(page/, source: DESTINATION, types: ['Page'] },
  { use: /await rowOf\(/, source: ROW, types: ['Locator'] },
  { use: /await (?:named|closePopups)\(/, source: LABEL, types: ['Locator'] },
  { use: /await named\(/, source: NAMED, types: ['Locator'] },
  { use: /await set(?:Check|Switch)\(/, source: SWITCH, types: ['Page', 'Locator'] },
  { use: /await closePopups\(/, source: POPUP, types: ['Page', 'Locator'] },
  { use: / = answerDialogs\(/, source: DIALOGS, types: ['Page'] },
  { use: /await noDialog\(/, source: NO_DIALOG, types: ['Page'] },
  { use: /await dragTo\(/, source: DRAG, types: ['Page', 'Locator'] },
  { use: /await slideTo\(/, source: SLIDE, types: ['Page', 'Locator'] },
];

/** テストのコード（code）が使っている関数と、@playwright/test から読む型。model は、実行したときのモデルの名前 */
export function helpersFor(code: string, model: string): { source: string; types: string[] } {
  const used = HELPERS.filter((h) => h.use.test(code));
  return {
    source: used.map((h) => (typeof h.source === 'string' ? h.source : h.source(model))).join(''),
    types: [...new Set(used.flatMap((h) => h.types))],
  };
}
