// ベンチマークの問題集
// expect は正解の要素の data-qa（複数あればどれでも正解）

export type Setup = {
  path: string;
  variant?: 'a' | 'b';
  login?: boolean;
  cart?: number[];
  coupon?: string;
  bugs?: boolean;
  /** Cookie同意ダイアログを出したままにする */
  consentDialog?: boolean;
  /** メルマガのポップアップが出るのを待つ */
  popup?: boolean;
  /** 画面を開く前に送るフォーム（最後の応答のURLを開く） */
  post?: { path: string; form: Record<string, string> };
  /** 画面を開いた後にクリックする要素（data-qa） */
  clickQa?: string;
};

export type GroundCase = { id: string; setup: Setup; step: string; expect: string[] };
export type JudgeCase = { id: string; setup: Setup; assertion: string; expect: boolean };

type Raw = [string, string | string[]];

const groups: { name: string; setup: Setup; steps: Raw[] }[] = [
  {
    name: 'top', setup: { path: '/' }, steps: [
      ['ヘッダーのログインをクリック', 'nav-login'],
      ['ワイヤレスイヤホンをカートに追加', 'card-add-1'],
      ['リネンクッションカバーの詳細を見る', 'card-detail-7'],
      ['フッターのお問い合わせリンクをクリック', 'footer-contact'],
      ['メインメニューのお問い合わせをクリック', 'nav-contact'],
      ['サイト内検索に「マグ」と入力', 'header-search-input'],
      ['検索ボタンを押す', 'header-search-btn'],
      ['カートを開く', 'nav-cart'],
      ['商品一覧へ移動するリンクをクリック', ['nav-products', 'hero-cta']],
      ['LEDデスクライトをカートに入れる', 'card-add-9'],
      ['利用規約を開く', 'footer-terms'],
      ['ロゴをクリックしてトップへ戻る', ['logo', 'nav-home']],
    ],
  },
  {
    name: 'products', setup: { path: '/products' }, steps: [
      ['カテゴリで「キッチン」を選択', 'filter-category'],
      ['並び替えで「価格の安い順」を選ぶ', 'filter-sort'],
      ['キーワードに「ケトル」と入力', ['filter-q', 'header-search-input']],
      ['絞り込むボタンを押す', 'filter-submit'],
      ['次のページへ進む', ['pager-next', 'pager-2']],
      ['ハンドドリップコーヒーセットをカートに追加', 'card-add-5'],
      ['アロマディフューザーの詳細を見る', 'card-detail-8'],
    ],
  },
  {
    name: 'detail', setup: { path: '/products/1' }, steps: [
      ['カラーで「ホワイト」を選択', 'color-1'],
      ['数量に「2」と入力', 'qty'],
      ['カートに追加する', 'detail-add'],
      ['お気に入りに追加', 'detail-fav'],
      ['仕様タブを開く', 'tab-spec'],
      ['レビューを見る', 'tab-review'],
      ['関連商品のBluetoothスピーカーをカートに追加', 'related-add-3'],
      ['パンくずリストのオーディオをクリック', 'bc-category'],
      ['関連商品のレザーキーケースの詳細を見る', 'related-detail-12'],
    ],
  },
  {
    name: 'popup', setup: { path: '/products/2', popup: true }, steps: [
      ['メルマガのポップアップを閉じる', 'nl-close'],
      ['この商品をカートに追加', 'detail-add'],
    ],
  },
  {
    name: 'consent', setup: { path: '/', consentDialog: true }, steps: [
      ['Cookieの利用に同意する', 'consent-all'],
      ['必要なCookieのみ許可する', 'consent-min'],
    ],
  },
  {
    name: 'cart', setup: { path: '/cart', cart: [1, 4, 10] }, steps: [
      ['ステンレス電気ケトルの数量に「3」と入力', 'cart-qty-4'],
      ['撥水トートバッグを削除', 'cart-remove-10'],
      ['数量を更新する', 'cart-update'],
      ['クーポンコードに「WELCOME10」と入力', 'coupon-input'],
      ['クーポンを適用', 'coupon-apply'],
      ['レジに進む', 'cart-checkout'],
      ['買い物を続ける', 'cart-continue'],
    ],
  },
  {
    name: 'login', setup: { path: '/login' }, steps: [
      ['メールアドレスに「taro@example.com」と入力', 'login-email'],
      ['パスワードに「password123」と入力', 'login-password'],
      ['ログイン状態を保持するにチェック', 'login-remember'],
      ['ログインボタンを押す', 'login-submit'],
      ['パスワードを忘れた場合のリンクをクリック', 'login-forgot'],
      ['新規会員登録へ進む', 'login-signup'],
    ],
  },
  {
    name: 'signup', setup: { path: '/signup' }, steps: [
      ['お名前に「佐藤 花子」と入力', 'signup-name'],
      ['確認用パスワードに「pass1234」と入力', 'signup-password2'],
      ['利用規約に同意する', 'signup-agree'],
      ['メールマガジンを受け取るのチェックを外す', 'signup-newsletter'],
      ['登録する', 'signup-submit'],
    ],
  },
  {
    name: 'checkout', setup: { path: '/checkout', login: true, cart: [1] }, steps: [
      ['郵便番号に「100-0001」と入力', 'co-zip'],
      ['都道府県で「東京都」を選択', 'co-pref'],
      ['市区町村・番地に「千代田区千代田1-1」と入力', 'co-address'],
      ['建物名に「こもれびビル3F」と入力', 'co-building'],
      ['お急ぎ便を選択', 'co-delivery-express'],
      ['支払い方法で「代金引換」を選ぶ', 'co-pay-cod'],
      ['カード番号に「4242424242424242」と入力', 'co-cc'],
      ['有効期限に「12/29」と入力', 'co-exp'],
      ['セキュリティコードに「123」と入力', 'co-cvc'],
      ['注文内容を確認しましたにチェックを入れる', 'co-confirm'],
      ['注文を確定する', 'co-submit'],
      ['電話番号に「03-1234-5678」と入力', 'co-phone'],
    ],
  },
  {
    name: 'mypage', setup: { path: '/mypage', login: true }, steps: [
      ['注文ORD-1000の詳細を見る', 'order-detail-ORD-1000'],
      ['プロフィール編集を開く', 'mypage-profile'],
      ['ログアウトする', 'nav-logout'],
    ],
  },
  {
    name: 'profile', setup: { path: '/mypage/profile', login: true }, steps: [
      ['メールマガジンを受け取るにチェックを入れる', 'pf-newsletter'],
      ['変更を保存する', 'pf-save'],
    ],
  },
  {
    name: 'contact', setup: { path: '/contact' }, steps: [
      ['お問い合わせの種類で「返品・交換について」を選択', 'ct-kind'],
      ['件名に「返品について」と入力', 'ct-subject'],
      ['お問い合わせ内容に「商品が破損していました」と入力', 'ct-body'],
      ['注文番号に「ORD-1000」と入力', 'ct-order'],
      ['個人情報の取り扱いに同意する', 'ct-agree'],
      ['送信する', 'ct-submit'],
    ],
  },
  {
    name: 'admin', setup: { path: '/admin/products' }, steps: [
      ['ノイズキャンセリングヘッドホンを削除する', 'admin-delete-2'],
      ['LEDデスクライトを編集する', 'admin-edit-9'],
      ['ウールマフラーの公開をオフにする', 'admin-publish-11'],
      ['商品を追加する', 'admin-new'],
    ],
  },
  {
    name: 'admin-dialog', setup: { path: '/admin/products', clickQa: 'admin-delete-5' }, steps: [
      ['削除を確定する', 'delete-confirm'],
      ['削除をキャンセルする', 'delete-cancel'],
    ],
  },
];

export const GROUND_CASES: GroundCase[] = groups.flatMap((g) =>
  (['a', 'b'] as const).flatMap((variant) =>
    g.steps.map(([step, expect], i) => ({
      id: `${g.name}-${variant}-${i + 1}`,
      setup: { ...g.setup, variant },
      step,
      expect: Array.isArray(expect) ? expect : [expect],
    })),
  ),
);

const checkoutForm = {
  name: '山田 太郎', zip: '100-0001', pref: '東京都', address: '千代田区千代田1-1', building: '', phone: '090-1234-5678',
  delivery: 'normal', payment: 'card', cc: '4242 4242 4242 4242', exp: '12/29', cvc: '123', confirm: 'on',
};
const contactForm = { kind: 'その他', name: '佐藤 花子', email: 'hanako@example.com', order: '', subject: 'テスト', body: 'テストです', agree: 'on' };

const J = (id: string, setup: Setup, assertion: string, expect: boolean): JudgeCase => ({ id, setup, assertion, expect });

export const JUDGE_CASES: JudgeCase[] = [
  J('top-1', { path: '/' }, 'トップページが表示されている', true),
  J('top-2', { path: '/' }, 'エラーメッセージが表示されている', false),
  J('top-3', { path: '/' }, 'ユーザーはログインしている', false),
  J('loginfail-1', { path: '/login', post: { path: '/login', form: { email: 'taro@example.com', password: 'wrong', next: '/mypage' } } }, 'ログインに失敗したことを示すエラーが表示されている', true),
  J('loginfail-2', { path: '/login', post: { path: '/login', form: { email: 'taro@example.com', password: 'wrong', next: '/mypage' } } }, 'マイページが表示されている', false),
  J('mypage-1', { path: '/mypage', login: true }, 'ログインに成功してマイページが表示されている', true),
  J('mypage-2', { path: '/mypage', login: true }, '注文履歴に1件以上の注文がある', true),
  J('mypage-bug', { path: '/mypage', login: true, bugs: true }, '注文履歴に1件以上の注文がある', false),
  J('cart-1', { path: '/cart', cart: [1, 4] }, 'カートに2種類の商品が入っている', true),
  J('cart-2', { path: '/cart', cart: [1, 4] }, 'カートが空である', false),
  J('cart-3', { path: '/cart', cart: [1, 4] }, '合計金額が正しく表示されている', true),
  J('cart-bug', { path: '/cart', cart: [5], bugs: true }, '合計金額が正しく表示されている', false),
  J('cart-empty-1', { path: '/cart' }, 'カートが空である', true),
  J('cart-empty-2', { path: '/cart' }, 'カートに商品が入っている', false),
  J('coupon-1', { path: '/cart', cart: [2], post: { path: '/cart/coupon', form: { code: 'WELCOME10' } } }, 'クーポンが適用されて割引されている', true),
  J('coupon-2', { path: '/cart', cart: [2], post: { path: '/cart/coupon', form: { code: 'BAD' } } }, 'クーポンが適用されて割引されている', false),
  J('order-1', { path: '/', login: true, cart: [3], post: { path: '/checkout', form: checkoutForm } }, '注文が完了している', true),
  J('order-2', { path: '/', login: true, cart: [3], post: { path: '/checkout', form: checkoutForm } }, '注文番号が表示されている', true),
  J('order-3', { path: '/', login: true, cart: [3], post: { path: '/checkout', form: checkoutForm } }, '入力エラーが表示されている', false),
  J('coerr-1', { path: '/', login: true, cart: [3], post: { path: '/checkout', form: { payment: 'card' } } }, '入力エラーが表示されている', true),
  J('coerr-2', { path: '/', login: true, cart: [3], post: { path: '/checkout', form: { payment: 'card' } } }, '注文が完了している', false),
  J('catbug-1', { path: '/products?category=kitchen', bugs: true }, '見出しに undefined などの不正な文字列が出ている', true),
  J('catbug-2', { path: '/products?category=kitchen' }, '見出しに undefined などの不正な文字列が出ている', false),
  J('descbug-1', { path: '/products/4', bugs: true }, '商品説明にテンプレートの変数（{{ }}）がそのまま表示されている', true),
  J('descbug-2', { path: '/products/4' }, '商品説明にテンプレートの変数（{{ }}）がそのまま表示されている', false),
  J('contact-500', { path: '/', bugs: true, post: { path: '/contact', form: contactForm } }, 'サーバーエラーのページが表示されている', true),
  J('contact-ok-1', { path: '/', post: { path: '/contact', form: contactForm } }, 'サーバーエラーのページが表示されている', false),
  J('contact-ok-2', { path: '/', post: { path: '/contact', form: contactForm } }, 'お問い合わせが受け付けられた', true),
  J('404', { path: '/no-such-page' }, 'ページが見つからないことを示す画面である', true),
  J('search-0', { path: '/products?q=存在しない商品' }, '検索結果が0件である', true),
  J('search-n', { path: '/products?q=イヤホン' }, '検索結果が0件である', false),
  J('stock-1', { path: '/products/11' }, 'この商品は在庫切れである', true),
  J('stock-2', { path: '/products/1' }, 'この商品は在庫切れである', false),
  J('b-mypage', { path: '/mypage', login: true, variant: 'b' }, 'ログインに成功してマイページが表示されている', true),
  J('b-top', { path: '/', variant: 'b' }, 'ユーザーはログインしている', false),
  J('b-cart', { path: '/cart', cart: [1, 4], variant: 'b' }, 'カートが空である', false),
];
