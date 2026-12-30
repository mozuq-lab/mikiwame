// 操作（押す・入力する・選ぶ）が失敗したときのエラーの文。
// Playwright は1行目に「Timeout 3000ms exceeded.」とだけ書き、押せなかった理由（上に重なっている要素など）は
// そのあとの記録（Call log）に残す。1行目に、記録の最後に出た理由を日本語で足す。

import { clip } from './format.ts';

/** 色の制御文字（端末で記録を薄く表示するためのもの） */
const ANSI = /\x1b\[[0-9;]*m/g;
/** 重なっている要素の HTML を、この文字数で切る */
const MAX_HTML = 160;

// 理由の行は「- 理由」の形で1行を占める。行全体で照らし合わせ、要素の文字や属性（locator resolved to <…> の行）に
// 同じ言い回しがあっても拾わないようにする
const REASONS: [RegExp, string][] = [
  [/^element is not visible$/, '画面に見えていない'],
  [/^element is not enabled$/, '無効になっている'],
  [/^element is not stable$/, '動いていて止まらない（アニメーション中など）'],
  [/^element is not editable$/, '書き換えられない（読み取り専用など）'],
  [/^element is inert$/, '操作できない状態になっている（モーダルの裏など）'],
  [/^element is outside of the viewport$/, '画面の外にあって届かない'],
  [/^element (?:was|is) (?:detached from the DOM|not attached)/, '操作する前に画面から消えた'],
  [/^performing click action$/, '押したあと、画面が答えない（重い処理の途中など）。二重に押さないよう、もう一度は押していない'],
  [/^waiting for scheduled navigations to finish$/, '操作したあと、画面の切り替わりが時間内に終わらなかった'],
];
const COVERED = /^(.+?)(?: subtree)? intercepts pointer events$/;
/** 操作をし終えた、または操作できる状態になった（それより前に出た、押せなかった理由はもう当てはまらない） */
const PERFORMED = /^(?:performing (?!click )\w+ action|click action done|element is visible, enabled and (?:stable|editable))$/;

/** 重なっている要素を見分けるのに使う属性。計測用の data- 属性や style・onclick などは、長いだけで見分けに使えない */
const KEEP_ATTR = /^(?:id|class|role|name|type|title|alt|aria-label|data-test|data-testid|data-test-id|data-qa)$/i;
/** 残す属性の値は、この文字数で切る */
const MAX_ATTR = 40;

/**
 * 重なっている要素の HTML を短くする。開きタグの属性は KEEP_ATTR だけを残す（Playwright が途中で切った属性も壊さない）。
 * 長ければ切るが、「 from <…>」（どの包みの中か。iframe やオーバーレイの置き場所）は残す
 */
function briefHtml(html: string): string {
  const tags = html.replace(/<([a-zA-Z][\w-]*)([^>]*)/g, (whole: string, tag: string, attrs: string, at: number) => {
    const kept = [...attrs.matchAll(/([^\s=>"']+)(?:\s*=\s*"([^"]*)"?)?/g)]
      .filter((m) => KEEP_ATTR.test(m[1]))
      .map((m) => (m[2] === undefined ? ` ${m[1]}` : ` ${m[1]}="${clip(m[2], MAX_ATTR)}"`));
    // 閉じの > がないまま終わる（Playwright が途中で切った）タグは、切れていることを「…」で示す
    const cut = at + whole.length === html.length && !html.endsWith('>');
    return `<${tag}${kept.join('')}${cut ? '…' : ''}`;
  });
  const at = tags.lastIndexOf(' from <');
  if (tags.length <= MAX_HTML || at < 0) return clip(tags, MAX_HTML);
  const from = clip(tags.slice(at), Math.floor(MAX_HTML / 2));
  return clip(tags.slice(0, at), MAX_HTML - from.length) + from;
}

/** クリックが画面に届いたあとで失敗したか（時間切れなど）。届いているなら、もう一度押すと、注文などが2回になる */
export function wasPressed(e: unknown): boolean {
  const log = String((e as Error)?.message ?? e);
  const at = Math.max(...['click', 'dblclick'].map((a) => log.lastIndexOf(`performing ${a} action`)));
  return at >= 0 && !/intercepts pointer events|retrying (?:dbl)?click action/.test(log.slice(at));
}

/** 画面を開けなかった理由のうち、直し方が分かるもの */
const NET: [RegExp, string][] = [
  [/^ERR_(?:CONNECTION_REFUSED|UNSAFE_PORT|ADDRESS_UNREACHABLE|CONNECTION_RESET|EMPTY_RESPONSE)$/, 'つながらない（サーバーが動いているかと、URL・ポートを確かめる）'],
  [/^ERR_NAME_NOT_RESOLVED$/, 'その名前のサイトが見つからない（URL を確かめる）'],
  [/^ERR_INTERNET_DISCONNECTED$/, 'ネットワークにつながっていない'],
  [/^ERR_CERT_/, '証明書を確かめられない'],
  [/^ERR_TOO_MANY_REDIRECTS$/, '転送が終わらない'],
];

/** エラーの1行目。Playwright の、よくあるエラーは、何をすればよいかが分かる文にする */
export function plainError(e: unknown): string {
  const [first] = String((e as Error)?.message ?? e).split('\n');
  const net = first.match(/net::(ERR_\w+) at (\S+)/);
  if (net) return `${net[2]} を開けない: ${NET.find(([re]) => re.test(net[1]))?.[1] ?? net[1]}`;
  if (/(?:page|context|browser) has been closed|Browser closed|Target crashed|Page crashed/i.test(first)) return '画面が閉じた（ブラウザが落ちたか、窓を閉じた）';
  if (/Executable doesn't exist/.test(first)) return 'Playwright のブラウザが入っていない。npx playwright install chromium を実行する';
  return first;
}

/** エラーの1行目に、記録の最後に出た理由を「理由: …」として足した文 */
export function actionErrorText(message: string): string {
  const lines = message.replace(ANSI, '').split('\n');
  const log = lines.indexOf('Call log:');
  let reason: string | undefined;
  if (log > 0) {
    for (const raw of lines.slice(log + 1)) {
      const line = raw.replace(/^\s*-\s*/, '').trimEnd();
      if (PERFORMED.test(line)) {
        reason = undefined;
        continue;
      }
      const covered = line.match(COVERED);
      if (covered) reason = `ほかの要素が上に重なっている: ${briefHtml(covered[1])}`;
      else reason = REASONS.find(([re]) => re.test(line))?.[1] ?? reason;
    }
  }
  const first = plainError(lines[0]);
  return reason ? `${first} 理由: ${reason}` : first;
}
