// 実際の業務で使われているソフトの、公式の公開デモ（要素の多い画面）
//
// unseen.ts と同じ決まり：画面と問題は、モデルに解かせる前に書き終え、結果を見てから直さない。直しの材料に使ったら、もう初見ではない。
// 誰でも使う共有の環境なので、画面を開くだけにする（保存・変更・削除の操作はしない）。
// ログインの名前とパスワードは、公式のデモの案内のページに載っているもの。
//
//   node bench/public/capture.ts --business [--dump <dir>]
//   node bench/public/run.ts --fixtures bench/public/business-fixtures.json --embed embeddinggemma --only ground --id none

import type { Page } from 'playwright';
import type { GroundSpec } from './cases.ts';
import type { PublicPage, Site } from './pages.ts';

const SHIRASAGI = 'https://demo.ss-proj.org';
const EXMENT = 'https://exment.net/demo-pm';

export const BUSINESS_SITES: Site[] = [
  {
    // 案内: https://www.ss-proj.org/download/demo.html （データは奇数時に初期化され、ログアウトする）
    id: 'shirasagi', name: 'シラサギ（自治体・企業向けの CMS とグループウェア）', base: SHIRASAGI, lang: 'ja',
    login: async (p) => {
      await p.goto(`${SHIRASAGI}/.mypage/login`);
      await p.fill('input[name="item[email]"]', 'admin');
      await p.fill('input[name="item[password]"]', 'pass');
      await p.click('input[type=submit]');
      await p.waitForSelector('a[href="/.mypage/gws"], a[href="/.g1"]');
    },
  },
  {
    // 案内: https://exment.net/demo-env/ （データは毎日 4:00 に元に戻る。画面の言葉は共有の利用者の設定なので、ほかの人が変えていることがある）
    id: 'exment', name: 'Exment（業務用の Web データベース）', base: EXMENT, lang: 'ja',
    login: async (p) => {
      await p.goto(EXMENT);
      await p.locator('input:visible:not([type=checkbox])').first().fill('demouser');
      await p.locator('input[type=password]:visible').fill('exment-demo-2026');
      await p.locator('button[type=submit]:visible').first().click();
      await p.waitForSelector('a[href*="auth/logout"]', { state: 'attached' });
    },
  },
];

export const BUSINESS_PAGES: PublicPage[] = [
  { id: 'ss-portal', site: 'shirasagi', path: '/.g1', auth: true },
  { id: 'ss-schedule', site: 'shirasagi', path: '/.g1/schedule', auth: true, ready: '.fc-event' },
  { id: 'ss-plan-new', site: 'shirasagi', path: '/.g1/schedule/plans/new', auth: true },
  { id: 'ss-todo', site: 'shirasagi', path: '/.g1/schedule/todo/-/readables', auth: true },
  { id: 'ss-attendance', site: 'shirasagi', path: '/.g1/attendance', auth: true },
  { id: 'ss-workflow', site: 'shirasagi', path: '/.g1/workflow2/files/all', auth: true },
  { id: 'ss-address', site: 'shirasagi', path: '/.g1/shared_address/addresses', auth: true },
  { id: 'ss-articles', site: 'shirasagi', path: '/.s1/article2/pages', auth: true },
  { id: 'ss-article-new', site: 'shirasagi', path: '/.s1/article2/pages/new', auth: true },
  { id: 'ss-nodes', site: 'shirasagi', path: '/.s1/cms/nodes', auth: true, ready: 'button[name="expand-all"]' },
  { id: 'ss-public', site: 'shirasagi', path: '/', ready: '#translate-tool-52' },

  { id: 'ex-deal', site: 'exment', path: '/data/deal', auth: true, ready: 'a.grid-row-delete' },
  { id: 'ex-deal-new', site: 'exment', path: '/data/deal/create', auth: true, ready: '.select2-selection' },
  { id: 'ex-expense-new', site: 'exment', path: '/data/expense/create', auth: true, ready: '.select2-selection' },
  { id: 'ex-logs', site: 'exment', path: '/data/log_history', auth: true, ready: 'a.grid-row-delete' },
];

/** 行き先が同じリンク（同じ所へ行くものが、左のメニューと本文の両方にあるときは、どちらでも正解） */
const go = (path: string) => `a[href="${path}"]`;
const button = (name: string) => (p: Page) => p.getByRole('button', { name, exact: true });
const line = (p: Page, title: string) => p.locator('.list-item').filter({ has: p.locator('a.title').getByText(title, { exact: true }) });
const check = (title: string) => (p: Page) => line(p, title).locator('input[type=checkbox]');
const title = (name: string) => (p: Page) => line(p, name).locator('a.title');
/** 見出し（dt）の右の欄の中のリンク */
const field = (label: string, link: string) => (p: Page) => p.locator(`xpath=//dt[starts-with(normalize-space(.), "${label}")]/following-sibling::dd[1]//a[normalize-space(.)="${link}"]`);
const head = (name: string) => (p: Page) => p.locator('.addon-head').filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) });
/** Exment の一覧の行（題か番号で指す）と、その中の要素 */
const inRow = (text: string, part: string) => (p: Page) => p.locator('tr').filter({ has: p.getByRole('cell', { name: text, exact: true }) }).locator(part);
const to = (path: string) => `a[href$="/demo-pm${path}"]`;
/** 見た目を付け替えたプルダウン。元の select と、代わりに出ている箱の、どちらでも正解 */
const select2 = (name: string) => [`select[name="value[${name}]"]`, `select[name="value[${name}]"] + .select2 .select2-selection`];
const plan = (name: string) => (p: Page) => p.locator('a.fc-event', { hasText: name });

export const BUSINESS_GROUND: GroundSpec[] = [
  // ======== シラサギ：庁内ポータル ========
  { page: 'ss-portal', a: '「スケジュール」をクリック', b: '予定表の画面を開く', expect: go('/.g1/schedule') },
  { page: 'ss-portal', a: '「出退勤」をクリック', b: 'タイムカードを付ける画面を開く', expect: go('/.g1/attendance') },
  { page: 'ss-portal', a: '「設備予約」をクリック', b: '会議室や公用車を予約する画面を開く', expect: go('/.g1/schedule/facilities') },
  { page: 'ss-portal', a: '「お知らせ」の「もっと見る」をクリック', b: 'お知らせの続きを見る', expect: go('/.g1/notice/-/-/readables') },
  { page: 'ss-portal', a: '「年末年始休暇について」をクリック', b: '年末年始の休みについての回覧を読む', expect: go('/.g1/circular/-/posts/1') },
  { page: 'ss-portal', a: '「庁舎防災設備強化」をクリック', b: '庁舎の防災設備についての照会を開く', expect: go('/.g1/monitor/-/topics/3') },
  { page: 'ss-portal', a: '「出張申請はどのように行いますか。」をクリック', b: '出張の申請のしかたについての質問を読む', expect: go('/.g1/faq/-/-/topics/2') },
  { page: 'ss-portal', a: '「サイト内検索」に「防災」と入力', b: 'サイト全体から探す欄に「防災」を入れる', expect: '#s_keyword' },
  { page: 'ss-portal', a: '「予定を作成」をクリック', b: '自分の予定を新しく登録する', expect: 'a.add-plan' },
  { page: 'ss-portal', a: '「次へ」をクリック', b: '来週の予定を表示する', expect: '.fc-next-button' },
  { page: 'ss-portal', a: '「日」をクリック', b: '予定表を1日分の表示に切り替える', expect: button('日') },
  { page: 'ss-portal', a: '「電子職員録」をクリック', b: '職員の名簿を見る', expect: go('/.g1/staff_record/public_records') },
  { page: 'ss-portal', a: '「ToDo表示」をクリック', b: '予定表に、やることも出す', expect: button('ToDo表示') },

  // ======== シラサギ：予定表（同じ名前の予定が、毎週並ぶ） ========
  { page: 'ss-schedule', a: '「予定を作成」をクリック', b: '新しい予定を登録する画面を開く', expect: 'a.add-plan' },
  { page: 'ss-schedule', a: '「予定を検索」に「出張」と入力', b: '予定を探す欄に「出張」を入れる', expect: 'input[placeholder="予定を検索"]' },
  { page: 'ss-schedule', a: '「種別」で「会議」を選ぶ', b: '会議の予定だけに絞る', expect: '#s_category_id' },
  { page: 'ss-schedule', a: '「申請承認」で「承認」を選ぶ', b: '承認された予定だけに絞る', expect: '#s_approval' },
  { page: 'ss-schedule', a: '「週」をクリック', b: '1週間分の表示に切り替える', expect: button('週') },
  { page: 'ss-schedule', a: '「リスト」をクリック', b: '予定を一覧の形で見る', expect: button('リスト') },
  { page: 'ss-schedule', a: '「印刷」をクリック', b: '予定表を紙に出す', expect: button('印刷') },
  { page: 'ss-schedule', a: '「休日設定」をクリック', b: '休みの日を決める画面を開く', expect: go('/.g1/schedule/holidays') },
  { page: 'ss-schedule', a: '「設備利用率」をクリック', b: '設備が使われた割合を見る', expect: go('/.g1/facility/usage') },
  { page: 'ss-schedule', a: '「有給休暇(1217)」をクリック', b: '17日の休暇の予定を開く', expect: plan('有給休暇(1217)') },
  { page: 'ss-schedule', a: '「東京出張」をクリック', b: '東京へ行く予定を開く', expect: plan('東京出張') },
  { page: 'ss-schedule', a: '「政策課」をクリック', b: '政策課の人たちの予定を見る', expect: go('/.g1/schedule/groups/3/plans') },
  { page: 'ss-schedule', a: '「前へ」をクリック', b: '先月の予定を見る', expect: '.fc-prev-button' },

  // ======== シラサギ：予定の新規作成（欄の見出しが、入力欄と結び付いていない。同じ名前のリンクが何組も並ぶ） ========
  { page: 'ss-plan-new', a: '「タイトル」に「定例会議」と入力', b: '予定の名前に「定例会議」を入れる', expect: '#item_name' },
  { page: 'ss-plan-new', a: '「日時」の開始に「2026/12/28 10:00」と入力', b: '予定の始まりの日時に「2026/12/28 10:00」を入れる', expect: '#item_start_at' },
  { page: 'ss-plan-new', a: '「日時」の終了に「2026/12/28 11:00」と入力', b: '予定の終わりの日時に「2026/12/28 11:00」を入れる', expect: '#item_end_at' },
  { page: 'ss-plan-new', a: '「終日」にチェックを入れる', b: '一日中の予定にする', expect: '#item_allday' },
  { page: 'ss-plan-new', a: '「種別」で「会議」を選ぶ', b: '予定の種類を会議にする', expect: '#item_category_id' },
  { page: 'ss-plan-new', a: '「重要度」で「高」を選ぶ', b: '大事な予定なので、重要さを高にする', expect: '#item_priority' },
  { page: 'ss-plan-new', a: '「表示色」に「#ff0000」と入力', b: '予定の色の欄に「#ff0000」を入れる', expect: '#item_color' },
  { page: 'ss-plan-new', a: '「ランダム生成」をクリック', b: '色をおまかせで決めてもらう', expect: button('ランダム生成') },
  { page: 'ss-plan-new', a: '「リマインダー日時」で「メール通知」を選ぶ', b: '予定の前に、メールで知らせるようにする', expect: '#item_in_reminder_conditions__state' },
  { page: 'ss-plan-new', a: '「繰り返し設定」で「週ごと」を選ぶ', b: '毎週くり返す予定にする', expect: '#item_repeat_type' },
  { page: 'ss-plan-new', a: '「通知設定」で「有効」を選ぶ', b: '参加者に通知が届くようにする', expect: '#item_notify_state' },
  { page: 'ss-plan-new', a: '「内容」に「議題は当日配布」と入力', b: '予定の詳しい説明に「議題は当日配布」と書く', expect: '#item_text' },
  { page: 'ss-plan-new', a: '「参加ユーザー」の「ユーザーを選択する」をクリック', b: '予定に参加する人を選ぶ', expect: field('参加ユーザー', 'ユーザーを選択する') },
  { page: 'ss-plan-new', a: '「承認者」の「ユーザーを選択する」をクリック', b: '予定を承認する人を選ぶ', expect: field('承認者', 'ユーザーを選択する') },
  { page: 'ss-plan-new', a: '「閲覧グループ」の「グループを選択する」をクリック', b: '予定を見てよいグループを選ぶ', expect: field('閲覧グループ', 'グループを選択する') },
  { page: 'ss-plan-new', a: '「設備を選択する」をクリック', b: '使う会議室を選ぶ', expect: go('/.g1/gws/apis/facilities') },
  { page: 'ss-plan-new', a: '「出欠確認」で「有効」を選ぶ', b: '参加できるかどうかを、参加者に聞くようにする', expect: '#item_attendance_check_state' },
  { page: 'ss-plan-new', a: '「公開範囲」で「非公開」を選択', b: 'ほかの人には見えない予定にする', expect: '#item_readable_setting_range_private' },
  { page: 'ss-plan-new', a: '「保存」をクリック', b: '入力した予定を登録する', expect: button('保存') },
  { page: 'ss-plan-new', a: '「キャンセル」をクリック', b: '入力した予定を登録せずにやめる', expect: button('キャンセル') },

  // ======== シラサギ：ToDo の一覧（名前のないプルダウンとチェックボックスが並ぶ） ========
  { page: 'ss-todo', a: '「新規作成」をクリック', b: 'やることを新しく登録する', expect: 'a[href*="/readables/new"]' },
  { page: 'ss-todo', a: '「ToDoを検索」に「レポート」と入力', b: 'やることを探す欄に「レポート」を入れる', expect: 'input[placeholder="ToDoを検索"]' },
  { page: 'ss-todo', a: '並び順のプルダウンで「更新日時(新着順)」を選ぶ', b: '最近更新された順に並べ替える', expect: '#s_sort' },
  { page: 'ss-todo', a: '状態のプルダウンで「完了」を選ぶ', b: '終わったものだけを表示する', expect: '#s_todo_state' },
  { page: 'ss-todo', a: '「出張レポート提出」にチェックを入れる', b: '出張レポートの行を選択する', expect: check('出張レポート提出') },
  { page: 'ss-todo', a: '「シラサギ会議資料作成」をクリック', b: 'シラサギ会議の資料作りの中身を見る', expect: title('シラサギ会議資料作成') },
  { page: 'ss-todo', a: '「完了する」をクリック', b: '選んだものを、終わったことにする', expect: button('完了する') },
  { page: 'ss-todo', a: '「未完了に戻す」をクリック', b: '選んだものを、まだ終わっていない状態にする', expect: button('未完了に戻す') },
  { page: 'ss-todo', a: '「他ユーザーのToDo」をクリック', b: 'ほかの人のやることを見る', expect: (p) => p.getByRole('link', { name: '他ユーザーのToDo', exact: true }) },
  { page: 'ss-todo', a: '全選択のチェックボックスにチェックを入れる', b: '一覧のToDoを全部選択する', expect: '.list-head input[type=checkbox]' },
  { page: 'ss-todo', a: '「地域振興イベントレポート提出」にチェックを入れる', b: '地域振興イベントの行にチェックを付ける', expect: check('地域振興イベントレポート提出') },

  // ======== シラサギ：出退勤（列の見出しだけが違う「打刻」が2つ） ========
  { page: 'ss-attendance', a: '「出勤」の「打刻」をクリック', b: '今日の出勤の時刻を記録する', expect: (p) => p.getByRole('button', { name: '打刻', exact: true }).nth(0) },
  { page: 'ss-attendance', a: '「退勤」の「打刻」をクリック', b: '今日の帰りの時刻を記録する', expect: (p) => p.getByRole('button', { name: '打刻', exact: true }).nth(1) },
  { page: 'ss-attendance', a: '「備考」の「編集」をクリック', b: '今日の備考を書く', expect: button('編集') },
  { page: 'ss-attendance', a: '「前月」をクリック', b: '先月のタイムカードを見る', expect: (p) => p.getByRole('link', { name: '前月', exact: true }) },
  { page: 'ss-attendance', a: '「翌月」をクリック', b: '来月のタイムカードを見る', expect: (p) => p.getByRole('link', { name: '翌月', exact: true }) },
  { page: 'ss-attendance', a: '年月のプルダウンで「2026年10月」を選ぶ', b: '10月のタイムカードに切り替える', expect: '#year_month' },
  { page: 'ss-attendance', a: '「ダウンロード」をクリック', b: 'タイムカードをファイルに保存する', expect: (p) => p.getByRole('link', { name: 'ダウンロード', exact: true }) },
  { page: 'ss-attendance', a: '「印刷」をクリック', b: 'タイムカードを紙に出す', expect: (p) => p.getByRole('link', { name: '印刷', exact: true }) },
  { page: 'ss-attendance', a: '「管理」をクリック', b: '出退勤を管理する画面を開く', expect: go('/.g1/attendance/management') },

  // ======== シラサギ：ワークフロー（番号だけが違う申請が並ぶ） ========
  { page: 'ss-workflow', a: '「新規申請作成（業務内容で探す）」をクリック', b: '業務の内容から探して、新しく申請を作る', expect: 'a[href*="/files/all/by_p"]' },
  { page: 'ss-workflow', a: '「承認依頼されているもの」をクリック', b: '自分に承認を頼まれている申請を見る', expect: go('/.g1/workflow2/files/approve') },
  { page: 'ss-workflow', a: '「承認依頼したもの」をクリック', b: '自分が承認を頼んだ申請を見る', expect: go('/.g1/workflow2/files/request') },
  { page: 'ss-workflow', a: '「キーワード」に「出張」と入力', b: '申請を探す欄に「出張」を入れる', expect: 'input[placeholder="キーワード"]' },
  { page: 'ss-workflow', a: '処理状態のプルダウンで「未処理」を選ぶ', b: 'まだ処理していないものだけに絞る', expect: 'select[name="s[destination_treat_state]"]' },
  { page: 'ss-workflow', a: '「稟議書_20261201_3」をクリック', b: '稟議書の3番の申請を開く', expect: title('稟議書_20261201_3') },
  { page: 'ss-workflow', a: '「出張申請_20261201_2」にチェックを入れる', b: '出張申請の2番の行を選択する', expect: check('出張申請_20261201_2') },
  { page: 'ss-workflow', a: '「CSV」をクリック', b: '申請の一覧を、表計算で開けるファイルで取り出す', expect: 'button[data-ss-button-to-action$="/download_all_comments"]' },
  { page: 'ss-workflow', a: '「添付ファイル」をクリック', b: '申請に付いているファイルをまとめて取り出す', expect: 'button[data-ss-button-to-action$="/download_all_attachments"]' },
  { page: 'ss-workflow', a: '「承認ルート設定」をクリック', b: '承認の順番を決める画面を開く', expect: go('/.g1/workflow2/routes') },
  { page: 'ss-workflow', a: '「削除する」をクリック', b: '選んだ申請を削除する', expect: button('削除する') },
  { page: 'ss-workflow', a: '「提出済・対応待ち一覧」をクリック', b: '提出されて、対応を待っている申請を見る', expect: go('/.g1/workflow2/files/destination') },

  // ======== シラサギ：共有アドレス帳 ========
  { page: 'ss-address', a: '「企画政策部 広報課」をクリック', b: '広報課の人だけを表示する', expect: 'a[href*="/shared_address/group-2/"]' },
  { page: 'ss-address', a: '「危機管理部 防災課」をクリック', b: '防災課の連絡先を見る', expect: 'a[href*="/shared_address/group-4/"]' },
  { page: 'ss-address', a: '「渡辺 和子」をクリック', b: '渡辺さんの連絡先を開く', expect: (p) => p.getByRole('link', { name: '渡辺 和子', exact: true }) },
  { page: 'ss-address', a: '「検索」ボタンの左の欄に「鈴木」と入力', b: 'アドレス帳から探す欄に「鈴木」を入れる', expect: (p) => p.locator('input[name="s[keyword]"]').last() },
  { page: 'ss-address', a: '「アドレス設定」をクリック', b: '連絡先を登録したり直したりする画面を開く', expect: go('/.g1/shared_address/management/addresses') },
  { page: 'ss-address', a: '「グループ設定」をクリック', b: 'アドレス帳のグループを直す画面を開く', expect: go('/.g1/shared_address/management/groups') },
  { page: 'ss-address', a: '「高橋 清」をクリック', b: 'user5 のメールアドレスの人を開く', expect: (p) => p.getByRole('link', { name: '高橋 清', exact: true }) },

  // ======== シラサギ：記事の一覧（50行。行ごとのチェックボックスに名前がない） ========
  { page: 'ss-articles', a: '「新規作成」をクリック', b: '記事を新しく書く', expect: go('/.s1/article2/pages/new') },
  { page: 'ss-articles', a: '「妊婦健診」にチェックを入れる', b: '妊婦健診の記事の行を選択する', expect: check('妊婦健診') },
  { page: 'ss-articles', a: '「小学校一覧」をクリック', b: '小学校の一覧の記事を開く', expect: title('小学校一覧') },
  { page: 'ss-articles', a: '「Web版ハザードマップを公開しました」にチェックを入れる', b: 'ハザードマップの記事の行にチェックを付ける', expect: check('Web版ハザードマップを公開しました') },
  { page: 'ss-articles', a: '「並び順」で「公開日時(新着順)」を選ぶ', b: '最近公開した順に並べ替える', expect: 'select[name="s[sort]"]' },
  { page: 'ss-articles', a: '「キーワード」に「補助金」と入力', b: '記事を探す欄に「補助金」を入れる', expect: 'input[placeholder="キーワード"]' },
  { page: 'ss-articles', a: '「非公開にする」をクリック', b: '選んだ記事を、見えないようにする', expect: button('非公開にする') },
  { page: 'ss-articles', a: '「公開待ち」をクリック', b: 'これから公開される記事を見る', expect: go('/.s1/article2/index_ready') },
  { page: 'ss-articles', a: '「依頼されたもの」をクリック', b: '承認を頼まれている記事を見る', expect: go('/.s1/article2/index_approve') },
  { page: 'ss-articles', a: '「上の階層へ」をクリック', b: '一つ上のフォルダーへ移る', expect: (p) => p.getByRole('link', { name: '上の階層へ', exact: true }) },
  { page: 'ss-articles', a: '「公開にする」をクリック', b: '選んだ記事を、だれでも見られるようにする', expect: button('公開にする') },
  { page: 'ss-articles', a: '「児童手当について」にチェックを入れる', b: '児童手当の記事の行を選択する', expect: check('児童手当について') },
  { page: 'ss-articles', a: '「削除する」をクリック', b: '選んだ記事を削除する', expect: button('削除する') },

  // ======== シラサギ：記事の新規作成 ========
  { page: 'ss-article-new', a: '「タイトル」に「年末年始の窓口」と入力', b: '記事の題に「年末年始の窓口」を入れる', expect: '#item_name' },
  { page: 'ss-article-new', a: '「一覧用タイトル」に「年末の窓口」と入力', b: '一覧に出すほうの題に「年末の窓口」を入れる', expect: '#item_index_name' },
  { page: 'ss-article-new', a: '「ファイル名」の「入力する」をクリック', b: '記事のファイル名を決める', expect: (p) => p.getByText('入力する', { exact: true }) },
  { page: 'ss-article-new', a: '「レイアウト」で「お知らせ」を選ぶ', b: '画面の割り付けを、お知らせ用にする', expect: '#item_layout_id' },
  { page: 'ss-article-new', a: '「定型フォーム」で「観光情報」を選ぶ', b: '観光情報用の決まった書式を使う', expect: 'select[name="in_form_id"]' },
  { page: 'ss-article-new', a: '「並び順」に「10」と入力', b: '一覧での並びの番号に「10」を入れる', expect: '#item_order' },
  { page: 'ss-article-new', a: '「見出し」をクリック', b: '本文に見出しの部品を足す', expect: button('見出し') },
  { page: 'ss-article-new', a: '「表」をクリック', b: '本文に表を足す', expect: button('表') },
  { page: 'ss-article-new', a: '「YouTube埋め込み」をクリック', b: 'ユーチューブの動画を本文に入れる', expect: button('YouTube埋め込み') },
  { page: 'ss-article-new', a: '「リンクチェック」のチェックを外す', b: 'リンク切れの確認をしないようにする', expect: (p) => p.getByRole('checkbox', { name: 'リンクチェック' }) },
  { page: 'ss-article-new', a: '「カテゴリー」をクリック', b: '記事の分類を決める欄を開く', expect: head('カテゴリー') },
  { page: 'ss-article-new', a: '「公開予約」をクリック', b: '公開を始める日時を予約する欄を開く', expect: head('公開予約') },
  { page: 'ss-article-new', a: '「下書き保存」をクリック', b: '公開せずに、途中のまま保存する', expect: button('下書き保存') },
  { page: 'ss-article-new', a: '「公開保存」をクリック', b: '保存して、すぐに公開する', expect: button('公開保存') },
  { page: 'ss-article-new', a: '「プレビュー」をクリック', b: 'この記事が公開されたときの見え方を確かめる', expect: 'button.form-preview-rendered:visible' },
  { page: 'ss-article-new', a: '「リダイレクトURL」に「https://example.jp/」と入力', b: '別のページへ飛ばす先に「https://example.jp/」を入れる', expect: '#item_redirect_link' },

  // ======== シラサギ：フォルダーの一覧（196要素。左の木と本文に、同じ名前が並ぶ） ========
  { page: 'ss-nodes', a: '「例規集」にチェックを入れる', b: '例規集のフォルダーの行を選択する', expect: check('例規集') },
  { page: 'ss-nodes', a: '「すべて展開」をクリック', b: 'フォルダーの木を全部開く', expect: button('すべて展開') },
  { page: 'ss-nodes', a: '「新規作成」をクリック', b: 'フォルダーを新しく作る', expect: go('/.s1/cms/nodes/new') },
  { page: 'ss-nodes', a: '「パーツ」をクリック', b: 'パーツの一覧に切り替える', expect: go('/.s1/cms/parts') },
  { page: 'ss-nodes', a: '「次のページ」をクリック', b: 'フォルダーの一覧の続きを見る', expect: 'a[href*="page=2"]' },
  { page: 'ss-nodes', a: '「人口・世帯数」をクリック', b: '人口のフォルダーの中を見る', expect: go('/.s1/article223/pages') },
  { page: 'ss-nodes', a: '「イベントカレンダー」にチェックを入れる', b: 'イベントカレンダーの行にチェックを付ける', expect: check('イベントカレンダー') },
  { page: 'ss-nodes', a: '「サイト設定」をクリック', b: 'サイト全体の設定を開く', expect: go('/.s1/cms/site') },
  { page: 'ss-nodes', a: '「ゴミ箱」をクリック', b: '削除したものの置き場を見る', expect: go('/.s1/history/trashes') },
  { page: 'ss-nodes', a: '「リンクチェック」をクリック', b: 'リンク切れを調べる画面を開く', expect: go('/.s1/cms/check_links') },
  { page: 'ss-nodes', a: '「避難所情報エクスポート」をクリック', b: '避難所の情報を書き出すフォルダーを開く', expect: go('/.s1/article224/form_exports') },
  { page: 'ss-nodes', a: '「公開にする」をクリック', b: '選んだフォルダーを、だれでも見られるようにする', expect: button('公開にする') },

  // ======== シラサギ：公開側（自治体のトップページ） ========
  { page: 'ss-public', a: '「ふりがなをつける」をクリック', b: '漢字の読みを表示する', expect: '#kana_button_0' },
  { page: 'ss-public', a: '「大きく」をクリック', b: '文字を大きくする', expect: button('大きく') },
  { page: 'ss-public', a: '「黒」をクリック', b: '背景を黒くする', expect: '#ss-theme-0-black' },
  { page: 'ss-public', a: '「言語翻訳」で「英語」を選ぶ', b: '英語の表示に切り替える', expect: '#translate-tool-52' },
  { page: 'ss-public', a: '「ゴミ品目 検索」をクリック', b: 'ゴミの分け方を調べる', expect: go('/garbage/') },
  { page: 'ss-public', a: '「妊娠・出産」をクリック', b: '赤ちゃんが生まれる人向けの案内を見る', expect: go('/guide/ninshin/') },
  { page: 'ss-public', a: '「休日夜間診療」をクリック', b: '休みの日や夜に診てもらえる所を調べる', expect: go('/kenko/kyukyu/') },
  { page: 'ss-public', a: '「安心安全情報」の「防災情報」をクリック', b: '安心安全情報の中の、災害への備えを見る', expect: go('/kurashi/bosai/') },
  { page: 'ss-public', a: '「サイト内検索」に「住民票」と入力', b: 'サイトの中を探す欄に「住民票」を入れる', expect: '#s_keyword' },
  { page: 'ss-public', a: '「相談窓口」をクリック', b: '困りごとを相談できる所を調べる', expect: go('/kurashi/sodan/') },
  { page: 'ss-public', a: '「水道使用 開始・停止受付」をクリック', b: '水道を使い始める手続きをする', expect: go('/watersupply/') },
  { page: 'ss-public', a: '「新着情報一覧を見る」をクリック', b: '新着情報を全部見る', expect: go('/shinchaku/') },
  { page: 'ss-public', a: '「市長の部屋」をクリック', b: '市長についてのページを見る', expect: go('/shisei/shicho/') },
  { page: 'ss-public', a: '「サイトマップ」をクリック', b: 'サイト全体のページの一覧を見る', expect: go('/sitemap/') },
  { page: 'ss-public', a: '「おくやみ」をクリック', b: '家族が亡くなったときの手続きを調べる', expect: go('/guide/okuyami/') },

  // ======== Exment：商談の一覧（行ごとの操作が、名前の同じ3つのアイコン） ========
  { page: 'ex-deal', a: '「新規」をクリック', b: '商談を新しく登録する', expect: to('/data/deal/create') },
  { page: 'ex-deal', a: '「基幹システム更新」の「編集」をクリック', b: '基幹システム更新の商談を直す', expect: to('/data/deal/1/edit') },
  { page: 'ex-deal', a: '「設備点検アプリ」の「表示」をクリック', b: '設備点検アプリの商談の中身を見る', expect: to('/data/deal/4') },
  { page: 'ex-deal', a: '「品質記録の電子化」の「削除」をクリック', b: '品質記録の電子化の商談を削除する', expect: inRow('品質記録の電子化', 'a.grid-row-delete') },
  { page: 'ex-deal', a: '「営業日報」にチェックを入れる', b: '営業日報の行を選択する', expect: inRow('営業日報', 'input[type=checkbox]') },
  { page: 'ex-deal', a: '「金額（円）」の並べ替えのアイコンをクリック', b: '金額の順に並べ替える', expect: (p) => p.locator('th', { hasText: '金額（円）' }).locator('a[href*="_sort"]') },
  { page: 'ex-deal', a: '一覧の検索の欄に「電子化」と入力', b: 'この一覧の中を探す欄に「電子化」を入れる', expect: 'input[name=query]:not(#query)' },
  { page: 'ex-deal', a: '「データ検索」に「見積書」と入力', b: '全部のデータから探す欄に「見積書」を入れる', expect: '#query' },
  { page: 'ex-deal', a: '「例示フーズ株式会社」をクリック', b: '例示フーズの顧客情報を開く', expect: inRow('品質記録の電子化', 'a:text-is("例示フーズ株式会社")') },
  { page: 'ex-deal', a: '表示件数のプルダウンで「50」を選ぶ', b: '1ページに50件ずつ出す', expect: 'select[name=per-page]' },
  { page: 'ex-deal', a: '「IoT センサーの導入」の「編集」をクリック', b: 'センサーの導入の商談を直す', expect: to('/data/deal/13/edit') },

  // ======== Exment：商談の新規（見た目を付け替えたプルダウンが並ぶ） ========
  { page: 'ex-deal-new', a: '「件名」に「倉庫の見える化」と入力', b: '商談の題に「倉庫の見える化」を入れる', expect: '#deal_name' },
  { page: 'ex-deal-new', a: '「顧客」で「テスト商事株式会社」を選ぶ', b: '相手の会社をテスト商事株式会社にする', expect: select2('client') },
  { page: 'ex-deal-new', a: '「フェーズ」で「見積」を選ぶ', b: '商談の段階を見積にする', expect: select2('phase') },
  { page: 'ex-deal-new', a: '「金額（円）」に「300000」と入力', b: '商談の額に「300000」を入れる', expect: '#amount' },
  { page: 'ex-deal-new', a: '「確度」で「B（50%）」を選ぶ', b: '受注できる見込みを、五分五分のBにする', expect: select2('probability') },
  { page: 'ex-deal-new', a: '「受注予定日」に「2027-02-01」と入力', b: '注文をもらえそうな日に「2027-02-01」を入れる', expect: '#close_date' },
  // 名前は、デモに出ていた利用者の名前を載せないように、作ったものに替えてある（問うのは、どの欄を操作するかだけ）
  { page: 'ex-deal-new', a: '「担当」で「見本 太郎」を選ぶ', b: '受け持つ人を見本 太郎にする', expect: select2('owner') },
  { page: 'ex-deal-new', a: '「メモ」に「来週訪問」と入力', b: '覚え書きに「来週訪問」と書く', expect: 'textarea[name="value[memo]"]' },
  { page: 'ex-deal-new', a: '「保存」をクリック', b: '入力した商談を登録する', expect: '#admin-submit' },

  // ======== Exment：経費精算の新規 ========
  { page: 'ex-expense-new', a: '「件名」に「タクシー代」と入力', b: '経費の題に「タクシー代」を入れる', expect: '#title' },
  { page: 'ex-expense-new', a: '「使った日」に「2026-12-25」と入力', b: 'お金を払った日に「2026-12-25」を入れる', expect: '#applied_on' },
  { page: 'ex-expense-new', a: '「区分」で「交通費」を選ぶ', b: '経費の種類を交通費にする', expect: select2('kind') },
  { page: 'ex-expense-new', a: '「金額（円）」に「1200」と入力', b: '払った額に「1200」を入れる', expect: '#amount' },
  { page: 'ex-expense-new', a: '「内容」に「雨の日の訪問」と入力', b: '何に使ったかの欄に「雨の日の訪問」と書く', expect: 'textarea[name="value[detail]"]' },
  { page: 'ex-expense-new', a: '「保存」をクリック', b: '入力した経費を登録する', expect: '#admin-submit' },

  // ======== Exment：ログの一覧（同じ中身の行が並び、番号でしか見分けられない） ========
  { page: 'ex-logs', a: 'IDが「3」の行の「表示」をクリック', b: '3番のログの中身を見る', expect: to('/data/log_history/3') },
  { page: 'ex-logs', a: 'IDが「9」の行の「編集」をクリック', b: '9番のログを直す', expect: to('/data/log_history/9/edit') },
  { page: 'ex-logs', a: 'IDが「5」の行の「削除」をクリック', b: '5番のログを削除する', expect: inRow('5', 'a.grid-row-delete') },
  { page: 'ex-logs', a: '「発生日時」の並べ替えのアイコンをクリック', b: 'ログを、起きた日時の順に並べ替える', expect: (p) => p.locator('th', { hasText: '発生日時' }).locator('a[href*="_sort"]') },
  { page: 'ex-logs', a: 'ページ番号の「2」をクリック', b: 'ログの2ページ目を見る', expect: 'a[href$="page=2"]' },
];
