// 開くだけで何かが変わりそうなリンクの見分け（巡回と、look のまとめ読みで共通）。モデルは呼ばない
//
// 作りの古いサイトでは、リンクを開いただけ（GET）で、消えたり、取り消されたり、ログアウトしたりする。
// 開かなすぎると、案内や品物の画面が抜けるので、操作の案内（「退会について」）や、状態を書いただけのもの（「キャンセル済み」）は開く。

import { isDestructive, withoutGuidance } from './guard.ts';
import { readable } from './redact.ts';

/** 開くだけで、ログアウトしたり、何かを消したりしそうな語（URL の道筋と ? の後ろを、区切りと大文字で分けたもの） */
const RISKY_WORDS = new Set(['logout', 'logoff', 'signout', 'signoff', 'delete', 'destroy', 'remove', 'erase', 'purge', 'wipe', 'trash', 'discard', 'revoke', 'deactivate', 'unsubscribe']);
/** 区切らずにつなげて書いたもの（deleteitem.php、dologout、cancelorder）。消したあとの状態や、名前（deleted、eraser）は数えない */
const JOINED = /^(?:delete|remove|destroy|logout|signout|unsubscribe)(?!(?:d|s|r|rs|er|ers|ing|able)$)|(?:delete|remove|logout|signout)$|^(?:cancel|disable|clear|empty)(?:order|booking|reservation|subscription|account|user|item|cart|basket|cache|history|trash|log|all)s?$|(?:order|booking|reservation|subscription)cancel$/;
/** 状態や、案内の名前にも使う語。続く語（cancel-policy）か、絞り込みの名前（?status=cancel）で、操作ではないと分かるときだけ開く */
const AMBIGUOUS = new Set(['cancel', 'disable', 'void', 'unpublish', 'optout']);
const NAMES_AFTER = new Set(['policy', 'policies', 'fee', 'fees', 'rules', 'guide', 'help', 'faq', 'info', 'about', 'page', 'pages']);
/** 一覧の見せ方と期間を決める名前。これだけなら、相手を指していない */
const LISTING = /^(?:page|page_?(?:no|num|number|size)|pg|p|per|per_?page|limit|rows|display|size|offset|sort|order|dir|view|lang|locale|hl|(?:date_?)?(?:from|to|start|end)|(?:start|end|from|to)_?date|since|until|year|month|day|date|utm_\w+)$/i;
const FILTERS = new Set(['status', 'state', 'filter', 'type', 'tab', 'sort', 'q', 'query', 'keyword', 'category']);
/** 品物や記事の名前にも使う語。続く語（clear-file、empty-state）か、品物や記事の置き場（/products/clear-lens）で、名前と分かるときだけ開く */
const EMPTYING = new Set(['clear', 'empty']);
const EMPTY_NAMES = new Set(['file', 'files', 'folder', 'case', 'cases', 'bag', 'bottle', 'box', 'lens', 'nest', 'state', 'states', 'page', 'pages']);
const NAME_DIRS = new Set(['products', 'product', 'goods', 'shop', 'store', 'catalog', 'categories', 'category', 'collections', 'tags', 'tag', 'blog', 'news', 'articles']);
const EMPTIED = new Set(['all', 'cart', 'basket', 'cache', 'history', 'data', 'log', 'logs', 'trash', 'bin', 'session', 'sessions', 'cookies', 'filters', 'items', 'records', 'users', 'comments', 'notifications', 'messages', 'mailbox', 'queue', 'database', 'wishlist', 'favorites']);
/** 案内の置き場。このすぐ下の、語をつないだ名前（/help/delete-account）は、記事の題 */
const GUIDE_DIRS = new Set(['help', 'faq', 'faqs', 'guide', 'guides', 'howto', 'how-to', 'ヘルプ', 'よくある質問', 'ガイド']);
const ADMIN = /^(?:admin|administrator|manage|manager|management|dashboard|cms|管理|管理画面)$/i;

const RISKY_JA = /ログアウト|ログオフ|サインアウト|削除|消去|破棄|退会|解約|初期化/;
/** 状態の名前にも使う語（キャンセル・取消・無効・停止）は、操作の言い方のときだけ */
const END = '(?=$|[\\s!！。（(]|は(?:こちら|コチラ))';
const DOES = '(?:する|します|しますか[?？]?)';
const ACTS_JA = [
  /^[^\s・/、]{0,8}(?:キャンセル|取り?消し?|無効化|配信停止)(?:は(?:こちら|コチラ))?$/,
  new RegExp(`(?:を|の)(?:キャンセル|取り?消し?|無効化)${END}|を(?:停止|中止|解除)${DOES}?${END}`),
  new RegExp(`(?:キャンセル|取り?消し?|無効化)${DOES}${END}|取り?消(?:す|しますか[?？]?)${END}|無効に${DOES}${END}`),
  new RegExp(`(?:キャンセル|取り?消し?|無効化)(?:の?お?手続き?へ?|の?申請|を(?:確定|申し込む)(?:する)?)${END}`),
  new RegExp(`を空に${DOES}${END}|(?<!条件|絞り込み|フィルター?|検索|入力|入力内容|選択)をクリア${DOES}?${END}|から外す${END}`),
  new RegExp(`(?:配信|購読|メルマガ|メールマガジン)の?(?:停止|解除|中止)(?:の?お?手続き?)?${DOES}?${END}`),
];
const ACTS_EN = /^(?:(?:yes|ok|please|confirm|do you want to|are you sure you want to)[, ]+)*(?:cancel|disable|void|unpublish|opt[ -]?out)(?![a-z])(?! (?:policy|policies|fees?|rules?|anytime))|(?<![a-z])(?:unsubscribe|deactivate|revoke)(?![a-z])|(?<![a-z])(?:log|sign)[ -]?(?:out|off)(?![a-z])/i;

/** リンクの文字が、操作の名前か */
function riskyLabel(label: string): boolean {
  // 前後の飾り（【】、≫、→）は、名前ではない
  const all = label.normalize('NFKC').replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}?)）]+$/gu, '');
  const rest = withoutGuidance(all);
  const words = wordsOf(rest);
  return RISKY_JA.test(rest) || ACTS_JA.some((re) => re.test(rest)) || ACTS_EN.test(rest)
    // 「Clear cart」。長い文の頭の「Clear skies expected …」は、題
    || (EMPTYING.has(words[0]) && words.length <= 4 && (words.length === 1 || words.some((w) => EMPTIED.has(w))))
    || isDestructive(rest.replace(/[?？]/g, ''));
}

const wordsOf = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** 道筋の区切りの1つか、? の後ろの名前か値の1つが、操作の名前か。dir は、道筋の1つ前の区切り */
function riskyPart(part: string, dir = ''): boolean {
  const name = part.replace(/\.(?:php\d?|aspx?|jspx?|cgi|do|action|html?|json|xml|pl|rb|py)$/i, '');
  const words = wordsOf(name);
  // del は、地名などにも使う（costa-del-sol）ので、端にあるときだけ
  if (/^del(?:$|[_A-Z])|(?:^|[_-])del$/.test(name)) return true;
  if (/^(?:\d+-)?how-(?:to|do)-/i.test(name)) return false;
  // パスワードの再設定（/password/reset）は、消す操作ではない
  if (/^reset$/i.test(name) && /^(?:passwords?|passwd|パスワード)$/i.test(dir)) return false;
  return words.some((w, i) => {
    const after = words[i + 1] ?? '';
    return RISKY_WORDS.has(w) || JOINED.test(w)
      || (/^(?:log|sign)$/.test(w) && /^(?:out|off)$/.test(after)) || (w === 'opt' && after === 'out' && !NAMES_AFTER.has(words[i + 2] ?? ''))
      || (AMBIGUOUS.has(w) && !NAMES_AFTER.has(after))
      || (EMPTYING.has(w) && (words.length === 1 || words.some((x) => EMPTIED.has(x)) || !(EMPTY_NAMES.has(after) || NAMES_AFTER.has(after) || NAME_DIRS.has(dir.toLowerCase()))));
  }) || riskyLabel(name.replace(/[_-]+/g, ' '));
}

/** 開くだけで何かが変わりそうなリンクか（URL の言葉と、リンクの名前や見えている文字 labels で見る） */
export function isRiskyLink(url: string, labels: readonly string[] = []): boolean {
  const u = new URL(url);
  const parts = readable(u.pathname).split('/').filter(Boolean);
  const pairs = readable(u.search).slice(1).split('&').filter(Boolean);
  // 記事の題なのは、案内の置き場のすぐ下だけ。? で相手を指すもの、まとめて行うもの、管理の画面は、記事そのものへの操作
  const plain = pairs.every((p) => /^(?:lang|locale|hl|utm_\w+)=/.test(p)) && !parts.some((p) => ADMIN.test(p));
  const article = (p: string, i: number) => plain && GUIDE_DIRS.has((parts[i - 1] ?? '').toLowerCase())
    && /^(?!(?:log|sign|opt)-(?:out|off)$)[a-z0-9]+(?:-[a-z0-9]+)+$/.test(p) && !/-(?:all|everywhere|selected|multiple)$/.test(p);
  // 相手の番号があれば、絞り込みではなく操作（?type=cancel&id=5、?type=cancel&order_no=9）
  const target = pairs.some((p) => {
    const [name, value = ''] = p.split('=');
    return /^(?:id|\w*_id|\w*Id)$/.test(name) ? value !== '' : /\d/.test(value) && !LISTING.test(name) && !FILTERS.has(wordsOf(name).at(-1) ?? '');
  });
  return parts.some((p, i) => riskyPart(p, parts[i - 1]) && !article(p, i))
    || pairs.some((pair) => {
      const [name, ...value] = pair.split('=');
      const v = value.join('=');
      const filter = !target && FILTERS.has(wordsOf(name).at(-1) ?? '') && /^[\w-]+$/.test(v) && wordsOf(v).every((w) => AMBIGUOUS.has(w) || EMPTYING.has(w));
      return riskyPart(name) || (!filter && v.split('/').some((p) => riskyPart(p)));
    })
    || labels.some(riskyLabel);
}
