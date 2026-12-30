// シナリオの手順の解釈を、実行する前に確かめる（mikiwame lint）
//
// 手順の文は規則で解釈し、押すとは書いていない操作の文（「会員登録を完了する」）は、クリックにする。そのため、
// 「性別を女性にする」のように値を「」で囲み忘れた文は、プルダウンをクリックするだけで合格になる。
// 公開サイトの言い換え223問のうち9問は、要素は合っていても書かれた操作をしない（プルダウンやファイル選択をクリックするだけ）。
// lint はこの9問すべてに指摘を出し、同梱のシナリオ176手順には1件も出さない。

import type { Scenario } from './scenario.ts';
import { refNames } from './steps.ts';
import type { Step } from './steps.ts';

export type IssueCode =
  | 'implicit-click'
  | 'unknown-verb'
  | 'value-without-quotes'
  | 'empty-fill'
  | 'two-actions'
  | 'past-action'
  | 'undefined-var'
  | 'unset-env'
  | 'unsupported-action'
  | 'rule-check-possible';

export type LintIssue = { code: IssueCode; level: 'error' | 'warning' | 'info'; message: string };

export type LintedStep = {
  /** 手順の番号（1から） */
  number: number;
  text: string;
  kind: Step['kind'];
  target?: string;
  value?: string;
  issues: LintIssue[];
};

export type LintedScenario = { name: string; file: string; /** 手順のほか（url・cookies）への指摘。あったときだけ */ issues?: LintIssue[]; steps: LintedStep[]; counts: Record<string, number> };

/** 文が動作で終わっているか（「〜を押す」「〜をクリック」）。「ヘッダーのログイン」のような名詞だけの文は動作がない */
function endsWithAction(text: string): boolean {
  const t = text.trim().replace(/[。.]$/, '');
  if (/^[\x00-\x7F]+$/.test(t)) return /^(click|press|tap|select|choose|open|go|check|uncheck|hover|type|fill|enter)\b/i.test(t);
  if (/([るすくぶむうつぐぬ]|クリック|押下|タップ|チェック|ホバー)$/.test(t)) return true;
  // 「カートに追加」「注文を確定」のように、助詞の後に動作の名詞で終わる文も動作とみなす
  return /[をにへで](追加|削除|登録|送信|検索|保存|更新|購入|注文|適用|確定|決定|変更|作成|編集|選択|入力|ログイン|ログアウト|サインイン)$/.test(t);
}
// 文末の動作で見る（「ファイルのアップロード練習ページへ行く」のような、画面の名前に含まれる語は拾わない）
// 3つめは、その操作として読めたときの手順の種類と、読めなかったときの書き方の案内（対応している操作）
const UNSUPPORTED: [RegExp, string, { kind: Step['kind']; hint: string }?][] = [
  [/(アップロード|添付)(する)?$/, 'ファイルのアップロード', { kind: 'upload', hint: '「〜で「ファイルのパス」をアップロードする」と書く' }],
  [/(ドラッグ|ドロップ)(する)?$|ドラッグして/, 'ドラッグ＆ドロップ', { kind: 'drag', hint: '「「…」を「…」にドラッグ」と、落とす先の要素の名前まで書く' }],
  [/(ブラウザ|前の画面|前のページ)(で|に|へ)?戻る$/, 'ブラウザの「戻る」', { kind: 'back', hint: '「前の画面に戻る」と書く' }],
  [/(再読み込み|リロード)(する)?$/, '画面の再読み込み', { kind: 'reload', hint: '「画面を読み込み直す」と書く' }],
  [/スクロール(する)?$/, 'スクロール（操作のときに自動で行うので、手順は要らない）'],
];

function issue(code: IssueCode, message: string, level: LintIssue['level'] = 'warning'): LintIssue {
  return { code, level, message };
}

/** 文に書いた変数が使えるか（実行時にしかわからないと、途中まで流してから止まる） */
function checkRefs(raw: string, vars: Record<string, string>): LintIssue[] {
  const out: LintIssue[] = [];
  const seen = new Set<string>();
  const check = (s: string) => {
    for (const key of refNames(s)) {
      if (seen.has(key) || key === 'random.id' || key === 'random.email') continue;
      seen.add(key);
      if (key.startsWith('env.')) {
        // 点検する機械と流す機械が違うことがあるので、エラーにはしない
        if (process.env[key.slice(4)] === undefined) out.push(issue('unset-env', `環境変数 ${key.slice(4)} が、いまは設定されていない。このまま流すと、ここで止まる`));
      } else if (!Object.hasOwn(vars, key)) out.push(issue('undefined-var', `変数 {{${key}}} が vars に定義されていない`, 'error'));
      else check(vars[key]);
    }
  };
  check(raw);
  return out;
}

function checkStep(step: Step, raw: string, vars: Record<string, string>): LintIssue[] {
  const text = step.text;
  const out = checkRefs(raw, vars);

  for (const [re, what, supported] of UNSUPPORTED) {
    if (!re.test(text.trim().replace(/[。.]$/, '')) || supported?.kind === step.kind) continue;
    if (supported) out.push(issue('unsupported-action', `${what}の書き方に当てはまらない。${step.kind === 'click' ? 'クリックとして扱われる。' : ''}${supported.hint}`));
    else out.push(issue('unsupported-action', `mikiwame にない操作（${what}）。${step.kind === 'click' ? 'クリックとして扱われる' : ''}`));
  }

  if (step.kind === 'click' && !out.some((i) => i.code === 'unsupported-action')) {
    const looksLikeValue = /を.+?に(する|変更する|設定する|変える)$|に並べ(る|替える)$|に.+?を(入れる|入力|記入)|^(.+?)(で|から).+?を(選ぶ|選択)/.test(text)
      // 値を「」で囲んでいても、入力・選択の書き方に当てはまらなければクリックになる（「ユーザー名で「Admin」を検索する欄に入れる」）
      || (/[「『"“]/.test(text) && /(入れる|入力|記入|選ぶ|選択|にする)$/.test(text.trim().replace(/[。.]$/, '')));
    if (looksLikeValue) {
      out.push(issue('value-without-quotes', '値を入れる・選ぶ手順に見えるが、入力・選択の書き方に当てはまらず、クリックと解釈した。入力は「〜に「値」と入力」、選択は「〜で「選択肢」を選ぶ」と書く'));
    } else if (/(して|してから|した後|したら).*(クリック|押す|入力|選ぶ|選択|開く|チェック)/.test(text)) {
      out.push(issue('two-actions', '1つの文に動作が2つある。1手順に1つの動作に分ける'));
    } else if (step.verb !== undefined) {
      // 押すかどうかは、当たった要素の名前にその動詞があるかで決まる（operate.ts の refuseUnknownVerb）ので、エラーにはしない
      out.push(issue('unknown-verb', `押す意味の言葉がない（「${step.verb}」）。当たった要素の動作がそれでなければ、押さずに止まる。押すなら「…をクリック」、確かめるなら「…が押せる」や「…と表示されている」と書く`));
    } else if (!endsWithAction(text)) {
      out.push(issue('implicit-click', '動作の語がないので、クリックと解釈した。クリックなら「〜をクリック」「〜ボタンを押す」と書く'));
    }
  }

  if (step.kind === 'fill' && step.value === '') {
    out.push(issue('empty-fill', '入力欄を空にする手順と解釈した（入力欄しか候補にならない）。ボタンを押すつもりなら「「クリア」ボタンを押す」のように書く'));
  }

  if (step.kind === 'expect') {
    if (/(して|してから)(戻|移動|遷移)|した(後|あと|ので|結果|状態|ことが)|された後/.test(step.assertion)) {
      out.push(issue('past-action', '過去の操作は画面から確かめられない。いまの画面の状態を書く（「トップページが表示されている」「ログインしていない」など）'));
    } else if (/[「『"“]/.test(step.assertion)) {
      out.push(issue('rule-check-possible', '文字があるかどうかだけなら「「…」と表示されている」と書くと、モデルを使わずに規則で確かめられる（速く、確実）', 'info'));
    }
  }
  return out;
}

export function lintScenario(sc: Scenario): LintedScenario {
  const counts: Record<string, number> = { 要素の操作: 0, 規則の検証: 0, モデルの検証: 0, そのほか: 0 };
  const steps = sc.steps.map(({ step, template }, i): LintedStep => {
    const s = step as Record<string, unknown>;
    if (['click', 'fill', 'select', 'check', 'hover', 'drag', 'upload'].includes(step.kind)) counts['要素の操作']++;
    else if (step.kind === 'expectText' || step.kind === 'expectUrl' || step.kind === 'expectDialog' || step.kind === 'expectState' || step.kind === 'expectRole') counts['規則の検証']++;
    else if (step.kind === 'expect') counts['モデルの検証']++;
    else counts['そのほか']++;
    const out: LintedStep = { number: i + 1, text: step.text, kind: step.kind, issues: checkStep(step, template, sc.vars) };
    if (typeof s.target === 'string') out.target = s.target;
    if (typeof s.value === 'string') out.value = s.value;
    return out;
  });
  const issues = [sc.url, ...Object.values(sc.cookies)].flatMap((t) => checkRefs(t, sc.vars));
  return { name: sc.name, file: sc.file, ...(issues.length ? { issues } : {}), steps, counts };
}

const KIND_JA: Record<string, string> = {
  click: 'クリック', fill: '入力', select: '選択', check: 'チェック', hover: 'マウスを載せる', drag: 'ドラッグ', press: 'キー操作', goto: '移動', wait: '待つ',
  upload: 'ファイルを送る', back: '戻る', reload: '読み込み直す', dialog: 'ダイアログへの答え',
  expect: 'モデルで検証', expectText: '文字で検証', expectUrl: 'URLで検証', expectState: '状態で検証', expectDialog: 'ダイアログの検証', expectRole: '役割で検証',
};

/** 人と Claude が読むための点検結果 */
export function formatLint(results: LintedScenario[]): string {
  const lines: string[] = [];
  let errors = 0;
  let warnings = 0;
  for (const r of results) {
    lines.push(`■ ${r.name}（${r.file}）  ${Object.entries(r.counts).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join('・')}`);
    const say = (i: LintIssue) => {
      if (i.level === 'error') errors++;
      if (i.level === 'warning') warnings++;
      lines.push(`       [${{ error: 'エラー', warning: '注意', info: 'ヒント' }[i.level]}] ${i.message}`);
    };
    if (r.issues?.length) lines.push('  ! url・cookies');
    r.issues?.forEach(say);
    for (const s of r.steps) {
      const what = [s.target ? `対象「${s.target}」` : '', s.value !== undefined ? `値「${s.value}」` : ''].filter(Boolean).join(' ');
      lines.push(`  ${s.issues.some((i) => i.level !== 'info') ? '!' : ' '} ${s.number}. ${s.text}  → ${KIND_JA[s.kind] ?? s.kind}${what ? ` ${what}` : ''}`);
      s.issues.forEach(say);
    }
  }
  lines.push('', `エラー ${errors} 件・注意 ${warnings} 件`);
  return lines.join('\n');
}
