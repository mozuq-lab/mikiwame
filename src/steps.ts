// テスト手順（自然文またはYAMLのオブジェクト）を操作の種類に分解する
//
// 意思決定モデルは文章を生成できないので、入力値などの「値」は手順の文から規則で取り出す。
// モデルに任せるのは「どの要素を操作するか」「画面がこの状態か」の判断だけ。

import {
  ACTS_FIRST, AMOUNTS, BY_HAND, BY_ITSELF, BY_KEY, CHAINED, CHAINED_EN, CHAINED_PLAIN, CHANGE, CLAIM_EN, CLAIM_END, CONDITIONAL, COPULA_EN, COUNTER, DRAG, EN_ROW_WITH, FIELD_AND_NEXT, FIELD_IN_SECTION, FILLS_FIRST, HAPPENING, HOVER, INTO_DESCRIBED, INTO_UNCLEAR, JOINED, KEY_ON_FIELD, MARK, NAME_EN, NEXT_DIALOG, NOT_ASKED, NOT_DO,
  LOOKS_EN, NOT_PRESS_EN, NOT_SHOWN, NOT_THIS, NOT_THAT_ROW, OFF, ON, ONLY_LOOKS, PRESS, PRESSES_FIRST, QUOTE, QUOTED_SUBJECT, QUOTED_TIMES, Q_CLOSE, Q_OPEN, REPEATED, SCREEN_DOES, SEVERAL, SEVERAL_FIELDS, SEVERAL_TARGETS, SEVERAL_TEXTS, SEVERAL_VALUES, SHOWN, STEP_BY, TAIL_OK, THEN_BY_HAND, TIMES_EN, UNSUPPORTED, WHEN, leftover, plainLook, quoted, ticks, unknownVerb, ROLES,
} from './wording.ts';

/** クリックの押し方（ダブルクリック、右クリック、Ctrl か Shift のキーを押しながら、長押し）。ふつうのクリックなら、ない */
export type ClickHow = 'double' | 'right' | 'ctrl' | 'shift' | 'long';

/** 長押しの長さ（ミリ秒）。手順に秒を書かなかったとき。500〜1000ミリ秒で効く画面が多い */
export const LONG_PRESS_MS = 1200;
const LONG_PRESS_MAX_MS = 60_000;

export type Step =
  /** verb: 部品を名指しした文の、押す意味のない動詞（「「削除」ボタンを把握する」の「把握」）。要素の名前にその言葉がなければ、押さずに止める */
  | { kind: 'click'; text: string; target: string; how?: ClickHow; /** 長押しの長さ（ミリ秒）。書かれていなければ、ない */ holdMs?: number; verb?: string }
  /** slide は、スライダーでしかできない書き方（「最大にする」「70まで動かす」） */
  | { kind: 'fill'; text: string; target: string; value: string; slide?: true }
  | { kind: 'select'; text: string; target: string; value: string }
  /**
   * loose: 「選択を外す」。チェックの状態を持たない要素（選んだ札の ×、「すべて外す」のリンク）なら、押すだけにする。
   * maybeLook: 「…をチェックする」。見て確かめる文にも読めるので、チェックの状態を持たない要素なら、押さずに止める
   */
  | { kind: 'check'; text: string; target: string; checked: boolean; loose?: true; maybeLook?: true }
  | { kind: 'hover'; text: string; target: string }
  /** target を to に落とす */
  | { kind: 'drag'; text: string; target: string; to: string }
  | { kind: 'press'; text: string; key: string }
  | { kind: 'goto'; text: string; url: string }
  | { kind: 'wait'; text: string; ms: number }
  | { kind: 'expect'; text: string; assertion: string }
  /** timeoutMs があるのは「…と表示されるまで待つ」（消えるまで待つ）。ないときは、いつもの確かめの時間だけ待つ */
  | { kind: 'expectText'; text: string; value: string; negate: boolean; timeoutMs?: number; /** 区画・欄の名前（その中だけを見る） */ scope?: string; /** 値の確かめ（「「数量」が「2」になっている」）。value がほかの語・数の一部（「12」の「2」）なら通さない */ whole?: true }
  /** 要素の状態（押せない・押せる・チェックが入っている・入っていない・空欄） */
  | { kind: 'expectState'; text: string; target: string; state: ElementState }
  /** 役割と名前の合う部品が見えているか（negate なら、見えていないか） */
  | { kind: 'expectRole'; text: string; role: string; name: string; negate: boolean }
  /** pattern を含むか。exact なら、同じか（「になっている」「である」）。/…/ と書いた正規表現なら、合うか */
  | { kind: 'expectUrl'; text: string; pattern: string; exact?: true; negate?: true }
  /** ブラウザの「戻る」 */
  | { kind: 'back'; text: string }
  /** 画面を読み込み直す */
  | { kind: 'reload'; text: string }
  /** ファイルを選んで送る（value はファイルのパス。相対なら、実行した場所から） */
  | { kind: 'upload'; text: string; target: string; value: string }
  /** 次に出るブラウザのダイアログ（confirm・prompt・alert）への答えを決める。決めなければ OK を押す */
  | { kind: 'dialog'; text: string; accept: boolean; /** 入力ダイアログに入れる値 */ value?: string }
  /** 直前の操作で、この文字を含むブラウザのダイアログが出た。negate は、出ていない（value が空なら、どのダイアログも。画面の中のダイアログも見る） */
  | { kind: 'expectDialog'; text: string; value: string; negate?: true };

export type StepKind = Step['kind'];

/** empty は、入力欄に値がない（空欄） */
export type ElementState = 'disabled' | 'enabled' | 'checked' | 'unchecked' | 'empty';

/** 画面を動かす操作の手順。ブラウザのダイアログを出しうる（「…というダイアログが出る」は、直前のこの手順で出たものを確かめる） */
export const ACTIONS: ReadonlySet<Step['kind']> = new Set<Step['kind']>(['click', 'fill', 'select', 'check', 'hover', 'drag', 'press', 'goto', 'back', 'reload', 'upload']);

export type DragStep = Extract<Step, { kind: 'drag' }>;
/** 要素を1つ選ぶ手順（ドラッグは2つ選ぶので、別に扱う） */
export type TargetStep = Exclude<Extract<Step, { target: string }>, DragStep>;

/** 要素を1つ特定する必要がある手順 */
export function needsTarget(s: Step): s is TargetStep {
  return s.kind === 'click' || s.kind === 'fill' || s.kind === 'select' || s.kind === 'check' || s.kind === 'hover' || s.kind === 'expectState' || s.kind === 'upload';
}

/**
 * 「」の中身を、1文字の印に置き換える。手順の種類は「」の外の言葉だけで決める。
 * 中身を残したまま規則に当てると、「「すべてのチェックを外す」をクリック」がチェックを外す手順になり、
 * 「「エラー」と「警告」が表示されていない」が「エラー」と「警告」という1つの長い文字の確かめ（必ず通る）になる
 */
export function maskQuotes(text: string): { masked: string; restore: <T>(v: T) => T } {
  const PAIRS: Record<string, string> = { '「': '」', '『': '』', '“': '”', '"': '"', "'": "'" };
  // 画面のアイコンの字形など、もとの文にある文字とは重ならない印を使う
  let base = 0xe000;
  while (base < 0xf800 && [...text].some((c) => c.charCodeAt(0) >= base && c.charCodeAt(0) < base + 0x100)) base += 0x100;
  const inner: string[] = [];
  let masked = '';
  for (let i = 0; i < text.length; i++) {
    const close = PAIRS[text[i]];
    // I'd や Don't の ' は、引用符として読まない
    const end = !close || (text[i] === "'" && /\w/.test(text[i - 1] ?? '')) ? -1 : closing(text, i, close);
    if (end < 0) {
      masked += text[i];
      continue;
    }
    masked += text[i] + String.fromCharCode(base + inner.length) + close;
    inner.push(text.slice(i + 1, end));
    i = end;
  }
  const back = (s: string) => [...s].map((c) => inner[c.charCodeAt(0) - base] ?? c).join('');
  return { masked, restore: (v) => (typeof v === 'string' ? back(v) : v) as typeof v };
}

/** i で開いた引用の、閉じる位置。入れ子（「ユーザー「山田」」）は外側の組で閉じる。組にならなければ、最初に閉じる所 */
function closing(text: string, i: number, close: string): number {
  if (text[i] !== close) {
    let depth = 0;
    for (let k = i; k < text.length; k++) {
      if (text[k] === text[i]) depth++;
      else if (text[k] === close && --depth === 0) return k;
    }
  }
  if (close !== "'") return text.indexOf(close, i + 1);
  for (let k = text.indexOf(close, i + 1); k >= 0; k = text.indexOf(close, k + 1)) if (!/\w/.test(text[k + 1] ?? '')) return k;
  return -1;
}

/** ていねいな文末を、規則が読む形にそろえる（「表示されています」→「表示されている」「押せません」→「押せない」） */
function plainEnding(t: string): string {
  return t
    // 「〜してください」「〜しておく」は、「〜する」と同じ
    .replace(/(増や|減ら)(?:します|して(?:ください|おく))$/, '$1す')
    .replace(/(押|外|消|戻|移|出|写|通|足|残|試)して(?:ください|おく)$/, '$1す')
    .replace(/して(?:ください|おく)$/, 'する')
    .replace(/選んで(?:ください|おく)$/, '選ぶ')
    .replace(/(開|書)いて(?:ください|おく)$/, '$1く')
    .replace(/打って(?:ください|おく)$/, '打つ')
    .replace(/待(?:ってください|ちます)$/, '待つ')
    .replace(/([えけげせてねべめれじ])て(?:ください|おく)$/, '$1る')
    .replace(/無い$/, 'ない')
    // 打ち消しの、ていねいな形（「押さないでください」「クリックしません」「開きません」）
    .replace(/ないで(?:ください|下さい|おく)?$/, 'ない')
    .replace(/(押|外|消|戻|移|出|写|通|足|残|試|隠|渡|返)しません$/, '$1さない')
    .replace(/しません$/, 'しない')
    .replace(/(押|外|消|戻|移|出|写|通|足|残|試|隠|渡|返)します$/, '$1す')
    .replace(/取ります$/, '取る')
    .replace(/([てで])います$/, '$1いる')
    .replace(/([てで])いません$/, '$1いない')
    .replace(/([えけげせてでねべめれ])ません$/, '$1ない')
    .replace(/([えけげせてでねべめれ])ます$/, '$1る')
    .replace(/(がは|[がはもに\d０-９つ個件行人枚])あります$/, '$1ある')
    .replace(/表示されました$/, '表示された')
    .replace(/(消え|現れ|見え|出|変わり|なり)ました$/, (_, v: string) => ({ 変わり: '変わっ', なり: 'なっ' }[v] ?? v) + 'た')
    .replace(/(?:で)?ありません$/, (m) => (m.startsWith('で') ? 'でない' : 'ない'))
    .replace(/(がは|[がはも])いません$/, '$1いない')
    .replace(/(き|足り|[見出来着])ません$/, (m, v: string) => (v !== 'き' || /できません$/.test(m) ? `${v}ない` : 'かない'))
    .replace(/([じぎちにびみり])ません$/, (_, c: string) => `${{ じ: 'じ', ぎ: 'が', ち: 'た', に: 'な', び: 'ば', み: 'ま', り: 'ら' }[c]}ない`)
    .replace(/(?<=[一-龠])いません$/, 'わない')
    .replace(/含みます$/, '含む')
    .replace(/になります$/, 'になる')
    .replace(/(クリック|タップ|ドラッグ|ドロップ|選択|解除|変更|入力|アップロード|添付|ホバー|確認|検証|チェック|に|を)します$/, '$1する')
    .replace(/押します$/, '押す')
    .replace(/選びます$/, '選ぶ')
    .replace(/書きます$/, '書く')
    .replace(/打ちます$/, '打つ')
    .replace(/開きます$/, '開く')
    .replace(/です$/, 'である');
}

/**
 * plainEnding で残った「〜ます」も、言い切りの形にそろえる（「切り替わります」→「切り替わる」）。操作か確かめかを見分けるときにだけ使う。
 * 操作の対象には、書いたままの文を渡す（モデルに見せる手がかりを変えない）
 */
function basicForm(t: string): string {
  return plainEnding(t)
    .replace(/できます$/, 'できる')
    .replace(/(れ|でき)ました$/, '$1た')
    // そのほかの「〜ます」（「戻ります」「切り替わります」「登録します」「閉じます」）
    .replace(/(?<![で降借足落起生過])([きぎちにびみり])ます$/, (_, c: string) => 'くぐつぬぶむる'['きぎちにびみり'.indexOf(c)])
    .replace(/(?<=[一-龠])います$/, 'う')
    .replace(/(じ|[見出着得])ます$/, '$1る')
    .replace(/([一-龠ァ-ヴー]{2})します$/, '$1する')
    .replace(/(?<=[一-龠])します$/, 'す');
}

/** 区画・欄の指定（「［審査の結果］に」「「状態」の欄に」「「状態」に」）。名前は s1 か s2 に入る */
const SCOPE = `(?:［(?<s1>[^］]+)］|${Q_OPEN}(?<s2>${MARK})${Q_CLOSE}(?:\\s*の\\s*(?:区画|欄|項目|中|ところ|部分))?)\\s*(?:に|で)(?:は)?\\s*`;
const scopeOf = (m: RegExpMatchArray): { scope: string } | Record<string, never> => {
  const s = m.groups?.s1 ?? m.groups?.s2;
  return s ? { scope: s } : {};
};

/** 「…と表示されるまで待つ」に時間を書かなかったときの、待つ上限 */
export const WAIT_TEXT_MS = 30_000;

const KEYS: Record<string, string> = {
  enter: 'Enter', return: 'Enter', 'エンター': 'Enter', 'リターン': 'Enter', tab: 'Tab', 'タブ': 'Tab', escape: 'Escape', esc: 'Escape', 'エスケープ': 'Escape',
  backspace: 'Backspace', 'バックスペース': 'Backspace', delete: 'Delete', del: 'Delete', 'デリート': 'Delete', space: 'Space', 'スペース': 'Space',
  arrowdown: 'ArrowDown', '下矢印': 'ArrowDown', arrowup: 'ArrowUp', '上矢印': 'ArrowUp',
  arrowleft: 'ArrowLeft', '左矢印': 'ArrowLeft', arrowright: 'ArrowRight', '右矢印': 'ArrowRight',
  home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', insert: 'Insert',
};
/** Mac では、全選択やコピーは Command なので、Ctrl は Command にする（ほかの OS では Control。押しながらのクリックと同じ） */
const MODIFIERS: Record<string, string> = {
  ctrl: 'ControlOrMeta', control: 'ControlOrMeta', 'コントロール': 'ControlOrMeta', shift: 'Shift', 'シフト': 'Shift', alt: 'Alt', option: 'Alt', 'オプション': 'Alt',
  cmd: 'Meta', command: 'Meta', meta: 'Meta', 'コマンド': 'Meta',
};

/** キーの名前（「Enter」「下矢印」「F5」「Ctrl+A」）を、Playwright のキーにする。キーの名前でなければ undefined */
function keyOf(name: string): string | undefined {
  const parts = name.normalize('NFKC').trim().split(/\s*\+\s*/);
  const last = parts.pop()!;
  const mods = parts.map((p) => MODIFIERS[p.toLowerCase()]);
  if (mods.some((m) => !m)) return undefined;
  const key = KEYS[last.toLowerCase()] ?? (/^f(?:[1-9]|1\d|2[0-4])$/i.test(last) ? last.toUpperCase() : /^[\x21-\x7e]$/.test(last) ? (mods.length ? last.toLowerCase() : last) : undefined);
  return key && [...mods, key].join('+');
}

/** 「キー」と書かなくても、押す要素の名前とは読まないキー（「Tab を押す」「F5 を押す」「Ctrl+A を押す」）。Home や Delete は、その名前のボタンもあるので入れない */
const PLAIN_KEY = /^(?:tab|f(?:[1-9]|1\d|2[0-4])|.+\+.+)$/i;

function unknownKey(text: string, name: string): never {
  throw new Error(`キーの名前として読めません: ${text}（書けるのは Enter・Tab・Escape・Delete・下矢印・F5・Ctrl+A など。「${name}キー」という名前の要素を押すなら「「${name}キー」をクリック」）`);
}

function stripVerb(s: string): string {
  return s
    .replace(/[。.]$/, '')
    .replace(/\s*(?:を|の)?\s*(?:クリック|押下|押す|押して|タップ|選択|選ぶ|開く)(?:する)?$/, '')
    .replace(/^(?:click|press|tap)\s+(?:on\s+)?/i, '')
    .trim();
}

/** 1つの手順に、確かめる文字や、欄と値の組が2つ以上ある文を止める。どれか1つだけを読むと、残りを確かめないまま通ってしまう */
function onlyOne(text: string, what: string): never {
  throw new Error(`1つの手順に、${what}が2つ以上あります: ${text}（1手順に1つずつ、手順を分けて書く）`);
}
/** 「」のほかに、読んでいない言葉（left）が残っている文を止める。読まないまま進むと、書いたことの一部だけをして通ってしまう */
function unread(text: string, left: string): never {
  throw new Error(`読み切れない言葉が残っています: ${text}（読めないのは「${left}」の所。1手順に1つの動作を、「…をクリック」「…に「値」と入力」「…で「選択肢」を選ぶ」「…を空にする」のように書く。動作や確かめが2つあれば、手順を分ける。「…なら」「…たら」は書かず、先に「…と表示されている」と確かめる）`);
}
const severalFields = (target: string) => SEVERAL_FIELDS.test(target) && !FIELD_IN_SECTION.test(target);

/**
 * 規則に当たった動作の語の後ろに、知っている続き（「する」「（全角）」）のほかが残っていれば止める。
 * 別の動作（「…と入力して検索する」）を落としたり、打ち消し（「…を入力せずに進む」「…を選択対象から外す」）を反対の操作にしたりしないように
 */
function noMore(text: string, t: string, m: RegExpMatchArray): void {
  const rest = t.slice(m[0].length);
  if (TAIL_OK.test(rest)) return;
  if (/^(?:する)?(?:し(?!ない|たまま)|って|て|んで|で|、|,|，|。|した(?:後|あと|ら)|と(?!いう)).*\S/.test(rest)) onlyOne(text, '動作');
  throw new Error(`何をする手順か分かりません: ${text}（「${t.slice(m[0].length).trim()}」の所が読めない。1手順に1つの動作を書く。しない手順は、書かなければよい。選んだものを外すなら「…のチェックを外す」と書く）`);
}

/** 「」で挙げた名前や行の、それではないほうを操作する文を止める */
function refuseOthers(text: string, t: string): void {
  if (NOT_THAT_ROW.test(t)) throw new Error(`どの行のものか決められません: ${text}（「…ではない行」「…のない行」「…の次の行」は読めない。操作する行にある文字で、「「山田」の行の「編集」をクリック」のように書く）`);
  if (NOT_THIS.test(t)) throw new Error(`何をする手順か分かりません: ${text}（「…しないで」「…ではなく」「…以外」は読めない。することだけを、相手の名前を「」で囲んで、1手順に1つ書く。しない手順は、書かなければよい）`);
}

function oneTarget(step: Step): Step {
  const targets = step.kind === 'drag' ? [step.target, step.to] : needsTarget(step) ? [step.target] : [];
  const masked = targets.map((t) => maskQuotes(t).masked);
  // キーを押しながらのクリックやドラッグと、項目に分けて書いた手順も、ここを通る
  if (step.kind !== 'expectState') for (const t of masked) refuseOthers(step.text, t);
  if (masked.some((t) => SEVERAL_TARGETS.test(t))) onlyOne(step.text, '対象');
  // 「「氏名」を「山田」に、「年齢」を「20」にする」のように、1つ目の組まで対象に読まれたもの
  if ((step.kind === 'fill' || step.kind === 'select' || step.kind === 'hover') && masked.some((t) => severalFields(t) || FIELD_AND_NEXT.test(t))) onlyOne(step.text, { fill: '入力する欄', select: '選ぶ欄', hover: '対象' }[step.kind]);
  for (const target of targets) {
    const { masked: t, restore } = maskQuotes(target);
    const left = leftover(t, step.kind === 'click');
    if (left !== undefined) unread(step.text, restore(left));
  }
  return step;
}

function parseAssertion(text: string, body: string): Step {
  const written = body.trim().replace(/[。.]$/, '');
  const t = basicForm(written);
  if (SEVERAL_TEXTS.test(t)) onlyOne(text, '確かめる文字');
  const dialog = parseDialog(text, t, (s) => s);
  if (dialog?.kind === 'expectDialog') return dialog;
  const url = parseUrlCheck(text, t);
  if (url) return url;
  // 「「エラーメッセージ」（alert）が表示されていない」。text は、役割のない、ただの文字
  const part = t.match(new RegExp(`^${quoted}\\s*[（(]\\s*(${ROLES.join('|')}|text)\\s*[)）]\\s*(?:が|は)\\s*(?:${SHOWN}|(?<not>${NOT_SHOWN}))(?:こと)?$`));
  if (part) return part[2] === 'text' ? { kind: 'expectText', text, value: part[1], negate: Boolean(part.groups!.not) } : { kind: 'expectRole', text, role: part[2], name: part[1], negate: Boolean(part.groups!.not) };
  const state = parseState(text, t);
  if (state) return state;
  let m = t.match(new RegExp(`^${SCOPE}${Q_OPEN}(?<v>${MARK})${Q_CLOSE}\\s*(?:という文字|という表示)?\\s*(?:と|が)\\s*${SHOWN}(?:こと)?$`));
  if (m) return { kind: 'expectText', text, value: m.groups!.v, negate: false, ...scopeOf(m) };
  m = t.match(new RegExp(`^${SCOPE}${Q_OPEN}(?<v>${MARK})${Q_CLOSE}\\s*(?:という文字|という表示)?\\s*(?:は|が|と|とは)\\s*${NOT_SHOWN}(?:こと)?$`));
  if (m) return { kind: 'expectText', text, value: m.groups!.v, negate: true, ...scopeOf(m) };
  m = t.match(new RegExp(`^${quoted}\\s*(?:という文字|という表示|の文字)?\\s*(?:と|が)\\s*(?:画面に)?\\s*${SHOWN}(?:こと)?$`));
  if (m) return { kind: 'expectText', text, value: m[1], negate: false };
  m = t.match(new RegExp(`^${quoted}\\s*(?:という文字|という表示|の文字)?\\s*(?:は|が|と|とは)\\s*(?:画面に(?:は)?)?\\s*${NOT_SHOWN}(?:こと)?$`));
  if (m) return { kind: 'expectText', text, value: m[1], negate: true };
  m = t.match(new RegExp(`^${quoted}\\s+(?:is|are|should)\\s+(not\\s+|no\\s+longer\\s+)?(?:be\\s+)?(?:displayed|shown|visible)$`, 'i'));
  if (m) return { kind: 'expectText', text, value: m[1], negate: Boolean(m[2]) };
  return { kind: 'expect', text, assertion: written };
}

/** URL の確かめ。「URL」という名前の欄の値の確かめ（「「URL」が「…」になっている」）とは、「」のあるなしで分ける */
function parseUrlCheck(text: string, t: string): Step | undefined {
  if (!/^URL\s*(?:が|に|は)/i.test(t)) return undefined;
  const at = `^URL\\s*(?:が|に|は)\\s*(?:${quoted}|(?<bare>[/\\w][!-~]*))\\s*`;
  const read = (endings: string, more: { exact?: true; negate?: true }): Step | undefined => {
    const m = t.match(new RegExp(`${at}(?:${endings})(?:こと)?$`, 'i'));
    return m ? { kind: 'expectUrl', text, pattern: m[1] ?? m.groups!.bare, ...more } : undefined;
  };
  return read('を含む|を含んでいる|が含まれる|が含まれている', {})
    ?? read('を含まない|を含んでいない|が含まれない|が含まれていない', { negate: true })
    ?? read('になる|のまま|になっている|である|と一致する|と一致している|と同じ|と同じである|に変わる|に変わっている|に移る|に移っている', { exact: true })
    // 語尾のない「URLが「/cart」」も、「になっている」と同じ
    ?? read('', { exact: true })
    ?? read('になっていない|にならない|でない|ではない|と一致しない|と違う', { exact: true, negate: true });
}

const EN_UNIT_MS: Record<string, number> = { ms: 1, s: 1000, sec: 1000, secs: 1000, second: 1000, seconds: 1000, m: 60_000, min: 60_000, mins: 60_000, minute: 60_000, minutes: 60_000 };

/**
 * 待つ手順：決めた時間だけ待つ（2秒待つ）か、文字が出る・消えるまで待つ（「完了」と表示されるまで待つ）。
 * 「待つ」で終わるのに、どちらにも当てはまらない文は、エラーにする。そのまま操作の文として読むと、
 * 待つつもりの文が、文中の語に近い要素のクリックになる（「「支払記録」になるまで待つ」→「支払記録」のボタン）
 */
function parseWait(text: string, t: string): Step | undefined {
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d+(?:\.\d+)?)\s*(ミリ秒|秒|分)\s*(?:間)?\s*待つ$/))) return { kind: 'wait', text, ms: Number(m[1]) * { ミリ秒: 1, 秒: 1000, 分: 60_000 }[m[2]]! };
  if ((m = t.match(/^wait\s+(\d+(?:\.\d+)?)\s*(ms|s)?$/i))) return { kind: 'wait', text, ms: Number(m[1]) * (m[2]?.toLowerCase() === 'ms' ? 1 : 1000) };

  // 「、最大60秒」「2分」。書かなければ WAIT_TEXT_MS
  const ms = (n?: string, unit?: string) => (n === undefined ? WAIT_TEXT_MS : Math.round(Number(n) * (unit === '分' ? 60_000 : 1000)));
  if (/まで.*待つ$/.test(t) && SEVERAL_TEXTS.test(t)) onlyOne(text, '待つ文字');
  // 区画・欄の指定は、前に付けてもよい（「「状態」の欄に「完了」と表示されるまで待つ」）
  const value = `${Q_OPEN}(?<v>${MARK})${Q_CLOSE}`;
  const named = '(?:、\\s*)?(?:(?:最大|最長)\\s*)?(?:(?<n>\\d+(?:\\.\\d+)?)\\s*(?<u>秒|分)\\s*)?';
  m = t.match(new RegExp(`^(?:${SCOPE})?${value}\\s*(?:という文字|という表示|の文字)?\\s*(?:と|が)\\s*(?:画面に)?\\s*(?:表示される|出る|現れる)\\s*まで\\s*${named}待つ$`));
  if (m) return { kind: 'expectText', text, value: m.groups!.v, negate: false, ...scopeOf(m), timeoutMs: ms(m.groups!.n, m.groups!.u) };
  m = t.match(new RegExp(`^(?:${SCOPE})?${value}\\s*(?:という文字|という表示|の文字|の表示)?\\s*が\\s*(?:消える|なくなる|表示されなくなる)\\s*まで\\s*${named}待つ$`));
  if (m) return { kind: 'expectText', text, value: m.groups!.v, negate: true, ...scopeOf(m), timeoutMs: ms(m.groups!.n, m.groups!.u) };
  m = t.match(/^wait\s+(?:up\s+to\s+(\d+(?:\.\d+)?)\s*(ms|s|secs?|seconds?|m|mins?|minutes?)?\s+)?for\s+"([^"]+)"(?:\s+to\s+(appear|disappear))?$/i);
  if (m) return { kind: 'expectText', text, value: m[3], negate: m[4]?.toLowerCase() === 'disappear', timeoutMs: m[1] === undefined ? WAIT_TEXT_MS : Math.round(Number(m[1]) * EN_UNIT_MS[(m[2] ?? 's').toLowerCase()]) };

  if (looksLikeWait(t)) refuseWait(text);
  return undefined;
}

function refuseWait(text: string): never {
  throw new Error(`待つ手順として読めません: ${text}（書けるのは「「完了」と表示されるまで待つ」「「読み込み中」が消えるまで待つ」「2秒待つ」の形。上限は「…まで60秒待つ」で変える。1手順に1つの動作を書く。「待つ」という名前の要素を押すなら「「待つ」をクリック」）`);
}

/**
 * 待つ書き方には当てはまらないが、待つつもりの文に見えるか。
 * 文末が「待つ」の文、「」の外に「…まで待ちます」「…のを待ってから」のような言い回しがある文、wait for / until / up to で始まる文
 * （「」の中は見ない：「完了するまで待つ」という名前のボタンは押せる。「待」の字があるだけの文も、当てない：キャンセル待ち・待合室）
 */
function looksLikeWait(t: string): boolean {
  if (/待つ$/.test(t)) return true;
  const outside = t.replace(/「[^」]*」|『[^』]*』|"[^"]*"|“[^”]*”/g, '「」');
  if (/(?:まで|のを)[、,\s]*(?:最大|最長)?[\d.\s]*(?:秒|分)?(?:間)?\s*(?:待つ|待ち|待って|待機|まつ)/.test(outside)) return true;
  return /^wait\s+(?:for|until|up\s+to)\b/i.test(t) || (/^wait\b/i.test(t) && /^[\x00-\x7F]+$/.test(t));
}

/** オブジェクト形式の待つ手順（timeout は秒）。text は、読み直すと同じ手順になる文にする */
function waitTextStep(value: string, negate: boolean, seconds: unknown): Step {
  const n = seconds === undefined || seconds === null || seconds === '' ? undefined : Number(seconds);
  if (n !== undefined && !(n >= 0)) throw new Error(`timeout は、0以上の秒数で書きます: ${JSON.stringify(seconds)}`);
  const limit = n === undefined ? '' : `${n}秒`;
  return { kind: 'expectText', text: negate ? `「${value}」が消えるまで${limit}待つ` : `「${value}」と表示されるまで${limit}待つ`, value, negate, timeoutMs: n === undefined ? WAIT_TEXT_MS : Math.round(n * 1000) };
}

/** 自然文の手順を解釈する */
export function parseStepText(raw: string): Step {
  const text = raw.trim();
  return oneTarget(readMasked(text, text, parseMasked));
}

/** 手順の文から、「」の中身を除いたもの。画面の表記（「オフィス家具」など）を、操作の指示と読み違えないように */
export function outsideQuotes(text: string): string {
  return maskQuotes(text).masked;
}

/** 「」の中身を印に置き換えて読み、読んだ手順の中身を元に戻す */
function readMasked(text: string, body: string, parse: (text: string, masked: string, restore: (s: string) => string) => Step): Step {
  const { masked, restore } = maskQuotes(body);
  const step = parse(text, masked, restore) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(step).map(([k, v]) => [k, k === 'text' ? v : restore(v)])) as Step;
}

/** text はもとの文（結果とエラーに出す）、body は「」の中身を印に置き換えた文 */
const HELD_KEY = `(${Object.keys(MODIFIERS).join('|')})`;
const HELD = `${HELD_KEY}\\s*(?:キー)?\\s*を?\\s*押し(?:ながら|たまま(?:で)?)\\s*[、,]?\\s*`;
/** Ctrl か Shift を押しながらのクリック（一覧の行をいくつも選ぶとき）。ほかのキーや、クリックではない操作は止める */
function parseHeld(text: string, t: string): Step | undefined {
  // 打ち消し（「クリックしない」）は、ほかの操作と同じ所で止める
  if (NOT_DO.test(t)) return undefined;
  const howOf = (key: string): ClickHow | undefined => ({ ControlOrMeta: 'ctrl', Meta: 'ctrl', Shift: 'shift' } as Record<string, ClickHow>)[MODIFIERS[key.toLowerCase()]];
  const en = t.match(new RegExp(`^${HELD_KEY}[\\s+-]*click\\s+(?:on\\s+)?(.+)$`, 'i'));
  const click = '(?:クリック|タップ|押す|選択|選ぶ)(?=$|する|し|、|,|，|。|\\s*[（(])';
  const first = t.match(new RegExp(`^${HELD}(.+?)\\s*(?:を|の上で)\\s*${click}`, 'i'));
  const last = t.match(new RegExp(`^(.+?)\\s*(?:を|の上で)\\s*(?:${HELD}|${HELD_KEY}\\s*(?:キー)?\\s*[+＋]?\\s*)${click}`, 'i'));
  const [m, key, target] = en ? [en, en[1], en[2]] : first ? [first, first[1], first[2]] : last ? [last, last[2] ?? last[3], last[1]] : [];
  const how = key && howOf(key);
  if (m && how && target) {
    if (m !== en) noMore(text, t, m);
    return { kind: 'click', text, target, how };
  }
  if (new RegExp(`^${HELD}(?:クリック|タップ)(?:する)?$`, 'i').test(t)) throw new Error(`どこを押すのか分かりません: ${text}（「Ctrlキーを押しながら「…」をクリック」と書く）`);
  if (m || new RegExp(HELD, 'i').test(t)) throw new Error(`対応していない操作です: ${text}（キーを押しながらできるのは、Ctrl か Shift のどちらか1つと、ふつうのクリックだけ。キーどうしの組み合わせは「Shift+Tabキーを押す」と書く）`);
  return undefined;
}

/** 長押し（「「消去」を長押し」「「消去」を3秒押し続ける」）。キーの長押しは止める */
function parseHold(text: string, t: string): Step | undefined {
  if (NOT_DO.test(t)) return undefined;
  const s = t.replace(/[０-９．]/g, (c) => c.normalize('NFKC'));
  const seconds = '(?:(\\d+(?:\\.\\d+)?)\\s*秒(?:間)?(?:の)?\\s*)';
  const en = s.match(/^(?:long[\s-]*press|press\s+and\s+hold)\s+(?:on\s+)?(.+)$/i);
  const m = en ?? s.match(new RegExp(`^(.+?)\\s*(?:を|の上で)\\s*${seconds}?(?:長押し|押し(?:続ける|っぱなし|たまま))(?=$|に?する|に?し|、|,|，|。|\\s*[（(])`))
    ?? s.match(new RegExp(`^(.+?)\\s*を\\s*${seconds}(?:押す|(?:クリック|タップ)(?:する)?)(?=$|、|,|，|。|\\s*[（(])`));
  if (!m) {
    if (new RegExp(`^${seconds}?長押し(?:する)?$`).test(s)) throw new Error(`どこを押すのか分かりません: ${text}（「「…」を長押し」と書く）`);
    return undefined;
  }
  if (!en) noMore(text, s, m);
  if (/キー$/.test(m[1]) && keyOf(m[1].replace(/\s*キー$/, ''))) throw new Error(`対応していない操作です: ${text}（キーの長押しはできない。長押しできるのは、画面の要素だけ）`);
  const holdMs = m[2] === undefined ? undefined : Math.round(Number(m[2]) * 1000);
  if (holdMs !== undefined && !(holdMs > 0 && holdMs <= LONG_PRESS_MAX_MS)) throw new Error(`長押しの長さは、${LONG_PRESS_MAX_MS / 1000}秒までで書く: ${text}`);
  return { kind: 'click', text, target: m[1], how: 'long', ...(holdMs === undefined ? {} : { holdMs }) };
}

/**
 * スライダーを動かす文（「「音量」を70まで動かす」「「音量」を最大にする」）。
 * そのまま読むとクリックになり、スライダーの真ん中を押して、書いた値と違う値のまま通ってしまう
 */
function parseSlide(text: string, t: string, restore: (s: string) => string): Step | undefined {
  if (NOT_DO.test(t)) return undefined;
  const move = '(?:動かす|移動(?:する)?|ドラッグ(?:する)?|スライド(?:する)?|合わせる)';
  const named = /(?:スライダー|つまみ|slider)\s*を/i.test(t);
  const end = t.match(new RegExp(`^(.+?)\\s*を\\s*(?:一番|いちばん)?\\s*(最大|最小)(?:値)?\\s*(?:に|まで)\\s*(?:${CHANGE}|${move})$`))
    ?? (named ? t.match(new RegExp(`^(.+?)\\s*を\\s*(?:一番|いちばん)?\\s*(右端|左端|上端|下端|右|左|上|下)\\s*(?:に|まで)\\s*(?:${CHANGE}|${move})$`)) : null);
  if (end) return { kind: 'fill', text, target: end[1], value: /^(?:最大|右|上)/.test(end[2]) ? '最大' : '最小', slide: true };
  const m = t.match(new RegExp(`^(.+?)\\s*を\\s*(?:${quoted}|([¥￥$]?\\s*-?[0-9０-９][0-9０-９,.，．]*\\s*[%％円]?))\\s*(に|まで)\\s*(${CHANGE}|${move})$`));
  if (m) {
    const [, target, inQuotes, bare, upTo, verb] = m;
    const moves = new RegExp(`^${move}$`).test(verb);
    const number = bare !== undefined || /^[¥$]?\s*-?\d[\d,.]*\s*[%円]?$/.test(restore(inQuotes).normalize('NFKC'));
    // スライダーと書いていなければ、数まで動かす・上げる文だけ（「カードを「完了」まで動かす」はドラッグ、「表示を3列にする」はボタンのことがある）
    const clear = named || (number && (moves ? upTo === 'まで' || /^(?:合わせる)$/.test(verb) : bare !== undefined && new RegExp(`${QUOTE}$`).test(target)));
    if (clear) return { kind: 'fill', text, target, value: inQuotes ?? bare.normalize('NFKC').trim(), ...(named || moves ? { slide: true as const } : {}) };
  }
  if (named && new RegExp(`(?:${move}|上げる|下げる|増やす|減らす|調整(?:する)?|変える|変更(?:する)?)$`).test(t)) throw new Error(`どこまで動かすのか分かりません: ${text}（「「…」のスライダーを「70」にする」「「…」を最大にする」と、値を書く）`);
  return undefined;
}

/** ドラッグ＆ドロップ（「「A」を「B」にドラッグ」）。落とす先のないものは止める */
function parseDrag(text: string, t: string): Step | undefined {
  const en = t.match(/^drag(?:\s+(?:and|&)\s+drop)?\s+(.+?)\s+(?:to|onto|into|on)\s+(.+)$/i);
  if (en) return { kind: 'drag', text, target: en[1], to: en[2] };
  // 打ち消し（「ドラッグしない」）と回数は、ほかの操作と同じ所で止める
  const apart = t.match(/^(.+?)\s*を\s*ドラッグ\s*し(?:て)?\s*[、,，]?\s*(.+?)\s*(?:の上)?\s*(?:に|へ|まで)\s*ドロップ(?:する)?$/);
  if (apart) return { kind: 'drag', text, target: apart[1], to: apart[2].replace(/^［(.+)］$/, '「$1」') };
  const m = NOT_DO.test(t) ? null : t.match(new RegExp(`^(.+?)\\s*を\\s*(.+?)\\s*(?:の上)?\\s*(?:に|へ|まで)\\s*${DRAG}(?:して\\s*(?:移動(?:する)?|移す|入れる|並べ替える)$)?`));
  if (m) {
    noMore(text, t, m);
    // ［完了］は、区画の名前を書いたもの
    return { kind: 'drag', text, target: m[1], to: m[2].replace(/^［(.+)］$/, '「$1」') };
  }
  if (new RegExp(`${DRAG}\\s*(?:する)?$`).test(t) || /^drag\b/i.test(t)) throw new Error(`どこに落とすのか分かりません: ${text}（「「…」を「…」にドラッグ」と、落とす先の要素の名前を書く。長さで動かすドラッグはできない）`);
  return undefined;
}

/**
 * 「在庫がある商品だけチェックする」「返却が済んだ備品はチェックする」。「だけ」「のみ」「は」「も」で品物を指した文は、「…をチェックする」と同じ、✓を入れる文。
 * 「エラーが出ていないかだけ」「…かもう一度」「…ことも」は、確かめることを指していて、当てない。1つ目の組が、品物まで
 */
const TICKS_THESE = /^((?!.*(?:[るいただん]|」\s*)か(?:どうか)?.*(?:だけ|のみ)).*(?<!か|こと)(?:だけ|のみ))(?:を|は|も)?\s*[^「」をがはに]{0,8}チェックする$|^(.*(?<!か|こと|で|に))(?:は|も)\s*チェックする$/;
/** 画面の様子を言い切る文か（「を」で相手を書いた文や、「…が」が行き先の説明の文は、操作） */
const claims = (t: string): boolean => {
  const then = t.match(CONDITIONAL)?.[1];
  if (then !== undefined) return claims(then);
  return !INTO_DESCRIBED.test(t) && (CLAIM_END.test(t) || CLAIM_EN.test(t) || (QUOTED_SUBJECT.test(t) && !PRESS.test(t) && !/(?:と|を)\s*(?:入力|記入)(?:する)?$|チェック(?:する|を\s*(?:入れる|付ける|つける|外す))$/.test(t)));
};

/**
 * 「…すること」の「こと」を外す。手順（人がする）のことも、画面の決まり（画面がする）のこともあるので、推測しない。
 * 相手を「を」「に」で書いた、手でする動きなら操作、画面の様子なら確かめ（「こと」を残す）、ほかは refuse で止める
 */
function withoutKoto(t: string, refuse: (act: string) => never): string {
  const said = t.match(/^(.*[うくぐすつぬぶむる])こと$/s)?.[1];
  if (said === undefined) return t;
  // 「チェックを入れておくこと」は、「チェックを入れること」と同じ
  const act = plainEnding(said);
  // 打ち消し（「押さないこと」）と、2つの操作を書いた文は、このあとの決まりで止める
  if (claims(act) || SCREEN_DOES.test(act)) return t;
  return BY_HAND.test(act) && !BY_ITSELF.test(act) && !WHEN.test(act) && !/(?<!に)は/.test(act) ? act : refuse(act);
}

/**
 * 1つの手順の文を読む。規則は、文末をそろえた文（t）に当てる。後ろの（注）は、規則に当てる前に外す。
 * 注を外すと別の所を見てしまうもの（画面の様子の確かめ、押す要素の説明）には、注の付いた文（noted）を使う
 */
function parseMasked(text: string, body: string, restore: (s: string) => string): Step {
  const written = body.replace(/[。.]$/, '');
  const [, core, note] = written.match(/^(.*?\S)\s*(（[^（）]*）|\([^()]*\))?$/s) ?? [written, written, undefined];
  const t = withoutKoto(plainEnding(core), (act) => refuseKoto(text, restore(act)));
  const noted = note === undefined ? t : t + written.slice(core.length);
  let m: RegExpMatchArray | null;

  // 明示的な検証
  if ((m = written.match(/^(?:確認|検証|期待|expect|assert|verify)\s*[:：]\s*(.+)$/is))) return parseAssertion(text, m[1]);

  // 「〜していることを確認する」は、確かめ（動作の語がないので、下まで落ちると、文中の語に近い要素のクリックになる）
  const checked = t.match(/^(.+?)(?:(こと)|(?<=[るいた])の|(?<=[るいた])か(?:どうか)?)\s*(?:を|も)?\s*(?:目視で?)?(?:(?:確認|検証|チェック)(?:する)?|確かめる)$/);
  const claim = checked ? checked[1] + (checked[2] === 'こと' ? 'こと' : '') : t.match(/^(?:check|verify|confirm|ensure|make\s+sure|assert)\s+(?:that|if|whether)\s+(.+)$/i)?.[1];

  // 「…して、…まで待つ」は、待つ手順の書き方を案内する（parseWait）
  if (JOINED.test(t)) onlyOne(text, '動作');
  if (!/まで.*待[つっ]/.test(t) && (CHAINED.test(t) || CHAINED_PLAIN.test(t) || CHAINED_EN.test(t))) onlyOne(text, '動作');
  // 「Check "…" is checked」は、✓を入れる文にも、確かめにも読める
  if (!claim && t.match(new RegExp(`^check\\s+(?:the\\s+)?${QUOTE}(?:\\s+(?:checkbox|button|link|box|option|field|tab|item|switch|toggle))?\\s+(.+)$`, 'i'))?.[1].match(new RegExp(`^(?:${COPULA_EN.source})`, 'i'))) throw new Error(`操作なのか、確かめなのか、読めません: ${text}（✓を入れるなら「Check "…"」、確かめるなら「Verify that ${restore(t).replace(/^check\s+/i, '')}」と書く）`);
  const seen = t.match(/^(?:verify|confirm|ensure|make\s+sure|assert)\s+(?!(?:you|i)\b)(.+)$/i)?.[1];
  if (!claim && seen && COPULA_EN.test(seen)) return parseAssertion(text, seen + (note ?? ''));
  if (claim && ACTS_FIRST.test(claim)) onlyOne(text, '動作');
  if (claim) return parseAssertion(text, claim + (note ?? ''));
  if (/\S\s*(?:を|も)\s*(?:目視で?)?(?:(?:確認|検証)(?:する)?|確かめる)$/.test(t)) {
    const what = restore(t).replace(/\s*(?:を|も)\s*(?:目視で?)?(?:確認|検証|確かめる)(?:する)?$/, '');
    throw new Error(`何を確かめるのか分かりません: ${text}（押すなら「「${asWritten(text)}」をクリック」、確かめるなら「「…」と表示されている」か「確認: ${what}が…になっている」と書く）`);
  }
  refuseNegated(text, t);
  const held = parseHeld(text, t);
  if (held) return held;
  const hold = parseHold(text, t) ?? parseSlide(text, t, restore);
  if (hold) return hold;
  // 「「a.pdf」を「添付」にアップロードする」は、ドラッグより先に読む（「…にドロップする」は、ドラッグ）
  const drag = parseDrag(text, t);
  if (drag) return drag;
  refuseUnsupported(text, t, noted, restore);

  // 待つ手順（「」の中の語がほかの規則に当たらないように、先に読む）
  // 注に書いた数（「（最大60秒）」）は読まないので、上限を書いたつもりの文は、書き方を案内する
  if (/待つ$/.test(t) && /\d/.test((note ?? '').normalize('NFKC'))) refuseWait(text);
  const wait = parseWait(text, t);
  if (wait) return wait;

  // ブラウザのダイアログ（「次の入力ダイアログに「花子」と入力する」が入力の手順に読まれないように、先に読む）
  const dialog = parseDialog(text, t, restore);
  if (dialog) return dialog;
  if (/^URL\s*の\s*(?:末尾|最後|終わり|先頭|パス|ホスト|クエリ|一部)\s*(?:が|に|は)/i.test(t)) refuseUrl(text);
  // 聞く形（「…になっているか」「…は押せるか？」）は、言い切る形にして読む。注の付いた文の注は、規則では確かめられないので、モデルが判定する
  const asking = /(?:か(?:どうか)?)?\s*[?？]$|か(?:どうか)?$/;
  const asked = basicForm(asking.test(core) ? plainEnding(core.replace(asking, '')) : t);
  const url = parseUrlCheck(text, t) ?? (note === undefined ? parseUrlCheck(text, asked) : undefined);
  if (url) return url;
  // 要素の状態と欄の値（「…が押せない」がクリックに読まれないように、先に読む）
  const state = note === undefined ? parseState(text, t) ?? parseState(text, asked) : undefined;
  if (state) return state;
  // 画面の様子を言い切る文（「入力エラーが表示されていない」「「削除」がある」）は、動作の語が入っていても、操作ではなく確かめ
  const then = asked.match(CONDITIONAL)?.[1];
  if (then !== undefined ? !claims(then) && (!THEN_BY_HAND.test(then) || BY_ITSELF.test(then)) : !INTO_DESCRIBED.test(asked) && INTO_UNCLEAR.test(asked)) refuseUnclear(text, restore(t));
  if (CHOOSES_NOT.test(asked)) throw new Error(`操作なのか、確かめなのか、読めません: ${text}（切り替えるなら「「…」にチェックを入れる」か「「…」のチェックを外す」、確かめるなら「確認: …」と書く）`);
  if (claims(asked)) {
    // 「が」があるだけで画面の様子と読むと、「在庫がある商品だけチェックする」が、何もせずに通る
    const look = plainLook(asked).replace(/チェック$/, 'チェックする');
    const these = look.match(TICKS_THESE);
    if (these) {
      const ticked = parseMasked(text, (look === t ? `${these[1] ?? these[2]}をチェックする` : look) + (note ?? ''), restore);
      return ticked?.kind === 'check' ? ticked : refuseUnclear(text, restore(t));
    }
    // 「…で始まっている」のように、いまの様子を言い切る文は、モデルが判定する
    if (/^URL\s*(?:が|に|は)\s*[「『"]?(?:\/|https?:)/i.test(restore(t)) && !/(?:[てで]いる|である|表示される)(?:こと)?$/.test(t)) refuseUrl(text);
    if (ACTS_FIRST.test(t)) onlyOne(text, '動作');
    return parseAssertion(text, note === undefined && asking.test(core) ? asked : written);
  }
  refuseOthers(text, t);
  // 戻る・読み込み直す・ファイルを送る（「ブラウザの戻るボタンを押す」がクリックに読まれないように、先に読む）
  // ブラウザのボタンは「」で書くこともあるので、「」の中身を戻した文で見る
  const plain = restore(t);
  // 「前の画面に戻る（3回）」。注を落として読むと、1回だけになる
  const count = note === undefined ? '' : restore(note).normalize('NFKC').slice(1, -1).trim();
  if (/[回度]$/.test(count) && severalNoted(count)) refuseTimes(text);
  if (/^(?:(?:ひとつ|1つ)?前の(?:画面|ページ)に\s*戻る|ブラウザ(?:で|の|を)?\s*(?:戻る|バック(?:する)?)|ブラウザの\s*[「『]?戻る[」』]?\s*(?:ボタン)?\s*を\s*(?:押す|(?:クリック|タップ)(?:する)?)|(?:go|navigate)\s+back)$/i.test(plain)) {
    if (/度$/.test(count) && SEVERAL.test(count)) refuseTimes(text);
    return { kind: 'back', text };
  }
  if (/^(?:(?:画面|ページ|ブラウザ)を\s*(?:読み込み直す|再読み込み(?:する)?|更新(?:する)?|リロード(?:する)?)|(?:再読み込み|リロード)(?:する)?|ブラウザの\s*[「『]?(?:再読み込み|更新|リロード)[」』]?\s*(?:ボタン)?\s*を\s*(?:押す|(?:クリック|タップ)(?:する)?)|(?:reload|refresh)(?:\s+the\s+page)?)$/i.test(plain)) return { kind: 'reload', text };
  if ((m = t.match(new RegExp(`^(.+?)\\s*(?:で|に|へ|から)\\s*${quoted}\\s*を\\s*(?:アップロード|添付|選んで送)(?:する)?$`)))) return { kind: 'upload', text, target: m[1], value: m[2] };
  if ((m = t.match(new RegExp(`^${quoted}\\s*を\\s*(.+?)\\s*(?:に|へ)\\s*(?:アップロード|添付)(?:する)?$`)))) return { kind: 'upload', text, target: m[2], value: m[1] };
  if ((m = t.match(new RegExp(`^(?:upload|attach)\\s+${quoted}\\s+(?:to|into|in|with)\\s+(.+)$`, 'i')))) return { kind: 'upload', text, target: m[2], value: m[1] };

  // 英語の書き方。「In the "…" section, click "…"」「For "…", click "…"」は、「Click "…" in the "…" section」「Click "…" for "…"」と同じ
  if ((m = t.match(new RegExp(`^(in|on|under|within|from|for|next\\s+to|beside)\\s+((?:the\\s+)?(?:(?:row|card|item|line)\\s+(?:(?:for|with|of|named|containing)\\s+(?:the\\s+)?)?)?${QUOTE}(?:\\s+\\w+)?)\\s*,\\s*(?:click|press|tap|open)\\s+(?:on\\s+)?((?:the\\s+)?${QUOTE}(?:\\s+(?:button|link|icon|tab|checkbox|menu))?)(\\s+(?:in|on|for|next\\s+to)\\s+(?:the\\s+)?(?:row\\s+(?:for|with|of)\\s+)?${QUOTE}(?:\\s+row)?)?$`, 'i')))) return { kind: 'click', text, target: `${m[3]}${m[4] ?? ''} ${m[1].toLowerCase()} ${m[2]}` };
  if ((m = t.match(new RegExp(`^(?:type|enter|fill in)\\s+${quoted}\\s+(?:in|into)\\s+(.+)$`, 'i')))) return { kind: 'fill', text, target: m[2], value: m[1] };
  if ((m = t.match(new RegExp(`^fill\\s+(.+?)\\s+with\\s+${quoted}$`, 'i')))) return { kind: 'fill', text, target: m[1], value: m[2] };
  if ((m = t.match(/^clear\s+(.+\s(?:field|box|input|textbox|textarea))$/i))) return { kind: 'fill', text, target: m[1], value: '' };
  // 「Set focus to "…"」は、欄を押すだけ
  if ((m = t.match(new RegExp(`^(?:set|change|move)\\s+(?:the\\s+)?focus\\s+to\\s+(.+)$`, 'i')))) return { kind: 'click', text, target: m[1] };
  if ((m = t.match(new RegExp(`^(?:set|change)\\s+(.+?)\\s+to\\s+${quoted}$`, 'i')))) {
    if (new RegExp(QUOTE).test(m[1]) || /\b(?:field|box|input|textbox|textarea|dropdown|combobox)$/i.test(m[1]) || /^[\d\s.,:/-]+$/.test(restore(m[2]))) return { kind: 'fill', text, target: m[1], value: m[2] };
    // 「Change the view to "List"」は、欄ではなく、タブやボタンのこと。「Set the status to "Closed"」は、欄のことも、同じ名前のタブのこともあるので、決めない
    if (/\b(?:view|tab|layout)$/i.test(m[1])) return { kind: 'click', text, target: `"${m[2]}"` };
    const field = restore(m[1]).replace(/^the\s+/i, '');
    throw new Error(`どの欄のことか分かりません: ${text}（欄の名前も引用符で囲んで「Set "${field}" to "${restore(m[2])}"」と書く。その名前のタブやボタンを押すなら「Click "${restore(m[2])}"」）`);
  }
  if ((m = t.match(new RegExp(`^(?:select|choose)\\s+${quoted}\\s+(?:in|from|for)\\s+(.+)$`, 'i')))) return { kind: 'select', text, target: m[2], value: m[1] };
  if ((m = t.match(/^uncheck\s+(.+)$/i))) return { kind: 'check', text, target: m[1], checked: false };
  // 「Check "…" if it is not checked」「Check "…" so you get mail」の後ろは、理由や前提
  if ((m = t.match(new RegExp(`^check\\s+(.+?)(?:\\s+(?:if|so)\\b(?!.*${QUOTE}).*)?$`, 'i')))) {
    const how = ticks(m[1]);
    if (how === 'look') refuseTick(text, true);
    return { kind: 'check', text, target: m[1], checked: true, ...(how === 'either' && { maybeLook: true }) };
  }
  // 開く先が URL かパス（か、それを入れた変数）のときだけ、移動とみなす（「open menu」は、メニューを押す手順）
  if ((m = t.match(/^(?:go to|open|navigate to|visit)\s+((?:\/|[a-z][\w+.-]*:|\{\{)\S*)$/i))) return { kind: 'goto', text, url: m[1] };
  if ((m = t.match(/^press\s+(?:the\s+)?(.+?)(\s+key)?$/i))) {
    const key = keyOf(m[1]);
    if (key) return { kind: 'press', text, key };
    if (m[2]) unknownKey(text, restore(m[1]));
  }
  if ((m = t.match(/^(?:hover(?:\s+(?:over|on))?|mouse\s*over|move\s+(?:the\s+)?(?:mouse|cursor|pointer)\s+(?:over|onto|to))\s+(.+)$/i))) return { kind: 'hover', text, target: m[1] };
  if ((m = t.match(/^(double|right)[\s-]*click\s+(?:on\s+)?(.+)$/i))) return { kind: 'click', text, target: m[2], how: m[1].toLowerCase() as ClickHow };

  // 入力: 「メールアドレスに「a@b」と入力」「メールアドレス欄へ a@b を入力」
  if ((m = t.match(new RegExp(`^(.+?)\\s*(?:に|へ|の欄に|欄に)\\s*${quoted}\\s*(?:と|を)?\\s*(?:入力|記入|タイプ|入れる|書く|打つ|打ち込む|貼り付け|ペースト)`)))) {
    if (severalFields(m[1])) onlyOne(text, '入力する欄');
    noMore(text, t, m);
    return { kind: 'fill', text, target: m[1], value: m[2] };
  }
  // 「確認のためもう一度「abc」を入れる」（「に」がなく、値の前に欄の説明がくる）
  if ((m = t.match(new RegExp(`^(.+?)\\s*${quoted}\\s*(?:と|を)\\s*(?:入力|記入|入れる)(?:する)?$`)))) {
    if (SEVERAL_VALUES.test(m[1])) onlyOne(text, '入力する値');
    if (severalFields(m[1])) onlyOne(text, '入力する欄');
    return { kind: 'fill', text, target: m[1], value: m[2] };
  }
  // 「社員番号を「9999」にする」「個数を「3」にする」
  if ((m = t.match(new RegExp(`^(.+?)\\s*を\\s*(?:${QUOTE}\\s*から\\s*)?${quoted}\\s*に\\s*${CHANGE}$`))))
    return { kind: 'fill', text, target: m[1], value: m[2] };
  // 「「数量」を「3」まで増やす」「「大人」を2人に増やす」は、その数にすること
  if ((m = t.match(new RegExp(`^(.+?)\\s*を\\s*(?:${quoted}|([0-9０-９][0-9０-９,.]*)\\s*${COUNTER}?)\\s*(?:に|まで)\\s*${STEP_BY}$`)))) return { kind: 'fill', text, target: m[1], value: m[2] ?? m[3].normalize('NFKC') };
  // 「「大人」を2人にする」も、数を入れる（「表示を3列にする」は、ボタンのことがあるので、欄の名前を「」で書いたときだけ）
  if ((m = t.match(new RegExp(`^(.*${QUOTE}\\s*(?:の?(?:欄|数|人数|個数|数量))?)\\s*を\\s*([0-9０-９][0-9０-９,.]*)\\s*${COUNTER}\\s*に\\s*${CHANGE}$`)))) return { kind: 'fill', text, target: m[1], value: m[2].normalize('NFKC') };
  if ((m = t.match(new RegExp(`^(.+?)\\s*を\\s*([0-9０-９][0-9０-９,.]*)\\s*に\\s*${CHANGE}$`)))) return { kind: 'fill', text, target: m[1], value: m[2].normalize('NFKC') };
  if ((m = t.match(new RegExp(`^${quoted}\\s*を\\s*(.+?)\\s*(?:に|へ)\\s*(?:入力|記入)`)))) return noMore(text, t, m), { kind: 'fill', text, target: m[2], value: m[1] };
  if ((m = t.match(/^(.+?)\s*(?:に|へ)\s+(\S+)\s+(?:を|と)\s*(?:入力|記入)/) ?? t.match(/^(.+?)\s*(?:に|へ)\s*([!#-&(-~]+)\s*(?:を|と)\s*(?:入力|記入)/))) return noMore(text, t, m), { kind: 'fill', text, target: m[1], value: m[2] };
  // 「空欄にする」は、欄の名前を「」で1つだけ書いたもの
  if ((m = t.match(/^(.+?)\s*(?:を|の内容を)\s*(?:空に|クリア)(?:する)?$/) ?? t.match(new RegExp(`^(${QUOTE}(?:\\s*(?:の\\s*)?(?:入力)?欄)?)\\s*(?:の\\s*(?:値|内容)\\s*)?を\\s*空欄に(?:する)?$`)))) return { kind: 'fill', text, target: m[1], value: '' };

  // 選択を外す（「選択」の規則に当たると、選ぶ手順になる）
  if ((m = t.match(/^(.+?)\s*(?:の|を)\s*選択\s*(?:を|から)?\s*(?:解除(?:する)?|外す|はずす)$/))) return { kind: 'check', text, target: m[1], checked: false, loose: true };
  // 選択: 「都道府県で「東京都」を選択」「「代金引換」を選ぶ」
  if ((m = t.match(new RegExp(`^(.+?)\\s*(?:で|から|の|に)[、,]?\\s*${quoted}\\s*を?\\s*(?:選択|選ぶ|選ん(?!だ)|指定)`)))) {
    if (SEVERAL_VALUES.test(m[1])) onlyOne(text, '選ぶ値');
    if (severalFields(m[1])) onlyOne(text, '選ぶ欄');
    noMore(text, t, m);
    return { kind: 'select', text, target: m[1], value: m[2] };
  }
  if ((m = t.match(new RegExp(`^${quoted}\\s*を\\s*(?:選択|選ぶ|選ん(?!だ))`)))) return noMore(text, t, m), { kind: 'select', text, target: '', value: m[1] };

  const check = parseCheck(text, t);
  if (check) return check;

  // ダブルクリック・右クリック。文がその動作で終わるときだけ（「行の右クリックメニューをクリック」は、メニューを押す手順）
  if ((m = t.match(/^(.+?)\s*(?:を|の上で|で)?\s*(ダブル|右)\s*(?:ボタンで\s*)?(?:クリック|タップ)(?=$|する|し|、|,|，|。|\s*[（(])/))) {
    noMore(text, t, m);
    return { kind: 'click', text, target: m[1], how: m[2] === '右' ? 'right' : 'double' };
  }

  // キー操作・遷移・ホバー（待つ手順は、先頭の parseWait で読む）
  if ((m = t.match(new RegExp(`^(?:${quoted}|([^「」『』]+?))\\s*キー\\s*を\\s*押す\\s*(?:（[^）]*）)?$`)))) {
    const name = restore(m[1] ?? m[2]);
    const key = keyOf(name);
    if (key) return { kind: 'press', text, key };
    // 英字のキーの名前の書き誤り（Delet）を、似た名前のボタンのクリックにしない。「合言葉キー」のような名前は、押す要素とみなす
    if (/^[\x20-\x7e]+$/.test(name)) unknownKey(text, name);
  }
  if ((m = t.match(/^(Enter|Return|エンター|リターン|Escape|Esc|エスケープ|Backspace|バックスペース|[上下左右]矢印)\s*を\s*押す\s*(?:（[^）]*）)?$/i))) return { kind: 'press', text, key: keyOf(m[1])! };
  if ((m = t.match(/^(\S(?:[^「」『』]*\S)?)\s*を\s*押す$/)) && PLAIN_KEY.test(m[1].normalize('NFKC'))) {
    const key = keyOf(m[1]);
    if (key) return { kind: 'press', text, key };
  }
  // 「」で囲んだ URL やパスは、その名前の要素ではなく、開く先
  if ((m = t.match(new RegExp(`^${quoted}\\s*(?:を|に|へ)?\\s*(?:開く|移動(?:する)?|アクセス(?:する)?)$`))) && /^(?:https?:\/\/|\/)\S*$/i.test(restore(m[1]))) return { kind: 'goto', text, url: m[1] };
  // URL の後ろに空白を入れない書き方（「/cartを開く」）でも、「を」を URL に入れない
  if ((m = t.match(/^(https?:\/\/\S+?|\/\S*?)\s*(?:を|に|へ)?\s*(?:開く|移動|アクセス|戻る)/))) return noMore(text, t, m), { kind: 'goto', text, url: m[1] };
  if ((m = t.match(new RegExp(`^(.+?)\\s*(?:の上)?\\s*(?:に|へ|を|で)\\s*${HOVER}`)))) return noMore(text, t, m), { kind: 'hover', text, target: m[1] };

  refuseClick(text, t, plain, noted, restore);
  const looked = lookedAt(text, t, note, restore);
  if (looked) return looked;
  const verb = unknownVerb(t);
  return { kind: 'click', text, target: stripVerb(noted), ...(verb !== undefined && { verb }) };
}

/**
 * 押す手順と読んだ文のうち、見る・確かめるだけの文（「「削除」ボタンを確認して」「「削除」ボタンの確認」）は、押さない。言い切りの形（「…を確認する」）で読み直して、
 * 操作（「…をチェックして」）や確かめ（「…と表示されていることを確認して」）と読めれば、それにする。押す手順と読んだ文にだけ当てるので、ほかの読み方や、止まる文は変わらない
 */
function lookedAt(text: string, t: string, note: string | undefined, restore: (s: string) => string): Step | undefined {
  const said = plainLook(t);
  const again = said === t ? undefined : parseMasked(text, said + (note ?? ''), restore);
  if (again && again.kind !== 'click') {
    // 「一番安いのをチェックして」の「の」は、もののこと。確かめと読むと、何もせずに通る
    if (again.kind.startsWith('expect') && /の\s*(?:を|も)\s*[^\s「」をも]*チェック(?:する)?$/.test(said)) refuseUnclear(text, asWritten(text));
    return again;
  }
  if (ONLY_LOOKS.test(said)) refuseUnclear(text, asWritten(text));
  return undefined;
}

/** 手順の文から、文の終わりの「。」と、後ろの（注）を除いたもの。「その名前の要素なら」の案内に使う */
const asWritten = (text: string) => text.trim().replace(/[。.]$/, '').replace(/\s*(?:（[^（）]*）|\([^()]*\))$/, '');

/** しない手順を止める（「「削除」を押さない」「「削除」をクリックしないでください」）。そのまま読むと、反対の操作になる */
function refuseNegated(text: string, t: string): void {
  const act = t.replace(/こと$/, '');
  const state = /(?:が|は)[^をに]*$/.test(act.replace(new RegExp(`^${QUOTE}\\s*(?:の\\s*チェック)?(?:に)?は`), '')) && !/(?:クリック|タップ|押|選択|選)/.test(act);
  if (((NOT_DO.test(t) || NOT_DO.test(act)) && !state) || /^(?:don['’]t|do\s+not|never)\s/i.test(t)) {
    throw new Error(`「しない」手順は書けません: ${text}（しない手順は、書かなければよい。押せないことを確かめるなら「…が押せない」、チェックがないことは「…にチェックが入っていない」と書く）`);
  }
}

function refuseKoto(text: string, act: string): never {
  // 書き直しの例は、そのまま書いて操作として読めるものだけを示す（「「氏名」を「原」とする」は、欄を押すだけの手順になる）
  let ok = false;
  try {
    const step = parseStep(act);
    ok = (!step.kind.startsWith('expect') || ('timeoutMs' in step && step.timeoutMs !== undefined)) && !(step.kind === 'click' && !PRESS.test(act) && (act.match(/[「『]/g) ?? []).length > 1);
  } catch {}
  throw new Error(`操作なのか、確かめなのか、読めません: ${text}（操作なら、「こと」を付けずに${ok ? `「${act}」や` : '、'}「「…」をクリック」「「…」に「値」と入力」「「…」にチェックを入れる」と書く。確かめるなら「確認: …が表示されている」と、いまの画面の様子を書く）`);
}

/** ✓を入れるのか、見て確かめるのか、読めない文（「「通知」の状態をチェックする」「Check the status of "…"」） */
function refuseTick(text: string, english: boolean): never {
  throw new Error(`操作なのか、確かめなのか、読めません: ${text}（${english ? '✓を入れるなら「Check the "…" checkbox」、確かめるなら「Verify that "…" is checked」「"…" is displayed」' : 'チェックを入れるなら「「…」にチェックを入れる」、確かめるなら「「…」にチェックが入っている」「確認: …が表示されている」'}と書く。その名前のボタンなら「「${asWritten(text)}」をクリック」）`);
}

/** 受け取らないことや使わないことを、選ぶ文にも読めるもの（「お知らせを受け取らない」「ログインしたままにしない」）。画面の様子とだけ読むと、何もせずに通る */
const CHOOSES_NOT = /^[^はが]+を\s*(?:受け取ら|受信し|購読し|表示し|送ら|送信し|許可し|同意し|共有し|公開し|保存し|通知し|使わ|使用し|利用し|参加し|希望し|登録し|記憶し)ない$|(?:まま|状態)に(?:は)?しない$/;
function refuseUnclear(text: string, plain: string): never {
  throw new Error(`操作なのか、確かめなのか、読めません: ${text}（押すなら「「…」をクリック」、確かめるなら「確認: …が表示されている」と、いまの画面の様子を書く。その名前の要素なら「「${plain}」をクリック」）`);
}

/** 後ろの（注）の数が、2つ以上か。2けたの「度」は、角度や温度（「「回転」をクリック（90度）」） */
const severalNoted = (n: string) => SEVERAL.test(n) && !/[0-9]{2}\s*度$/.test(n);

function refuseTimes(text: string): never {
  throw new Error(`回数や、2つ以上の増減は書けません: ${text}（1手順に1回なので、同じ手順を回数だけ並べて書く。数を入れる欄があるなら「「数量」に「3」と入力」と書く）`);
}

/** 1回の操作ではできない文（2回以上、できない操作）を止める。そのまま読むと、1回だけの操作になる。回数は、後ろの（注）にも書かれる */
function refuseUnsupported(text: string, t: string, noted: string, restore: (s: string) => string): void {
  // 2つ以上の増減と、2回以上の操作（「「大人」を2人増やす」「「+」を「3回」クリック」「3回「+」をクリック」）
  const halves = [t, noted].map((x) => x.normalize('NFKC'));
  const several = (n: string | undefined, isNote = false) => n !== undefined && (isNote ? severalNoted : (x: string) => SEVERAL.test(x))(restore(n).normalize('NFKC').trim());
  const times = halves[0].match(QUOTED_TIMES)?.[1];
  if (AMOUNTS.some((re) => halves.some((half, i) => several(half.match(re)?.[1], i === 1 && noted !== t))) || (times !== undefined && /[回度]$/.test(restore(times)) && several(times)) || TIMES_EN.test(t) || REPEATED.test(t)) refuseTimes(text);
  const onField = t.match(KEY_ON_FIELD);
  if (onField && keyOf(restore(onField[1]).replace(/^「(.+)」$/, '$1')) && (onField[2] || PLAIN_KEY.test(onField[1].normalize('NFKC')) || /^(?:Enter|Return|エンター|リターン|Escape|Esc|エスケープ|タブ)$/i.test(onField[1]))) throw new Error(`キーを送る欄は書けません: ${text}（「Enterキーを押す」とだけ書く。直前の手順で入力した欄に送る。ほかの欄に送るなら、先にその欄をクリックする）`);
  if (/^(?:ダブル|右)\s*(?:クリック|タップ)(?:する)?$|^(?:double|right)[\s-]*click$/i.test(t)) throw new Error(`どこを押すのか分かりません: ${text}（「「…」をダブルクリック」「「…」を右クリック」と書く）`);
  if (UNSUPPORTED.test(t) || /^(?:middle|shift|ctrl)[\s-]*click\b|^(?:scroll|swipe)\b/i.test(t)) {
    throw new Error(`対応していない操作です: ${text}（スワイプ・ピンチや、回数を決めた長押しなどはできない。スクロールは、操作や確かめの前に自動でするので要らない。その名前の要素を押すなら「「…」をクリック」）`);
  }
}

/** URL の確かめのつもりで、読める形になっていない文を止める（「URLをコピー」は、画面の要素を押す手順） */
function refuseUrl(text: string): never {
  throw new Error(`URL の確かめとして読めません: ${text}（書けるのは「URLが「/cart」を含む」「URLが「/cart」になっている」の形。画面を開くなら「/cart を開く」）`);
}

/** チェックボックスと切り替えを、書いた状態にする文（「「規約」にチェックを入れる」「「通知」をOFFにする」）。チェックの語があるのに、向きが読めない文は止める */
function parseCheck(text: string, t: string): Step | undefined {
  const mark = 'チェック(?:マーク)?';
  const to = '(?:\\s*に\\s*(?:する|切り替える|変える|(?:変更|設定)(?:する)?)?)?$';
  const re = (body: string) => new RegExp(`^(.+?)\\s*${body}`, 'i');
  const step = (m: RegExpMatchArray, checked: boolean): Step => {
    if (/^(?:すべて|全て|全部|各|それぞれ)の?\s*(?:チェックボックス|チェック|項目|欄|選択肢|行)$/.test(m[1])) throw new Error(`チェックする対象が1つに決まりません: ${text}（1手順に1つずつ、名前を書く。まとめて選ぶボタンがあるなら「「すべて選択」をクリック」）`);
    return { kind: 'check', text, target: m[1], checked };
  };
  let m = t.match(re(`(?:の|に)?\\s*${mark}を\\s*(?:外す|はずす|解除|消す|取る|取り消す|取り除く)`));
  if (m) return noMore(text, t, m), step(m, false);
  m = t.match(re(`(?:を|の${mark}を)\\s*(?:${OFF}|(?:未チェック|未選択|非選択|${mark}(?:なし|を外した|の(?:ない|外れた)))(?:の?状態)?)${to}`)) ?? t.match(re('を\\s*アンチェック(?:する)?$'));
  if (m) return step(m, false);
  m = t.match(re(`(?:に|の)?\\s*${mark}(?:を入れる|を付ける|をつける|する|ボックスを${ON}にする)?$`)) ?? t.match(re(`(?:を|の${mark}を)\\s*(?:${ON}|(?:${mark}(?:済み?|あり|を(?:入れた|付けた|つけた)|した))(?:の?状態)?)${to}`));
  // 「…をチェックする」は、見て確かめる文にも読める（「…にチェックする」「…にチェックを入れる」は、読めない）
  if (m && !new RegExp(`に\\s*[^をがはもに]{0,8}${mark}(?:する)?$`).test(t) && /チェック(?:する)?$/.test(t)) {
    const how = ticks(m[1]);
    if (how === 'look') refuseTick(text, false);
    return { ...step(m, true), ...(how === 'either' && { maybeLook: true }) } as Step;
  }
  if (m) return step(m, true);
  if (new RegExp(`${mark}\\s*(?:を|は|も)|[をの]\\s*(?:${ON}|${OFF})\\s*(?:に|へ)`, 'i').test(t) && !PRESS.test(t)) throw new Error(`どのチェックを、入れるのか外すのか、読めません: ${text}（「「…」にチェックを入れる」か「「…」のチェックを外す」と書く。入れない手順は、書かなければよい）`);
  return undefined;
}

/**
 * ほかの規則に当たらなかった文のうち、押す操作のつもりと読めないものを止める。
 * 読めない文をクリックにすると、文中の語に近い要素を押してしまう（「次の確認ダイアログをキャンセルする」で、画面の「キャンセル」を押す）
 */
function refuseClick(text: string, t: string, plain: string, noted: string, restore: (s: string) => string): void {
  if (/^URL\s*(?:が|に|は|を\s*[「『"]?(?:\/|https?:))/i.test(plain)) refuseUrl(text);
  const next = t.match(PRESSES_FIRST)?.[1];
  if (next !== undefined) {
    // 「「一覧へ」を押して一覧に戻る」「「キャンセル」を押してキャンセルする」は、押すことを言い直しただけ
    const name = restore(t.match(new RegExp(QUOTE))![0]);
    const again = (next.match(/[一-龠]{1,}|[ァ-ヴー]{2,}/g) ?? []).some((w) => !/^(?:確認|押|選|入力|選択)$/.test(w) && name.includes(w));
    if (/ダイアログ|アラート|確認/.test(next) && /キャンセル|OK/i.test(next)) throw new Error(`1つの手順に、動作が2つ以上あります: ${text}（ブラウザのダイアログへの答えは、押す手順の前に「次の確認ダイアログでキャンセルを押す」「次の確認ダイアログでOKを押す」と書く。画面の中に出るものなら、押す手順のあとに「「キャンセル」をクリック」と書く）`);
    if (!again) onlyOne(text, '動作');
  }
  if (FILLS_FIRST.test(t)) onlyOne(text, '動作');
  if (/(?:に|へ).*(?:と|を)\s*(?:入力|記入|タイプ|貼り付け)(?:する|る)?$/.test(t)) throw new Error(`入力する値が分かりません: ${text}（値を「」で囲んで「「備考」に「…」と入力」と書く。空にするなら「「備考」を空にする」）`);
  // 「…に「…」を設定する」「…に「…」と半角で入力する」。そのまま読むと、欄を押すだけで、値を入れずに通る
  if (new RegExp(`(?:に|へ)\\s*${QUOTE}\\s*(?:と|を|で)[^をに]*(?:入力|記入|設定|書く|書き|打つ|打ち|いれる|タイプ)(?:する|込む)?$`).test(t)) throw new Error(`入力する手順として読めません: ${text}（「「備考」に「…」と入力」と書く。選ぶ欄なら「「都道府県」で「…」を選ぶ」）`);
  if (new RegExp(`(?:で|から|の|に)\\s*${QUOTE}\\s*(?:以外|または|もしくは|あるいは|か|や).*(?:選択|選ぶ)(?:する)?$`).test(t)) {
    if (/以外/.test(t)) throw new Error(`選ぶ値が分かりません: ${text}（選ぶ値を1つ、「」で書く）`);
    onlyOne(text, '選ぶ値');
  }
  if (new RegExp(`${NEXT_DIALOG}|^次(?:の|に出る).{0,8}(?:ダイアログ|アラート|(?:ポップアップ|モーダル|ウィンドウ|ウインドウ)\\s*(?:で|では|には|を)\\s*${Q_OPEN}?(?:${MARK}|キャンセル|OK|ＯＫ|はい|いいえ|閉じる))`, 'i').test(t)) throw new Error(`ダイアログへの答えとして読めません: ${text}（ブラウザのダイアログなら「次の確認ダイアログでOKを押す」「次の確認ダイアログでキャンセルを押す」「次の入力ダイアログに「…」と入力する」と書く。画面の中に出るものなら、出たあとで「「キャンセル」をクリック」と書く）`);
  if (new RegExp(`${QUOTE}\\s*(?:と|や|、|・|および|及び)\\s*${QUOTE}\\s*を\\s*.*(?:カート|かご|入れる|追加|削除|選|押|クリック|タップ)`).test(t)) onlyOne(text, '対象');
  if (new RegExp(`${QUOTE}\\s*(?:で|を)\\s*検索(?:する)?$`).test(t)) throw new Error(`検索する文字は、先に欄に入れます: ${text}（「検索欄に「…」と入力」と「検索ボタンを押す」に分ける。その名前の要素を押すなら「「…」をクリック」）`);
  // 英語の文は、様子を言う言葉や打ち消しがあれば、押す操作ではない（「I should not see "Delete"」で「Delete」を押していた）
  if (/^[\x00-\x7f\uE000-\uF8FF]+$/.test(t.replace(new RegExp(QUOTE, 'g'), '')) && !NAME_EN.test(t) && (COPULA_EN.test(t.replace(EN_ROW_WITH, '$1')) || NOT_PRESS_EN.test(t) || LOOKS_EN.test(t) || new RegExp(`^(?:the\\s+)?${QUOTE}(?!(?:\\s+(?:button|link|tab|icon|menu|item|option|checkbox|card|image|row|cell))?(?:\\s*$|\\s+(?:in|on|of|for|at|under|near|next|from|inside)\\s))`, 'i').test(t))) {
    throw new Error(`何をする手順か読めません: ${text}（書けるのは「Click "…"」「Check "…"」「Uncheck "…"」「Set "…" to "…"」や、「"…" is displayed」「Verify that …」の形。その名前の要素なら「Click "${plain.replace(/^(?:click|press|tap|hit)\s+(?:on\s+)?/i, '').replace(/"/g, '')}"」）`);
  }
  const key = /(?:ボタン|リンク|タブ|メニュー|アイコン|項目)\s*を\s*(?:クリック|タップ|押)/.test(t) ? null : t.match(BY_KEY);
  if (key) throw new Error(`キーを使う手順として読めません: ${text}（「${restore(key[1] ?? 'Enter').replace(/\s*キー$/, '')}キーを押す」とだけ書く。直前の手順で入力した欄に送る）`);
  // 「「…」は…」も、相手が「を」でなければ、操作とは決められない
  const said = basicForm(t);
  if (NOT_ASKED.test(said) || (new RegExp(`^${QUOTE}\\s*(?:の?\\s*[^\\s「」をがはに]{0,12}\\s*)?は[^を]*$`).test(t) && !PRESS.test(t)) || (HAPPENING.test(said.match(CONDITIONAL)?.[1] ?? said) && !PRESS.test(t))) refuseUnclear(text, plain);
  // 様子を（注）で書いただけの文（「「削除」ボタン（非表示）」）
  if (new RegExp(`^${QUOTE}\\s*(?:の?\\s*(?:ボタン|リンク|アイコン|チェックボックス|スイッチ|入力欄))?\\s*[（(]\\s*(?:非?表示|押せ(?:る|ない)|無効|有効|なし|無し|あり|有り|非?活性|グレー(?:アウト)?|灰色)\\s*[)）]$`).test(noted)) refuseUnclear(text, plain);
}

/** 要素の状態と、欄の値の確かめ（「「登録する」ボタンが押せない」「「数量」が「2」になっている」） */
function parseState(text: string, t: string): Step | undefined {
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(.+?)\s*(?:が|は)\s*(?:押せない|押せなくなる|押せなくなっている|無効(?:になっている|になる|である|だ)?|使えない|クリックできない|選べない)(?:こと)?$/))) return { kind: 'expectState', text, target: m[1], state: 'disabled' };
  if ((m = t.match(/^(.+?)\s*(?:が|は)\s*(?:押せる|押せるようになる|押せるようになっている|有効(?:になっている|になる|である|だ)?|使える|クリックできる)(?:こと)?$/))) return { kind: 'expectState', text, target: m[1], state: 'enabled' };
  if ((m = t.match(/^(.+?)\s*(?:に|の)\s*チェックが\s*(?:入っていない|ついていない|付いていない|外れる|外れた|外れている|消える|消えている)(?:こと)?$/))) return { kind: 'expectState', text, target: m[1], state: 'unchecked' };
  if ((m = t.match(/^(.+?)\s*(?:に|の)\s*チェックが\s*(?:入る|つく|付く|入った|ついた|付いた|入っている|ついている|付いている)(?:こと)?$/))) return { kind: 'expectState', text, target: m[1], state: 'checked' };
  // 欄の名前を「」で1つだけ書いたもの。「氏名と電話番号が空欄である」「入力欄が空である」は、どの欄のことか決まらないので、モデルに判定させる。
  // ただの「空」は、欄と書いたときだけ（「「カート」が空である」は、画面の様子）
  if ((m = t.match(new RegExp(`^(${QUOTE}(?:\\s*(?:の\\s*)?(?:入力)?欄)?)\\s*(?:が|は)\\s*空欄(?:(?:になっている|になる|に戻っている|に戻る|である|だ|のまま(?:である|だ)?)(?:こと)?)?$`))
    ?? t.match(new RegExp(`^(${QUOTE}\\s*(?:の\\s*)?(?:入力)?欄)\\s*(?:が|は)\\s*空白?(?:(?:になっている|になる|に戻っている|に戻る|である|だ|のまま(?:である|だ)?)(?:こと)?)?$`)))) return { kind: 'expectState', text, target: m[1], state: 'empty' };
  // 「「都道府県」に「東京都」が選択されている」は、欄の値
  if ((m = t.match(new RegExp(`^${quoted}\\s*(?:の?欄)?\\s*(?:に|で)(?:は)?\\s*${quoted}\\s*が\\s*(?:選択|選ば)(?:され|れ)て(?:いる|(?<not>いない))(?:こと)?$`)))) return { kind: 'expectText', text, value: m[2], negate: Boolean(m.groups?.not), scope: m[1], whole: true };
  if ((m = t.match(/^(.+?)\s*(?:が|は)\s*(?:オフ|選ばれていない|選択されていない)(?:になっている|である|のまま)?(?:こと)?$/))) return { kind: 'expectState', text, target: m[1], state: 'unchecked' };
  if ((m = t.match(/^(.+?)\s*(?:が|は)\s*(?:オン|選ばれている|選択されている)(?:になっている|である|のまま)?(?:こと)?$/))) return { kind: 'expectState', text, target: m[1], state: 'checked' };
  // 欄の値: 「「数量」が「2」になっている」「数量の欄が「2」になっている」。欄の名前は「」と「の欄」を外す
  if ((m = t.match(new RegExp(`^(.+?)\\s*(?:が|は|の値が|の値は)\\s*${quoted}\\s*(?:|になっている|である|だ|のまま|と入力されている|と表示されている|が入っている|が選ばれている|が選択されている|(?<not>ではない|でない|になっていない|と表示されていない|と入力されていない))(?:こと)?$`))
    ?? t.match(new RegExp(`^(.+?)\\s*に(?:は)?\\s*${quoted}\\s*(?:と|が)\\s*(?:入力される|入力された|入力されている|(?<not>入力されていない|入力されない))(?:こと)?$`)))) {
    const scope = m[1].replace(/\s*の?(?:欄|入力欄|項目)$/, '').replace(new RegExp(`^${Q_OPEN}(.+)${Q_CLOSE}$`), '$1').trim();
    if (scope && !/[「『"“]/.test(scope)) return { kind: 'expectText', text, value: m[2], negate: Boolean(m.groups?.not), scope, whole: true };
  }
  return undefined;
}

/** ブラウザのダイアログへの答えを決める手順と、ダイアログが出たことの確かめ */
function parseDialog(text: string, t: string, restore: (s: string) => string): Step | undefined {
  let m: RegExpMatchArray | null;
  // 押すボタンは「」で書くこともある。入力ダイアログへの「…と答える」は、入れる値（下の規則）
  if (new RegExp(`${NEXT_DIALOG}を\\s*(?:キャンセル|拒否|却下|中止|dismiss)(?:する)?$|${NEXT_DIALOG}を\\s*(?:閉じる|断る|取り消す)$`, 'i').test(t)) return { kind: 'dialog', text, accept: false };
  if (new RegExp(`${NEXT_DIALOG}を\\s*(?:OK|ＯＫ|承諾|承認|許可|了承|accept)(?:する)?$|${NEXT_DIALOG}を\\s*(?:受け入れる|進める)$`, 'i').test(t)) return { kind: 'dialog', text, accept: true };
  const button = new RegExp(`${NEXT_DIALOG}(?:では|で|は|には|に|の)\\s*(?:${quoted}|(キャンセル|OK|ＯＫ|はい|いいえ))\\s*(?:ボタン)?\\s*(を押す|を(?:選ぶ|選択(?:する)?)|を(?:クリック|タップ)(?:する)?|にする|する|[とで]答える)?$`, 'i');
  if ((m = t.match(button)) && !(m[1] && /答える$/.test(m[3] ?? '') && /^次(?:の|に出る)\s*入力/.test(t))) {
    const name = m[1] ? restore(m[1]).trim() : m[2];
    if (/^(?:キャンセル|いいえ|cancel|no)$/i.test(name)) return { kind: 'dialog', text, accept: false };
    if (/^(?:OK|ＯＫ|はい|yes)$/i.test(name)) return { kind: 'dialog', text, accept: true };
    if (!/答える$/.test(m[3] ?? '')) throw new Error(`ブラウザのダイアログで押せるのは、OK とキャンセルだけです: ${text}（「次の確認ダイアログでOKを押す」「次の確認ダイアログでキャンセルを押す」と書く。画面の中のダイアログなら「「${name}」をクリック」）`);
  }
  if ((m = t.match(new RegExp(`${NEXT_DIALOG}(?:に|へ|では|で|には)\\s*${quoted}\\s*(?:と|を)\\s*(?:入力|入れ|答え)`)))) return { kind: 'dialog', text, accept: true, value: m[1] };
  if ((m = t.match(/^(dismiss|cancel|accept)\s+the\s+next\s+(?:dialog|confirm(?:ation)?|prompt|alert)$/i))) return { kind: 'dialog', text, accept: m[1].toLowerCase() === 'accept' };
  if ((m = t.match(new RegExp(`^answer\\s+the\\s+next\\s+(?:prompt|dialog)\\s+with\\s+${quoted}$`, 'i')))) return { kind: 'dialog', text, accept: true, value: m[1] };
  if ((m = t.match(new RegExp(`^${quoted}\\s*(?:という|と|の)\\s*(?:確認|知らせ|アラート|ダイアログ|確認ダイアログ|入力ダイアログ)\\s*(?:が|は)\\s*(?:出る|出た|表示される|表示された|開く|開いた)(?:こと)?$`)))) return { kind: 'expectDialog', text, value: m[1] };
  const NOT_SHOWN = '(?:が|は)\\s*(?:出ない|出ていない|出なかった|表示されない|表示されていない|表示されなかった|開かない|開いていない)(?:こと)?$';
  if ((m = t.match(new RegExp(`^${quoted}\\s*(?:という|と|の)\\s*(?:確認|知らせ|アラート|ダイアログ|確認ダイアログ|入力ダイアログ)\\s*${NOT_SHOWN}`)))) return { kind: 'expectDialog', text, value: m[1], negate: true };
  if (new RegExp(`^(?:ブラウザの)?(?:確認|入力)?(?:の)?(?:ダイアログ|アラート)\\s*${NOT_SHOWN}`).test(t)) return { kind: 'expectDialog', text, value: '', negate: true };
  if ((m = t.match(new RegExp(`^(?:a\\s+|the\\s+)?dialog\\s+(?:says|said|shows|showed|appears\\s+with)\\s+${quoted}$`, 'i')))) return { kind: 'expectDialog', text, value: m[1] };
  return undefined;
}

const STATE_TEXT: Record<ElementState, string> = { disabled: 'が押せない', enabled: 'が押せる', checked: 'にチェックが入っている', unchecked: 'にチェックが入っていない', empty: 'が空欄である' };

/** オブジェクト形式の状態の確かめ（{ expect_state: 登録する, state: disabled }） */
function stateStep(target: string, state: string): Step {
  if (!(state in STATE_TEXT)) throw new Error(`state は disabled・enabled・checked・unchecked・empty のどれかで書く: ${state}`);
  const t = /^[「『"“]/.test(target) ? target : `「${target}」`;
  return { kind: 'expectState', text: `${t}${STATE_TEXT[state as ElementState]}`, target: t, state: state as ElementState };
}

/** オブジェクト形式の、値のいる操作 */
const NEEDS_VALUE = new Set(['fill', 'slide', 'type', 'select', 'upload']);
/** オブジェクト形式で、操作の名前のほかに書ける項目 */
const EXTRA_KEYS: Record<string, string[]> = {
  drag: ['to'], slide: ['value'], fill: ['value', 'with'], type: ['value', 'with'], select: ['value', 'with'], upload: ['value', 'with'], dialog: ['value'],
  wait_text: ['timeout'], wait_no_text: ['timeout'], expect_text: ['in'], expect_no_text: ['in'], expect_state: ['state'],
};

/** オブジェクト形式の wait（数だけならミリ秒。「2秒」「500ms」とも書ける） */
function waitMs(v: string): number {
  const m = v.normalize('NFKC').trim().match(/^(\d+(?:\.\d+)?)\s*(ms|ミリ秒|s|secs?|seconds?|秒|m|mins?|minutes?|分)?(?:間)?$/i);
  if (!m) throw new Error(`wait は、待つミリ秒の数か、「2秒」「500ms」の形で書く: ${JSON.stringify(v)}`);
  const unit = (m[2] ?? 'ms').toLowerCase();
  return Number(m[1]) * ({ ミリ秒: 1, 秒: 1000, 分: 60_000 }[unit] ?? EN_UNIT_MS[unit]);
}

/** オブジェクト形式の dialog の答え。読めない言葉を OK とみなすと、断るつもりの確かめに同意してしまう */
function dialogStep(v: string, value: string | undefined): Step {
  if (value !== undefined) return { kind: 'dialog', text: `次の入力ダイアログに「${value}」と入力する`, accept: true, value };
  const answer = v.normalize('NFKC').trim().replace(/^[「『"]|[」』"]$/g, '').replace(/[」』"]?\s*(?:する|を\s*(?:押す|選ぶ|選択する?|クリック(?:する)?))$/, '');
  if (/^(?:cancel|dismiss|キャンセル|いいえ|no|false)$/i.test(answer)) return { kind: 'dialog', text: '次の確認ダイアログでキャンセルを押す', accept: false };
  if (/^(?:ok|accept|はい|yes|true)$/i.test(answer)) return { kind: 'dialog', text: '次のダイアログでOKを押す', accept: true };
  throw new Error(`dialog は、ok か cancel で書く（文字を入れるなら value も書く）: ${JSON.stringify(v)}`);
}

/** YAMLのオブジェクト形式の手順を解釈する */
export function parseStepObject(o: Record<string, unknown>): Step {
  const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));
  const given = o.value ?? o.with;
  const value = str(given);
  const entries: [string, (v: string) => Step][] = [
    ['click', (v) => ({ kind: 'click', text: `${v}をクリック`, target: v })],
    ['double_click', (v) => ({ kind: 'click', text: `${v}をダブルクリック`, target: v, how: 'double' })],
    ['right_click', (v) => ({ kind: 'click', text: `${v}を右クリック`, target: v, how: 'right' })],
    ['long_press', (v) => ({ kind: 'click', text: `${v}を長押し`, target: v, how: 'long' })],
    ['slide', (v) => ({ kind: 'fill', text: `${v}を「${value}」まで動かす`, target: v, value, slide: true })],
    ['ctrl_click', (v) => ({ kind: 'click', text: `Ctrlキーを押しながら${v}をクリック`, target: v, how: 'ctrl' })],
    ['shift_click', (v) => ({ kind: 'click', text: `Shiftキーを押しながら${v}をクリック`, target: v, how: 'shift' })],
    ['fill', (v) => ({ kind: 'fill', text: `${v}に「${value}」と入力`, target: v, value })],
    ['type', (v) => ({ kind: 'fill', text: `${v}に「${value}」と入力`, target: v, value })],
    ['select', (v) => ({ kind: 'select', text: `${v}で「${value}」を選択`, target: v, value })],
    ['upload', (v) => ({ kind: 'upload', text: `${v}に「${value}」をアップロード`, target: v, value })],
    ['check', (v) => ({ kind: 'check', text: `${v}にチェックを入れる`, target: v, checked: true, ...(ticks(maskQuotes(v).masked) !== 'tick' && { maybeLook: true }) })],
    ['uncheck', (v) => ({ kind: 'check', text: `${v}のチェックを外す`, target: v, checked: false })],
    ['hover', (v) => ({ kind: 'hover', text: `${v}にマウスを乗せる`, target: v })],
    ['drag', (v) => ({ kind: 'drag', text: `${v}を${str(o.to)}にドラッグ`, target: v, to: str(o.to) })],
    ['press', (v) => ({ kind: 'press', text: `${v}キーを押す`, key: keyOf(v) ?? unknownKey(`press: ${v}`, v) })],
    ['goto', (v) => ({ kind: 'goto', text: `${v}を開く`, url: v })],
    ['wait', (v) => { const ms = waitMs(v); return { kind: 'wait', text: `${ms}ミリ秒待つ`, ms }; }],
    ['wait_text', (v) => waitTextStep(v, false, o.timeout)],
    ['wait_no_text', (v) => waitTextStep(v, true, o.timeout)],
    ['expect', (v) => readMasked(`確認: ${v}`, v, parseAssertion)],
    ['expect_text', (v) => (o.in ? { kind: 'expectText', text: `「${str(o.in)}」の欄に「${v}」と表示されている`, value: v, negate: false, scope: str(o.in) } : { kind: 'expectText', text: `「${v}」が表示されている`, value: v, negate: false })],
    ['expect_no_text', (v) => (o.in ? { kind: 'expectText', text: `「${str(o.in)}」の欄に「${v}」が表示されていない`, value: v, negate: true, scope: str(o.in) } : { kind: 'expectText', text: `「${v}」が表示されていない`, value: v, negate: true })],
    ['expect_url', (v) => ({ kind: 'expectUrl', text: `URLが「${v}」を含む`, pattern: v })],
    ['dialog', (v) => dialogStep(v, o.value === undefined ? undefined : value)],
    ['expect_dialog', (v) => ({ kind: 'expectDialog', text: `「${v}」というダイアログが出る`, value: v })],
    ['expect_state', (v) => stateStep(v, str(o.state))],
  ];
  const written = JSON.stringify(o);
  const keys = Object.keys(o);
  const ops = entries.filter(([k]) => k in o);
  if (ops.length > 1) throw new Error(`1つの手順に、操作が2つ以上あります（${ops.map(([k]) => k).join(' と ')}）: ${written}（1手順に1つずつ、手順を分けて書く）`);
  for (const [k, make] of ops) {
    const extra = EXTRA_KEYS[k] ?? [];
    const odd = keys.filter((x) => x !== k && !extra.includes(x));
    if (odd.length) throw new Error(`${k} の手順に、使わない項目があります（${odd.join('・')}）: ${written}（${objectHint(k, odd, extra)}）`);
    if (!str(o[k]).trim() && k !== 'expect_url') throw new Error(`${k} の中身が空です: ${written}`);
    if (k === 'drag' && !str(o.to).trim()) throw new Error(`drag には to（落とす先）がいります: ${written}`);
    if (NEEDS_VALUE.has(k) && (given === undefined || given === null)) throw new Error(`${k} には value がいります: ${written}（空にするなら value: "" と書く）`);
    return oneTarget(make(str(o[k])));
  }
  if (typeof o.step === 'string' && keys.length === 1) return parseStepText(o.step);
  // 「- 確認: 〜」のように、文の途中の「: 」でYAMLの連想配列になってしまった手順は元の文に戻す
  if (keys.length === 1 && (typeof o[keys[0]] === 'string' || typeof o[keys[0]] === 'number')) {
    // 操作の名前の書き誤り（clik: 保存）を、その文字の要素のクリックにしない
    if (/^[a-z][a-z_-]*$/.test(keys[0]) && !/^(?:expect|assert|verify)$/.test(keys[0])) throw new Error(`手順の名前として読めません（${keys[0]}）: ${written}（書けるのは ${entries.map(([k]) => k).join('・')}）`);
    return parseStepText(`${keys[0]}: ${o[keys[0]]}`);
  }
  throw new Error(`解釈できない手順です: ${written}`);
}

/** 使わない項目が書いてあるときの、直し方の案内 */
function objectHint(op: string, odd: string[], extra: string[]): string {
  if (odd.includes('timeout') && /^expect_(?:no_)?text$/.test(op)) return `出る・消えるまで待つなら ${op === 'expect_text' ? 'wait_text' : 'wait_no_text'} と timeout で書く`;
  if (odd.includes('scope') && extra.includes('in')) return '区画や欄の名前は in で書く';
  if (op === 'check' && odd.includes('value')) return 'チェックを外すなら uncheck と書く';
  return extra.length ? `ほかに書けるのは ${extra.join('・')}` : 'ほかの項目は書けない';
}

export function parseStep(raw: unknown): Step {
  if (typeof raw === 'string') return parseStepText(raw);
  if (raw && typeof raw === 'object') return parseStepObject(raw as Record<string, unknown>);
  throw new Error(`解釈できない手順です: ${JSON.stringify(raw)}`);
}

let seq = 0;

/** {{random.*}} に入れる値。1つのシナリオで1組だけ作り、何度書いても同じ値にする */
export type RandomValues = { id: string; email: string };

export function newRandom(): RandomValues {
  const id = `${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  return { id, email: `user-${id}@example.com` };
}

export type SubstituteOptions = {
  /** {{random.*}} に使う値（省略すると呼び出しごとに作る） */
  random?: RandomValues;
  /** {{env.NAME}} を置き換えずに残す（結果やレポートに秘密の値を残さないため） */
  keepEnv?: boolean;
  /** {{random.*}} を置き換えずに残す（書き出すコードで、実行のたびに作る式にするため） */
  keepRandom?: boolean;
};

/** {{env.NAME}} の書き方。substitute が置き換えるものと同じ形で、環境変数を使う手順を見つける */
export const ENV_REF = /\{\{ *env\.([\w.]+) *\}\}/g;

/** 手順の文の {{…}} に書いた名前（前後の半角スペースは除く） */
export function refNames(s: string): string[] {
  return [...s.matchAll(ANY_REF)].map((m) => m[1].replace(/^ +| +$/g, ''));
}
const ANY_REF = /\{\{([^{}]*)\}\}/g;

/**
 * {{name}} / {{env.NAME}} / {{random.email}} / {{random.id}} を置き換える。vars の値の中の {{…}} も置き換える。
 * 括弧の内側の前後は半角スペースだけを許す（タブや改行の入った書き方で、環境変数の確かめ（ENV_REF）を抜けないように）。
 * 置き換えられないものはエラーにする。空の文字や、書いたままの {{…}} で続けると、何も確かめないまま手順が通ってしまう
 */
export function substitute(s: string, vars: Record<string, string>, opts: SubstituteOptions = {}, within: string[] = []): string {
  return s.replace(ANY_REF, (all: string, inner: string) => {
    const key = inner.replace(/^ +| +$/g, '');
    if (key.startsWith('env.')) {
      const name = key.slice(4);
      if (!/^[\w.]+$/.test(name)) throw new Error(`環境変数の名前として読めません: ${all}`);
      if (opts.keepEnv) return `{{${key}}}`;
      const value = process.env[name];
      if (value === undefined) throw new Error(`環境変数 ${name} が設定されていません（${all}）`);
      return value;
    }
    if (key === 'random.id' || key === 'random.email') {
      if (opts.keepRandom) return `{{${key}}}`;
      return (opts.random ??= newRandom())[key === 'random.id' ? 'id' : 'email'];
    }
    if (!Object.hasOwn(vars, key)) throw new Error(`変数 ${all} が定義されていません`);
    if (within.includes(key)) throw new Error(`変数 ${all} の値が、自分自身を使っています`);
    return substitute(vars[key], vars, opts, [...within, key]);
  });
}

/** 手順の中の変数をすべて置き換えた新しい手順を返す */
export function resolveStep(step: Step, vars: Record<string, string>, opts: SubstituteOptions = {}): Step {
  const o = { ...opts, random: opts.random ?? newRandom() };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(step)) out[k] = typeof v === 'string' && k !== 'kind' ? substitute(v, vars, o) : v;
  // 空の文字は、どの画面にも含まれる。確かめが必ず通る（「ない」の確かめは必ず失敗する）
  const anyDialog = step.kind === 'expectDialog' && step.negate && !step.value;
  const looked = anyDialog ? undefined : step.kind === 'expectText' || step.kind === 'expectDialog' ? out.value : step.kind === 'expectUrl' ? out.pattern : step.kind === 'expectRole' ? out.name : undefined;
  if (typeof looked === 'string' && !looked.trim()) throw new Error(`確かめる文字が空です: ${step.text}${step.kind === 'expectText' && step.whole && !step.negate ? `（値がないことを確かめるなら「「${step.scope}」が空欄である」と書く）` : ''}`);
  return out as Step;
}
