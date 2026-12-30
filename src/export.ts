// 実行結果（results.json）から、Playwright Test のコードを書き出す
//
// モデルが選んだ要素は、そのとき作ったロケータに置き換える。
// 途中で閉じたポップアップは「出たら閉じる」処理（closePopups）にする（出るタイミングが毎回違っても動くように）。
// 自然文の検証（確認: 〜）だけは決まったコードにできないので、意思決定モデルに問い合わせる小さな関数を残す。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_VIEWPORT, LOCALE, LOCAL_HOST, needsSecure } from './browser.ts';
import { skinPath } from './record.ts';
import type { StepRecord } from './record.ts';
import { looseName } from './cache.ts';
import type { Strategy } from './cache.ts';
import { oneLine } from './format.ts';
import { quotedLabel } from './ground.ts';
import { asksToDelete } from './guard.ts';
import type { RunResult, ScenarioResult } from './runner.ts';
import { MODIFIER } from './operate.ts';
import { MASKED, readable } from './redact.ts';
import { ACTIONS, LONG_PRESS_MS } from './steps.ts';
import { helpersFor, q } from './export-helpers.ts';
import { urlRegExp } from './checks.ts';

// 注釈（// …）に入れる文は oneLine に通す。画面や手順の文に JavaScript の行の終わり（\r・\n・\u2028・\u2029）があると、
// 注釈がそこで切れて、残りがコードとして動いてしまう

/** 要素を探す元のコード。埋め込みの枠の中なら、その枠 */
const rootCode = (s: Strategy | undefined): string => ['page', ...(s?.frame ?? []).map((f) => `frameLocator(${q(f)})`)].join('.');

/**
 * ロケータのコード。結果では環境変数の値が {{env.NAME}} に戻してあるので、その部分は実行時に読む式にする。
 * within は、探す範囲の変数（閉じるダイアログの中のボタンなど。行や、何番目かは見ずに、その中だけで探す）
 */
export function locatorCode(s: Strategy, within?: string): string {
  if (within && s.by === 'roleIn') return locatorCode({ by: 'role', role: s.role, name: s.name }, within);
  if (within && (s.by === 'text' || s.by === 'css') && s.nth !== undefined) return locatorCode({ ...s, nth: undefined }, within);
  const at = within ?? rootCode(s);
  switch (s.by) {
    case 'testid': return `${at}.getByTestId(${valueCode(s.value)})`;
    case 'role': return s.loose && !PLACEHOLDER.test(s.name) ? `${at}.getByRole(${q(s.role)}, { name: ${looseName(s.name)} })` : `${at}.getByRole(${q(s.role)}, { name: ${valueCode(s.name)}${s.loose ? '' : ', exact: true'} })`;
    case 'label': return `${at}.getByLabel(${valueCode(s.text)}, { exact: true })`;
    case 'text': return `${at}.getByText(${valueCode(s.text)}, { exact: true })${s.nth === undefined ? '' : `.nth(${s.nth})`}`;
    case 'css': return `${at}.locator(${valueCode(s.selector)})${s.nth === undefined ? '' : `.nth(${s.nth})`}`;
    // 行の1つの欄の文字の全体なら、全体が同じ欄のある行を探す。欄の途中の語なら、語の区切りまで見る関数で探す（「商品1」で「商品10」の行に当てない）
    case 'roleIn': {
      const row = s.cell ? `${at}.locator(${q(s.container)}).filter({ has: page.getByText(${valueCode(s.hasText)}, { exact: true }) })` : `(await rowOf(${at}.locator(${q(s.container)}), ${valueCode(s.hasText)}))`;
      return `${row}.getByRole(${q(s.role)}${s.name ? `, { name: ${valueCode(s.name)}, exact: true }` : ''})`;
    }
  }
}

const PLACEHOLDER = /\{\{(env|random)\.(\w+)\}\}/;
const ANY_PLACEHOLDER = new RegExp(PLACEHOLDER.source, 'g');

/** 画面を開く・戻る・読み直すときに待つ所。mikiwame と同じく、画像などの読み込みは待たない */
const OPENED = "{ waitUntil: 'domcontentloaded' }";
const gotoCode = (url: string) => `await page.goto(${url}, ${OPENED});`;

/**
 * 値のコード。環境変数と乱数（{{env.NAME}}・{{random.*}}）は、値を埋め込まずに実行時に読む・作る式にする。
 * パスワードがコードに平文で残らないように、会員登録のテストが2回目も通るように
 */
function valueCode(s: string): string {
  const parts = s.split(/(\{\{(?:env|random)\.\w+\}\})/);
  const expr = (p: string) => {
    const m = p.match(new RegExp(`^${PLACEHOLDER.source}$`));
    if (!m) return undefined;
    if (m[1] === 'random') return `random.${m[2]}`;
    return `env(${q(m[2])})`;
  };
  if (parts.length === 1) return q(s);
  if (parts.length === 3 && !parts[0] && !parts[2]) return expr(parts[1])!;
  return '`' + parts.map((p) => (expr(p) ? `\${${expr(p)}}` : p.replace(/[\\`$]/g, '\\$&'))).join('') + '`';
}

/** 書き出せなかった手順の理由 */
class Unwritten {
  readonly why: string;
  constructor(why: string) {
    this.why = why;
  }
}

/** 手順のコード。書き出せなければ、その理由。start は、シナリオの最初の画面の URL */
function stepCode(r: StepRecord, start: string): string[] | Unwritten {
  const st = r.step;
  const src = (r.source ?? r.step) as Record<string, unknown>;
  /** 手順の文字の値のコード。書き出し用の手順に {{…}} が残っていればそれを式にする */
  const val = (field: string, shown: string) => {
    const raw = src[field];
    return typeof raw === 'string' && PLACEHOLDER.test(raw) ? valueCode(raw) : q(shown);
  };
  const loc = r.strategy ? locatorCode(r.strategy) : undefined;
  const need = (...code: string[]) => (loc ? code : new Unwritten('要素を1つに決めるロケータが、記録されていない'));
  // 実際にした操作（ない記録は、手順の種類のとおり）
  const op = r.operation;
  if (loc && op) {
    const box = `${loc}${op.by === 'toggle' && op.inner ? ".locator('input[type=checkbox],input[type=radio]')" : ''}`;
    // 本体が見えないチェックボックスは、check() では押せないので、ラベルを押す
    if (op.by === 'slide') return op.native ? [`await ${loc}.fill(${q(String(op.to))});`, `await expect(${loc}).toHaveValue(${q(String(op.to))});`] : [`await slideTo(page, ${loc}, ${op.to});`];
    if (op.by === 'toggle' && op.label) return [`await setCheck(${box}, ${op.on}, (box) => box.evaluate((el) => (el as HTMLInputElement).labels?.[0]?.click()));`];
    // 本体が透明なチェックボックスも、手前に別の要素が重なっていると check() では押せないので、見えている箱を押す
    if (op.by === 'toggle' && op.skin) return [`await setCheck(${box}, ${op.on}, (box) => box.locator(${q(skinPath(op.skin))}).click());`];
    if (op.by === 'toggle') return [`await setCheck(${box}, ${op.on});`];
    if (op.by === 'switch') return [`await setSwitch(${loc}, ${q(op.attr)}, ${op.on});`];
    // toBeChecked が見るのは、チェックボックスと aria-checked だけ（aria-pressed・aria-selected は、属性そのものを見る）
    if (op.by === 'state' && st.kind === 'expectState') {
      if (st.state === 'empty') return [`await noEntry(${loc}, ${q(quotedLabel(st) ?? '')});`];
      // 一部だけ選ばれたもの（mixed）は、外れているとはいえない
      const is = st.state === 'unchecked' ? `toHaveAttribute(${q(op.attr)}, /^(?:false)?$/)` : op.attr === 'checked' ? 'toBeChecked()' : `toHaveAttribute(${q(op.attr)}, 'true')`;
      return [`await expect(${loc}).${is};`, ...(st.state === 'enabled' ? [`await expect(${loc}).toBeEnabled();`] : [])];
    }
    if (op.by === 'select') return [`await ${loc}.selectOption(${op.also ? `[${[...op.also, op.option].map((o) => `{ label: ${valueCode(o)} }`).join(', ')}]` : `{ label: ${valueCode(op.option)} }`});`];
    if (op.by === 'pick') {
      // 作り込んだ選択欄は、押して開き、出た一覧の選択肢を押す
      const option = op.strategy ? locatorCode(op.strategy) : `${rootCode(r.strategy)}.getByText(${valueCode(op.option)}, { exact: true })`;
      return [...(op.opened ? [`await ${loc}.click();`] : []), ...(op.typed && 'value' in st ? [`await ${loc}.fill(${val('value', st.value ?? '')});`] : []),
        // いくつも選べる一覧で、もう選んであるものを押すと、外れる
        `${op.keeps ? `if (await ${option}.evaluate((el) => ![el.getAttribute('aria-checked'), el.getAttribute('aria-selected')].includes('true') && !((el.closest('label') ?? el).querySelector<HTMLInputElement>('input[type=checkbox]') ?? (el as HTMLInputElement)).checked)) ` : ''}await ${option}.click();`];
    }
  }
  switch (st.kind) {
    case 'click':
      return need(`await ${loc}.${st.how === 'double' ? 'dblclick()' : st.how === 'right' ? "click({ button: 'right' })" : st.how === 'long' ? `click({ delay: ${st.holdMs ?? LONG_PRESS_MS} })` : st.how ? `click({ modifiers: ['${MODIFIER[st.how]}'] })` : 'click()'};`);
    case 'select':
      return need(`await ${loc}.click();`);
    case 'fill':
      return need(`await ${loc}.fill(${val('value', st.value)});`);
    case 'check':
      return need(op?.by === 'click' ? `await ${loc}.click();` : `await ${loc}.${st.checked ? 'check' : 'uncheck'}();`);
    case 'hover':
      return need(`await ${loc}.hover();`);
    case 'drag': {
      if (op?.by !== 'drag' || !op.to) return new Unwritten('落とす先を1つに決めるロケータが、記録されていない');
      const spots = (['from', 'at'] as const).flatMap((k) => (op[k] ? [`${k}: { x: ${op[k].x}, y: ${op[k].y} }`] : []));
      return need(`await dragTo(page, ${loc}, ${locatorCode(op.to)}${spots.length ? `, { ${spots.join(', ')} }` : ''});`);
    }
    case 'press':
      // 入力欄に送ったキーは、その入力欄に対して押す（ダイアログの自動処理も効く）
      return [loc ? `await ${loc}.press(${q(st.key)});` : `await page.keyboard.press(${q(st.key)});`];
    case 'goto': {
      const url = String(src.url ?? st.url);
      const [path, atBase, site] = [/^\/(?!\/)/.test(url), !/^(?:https?:|\/\/|\{\{)/i.test(start), start.match(/^https?:\/\/[^/?#]*/i)?.[0]];
      // パスだけの手順は、mikiwame と同じく、最初の画面のサイトで開く（baseURL と違うサイトのことがある）
      if (path && site && !site.includes('{{')) return [gotoCode(valueCode(site + url))];
      if (/^https?:/i.test(url) || (atBase && url.startsWith('/'))) return [gotoCode(val('url', st.url))];
      // サイトや道筋が環境変数の中にあるものと、いまの画面から見た場所（detail、?page=2）は、動かすときに決める
      return [gotoCode(`destination(page, ${val('url', st.url)}, new URL(${valueCode(start)}, baseURL))`)];
    }
    case 'wait':
      // 待つ間に自分で閉じる窓では、page を使って待つと、閉じたときに落ちる
      return [r.closedTab ? `await new Promise((r) => setTimeout(r, ${st.ms}));` : `await page.waitForTimeout(${st.ms});`];
    case 'expectText': {
      // その名前の欄がなくて、文をモデルに判定させた値の確かめ
      if (r.via === 'model') return [`await judge(page, ${val('text', st.text)});`];
      const where = [...(st.scope ? [`in: ${val('scope', st.scope)}`] : []), ...(st.whole ? ['whole: true'] : []), ...(st.timeoutMs === undefined ? [] : [`timeout: ${st.timeoutMs}`])];
      return [`await ${st.negate ? 'noText' : 'seeText'}(page, ${val('value', st.value)}${where.length ? `, { ${where.join(', ')} }` : ''});`];
    }
    case 'expectRole':
      return [`await ${st.negate ? 'noRole' : 'seeRole'}(page, ${q(st.role)}, ${val('name', st.name)});`];
    case 'expectUrl': {
      const pattern = typeof src.pattern === 'string' && PLACEHOLDER.test(src.pattern) ? src.pattern : st.pattern;
      const not = st.negate ? '.not' : '';
      // mikiwame と同じく、%E6… の形を読める文字に戻した URL と比べる。/…/ と書いた、記号のあるものは正規表現
      const url = 'await expect.poll(() => readable(page.url()))';
      // {{env.NAME}} の { } は、正規表現の記号ではない（「/{{env.SHOP}}/」は、パスの区切り）
      const source = urlRegExp(pattern.replace(ANY_PLACEHOLDER, 'x')) === undefined ? undefined : pattern.slice(1, -1);
      if (source !== undefined) return [`${url}${not}.toMatch(new RegExp(${valueCode(source)}));`];
      if (st.exact) return [`await expect.poll(() => (sameUrl(page.url(), ${valueCode(pattern)}) ? '同じ' : readable(page.url())), { message: ${valueCode(`URL が ${pattern}${st.negate ? ' ではない' : ''}`)} })${not}.toBe('同じ');`];
      // 環境変数の値も、% の形で書かれていることがあるので、読める文字に戻す
      return [`${url}${not}.toContain(${PLACEHOLDER.test(pattern) ? `readable(${valueCode(pattern)})` : q(readable(pattern))});`];
    }
    case 'expect':
      return [`await judge(page, ${val('assertion', st.assertion)});`];
    case 'upload': {
      // ファイルの欄でも、ファイルを選ぶボタンでも、押して開いたファイルの選択に入れる
      const n = r.index + 1;
      if (loc && op?.by === 'upload' && op.via === 'input') return [`await ${loc}.setInputFiles(${val('value', st.value)});`];
      return need(`const chooser${n} = page.waitForEvent('filechooser');`, `await ${loc}.click();`, `await (await chooser${n}).setFiles(${val('value', st.value)});`);
    }
    case 'back':
      // 戻る先がなければ、空の画面に移るか、同じ画面のまま（続く「ない」の確かめが、どれも通ってしまう）
      return [`const from${r.index + 1} = page.url();`, `await page.goBack(${OPENED});`, `expect(['about:blank', from${r.index + 1}], '前の画面がある').not.toContain(page.url());`];
    case 'reload':
      return [`await page.reload(${OPENED});`];
    case 'expectState':
      if (st.state === 'empty' && r.via === 'model') return [`await judge(page, ${val('text', st.text)});`];
      return need(`await expect(${loc})${{ disabled: '.toBeDisabled()', enabled: '.toBeEnabled()', checked: '.toBeChecked()', unchecked: '.not.toBeChecked()', empty: ".toHaveValue('')" }[st.state]};`,
        ...(st.state === 'unchecked' ? [`await expect(${loc}).not.toBeChecked({ indeterminate: true });`] : []),
        // toBeEnabled は、役割のない要素（div など）の aria-disabled を見ない
        ...(st.state === 'enabled' ? [`await expect(${loc}).not.toHaveAttribute('aria-disabled', 'true');`] : []));
    case 'dialog':
      return [`dialogs.plan({ accept: ${st.accept}${st.value !== undefined ? `, value: ${val('value', st.value)}` : ''} });`];
    case 'expectDialog':
      if (st.negate) {
        return [`await noDialog(page, dialogs.seen${st.value ? `, ${val('value', st.value)}` : ''});`];
      }
      return [`await expect.poll(() => norm(dialogs.seen.join('\\n'))).toContain(norm(${val('value', st.value)}));`];
  }
}

/** 名前を使わずに要素を指す手順で、操作する前に、記録したときと同じ要素かを確かめるコード */
function nameCheck(r: StepRecord): string[] {
  const s = r.strategy;
  if (r.name === undefined || r.name.includes(MASKED) || !s || !(s.by === 'testid' || s.by === 'css' || (s.by === 'roleIn' && !s.name))) return [];
  const label = quotedLabel(r.source ?? r.step);
  return [`await named(${locatorCode(s)}, [${[...new Set([r.name, ...(label === undefined ? [] : [label])])].map(valueCode).join(', ')}], ${q(r.text)});`];
}

/** ブラウザのダイアログに答える必要があるか（答えを決める手順・確かめる手順があるか、記録時にダイアログが出たか） */
function needsDialogs(r: ScenarioResult): boolean {
  return Boolean(r.loadDialogs) || r.steps.some((s) => s.step.kind === 'dialog' || s.step.kind === 'expectDialog' || s.browserDialogs?.length);
}

type Dismissal = NonNullable<StepRecord['dismissals']>[number];
/**
 * 自動で閉じたダイアログを、役割と題と中の文ごとにまとめる。ボタンは、押した順に全部（「次へ」のあとに「閉じる」など）。
 * own は、このシナリオで閉じたもの（文が変わっていても、閉じるだけのボタンか、記録したときと同じ顔ぶれのボタンなら、押してよいことがある。choices は、その顔ぶれ）
 */
function popupsOf(found: Dismissal[], own = true): { title: string; code: string; missing: boolean }[] {
  const byTitle = new Map<string, Dismissal[]>();
  const key = (d: Dismissal) => JSON.stringify([d.dialogRole, d.dialog, d.text]);
  for (const d of found) byTitle.set(key(d), [...(byTitle.get(key(d)) ?? []), d]);
  return [...byTitle.values()].map((all) => {
    const buttons = [...new Set(all.flatMap((d) => (d.strategy ? [`[${locatorCode(d.strategy, 'box')}${d.name !== undefined && !d.name.includes(MASKED) ? `, ${valueCode(d.name)}` : ''}]`] : [])))];
    const [{ dialog: title, dialogRole, text, choices }] = all;
    return { title, missing: !buttons.length, code: `{ role: ${dialogRole === 'alertdialog' ? "'alertdialog'" : "'dialog'"}, title: ${valueCode(title)}${text === undefined ? '' : `, text: ${valueCode(text)}`}${own ? ', own: true' : ''}${own && choices ? `, choices: [${choices.map(valueCode).join(', ')}]` : ''}, buttons: (box) => [${buttons.join(', ')}] }` };
  });
}
/**
 * 同じ回のほかのシナリオで閉じたダイアログのうち、このシナリオでも出たら閉じてよいもの。書き出したテストは、記録したときより速く進むことがあり、
 * 記録では出なかったもの（開いて少したってから出るお知らせなど）が出る。題だけが同じ別のもの（「確認」など）を閉じないように、中の文も同じものに限る。このシナリオの手順が使っているものと、題を確かめているものは除く
 */
function othersFor(r: ScenarioResult, all: Dismissal[], inUse: ReadonlySet<string>): Dismissal[] {
  const own = new Set(r.steps.flatMap((s) => (s.dismissals ?? []).map((d) => `${d.dialogRole} ${d.dialog}`)));
  return all.filter((d) => d.strategy && d.text !== undefined && d.dialog.trim() && !JSON.stringify(d).includes('{{') && !own.has(`${d.dialogRole} ${d.dialog}`) && !inUse.has(d.dialog) && !r.steps.some((s) => s.text.includes(d.dialog)));
}
const popupNote = (title: string) => `実行中に出た${title.trim() ? `ダイアログ「${oneLine(title)}」` : '、題も文もないダイアログ'}`;

/** 開く前の準備（出たら閉じるダイアログ・ブラウザのダイアログへの答え・Cookie）のコード。others は、同じ回に閉じたダイアログの全部、sometimes は、その手順の間だけ閉じるダイアログの題 */
function prepareCode(r: ScenarioResult, others: Dismissal[], sometimes: ReadonlySet<string>, notes: string[]): string[] {
  const body: string[] = [];
  const all = r.steps.flatMap((s) => s.dismissals ?? []);
  const rest = popupsOf(othersFor(r, others, sometimes), false);
  if (all.length || rest.length) {
    const popups = popupsOf(all.filter((d) => !sometimes.has(d.dialog)));
    notes.push(...new Set(popups.filter((p) => p.missing).map((p) => `${popupNote(p.title)}を閉じるボタンのロケータが、記録されていない（出ると、書き出したテストは先に進めない）`)));
    body.push(...new Set(popups.map((p) => `  // ${popupNote(p.title)}は、${p.missing ? '閉じるボタンのロケータが記録されていないので、閉じられない' : '出たら閉じる'}`)));
    body.push(...new Set(rest.map((p) => `  // 同じ回のほかのシナリオで閉じたダイアログ「${oneLine(p.title)}」も、出たら閉じる`)));
    const known = [...popups.filter((p) => !p.missing), ...rest].map((p) => `    ${p.code},`);
    body.push(known.length ? '  const popups: Popup[] = [' : '  const popups: Popup[] = [];', ...(known.length ? [...known, '  ];'] : []), '  await closePopups(page, popups);');
  }
  if (needsDialogs(r)) body.push(`  const dialogs = answerDialogs(page);`);
  const cookies = Object.entries(r.cookies ?? {});
  if (cookies.length) {
    body.push(`  // シナリオの cookies（開く前に付ける）`);
    body.push(`  const site = { domain: new URL(baseURL!).hostname, path: '/' };`);
    const secure = cookies.map(([name]) => name).filter(needsSecure);
    // mikiwame と同じく止める（付けても、ブラウザは黙って送らないので、ログインしていない画面で手順が進む）
    if (secure.length) body.push(`  if (new URL(baseURL!).protocol === 'http:' && !${LOCAL_HOST}.test(site.domain)) throw new Error(${q(`Cookie「${secure.join('」「')}」は、https でないサイト（`)} + new URL(baseURL!).origin + '）には付けられない');`);
    body.push(`  await page.context().addCookies([${cookies.map(([name, value]) => `{ name: ${q(name)}, value: ${valueCode(value)}, ...site${needsSecure(name) ? ', secure: true' : ''} }`).join(', ')}]);`);
  }
  return body;
}

/** 手順のコード。tabs は、開いた新しいタブの数 */
function stepsCode(r: ScenarioResult, sometimes: ReadonlySet<string>, notes: string[]): { body: string[]; tabs: number } {
  const body: string[] = [];
  const [popups, dialogs] = [r.steps.some((s) => s.dismissals?.length), needsDialogs(r)];
  // いま操作しているタブの変数。新しいタブが開いたら積み、閉じたら1つ前に戻る
  const open = ['firstPage'];
  let tabs = 0;
  /** タブが自分で閉じるのを待って、開いた元のタブに戻る */
  const back = () => {
    if (open.length > 1) open.pop();
    body.push(`  if (!page.isClosed()) await page.waitForEvent('close');`, `  page = ${open.at(-1)};`);
  };
  /** 前に画面が落ち着くのを待ってから、画面を動かしたか */
  let moved = true;
  /** 最後の操作が、クリックかドラッグか ／ ブラウザのダイアログへの答えを決めて、まだ操作していないか */
  let [pressed, armed] = [false, false];
  for (const s of r.steps) {
    const { kind } = s.step;
    if (s.closedTab === 'before') back();
    body.push(`  // ${s.index + 1}. ${oneLine(s.source?.text ?? s.text)}${s.status === 'failed' ? '（記録時に失敗）' : ''}${s.openedTab ? '（新しいタブが開く）' : ''}${s.closedTab === 'after' ? '（タブが閉じて、元のタブに戻る）' : ''}`);
    // 操作のあとは、次の手順の前にいつも、画面が落ち着くのを待つ（mikiwame と同じ）
    if (moved && kind !== 'wait' && kind !== 'dialog') {
      body.push(`  await settled(page${pressed ? ', true' : ''});`);
      moved = false;
    }
    if (ACTIONS.has(kind) || kind === 'wait') {
      moved = true;
      pressed = (kind === 'click' || kind === 'drag') && !s.openedTab && !s.closedTab;
    }
    if (kind === 'dialog') armed = true;
    if (dialogs && ACTIONS.has(kind)) body.push(`  dialogs.begin(${asksToDelete(s.text) ? '{ deletes: true }' : ''});`);
    // 手順でも開くダイアログは、mikiwame が閉じた手順の間だけ、出たら閉じる
    const now = popupsOf((s.dismissals ?? []).filter((d) => sometimes.has(d.dialog))).filter((p) => !p.missing);
    for (const p of now) body.push(`  popups.push(${p.code});`);
    if (s.openedTab) body.push(`  const opening${++tabs} = page.waitForEvent('popup');`);
    const code = stepCode(s, r.url);
    if (code instanceof Unwritten) {
      notes.push(`${s.index + 1}. ${oneLine(s.source?.text ?? s.text)}（${code.why}）`);
      body.push(`  // 書き出せなかった: ${code.why}`);
    } else body.push(...[...nameCheck(s), ...code].map((line) => `  ${line}`));
    if (now.length) body.push(`  popups.length -= ${now.length};`);
    if (armed && ACTIONS.has(kind)) {
      body.push(`  await dialogs.used();`);
      armed = false;
    }
    if (s.openedTab) {
      body.push(`  const tab${tabs} = await opening${tabs};`, `  page = tab${tabs};`);
      open.push(`tab${tabs}`);
      if (s.closedTab !== 'after') body.push(`  await page.waitForLoadState('domcontentloaded');`, ...(popups ? [`  await closePopups(page, popups);`] : []));
    }
    if (s.closedTab === 'after') back();
  }
  for (const t of r.skipped) body.push(`  // 未実行: ${oneLine(t)}`);
  return { body, tabs };
}

/** 待つ手順が長いとき、テストの時間の上限（既定30秒）を延ばすコード。画面が落ち着くのを待つぶんと、遅れて出る確認を待つぶんは、settled と dialogs.used が自分で延ばす */
function limitCode(steps: StepRecord[]): string[] {
  const waits = steps.reduce((ms, { step: st }) => ms + (st.kind === 'wait' ? st.ms : st.kind === 'expectText' ? (st.timeoutMs ?? 0) : 0), 0);
  return waits < 10_000 ? [] : ['  // 待つ手順のぶん、テストの時間の上限を延ばす', `  if (test.info().timeout) test.setTimeout(test.info().timeout + ${waits});`];
}

/** シナリオのテストのコードと、書き出せなかったもの。title は、テストの題。others は、同じ回に閉じたダイアログ */
function testOf(r: ScenarioResult, title: string, others: Dismissal[] = []): { code: string; notes: string[] } {
  const [unwritten, popups]: [string[], string[]] = [[], []];
  /** 手順が中を操作したダイアログの題（自動で閉じたものと同じ題なら、開いてすぐには閉じない） */
  const sometimes = new Set(r.steps.flatMap((s) => (s.inDialog === undefined ? [] : [s.inDialog])));
  const prepared = prepareCode(r, others, sometimes, popups);
  const steps = stepsCode(r, sometimes, unwritten);
  const body = [...limitCode(r.steps), ...prepared, `  ${gotoCode(valueCode(r.url))}`, ...steps.body];
  const uses = (re: RegExp) => body.some((l) => !l.trimStart().startsWith('//') && re.test(l));
  // 新しいタブに移る手順があるときは page を差し替えられるようにする
  const base = uses(/\bbaseURL\b/) ? ', baseURL' : '';
  const head = steps.tabs || r.steps.some((s) => s.closedTab) ? `async ({ page: firstPage${base} }) => {\n  let page = firstPage;` : `async ({ page${base} }) => {`;
  // 乱数は、Cookie・URL・ロケータにも出てくるので、できたコードを見て決める
  if (uses(/\brandom\.(?:id|email)\b/)) {
    body.unshift(`  // {{random.*}} の値は実行のたびに作る（mikiwame と同じく、1つのテストの中では同じ値）`,
      "  const random = (() => { const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`; return { id, email: `user-${id}@example.com` }; })();");
  }
  const code = `(${q(title)}, ${head}\n${body.join('\n')}\n});\n`;
  const notes = [...unwritten, ...popups];
  // 途中で失敗したシナリオは、残りの手順が抜けていて、そのまま動かすと通ってしまう。書き出せなかった手順があるものも同じ
  const fixme = r.status !== 'passed' ? `記録時に失敗したので、動かさない（直して流し直してから、書き出し直す）: ${oneLine(r.error ?? '流していない')}`
    : unwritten.length ? `書き出せなかった手順があるので、動かさない（ロケータを書き足して、test に直す）: ${unwritten.join('、')}` : undefined;
  return { code: fixme ? `// ${fixme}\ntest.fixme${code}` : `test${code}`, notes };
}

/** シナリオのテストのコード。title は、テストの題（省略すると、シナリオの名前） */
export const scenarioCode = (r: ScenarioResult, title = r.name): string => testOf(r, title).code;

/** 同じになる名前に、2つ目から印を付ける（大文字と小文字だけの違いも、同じとみなす） */
function distinct(names: string[], mark: (name: string, n: number) => string): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    let unique = name;
    for (let n = 2; used.has(unique.toLowerCase()); n++) unique = mark(name, n);
    used.add(unique.toLowerCase());
    return unique;
  });
}

/** 書き出すファイルの名前。違うフォルダに同じ名前のシナリオがあれば、フォルダの名前も付けて見分ける */
function specNames(files: string[]): string[] {
  const stem = (f: string) => f.replace(/^.*[\\/]/, '').replace(/\.ya?ml$/, '');
  const count = (name: string) => files.filter((f) => stem(f).toLowerCase() === name.toLowerCase()).length;
  const names = files.map((f) => (count(stem(f)) === 1 ? stem(f) : f.replace(/\.ya?ml$/, '').split(/[\\/]/).filter((x) => x && x !== '.' && x !== '..').join('-')));
  return distinct(names, (name, n) => `${name}-${n}`).map((n) => `${n}.spec.ts`);
}

/** 書き出したファイルの1行目に入れる印 */
const WRITTEN = 'から mikiwame が書き出したテスト';

/** 書き出したファイルにある、テストの題 */
const titlesIn = (code: string): string[] => [...code.matchAll(/^test(?:\.fixme)?\('((?:[^'\\]|\\.)*)'/gm)].map((m) => m[1].replace(/\\(.)/g, '$1'));

/**
 * シナリオファイルごとに1つの spec ファイルを書き出す。自分が書き出していないファイルと、別のシナリオファイルから書き出したファイルがあれば、
 * 上書きせずにエラーを投げる。say には、書き出せなかった手順と、なくなるテストを知らせる
 */
export function exportRun(run: RunResult, outDir: string, say: (line: string) => void = () => {}): string[] {
  const size = run.viewport ?? DEFAULT_VIEWPORT;
  const byFile = new Map<string, ScenarioResult[]>();
  for (const r of run.scenarios) byFile.set(r.file, [...(byFile.get(r.file) ?? []), r]);
  const files: { out: string; code: string }[] = [];
  const names = specNames([...byFile.keys()]);
  const notes: string[] = [];
  const closed = run.scenarios.flatMap((r) => r.steps.flatMap((s) => s.dismissals ?? []));
  for (const [i, [file, results]] of [...byFile].entries()) {
    // 1つのファイルに同じ題のテストがあると、Playwright Test はファイルの全部を動かさない
    const titles = distinct(results.map((r) => r.name), (name, n) => `${name}（${n}）`);
    const made = results.map((r, k) => testOf(r, titles[k], closed));
    const tests = made.map((m) => m.code).join('\n');
    for (const [k, m] of made.entries()) for (const n of m.notes) notes.push(`${names[i]} の「${oneLine(titles[k])}」に、書き出せなかったものがある: ${n}`);
    const helpers = helpersFor(tests, run.model);
    const header = [
      `// ${oneLine(file)} ${WRITTEN}（モデル ${oneLine(run.model)}、${oneLine(run.startedAt)}）`,
      `// 要素は記録時のロケータで指定しているので、実行にモデルは不要${/await judge\(/.test(tests) ? '（自然文の検証だけモデルに問い合わせる）' : ''}。`,
      `// 対象のURLは playwright.config の use.baseURL で指定する（記録時: ${oneLine(run.baseUrl)}）。`,
      `// 言語と画面の大きさも、use.locale と use.viewport で記録時に合わせる（違うと、画面の文字や並びが変わって落ちることがある。記録時: ${LOCALE}、${size.width}x${size.height}）。`,
      `import { test, expect${helpers.types.map((t) => `, type ${t}`).join('')} } from '@playwright/test';`,
      helpers.source,
    ].join('\n');
    files.push({ out: join(outDir, names[i]), code: `${header}\n${tests}` });
  }
  // 1つでも上書きできないものがあれば、どれも書かない
  for (const { out, code } of files) {
    if (!existsSync(out)) continue;
    const old = readFileSync(out, 'utf8');
    const [first] = old.split('\n', 1);
    if (!first.includes(WRITTEN)) throw new Error(`${out} は、mikiwame が書き出したファイルではないので、上書きしない（--out で別のフォルダを指定するか、そのファイルを移す）`);
    // a/login.yaml と b/login.yaml を別々に流して書き出すと、同じ名前になる
    const from = first.slice(3, first.indexOf(` ${WRITTEN}`));
    if (from !== code.slice(3, code.indexOf(` ${WRITTEN}`))) throw new Error(`${out} は、別のシナリオ（${from}）から書き出したファイルなので、上書きしない（--out で別のフォルダを指定するか、そのファイルを移す）`);
    const lost = titlesIn(old).filter((t) => !titlesIn(code).includes(t));
    if (lost.length) notes.push(`${out} に前に書き出した${lost.length}本（${lost.slice(0, 5).join('、')}${lost.length > 5 ? ' ほか' : ''}）は、今回の結果にないので、なくなった（--grep で一部だけ流したときは、全部を流してから書き出す）`);
  }
  mkdirSync(outDir, { recursive: true });
  for (const { out, code } of files) writeFileSync(out, code);
  notes.forEach(say);
  return files.map((f) => f.out);
}
