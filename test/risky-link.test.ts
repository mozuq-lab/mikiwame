// 巡回と look のまとめ読みが、開くだけで何かが変わりそうなリンクを開かないこと。
// 開かなすぎると、案内や品物の画面が、読めたつもりで抜けるので、開いてよいものも同じだけ確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRiskyLink } from '../src/risky-link.ts';

const at = (path: string) => `http://x.test${path}`;

/** 行き先からは分からず、リンクの文字で見分けるもの */
const RISKY_LABELS = [
  '注文を取り消す', '取り消す', '予約をキャンセル', '予約をキャンセルする', 'キャンセルする', 'キャンセル', '注文キャンセル', '予約の取消', '配信停止', 'メルマガ配信停止', '配信停止はこちら', '購読を解除する', '無効にする', '無効化', 'アカウントを無効化',
  'Unsubscribe', 'Click here to unsubscribe', 'Cancel order', 'Cancel', 'Cancel my booking', 'Deactivate', 'Deactivate account', 'Disable', 'Opt out',
  '退会する', '退会手続き', '解約する', '削除', 'ログアウト', 'Log out', 'Delete', '削除？', 'Delete?',
  // 案内の言葉が、消す対象の名前に入っているもの
  '本当に削除してもよろしいですか？', '削除していいですか?', 'この記事を削除してよいですか？', '削除しませんか？', '削除しますか？', 'キャンセルしますか？', '予約を取り消しますか？', 'Are you sure you want to delete this?', 'Do you want to cancel your order?',
  '注文をキャンセルします', '【キャンセルする】', '≫ キャンセル', '→ 退会する', '配信停止手続き', '配信停止はコチラ', '配信の停止', 'メルマガ解除', 'Yes, cancel order', 'Please cancel my order', 'Clear cart', 'Empty cart', 'Clear all',
  '予約キャンセル手続き', 'キャンセル手続きへ', 'キャンセルを申し込む', 'キャンセル申請', 'キャンセルを確定', 'カートを空にする', 'カートから外す', 'ログオフ',
  '「何でも相談」を削除しますか？', '「いつもの定食」を削除しますか？', '「どこでもドア」を削除しますか？', 'どうしても退会しますか？', 'この「FAQはどこ」を消去しますか？', '削除「利用手順」', '削除「会社案内」', '削除：申請方法', '削除（利用手順）',
  'キャンセルはこちら', '予約取消はこちら', 'ご予約のキャンセルはこちら', 'カートをクリア', '履歴をクリアする', 'trash-icon',
  'ヘルプを削除', 'よくある質問を削除', 'Delete FAQ', '退会方法のページを削除',
];
const OPEN_LABELS = [
  '検索条件をクリア', '条件をクリア', '絞り込みをクリアする', 'フィルタをクリア', 'フィルターをクリア', '入力内容をクリア',
  '退会について', '解約の方法', 'アカウントの削除方法', '退会するには', '退会とは', '退会・解約について', '解約の手順', '退会すると、データはどうなりますか？', 'データは削除されますか？', 'How to delete your account', 'How do I unsubscribe?',
  'アカウントを消すには', '履歴を消す方法', '設定のリセット方法', 'リセットについて', 'ゴミ箱について', 'ごみ箱から元に戻す方法', '退会手続きについて', '解約金について', '削除依頼の方法', '退会後のデータについて', '解約時の注意点について', '削除したデータの復元方法', '退会手続きの流れ', 'ごみ箱の使い方', '退会はできますか？', '解約するとどうなりますか？', '解約にはいくらかかりますか？',
  'Can I delete my account?', 'What happens when I unsubscribe?', '返品・キャンセル', '注文の変更・キャンセル', 'Clear skies expected this weekend',
  'キャンセルについて', 'キャンセルポリシー', 'キャンセル料', 'キャンセル待ちの予約', '注文 #5 キャンセル済み', '注文 #5 キャンセル 7,600円', '取消済みの注文', '取り消し線の付け方', 'キャンセル一覧', '配信停止中のお知らせ', '無効なリンクの直し方',
  'Cancellation policy', 'Cancel policy', 'Cancelled orders', 'Canceled', 'Disabled users', 'Avoid mistakes', 'ふつうの記事', '',
];

test('リンクの文字が、取り消し・配信停止・無効化などの操作なら開かない。案内や、状態を書いただけのものは開く', () => {
  assert.deepEqual(RISKY_LABELS.filter((l) => !isRiskyLink(at('/a/1'), [l])), [], '開いてはいけない');
  assert.deepEqual(OPEN_LABELS.filter((l) => isRiskyLink(at('/a/1'), [l])), [], '開いてよい');
  // 名前（aria-label など）と、見えている文字の、どちらかが操作なら開かない
  assert.ok(isRiskyLink(at('/a/1'), ['退会について', '退会する']));
  assert.ok(isRiskyLink(at('/a/1'), ['詳細', '注文を取り消す']));
});

const RISKY_PATHS = [
  '/users/5/disable', '/orders/5/void', '/posts/5/unpublish', '/orders/5/cancel', '/cancel-order', '/orders/5/取消', '/orders/5/キャンセル', '/配信停止', '/アカウント/無効化', '/x?act=del&id=1', '/x?del=1', '/item_del.php', '/del_item.php?id=1', '/items/5/del', '/deleteitem.php', '/itemdelete.php', '/removeUser?id=3', '/removeuser', '/dologout.php',
  '/opt-out', '/optout', '/opt_out?u=1', '/cart/clear', '/clear-cart', '/clearCache', '/cache_clear', '/empty-trash', '/cart/empty', '/x?action=clear', '/x?do=item.erase', '/x?status=削除', '/items/5/delete', '/delete-account', '/unsubscribe', '/tokens/3/revoke',
  '/admin/clear-users', '/empty-recycle-bin', '/clear-shopping-cart', '/clear-my-cart', '/clear-browsing-history', '/clear-notification', '/clear-records', '/clear-comments?post=5', '/empty-mailbox',
  '/cancelorder.php?id=1', '/ordercancel.do?id=1', '/disableuser?id=5', '/x?type=cancel&id=5', '/order.php?type=cancel&no=9', '/order.php?type=cancel&order_no=9', '/x?type=cancel&orderNo=9', '/x?type=cancel&code=A9', '/x?status=void&uid=3', '/disable-rule/5', '/clearcart', '/emptycart',
  // 案内の置き場の下でも、その記事を消す操作
  '/help/delete-article?slug=foo', '/help/delete-article?id=abc', '/guides/tokyo/cancel-booking', '/help/sign-out-everywhere', '/help/my-article/delete-article', '/faq/abc-def/delete-faq', '/help/3f2b8c1a-aaaa-4bbb-8ccc-0123456789ab/delete-article', '/admin/faq/delete-selected', '/admin/faq/delete-faq', '/help/unsubscribe-all',
  '/help/delete', '/help/log-out', '/help/5/delete', '/help/articles/5/delete-article', '/faq/delete.php?id=5', '/help/deleteItem?id=1', '/help/delete-article?id=5', '/faq/5?action=delete',
];
const OPEN_PATHS = [
  '/orders?status=cancel&pageNo=2', '/orders?status=cancel&page_no=2&rows=20', '/orders?status=cancel&pg=2&display=50', '/orders?status=cancel&start_date=2026-01-01&endDate=2026-02-01', '/orders?status=cancel&date_from=2026-01-01',
  '/password/reset', '/users/password/reset', '/password/reset/a1b2c3d4', '/reset-password', '/products/clear-bag', '/blog/clear-skies', '/canceled', '/cancelled-orders', '/cancellation', '/orders?type=cancel',
  '/help/delete-account', '/faq/how-to-delete-data', '/how-to-delete-your-account', '/guide/cancel-subscription', '/help/delete-account?lang=ja', '/ヘルプ/退会について', '/キャンセルポリシー', '/アカウントの削除方法',
  '/products/clear-lens', '/products/crystal-clear', '/clear-case', '/clear-file', '/empty-state', '/empty-nest', '/clearance', '/help/cancel-policy', '/orders?status=cancel', '/orders?status=void', '/orders?type=cancel&page=2&per=20&sort=date&lang=ja', '/orders?status=cancel&from=2026-01-01&to=2026-02-01', '/users?filter=disable', '/costa-del-sol', '/noticias/del-mundo', '/deleted', '/deleted-scenes-movie', '/removed', '/eraser', '/destroyers', '/disabled-parking', '/avoid', '/options/output', '/blog/signs', '/orders', '/',
];

test('行き先の URL が、取り消し・無効化・削除などの操作なら開かない。案内・品物・絞り込みは開く', () => {
  assert.deepEqual(RISKY_PATHS.filter((p) => !isRiskyLink(at(p))), [], '開いてはいけない');
  assert.deepEqual(OPEN_PATHS.filter((p) => isRiskyLink(at(p))), [], '開いてよい');
  // 案内のような文字のリンクでも、行き先が操作なら開かない
  assert.ok(isRiskyLink(at('/items/5/delete'), ['削除について']));
});
