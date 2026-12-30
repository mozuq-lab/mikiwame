// こもれび雑貨店（デモECサイト）のデータとラベル定義

export type Product = {
  id: number;
  name: string;
  category: CategoryId;
  price: number;
  stock: number;
  rating: number;
  colors: string[];
  description: string;
  specs: [string, string][];
};

export type CategoryId = 'audio' | 'kitchen' | 'interior' | 'fashion';

export const CATEGORIES: Record<CategoryId, string> = {
  audio: 'オーディオ',
  kitchen: 'キッチン',
  interior: 'インテリア',
  fashion: 'ファッション',
};

export const PRODUCTS: Product[] = [
  { id: 1, name: 'ワイヤレスイヤホン', category: 'audio', price: 12800, stock: 24, rating: 4.3, colors: ['ブラック', 'ホワイト'],
    description: '片耳4.5gの軽量設計。最大8時間の連続再生に対応したワイヤレスイヤホンです。', specs: [['重量', '片耳4.5g'], ['連続再生', '8時間'], ['防水', 'IPX4']] },
  { id: 2, name: 'ノイズキャンセリングヘッドホン', category: 'audio', price: 29800, stock: 6, rating: 4.6, colors: ['ブラック', 'シルバー'],
    description: '周囲の騒音を抑えるアクティブノイズキャンセリング搭載のヘッドホン。', specs: [['重量', '250g'], ['連続再生', '30時間'], ['接続', 'Bluetooth 5.3']] },
  { id: 3, name: 'Bluetoothスピーカー', category: 'audio', price: 8980, stock: 15, rating: 4.1, colors: ['ネイビー', 'レッド'],
    description: 'アウトドアでも使える防水仕様のコンパクトなBluetoothスピーカー。', specs: [['出力', '10W'], ['防水', 'IPX7'], ['連続再生', '12時間']] },
  { id: 4, name: 'ステンレス電気ケトル', category: 'kitchen', price: 5480, stock: 30, rating: 4.4, colors: ['シルバー'],
    description: '1リットルのお湯が約4分で沸く、細口ノズルのステンレス電気ケトル。', specs: [['容量', '1.0L'], ['消費電力', '1200W'], ['材質', 'ステンレス']] },
  { id: 5, name: 'ハンドドリップコーヒーセット', category: 'kitchen', price: 6200, stock: 12, rating: 4.5, colors: ['ブラウン'],
    description: 'ドリッパー、サーバー、ペーパーフィルター40枚がそろったスターターセット。', specs: [['内容', 'ドリッパー/サーバー/フィルター'], ['容量', '600ml']] },
  { id: 6, name: '波佐見焼マグカップ', category: 'kitchen', price: 2420, stock: 48, rating: 4.7, colors: ['白磁', '藍'],
    description: '長崎県波佐見町でつくられた、手になじむ厚みのマグカップ。', specs: [['容量', '300ml'], ['電子レンジ', '対応']] },
  { id: 7, name: 'リネンクッションカバー', category: 'interior', price: 3300, stock: 20, rating: 4.2, colors: ['生成り', 'グレー', 'ネイビー'],
    description: 'フレンチリネン100%のクッションカバー。洗うほどに風合いが増します。', specs: [['サイズ', '45×45cm'], ['素材', 'リネン100%']] },
  { id: 8, name: 'アロマディフューザー', category: 'interior', price: 7700, stock: 9, rating: 4.0, colors: ['ホワイト', 'ウッド'],
    description: '超音波式のアロマディフューザー。タイマーとやさしい照明付き。', specs: [['タンク容量', '200ml'], ['タイマー', '1/3/6時間']] },
  { id: 9, name: 'LEDデスクライト', category: 'interior', price: 9900, stock: 14, rating: 4.3, colors: ['ホワイト', 'ブラック'],
    description: '調光・調色できるLEDデスクライト。USB充電ポート付き。', specs: [['明るさ', '5段階'], ['色温度', '3段階']] },
  { id: 10, name: '撥水トートバッグ', category: 'fashion', price: 4950, stock: 33, rating: 4.4, colors: ['ベージュ', 'カーキ', 'ブラック'],
    description: '急な雨でも安心な撥水加工のトートバッグ。A4サイズが入ります。', specs: [['サイズ', 'W40×H32×D14cm'], ['素材', 'ナイロン']] },
  { id: 11, name: 'ウールマフラー', category: 'fashion', price: 6600, stock: 0, rating: 4.6, colors: ['グレー', 'キャメル'],
    description: 'やわらかなメリノウールを使ったマフラー。', specs: [['サイズ', '180×30cm'], ['素材', 'ウール100%']] },
  { id: 12, name: 'レザーキーケース', category: 'fashion', price: 5280, stock: 18, rating: 4.1, colors: ['ブラウン', 'ブラック'],
    description: '国産牛革を使った4連のキーケース。使うほどに味わいが出ます。', specs: [['連数', '4連'], ['素材', '牛革']] },
];

export const FEATURED_IDS = [1, 4, 7, 10, 3, 9];

export const RELATED: Record<number, number[]> = {
  1: [2, 3, 12], 2: [1, 3, 9], 3: [1, 2, 10], 4: [5, 6, 8], 5: [4, 6, 1], 6: [5, 4, 7],
  7: [8, 9, 6], 8: [7, 9, 4], 9: [8, 7, 2], 10: [11, 12, 7], 11: [10, 12, 6], 12: [10, 11, 1],
};

export const PREFECTURES = ['北海道', '宮城県', '東京都', '神奈川県', '埼玉県', '千葉県', '愛知県', '京都府', '大阪府', '兵庫県', '広島県', '福岡県', '沖縄県'];

export type Variant = 'a' | 'b';

// 第2版（b）は「同じ機能だがラベルとDOMが違う」改修後の画面を想定している
export const LABELS = {
  a: {
    addToCart: 'カートに追加', detail: '詳細を見る', login: 'ログイン', logout: 'ログアウト', mypage: 'マイページ',
    checkout: 'レジに進む', continueShopping: '買い物を続ける', placeOrder: '注文を確定する', search: '検索',
    favorite: 'お気に入りに追加', favorited: 'お気に入り済み', apply: '適用', remove: '削除', updateQty: '数量を更新',
    send: '送信する', signup: '新規会員登録', register: '登録する', save: '保存する', email: 'メールアドレス',
    password: 'パスワード', cart: 'カート', products: '商品一覧', home: 'ホーム', contact: 'お問い合わせ',
    filter: '絞り込む', next: '次へ', prev: '前へ', zip: '郵便番号', fullName: 'お名前', phone: '電話番号',
    consentAll: 'すべて同意する', consentMin: '必要なもののみ許可', close: '閉じる', subscribe: '登録する',
    addProduct: '商品を追加', edit: '編集', confirmDelete: '削除する', cancel: 'キャンセル',
  },
  b: {
    addToCart: 'カートに入れる', detail: 'くわしく', login: 'サインイン', logout: 'サインアウト', mypage: 'アカウント',
    checkout: '購入手続きへ', continueShopping: 'ショッピングに戻る', placeOrder: 'この内容で注文する', search: '探す',
    favorite: '♡ 保存', favorited: '♥ 保存済み', apply: 'クーポンを使う', remove: '取り消す', updateQty: '再計算',
    send: '送信', signup: 'アカウント作成', register: 'アカウントを作成', save: '変更を保存', email: 'Eメール',
    password: 'パスワード', cart: 'バッグ', products: 'すべての商品', home: 'トップ', contact: 'サポート窓口',
    filter: '適用する', next: '次のページ', prev: '前のページ', zip: '〒 郵便番号', fullName: '氏名', phone: '連絡先電話番号',
    consentAll: 'OK', consentMin: '拒否する', close: '×', subscribe: '受け取る',
    addProduct: '新規作成', edit: '変更', confirmDelete: 'はい、削除します', cancel: 'やめる',
  },
} satisfies Record<Variant, Record<string, string>>;

export type Labels = (typeof LABELS)['a'];

export const DEMO_USER = { email: 'taro@example.com', password: 'password123', name: '山田 太郎', phone: '090-1234-5678' };

export const COUPONS: Record<string, number> = { WELCOME10: 0.1, SPRING5: 0.05 };

export function yen(n: number): string {
  return '¥' + n.toLocaleString('ja-JP');
}
