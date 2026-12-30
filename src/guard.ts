// 手順の文が頼んでいない「削除」などを押さないための、単語の判定（モデルを呼ばない）
//
// 要素の名前に「消す語」があり、手順の文に「消す指示」がないときだけ止める。
// 「キャンセル」「取り消し」「クリア」「閉じる」は、ダイアログを閉じるときや検索の条件を消すときによく使うので、消す語に入れない。

import { maskQuotes } from './steps.ts';
import { CONDITIONAL, MARK, PRESS } from './wording.ts';

// 日本語は部分一致で見る（「取り消す」「取消」の「消」は数えない）
const JA_DESTRUCTIVE = ['削除', '消去', '消す', '破棄', '退会', '解約', '初期化', 'リセット', 'ゴミ箱', 'ごみ箱'];
// 英語は単語の区切りで、大文字と小文字を区別せずに見る。下線やハイフンも区切りとみなす（delete_forever）。Removal は remove と見ない
const EN_DESTRUCTIVE = /(?<![a-z])(?:delete|remove|erase|destroy|discard|purge|wipe|reset|trash)(?![a-z])/i;

/** 操作の語のすぐ後ろに付いて、案内や、状態の名前にする言葉（「退会について」「解約の方法」「キャンセル料」「退会手続きについて」） */
const GUIDED_JA = /(?:削除|消去|破棄|退会|解約|初期化|キャンセル|取り?消し?|取り消す|消す|リセット|配信停止|無効化|ゴミ箱|ごみ箱|ログアウト|サインアウト)(?:[・や、/](?:削除|退会|解約|キャンセル|取り?消し?))?(?:(?:の?お?手続き?|の?依頼|の?申請|金|料|日)|から[^\s、。]{0,8})?(?:する|した|の)?(?:について|とは|には|方法|手順|仕方|ポリシー|規定|規約|料)(?!の?(?:ページ|記事|項目)?を)/g;
/**
 * 案内の言葉で終わる題（「退会後のデータについて」「削除したデータの復元方法」）。操作の名前は、こうは終わらない。
 * 操作の語のあとに括弧や「：」があれば、そこから先は消す相手の名前（「削除「利用手順」」「削除：申請方法」）
 */
const GUIDED_END = /(?:削除|消去|破棄|退会|解約|初期化|リセット|キャンセル|取り?消し?|ログアウト|ゴミ箱|ごみ箱|delete|remove|reset)[^\s、。を「『【（(：:・/]{0,14}(?:について|とは|方法|手順|仕方|使い方|流れ|注意点|案内|ヘルプ|FAQ|よくある質問)$/i;
const GUIDED_EN = /(?<![a-z])how (?:to|do i|can i)(?![a-z])[^.?!]*[.?!]?/gi;
/** 操作の確認（「「何でも相談」を削除しますか？」「削除してもよろしいですか？」）。消す相手の名前に「何」「どこ」が入っていても、質問の題ではない */
const CONFIRM = /(?:しま(?:す|せん)|(?:よろしい|よい|いい|良い)です)か[?？]$/;
/** よくある質問の題（「退会できますか？」「解約するとどうなりますか？」）。「削除してもよろしいですか？」「Are you sure …?」は、操作の確認 */
const QUESTION = /(?:(?:でき|され|なり|かかり|残り|消え|戻せ|戻り|届き)ま(?:す|した)|(?:何|どう|なぜ|いつ|どこ|どの|どちら|どれ|誰|いくら).*)か[?？]$|^(?:can i|do i|will (?:i|my)|is (?:it|my)|should i|what|why|when|where)(?![a-z]).*\?$/i;
/** 消したあとの状態や、その記録を指す名前（「削除済み」「削除履歴」「解約者」）。操作ではない */
const DONE_JA = /(?:削除|消去|破棄|退会|解約|初期化)(?:済み?|履歴|予定日?|された|しました|した(?!い)|中|待ち|者|日時?)/g;
/**
 * 状態の名前のあとに続くと、消したものをまとめて始末する操作や、消した状態に変える操作になるもの（「削除済みアイテムを空にする」「退会者を一括処理」「退会済みにする」）。
 * 見る・戻す・開くなどは、消したものを見たり戻したりする操作で、選ぶ・押すは、その名前を押す手順
 */
const BULK = /を(?!\s*(?:見|表示|確認|閲覧|参照|開|閉|隠|非表示|戻|元に|復元|復活|復旧|検索|探|絞|並|ダウンロード|出力|エクスポート|コピー|共有|印刷|含|除|選|押|クリック|タップ))|クリア(?![ァ-ヴー])|空に|一掃|一括|実行|整理|に\s*(?:する|変更|設定|移|マーク)|として|の\s*(?:確定|承認|処理)$/;
/** 消さないと言っているもの（「削除しない」「削除をやめる」「削除せずに戻る」「Don't delete」） */
const NOT_DELETE = new RegExp('(?:削除|消去|破棄|退会|解約|初期化|リセット)(?:は|を|の)?\\s*(?:せず(?:に)?|しない(?:で)?|しません(?!か)|やめ|取りやめ|中止|キャンセル|取り?消)|消さ(?:ず|ない)'
  + "|(?<![a-z])(?:don['’]t|do\\s+not|never|without|cancel)\\s+(?:the\\s+)?(?:delet(?:e|ing|ion)|remov(?:e|ing|al)|discard(?:ing)?|eras(?:e|ing)|reset(?:ting)?)(?![a-z])", 'gi');

/**
 * 操作の語を含んでいても操作ではない所（案内の題、消したあとの状態）を除いた文。全体が案内なら、空の文字。
 * 消す相手の名前に入った案内の言葉（「支払い方法を削除」「FAQを削除」）は、案内とみなさない
 */
export function withoutGuidance(label: string): string {
  if (!CONFIRM.test(label) && (QUESTION.test(label) || GUIDED_END.test(label))) return '';
  return withoutMentions(label);
}
const withoutMentions = (s: string): string => s.replace(GUIDED_JA, '').replace(GUIDED_EN, '').replace(NOT_DELETE, '')
  .replace(DONE_JA, (m, at: number, all: string) => (BULK.test(all.slice(at + m.length)) ? m : '')).trim();

// 消す指示には、消す語に加えて消す動詞や、消すことにつながる言い方も読む。
// 「初期設定」の「初期」や「クリアランス」の「クリア」は消す指示ではないので、語の形まで見る
const JA_ASK = /消す|消し|外す|外し|取り除|空に|元に戻|初期化|初期状態|初期値|クリア(?![ァ-ヴー])|減ら/;
const EN_ASK = /(?<![a-z])(?:clear|empty|undo)(?![a-z])/i;

// 英字に似たキリル文字・ギリシャ文字。名前に混ぜて「Delete」の判定をすり抜けるのを防ぐ
const LOOKALIKE: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's', ԁ: 'd', ӏ: 'l', һ: 'h', ԛ: 'q', ԝ: 'w',
  А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', Ѕ: 'S', І: 'I', Ј: 'J',
  α: 'a', ε: 'e', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x',
  Α: 'A', Β: 'B', Ε: 'E', Η: 'H', Ι: 'I', Κ: 'K', Μ: 'M', Ν: 'N', Ο: 'O', Ρ: 'P', Τ: 'T', Υ: 'Y', Χ: 'X', Ζ: 'Z',
};

/**
 * 判定の前に文字をそろえる。全角の英字（「ＤＥＬＥＴＥ」）や半角のカタカナは NFKC で、
 * 見えない文字（ゼロ幅の空白、結合用の見えない文字、異体字セレクタ、ハングルの埋め字など）は取り除き、
 * 英字に似たキリル文字・ギリシャ文字は英字にする。NFKC のあとに残る結合文字（濁点は合成されて残らない）も取り除く
 */
const plain = (text: string): string => text.normalize('NFKC').replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}\p{Mn}]/gu, '').replace(/[\u0370-\u052f]/g, (c) => LOOKALIKE[c] ?? c);

// パスワードの再設定（「パスワードをリセット」）は、消す操作ではない。「パスワードを削除」は消す操作
const PASSWORD = /パスワード|password|passcode|暗証番号/i;
const RENEW = /リセット|初期化|(?<![a-z])reset(?![a-z])/gi;

const hasDestructiveWord = (text: string): boolean => {
  let t = plain(text).replace(/取り?消/g, '');
  if (PASSWORD.test(t)) t = t.replace(RENEW, '');
  return JA_DESTRUCTIVE.some((w) => t.includes(w)) || EN_DESTRUCTIVE.test(t);
};

/** 要素の名前が消す操作に見えるか。問いかけ（「データを削除しますか？」）は、よくある質問の見出しのことがあるので、操作とみなさない */
export function isDestructive(name: string): boolean {
  const t = plain(name);
  return !/[?？]$/.test(t.trim()) && hasDestructiveWord(withoutGuidance(t));
}

/**
 * 消す操作に見える要素の呼び名。名前に消す語があれば名前を、名前がなければ（アイコンだけのボタン）、消す語を含む手がかり（アイコン名など）を返す。
 * 消す操作に見えなければ undefined
 */
export function destructiveLabel(name: string, hints: readonly string[] = [], shown?: string): string | undefined {
  // 名前（aria-label など）と見えている文字が違えば、見えている文字も見る（「保存」と名付けた「削除」ボタン）。
  // 見えている文字が名前を含むもの（「投稿1 状態: 削除予定」のカード）は、名前に足した説明なので見ない
  const seen = shown && (!name || !plain(shown).includes(plain(name))) && isDestructive(shown) ? shown : undefined;
  if (name) return isDestructive(name) ? name : seen;
  return hints.find(isDestructive) ?? seen;
}

/** 消えることを知らせる文（「Your files will be deleted」）。ボタンやリンクの名前の「Deleted items」とは違う */
const WILL_DELETE = /(?:will|to) be (?:\w+ )?(?:deleted|removed|erased|discarded|wiped)(?![a-z])/i;

/**
 * ブラウザの確かめのダイアログの文が、消す操作の確かめに見えるか（「本当に削除しますか？」）。
 * 確かめの文はたいてい問いかけなので、要素の名前と違って「？」では外さない。パスワードの再設定は外す
 */
export function confirmsDelete(message: string): boolean {
  return hasDestructiveWord(message) || WILL_DELETE.test(plain(message));
}

/** 押しても、ダイアログを閉じるだけのボタンの名前（「キャンセル」は、「予約のキャンセル」を進めるボタンのことがあるので、入れない） */
export const JUST_CLOSES = /^[^\p{L}\p{N}]*(?:x|(?:(?:ダイアログ|モーダル|ポップアップ|ウィンドウ|お知らせ|これ)を)?(?:閉じる|とじる)|(?:また)?(?:あと|後)で(?:見る|読む|する)?|スキップ(?:する)?|今(?:回)?は?しない|close(?: (?:this |the )?(?:dialog|modal|popup|window))?|dismiss|skip|(?:maybe )?later|not now)[^\p{L}\p{N}]*$/iu;
/** 先に進める答えのボタンの名前。頭の言葉か、「この内容で注文する」「今すぐ購入」のような、終わりの言葉で見分ける */
export const GOES_ON = /^(?!.*(?:あと|後)で)(?:[^\p{L}\p{N}]*(?:ok|okay|はい|yes|了解|次へ|進む|続ける|続行|実行|確定|決定|送信|送る|登録|申し?込|注文(?!に)|購入|予約|支払|同意|承認|許可|公開|保存|continue|next|proceed|confirm|submit|send|place|order|buy|pay|agree|accept|allow|save)(?!しない|せず)|.*(?:進む|送る|申し?込む|支払う|(?:(?:手続き?|操作|処理|申請)を|このまま)続ける|(?:続行|実行|確定|決定|送信|登録|申し?込み?|注文|購入|予約|支払い?|同意|承認|許可|公開|保存|更新|適用|上書き|変更|開始|ログアウト|サインアウト)(?:する|します)?)[^\p{L}\p{N}]*$)/iu;
/** 答えを聞いている文か（「注文を確定しますか？」） */
export const ASKS = /ますか|ですか|ませんか|でしょうか|よろしい|[?？]/i;
/** 断るボタンの名前。「不要なデータをクリア」「元に戻す」は、断る答えではない */
const DECLINES = /閉じ|とじ|[×✕✖]|キャンセル|やめ|中止|中断|取り?消|戻(?![すしせ])|残[するり]|維持|とどま|留ま|見送|拒否|不要(?![なのに])|(?:あと|後)で|また(?:の機会|今度)|(?:今|いま|この)のまま|スキップ|close|cancel|dismiss|back|keep|reject|decline|later|skip|never ?mind/i;
/** 「しない」と答えるボタンの名前。終わりの動きを打ち消すもの（「削除しない」「いいえ、続けます」）だけ。「構わない」「問題ありません」は、進める答え */
const REFUSES = /(?:(?<!構わ|かまわ|問題|差し支え)ない(?:で(?:ください|おく))?|(?<!問題(?:は)?あり|構い|かまい|差し支えあり)ません)(?:です)?[^\p{L}\p{N}]*$|^[^\p{L}\p{N}]*(?:いいえ|(?:no|not now|don['’]?t|never)(?![a-z]))/iu;
/** 残さずに進める答え（「保存しない」「保存せずに閉じる」「Leave without saving」）。残すかを聞かれていなくても、消えるほうの答え */
const DISCARDS = /(?:保存|保持|残)(?:し|さ|せ)?(?:ない|ず|なし)|(?:せず|ないで|なしで)(?:に)?\S|without|(?:not|don['’]?t) (?:save|keep)/i;
/** 打ち消す言葉が、名前のどこかにあるか */
const NEGATIVE = /ない|せず|いいえ|(?<![a-z])(?:no|not|don['’]?t|never)(?![a-z])/i;
/** やめる・キャンセルする言葉。確認の文に、このうちのどれかがあれば、同じ仲間のボタンは、聞かれていることを進める答えかもしれない */
const STOPS = /キャンセル|取り?消|中止|中断|やめ|終了|停止|(?<![a-z])(?:cancel|abort|stop|quit)/i;
/** やめるかを聞かれているもののあとに続く言葉（「注文の入力をキャンセル」の、「注文」のあと） */
const STOPPED = new RegExp(`^(?:の[^。、をは]{1,8})?[をの](?:${STOPS.source}|閉じ)`, 'i');
/** STOPS のうち、断る答えになるのが、消すかを直接聞かれているとき（「削除しますか？」の「中止」）だけのもの */
const HALTS = /(?:中止|中断|取り?消|を(?:キャンセル|やめ))(?!しない)/;
const JUST_HALTS = /^(?:(?:削除|消去|破棄|退会|解約|初期化|リセット)を)?(?:中止|中断|取り?消し?|キャンセル|やめ)(?:する|る)?(?:$|して)/;
/** ほかの画面へ戻る答え（「トップに戻る」）。やめるかを聞かれていれば、やめる答えになる */
const LEAVES = /(?:トップ|ホーム|一覧|最初|マイページ|ログイン(?:画面|ページ)|結果).*戻/;
/** 断る言葉のうち、確認の文で聞かれていることにもなるもの（「前の画面に戻りますか？」の「戻る」） */
const SAME_ACT = [STOPS, /閉じ|とじ|(?<![a-z])close/i, /戻|(?<![a-z])(?:back|return)/i, /スキップ|(?<![a-z])skip/i, /拒否|却下|辞退|(?<![a-z])(?:reject|decline)/i];
/** 聞かれている動きと、ボタンの名前が、同じ言葉か。仲間の言葉（「停止」と「やめる」）では、反対の答えのことがある */
const SAME_WORDS = [/キャンセル/, /取り?消/, /中止/, /中断/, /やめ/, /終了/, /停止/, /戻/, /閉じ|とじ/, /(?<![a-z])cancel/i, /(?<![a-z])abort/i, /(?<![a-z])stop/i, /(?<![a-z])quit/i, /(?<![a-z])close/i, /(?<![a-z])(?:back|return)/i];
/** 取り消せない・元に戻せないという説明。取り消すか、戻るかは聞いていない（「戻ると保存されていない変更は消えます」は、聞いている） */
const NO_WAY_BACK = /取り?消し[はが]?でき(?:ません|ない)|元に?は?戻(?:りません|らない)|(?:取り?消|戻)(?:せ|すこと[はが]?でき)(?:ません|ない)|(?:キャンセル|中止|中断)(?:すること)?[はが]?でき(?:ません|ない)|(?:can(?:not|['’]t| not)|unable to)[^.?!\n]*(?:cancel|back|return)/gi;
/** 確認のダイアログを閉じる答えにも、聞かれていることを進める答えにも読める名前 */
const EITHER = /^(?:キャンセル|cancel|閉じる|close)$/i;
/** 使っている最中のこと。やめるかを聞かれているときの「…を続ける」は、やめない答え（「手続きを続ける」は、やめる手続きを進めることもある） */
const IN_USE = '利用|使用|購読|契約|会員|定期|視聴|閲覧|再生|会話|チャット|入力|編集|作成|作業|買い物|ログイン|接続|セッション';
const KEEPS_ON = new RegExp(`(?:${IN_USE})を?(?:続け|継続)|(?<![a-z])(?:stay|(?:continue|keep) (?:my |the |your )?(?:subscri|session|edit|shopping|member|plan|watch|read|chat|work|writ))`, 'i');
/** 続ける答えと、そのうち、何を続けるかを書いていないもの。となりに「キャンセルする」があれば、やめない答え */
const CONTINUES = /続け|続行|継続|(?<![a-z])continue/i;
const JUST_CONTINUES = /^(?:(?:いいえ|no)[、,\s]*)?(?:(?:この|今の|いまの)まま|引き続き)?\s*(?:続け(?:る|ます)|(?:続行|継続)(?:する|します)?|continue)$/i;
/** いつでも消せる、設定で消せるという説明（「Cookie はブラウザの設定で削除できます」）。いま消すかは聞いていない */
const DELETABLE = /(?:いつでも|設定(?:画面)?(?:から|で|より))[^。\n]*?(?:削除|消去|破棄|初期化|リセット|クリア)[^。\n]*?(?:でき(?!ません|ない)|可能)|(?<![a-z])(?:can|may)(?![a-z])[^.?!\n]*(?:delete|remove|clear|erase|reset)[^.?!\n]*(?:any ?time|settings|browser)/gi;
const COOKIES = /cookie|クッキー/i;
/** Cookie などを使ってよいかの問い */
const ASKS_CONSENT = /同意|受け入れ|(?:使用|利用)(?:して(?:も)?よろしい|を許可)|(?<![a-z])(?:accept|agree|consent)/i;
/** いまから消すと言い切る文（「端末を初期化します。」）。日付のあるもの（「1月10日に削除します」）は、先の知らせ */
const DELETES_NOW = /^(?!.*(?:\d\s*(?:月|日|年|時|か月|週間)|来[週月年]|後に)).*(?:削除|消去|破棄|退会|解約|初期化|リセット)(?:いた)?します(?!か)/m;
/** 読んだと答えるだけのボタンの名前 */
const JUST_READ = /^[^\p{L}\p{N}]*(?:ok|okay|(?:確認|理解|了解|承知)(?:し|いたし)ました|了解|(?:分|わ)かりました|got it|(?:i )?under(?:stand|stood))[^\p{L}\p{N}]*$/iu;
/** 進めてよいかを聞いているのではない文（「ご不明な点はありませんか？」「バックアップはお済みですか？」「Did you know?」） */
const ASKS_ASIDE = /(?:不明|疑問|質問)[^。\n]*(?:ありません|ございません|あります|ございます)か|済みですか|ご存[じ知]|お困り|any questions|did you know|need help|what['’]?s new/i;
/** 残すかを聞いている文（「入力した内容を残しますか？」） */
const ASKS_TO_KEEP = /(?:残|保存|保持)し?ますか|(?<![a-z])(?:keep|save)(?![a-z])[^.?!]*\?/i;
/** 残すことになる動き。このどれかを聞かれているときだけ、断ると消えるという説明を、残す答えを押してよい理由にする（「ゴミ箱を空にしますか？ 空にしない場合は、30日後に削除されます」は、進めると消える） */
const KEEPING = /(?:残|保存|保持|復元|再開|引き継|続き|使|読み込|再接続|延長)[^。?？\n]*(?:ますか|ましょうか|よろしい)|(?<![a-z])(?:keep|save|restore|resume|use|extend|stay|recover (?:your |the |my )?(?:unsaved|draft|changes|work|session)|continue (?:editing|working|writing))(?![a-z])[^.?!]*\?/i;
/** 断ると消える、という説明（「「いいえ」を選ぶと削除されます」「Otherwise it will be deleted」）。「保存しない場合は破棄されます」は、保存するかを聞いているときだけ */
const LOST_IF_NOT = /いいえ[」』]?(?:を|の場合)|(?<![a-z])(?:otherwise|starting over|if you (?:do not|don['’]t))(?![a-z])/i;
const IF_NOT = /([^\s。、「」をはがに]{1,6}?)(?:し|[かさたまらわがば])?ない(?:場合|とき|と(?=[、\p{L}]))/u;
const LEFT_OUT = /(?<![a-z])(?:unsaved|(?:do not|don['’]t) (?:keep|save))(?![a-z])/i;
/** そのとき、残す答えと、決めずに閉じる答え */
const KEEPS = /^(?:.*(?:残|保存|保持|復元|再開|引き継|続き|使う|延長|keep|save|restore|recover|resume|extend|stay)|[^\p{L}\p{N}]*(?:はい|yes|ok|okay|キャンセル|cancel|閉じる|close|戻る|back|x)?[^\p{L}\p{N}]*$)/iu;
/** 「いいえ」で始まる、断ると消えるという説明（「「いいえ」を選ぶと、入力した内容は破棄されます。」「If you choose No, your draft will be deleted.」）。あとの部分が2つ目の組 */
const NO_LOSES = /^\s*[（(]?(?:[「『"“]?いいえ[」』"”]?(?:を(?:選ぶと|押すと|選択すると|クリックすると|(?:選んだ|押した|選択した)場合)|の場合)、?は?、?([^「『]*(?:削除|消去|破棄)され(?:ます|てしまいます)[。）)\s]*)$|(?:if you )?(?:choos|select|click|press|pick|tapp?)(?:e|ing)?\s*["'“‘]?no["'”’]?,?\s+([^.!?]*(?:deleted?|discard(?:ed)?|removed?|erased?|lost)[^.!?]*[.!]?)\s*$)/i;
/** 前の続きに戻る動き（「前回の内容を開きますか？」「Load the saved draft?」）。「「いいえ」を選ぶと消える」と書いてあれば、「はい」が残す答え。「反映しますか？」「申し込みを続けますか？」は、別のことを進める */
const GOES_BACK_IN = /(?:(?:前回|下書き|途中)[^。?？\n]*(?:開[きい]|取り込|呼び出|復旧)|(?:入力|編集|作業|作成)を続け)[^。?？\n]*(?:ますか|ましょうか|よろしい)|(?<![a-z])(?:continue|load|open|pick up)(?![a-z])[^.?!]*(?:draft|unsaved|left off|(?:previous|last|saved) (?:session|work|changes|progress|version))[^.?!]*\?/i;
/** ログインの時間切れの知らせ（「まもなくログアウトします」）と、延ばす答え。契約や無料期間の延長は、支払いになる */
const TIMES_OUT = /時間切れ|タイムアウト|ログアウトし|(?:接続|セッション)[^。\n]*切れ|session[^.?!\n]*expire|time(?:d)? ?out|(?:sign|log)(?:ged|ned)? (?:you )?out/i;
const EXTENDS = /^(?!.*(?:ない|なし|せず|ログアウト|(?:sign|log) ?out|not|without)).*(?:延長|(?<![a-z])extend)/i;
const PAID = /[¥￥$€£]|\d\s*円|有料|料金|支払|購入|契約|プラン|無料|(?<![a-z])(?:plan|trial|subscri|pay|upgrade|billing)/i;

type Button = { name: string; hints?: readonly string[]; shown?: string };
const labelOf = (b: Button): string => [b.name, ...(b.hints ?? [])].join(' ');
const sentencesOf = (text: string): string[] => text.split(/(?<=[。.!?！？\n])/);

/**
 * 自動で閉じるダイアログのボタンのうち、押してよいもの。「削除」などの消す操作は押さない。
 * 消すことに触れたダイアログ（「3件を削除しますか？」の「OK」）では、いまのままにすると分かる答えに限る（ブラウザの確かめと同じ）。
 * 断る言葉のボタンでも、同じことを聞かれていれば（「アップロードを中止してもよろしいですか？」の「中止する」）、進める答えかもしれないので押さない。
 * そういう答えがなければ、進めてよいかを聞いていないお知らせ（「古い下書きは、1月に削除されます」）だけを閉じる
 */
export function closable<T extends Button>(buttons: T[], text: string, words?: string): T[] {
  const rest = buttons.filter((b) => destructiveLabel(b.name, b.hints, b.shown) === undefined);
  if (rest.length < buttons.length || !confirmsDelete(text)) return rest;
  const said = withoutNames(words ?? text, buttons);
  const paid = PAID.test([said, ...rest.map(labelOf)].join(' '));
  if (!paid && lostIfNot(said)) return rest.filter((b) => KEEPS.test(labelOf(b)) && !NEGATIVE.test(labelOf(b)));
  if (noLoses(said)) return !paid && yesKeeps(said) ? rest.filter((b) => KEEPS.test(labelOf(b)) && !NEGATIVE.test(labelOf(b))) : [];
  const extend = !paid && TIMES_OUT.test(said) ? rest.filter((b) => EXTENDS.test(labelOf(b))) : [];
  if (extend.length) return extend;
  const discarding = (b: T) => DISCARDS.test(labelOf(b));
  const declines = rest.filter((b) => leavesUndone(b.name, said) || ((DECLINES.test(labelOf(b)) || REFUSES.test(labelOf(b))) && !discarding(b)));
  const asked = said.replace(NO_WAY_BACK, '');
  if (!declines.length) {
    // 「保存せずに閉じる」のとなりの「編集を続ける」は、やめない答え。「続ける」だけでは、どちらとも決められない
    const discards = rest.filter(discarding);
    if (discards.length) return staying(rest, discards, asked).filter((b) => !JUST_CONTINUES.test(b.name.trim()));
    const stay = staying(rest, [], asked);
    if (stay.length) return stay;
    // 「プランを変更すると写真は削除されます」の「変更する」は、読んだと答えるボタンではない。「終了すると、何も変わりません」の「終了する」のとなりの「続行」も
    const read = rest.filter((b) => ![`${b.name.trim().replace(/(?:する|します)$/, '')}すると`, `${b.name.trim()}と`].some((s) => said.includes(s)));
    return onlyTells(said) ? read.filter((b) => read.length === rest.length || !JUST_CONTINUES.test(b.name.trim())) : asidesOnly(said) ? rest.filter((b) => JUST_READ.test(b.name)) : [];
  }
  // 残すか・続けるかの問いで、断ると消えるのか、進めると別のものが消えるのかを書いていなければ、「いいえ」は押さない
  const keep = sentencesOf(said).some((s) => (ASKS_TO_KEEP.test(s) || (TIMES_OUT.test(said) && ASKS.test(s) && CONTINUES.test(s))) && !hasDestructiveWord(s));
  const deletes = asksDelete(said);
  const goes = (b: T) => !REFUSES.test(labelOf(b)) && !leavesUndone(b.name, said) && (SAME_ACT.some((act) => act.test(labelOf(b)) && act.test(asked)) || (HALTS.test(labelOf(b)) && !(deletes && JUST_HALTS.test(b.name.trim()))) || (LEAVES.test(labelOf(b)) && !deletes));
  const sure = declines.filter((b) => !goes(b) && !(keep && NEGATIVE.test(labelOf(b))));
  return sure.length ? sure : staying(rest, declines, asked);
}

/** 「変更せずに」のあとが、いまのままにする言葉か。「変更せずにレジへ進む」「Import without deleting」は、ほかの動きを進める */
const STAYS_AFTER = new RegExp(`(?:せずに|しないで|をやめる|を中止(?:する)?)(?:$|[^、。]*(?:戻る?|閉じる?)$|(?:(?:${IN_USE})を|使い)?続け(?:る|ます)$)`);
const STAYS_WITHOUT = /^[^\p{L}]*(?:close|cancel|go back|exit|leave|continue|stay|return|keep|dismiss)(?![a-z])/iu;

/** 消すかを直接聞いているか。「破棄されますが、よろしいですか？」は、ほかの動きの結果の説明 */
const asksDelete = (text: string): boolean => sentencesOf(text).map((s) => s.replace(/(?:削除|消去|破棄|初期化|リセット)され/g, '')).some((s) => hasDestructiveWord(s) && (ASKS.test(s) || DELETES_NOW.test(s)));

/**
 * 「すると消える」と書いてある動きを、しないと答える名前か（「プランを変更すると、写真は削除されます」の「変更せずに戻る」「変更をやめる」、「Delete 3 files?」の「Go back without deleting」）。
 * 「登録しますか？」の「登録せずに戻る」は、入力したものを残さずに進める答えのこともある。しないと消えるとも書いてあれば、どちらとも言えない
 */
function leavesUndone(name: string, text: string): boolean {
  const lines = sentencesOf(text);
  const ja = name.match(/^([^\s、をお]{2,})(?:を)?(?:せずに|しないで|をやめる$|を中止(?:する)?$)/)?.[1];
  if (ja !== undefined) {
    if (/保存|保持|残/.test(ja) || !STAYS_AFTER.test(name.trim())) return false;
    const act = ja.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
    return lines.some((s) => new RegExp(`${act}(?:を)?(?:すると|しますと)`).test(s) && hasDestructiveWord(s)) && !new RegExp(`${act}(?:を)?(?:せず|しない|しなければ|${STOPS.source})`, 'i').test(text);
  }
  const en = name.match(/(?<![a-z])without ([a-z]{4,}?ing)(?![a-z])/i)?.[1];
  if (en === undefined || !STAYS_WITHOUT.test(name) || new RegExp(`without ${en}`, 'i').test(text)) return false;
  return hasDestructiveWord(en.replace(/ing$/i, 'e')) || hasDestructiveWord(en.replace(/ing$/i, '')) || lines.some((s) => new RegExp(`(?<![a-z])${en}(?![a-z])[^.?!]* will `, 'i').test(s) && hasDestructiveWord(s));
}

/** 「いいえ」で消えると、はっきり書いてあるか。消すかを聞かれているものは、違う */
const noLoses = (text: string): boolean => !asksDelete(text) && sentencesOf(text).some((s) => {
  const lost = s.match(NO_LOSES)?.slice(1).find(Boolean);
  return lost !== undefined && !/(?:削除|消去|破棄)(?:せず|しない|されずに)|(?<![a-z])(?:not|never|nothing|none|without|kept|keep)(?![a-z])/i.test(lost);
});

/** そのとき、「はい」が残す答えと分かるか。「はい」でも消えると書いてあれば、違う */
const yesKeeps = (text: string): boolean => sentencesOf(text).some((s) => (KEEPING.test(s) || GOES_BACK_IN.test(s)) && !hasDestructiveWord(s)) && !sentencesOf(text).some((s) => /はい|(?<![a-z])yes(?![a-z])/i.test(s) && hasDestructiveWord(s));

/** 断ると消えると書いてあるか。「保存しないと破棄されます」は、「保存しますか？」と聞いているときだけ（「ログアウトしますか？ 保存しないと破棄されます」では、進めると消える） */
function lostIfNot(text: string): boolean {
  const lines = sentencesOf(text);
  if (!lines.some((l) => KEEPING.test(l) && !hasDestructiveWord(l))) return false;
  return lines.some((s) => {
    if (!confirmsDelete(s) || ASKS.test(s)) return false;
    const act = s.match(IF_NOT)?.[1];
    return LOST_IF_NOT.test(s) || (act !== undefined && lines.some((l) => l.split(act).slice(1).some((after) => /^[^。、\s]{0,2}ますか/.test(after)))) || (LEFT_OUT.test(s) && lines.some((l) => ASKS_TO_KEEP.test(l)));
  });
}

/** 断ると分かるボタンがないとき（「アップロードをキャンセルしますか？」の「キャンセルする」は、進める答え）の、やめない答え。決められなければ、空 */
function staying<T extends Button>(rest: T[], declines: T[], text: string): T[] {
  if (rest.length < 2 || sentencesOf(text).some((s) => DELETES_NOW.test(s) || (CONTINUES.test(s) && ASKS.test(s)))) return [];
  // 「解約手続きを中断しますか？」の「続ける」は、解約を進める
  if (sentencesOf(text).some((s) => STOPS.test(s) && hasDestructiveWord(s) && ASKS.test(s))) return [];
  /** 「登録を続ける」「Continue upload」の「登録」「upload」が、やめるかを聞かれているもの（「会員登録をキャンセルしますか？」「Cancel upload?」） */
  const asked = (b: T) => {
    const what = b.name.match(/([^\sをお]+)を(?:続け|続行|継続)|^(?:continue|keep) (?:with )?(?:my |the |your )?(?!to(?![a-z]))([a-z]+?)(?:ing)?(?![a-z])/i)?.slice(1).find(Boolean);
    if (what === undefined) return false;
    const [ja, en] = [text.split(what).slice(1), text.toLowerCase().split(what.toLowerCase())];
    return ja.some((after) => STOPPED.test(after)) || en.slice(0, -1).some((before) => /(?<![a-z])(?:cancel|stop|abort) (?:the |your |this )?$/.test(before));
  };
  const stay = rest.filter((b) => !declines.includes(b) && (KEEPS_ON.test(labelOf(b)) || asked(b)));
  if (stay.length) return stay;
  // 「続ける」だけでは、何を続けるのか分からない。やめるか、戻るかを聞かれているとき（「アップロードを中止しますか？」）と、やめると消えると書いてあるとき（「戻ると、入力した内容は破棄されます」）だけ、やめない答えになる。
  // 「続行すると、一時ファイルは削除されます」とも、「中止すると、元の画面に戻ります」だけとも書いてあることがある
  const stopping = (after: string) => new RegExp(`(?:${STOPS.source}|戻(?![すしせ])|閉じ)(?:を)?[しするりっろそ]?(?:${after})`, 'i');
  const goingLoses = sentencesOf(text).some((s) => /(?:続け|続行|継続|進め|実行)(?:る|する|し)?(?:と|た場合)/.test(s) && hasDestructiveWord(s));
  const asksToStop = (s: string) => stopping('ますか|ますが、?よろしい|よ?うとしてい|てもよろしい|てよろしい|[^。]*\\?').test(s) || (stopping('ます[。\\s]*$').test(s) && !/(?:と|場合)(?:は|、)/.test(s)) || (stopping('ると|と|た場合').test(s) && (hasDestructiveWord(s) || /保存され(?:ません|ない)|失われ/.test(s)));
  // 「移行先のデータは削除されます。途中で中止すると、一部が失われます」は、進めても消える
  const first = sentencesOf(text).findIndex(asksToStop);
  const stops = !asksDelete(text) && !goingLoses && first >= 0 && !sentencesOf(text).slice(0, first).some(hasDestructiveWord);
  const going = declines.length ? rest.filter((b) => !declines.includes(b) && CONTINUES.test(b.name)) : [];
  const either = declines.filter((b) => EITHER.test(b.name.trim()));
  // 「公開を停止します」の「やめる」は、停止するのをやめる答えのことがあり、となりの「続ける」は、停止を進める。聞かれている動きと同じ言葉のときだけ、それをする答えと分かる
  const same = declines.every((b) => SAME_WORDS.some((w) => w.test(b.name) && w.test(text)));
  // 「キャンセルする」と「続ける」なら、続けるほう。「キャンセル」と「続ける」では、確認を閉じるのか、キャンセルを進めるのかを決められない
  return !either.length ? going.filter((b) => stops && same && JUST_CONTINUES.test(b.name.trim())) : going.length ? [] : either;
}

/**
 * ダイアログの文から、終わりに並んだボタンの名前を除いたもの（作りがボタンでないものの名前は、「OKキャンセル」のようにつながって、文に入っている）。
 * ほかの所のものは除かない（「Cancel upload?」の「Cancel」は、聞かれていること）
 */
function withoutNames(text: string, buttons: Button[]): string {
  const names = buttons.flatMap((b) => [b.name.trim(), b.shown?.trim() ?? '']).filter(Boolean).sort((a, b) => b.length - a.length);
  let said = text.trimEnd();
  for (let name = names.find((n) => said.endsWith(n)); name; name = names.find((n) => said.endsWith(n))) said = said.slice(0, -name.length).trimEnd();
  // 「予約をキャンセル」の「キャンセル」のように、文の途中で切れたら、除かない
  return !said || /[。.!?！？）)」]$/.test(said) || /^\s/.test(text.slice(said.length)) ? said : text;
}

/** 消すことの説明や、これから消えることの知らせで、答えを聞いていないもの。Cookie の案内は、同意を聞いていても、消すかは聞いていない */
function onlyTells(text: string): boolean {
  const asks = sentencesOf(text).filter((s) => ASKS.test(s));
  return !asks.length || !confirmsDelete(text.replace(DELETABLE, '')) || (COOKIES.test(text) && !DELETES_NOW.test(text) && asks.every((s) => ASKS_CONSENT.test(s) && !hasDestructiveWord(s)));
}
const asidesOnly = (text: string): boolean => !sentencesOf(text).some((s) => DELETES_NOW.test(s)) && sentencesOf(text).filter((s) => ASKS.test(s)).every((s) => ASKS_ASIDE.test(s) && !hasDestructiveWord(s));

/** confirmsDelete が使っている部品（書き出したテストに、同じ見分け方を添えるため） */
export const CONFIRM_PARTS = { LOOKALIKE, PASSWORD, RENEW, JA_DESTRUCTIVE, EN_DESTRUCTIVE, WILL_DELETE, plain, hasDestructiveWord };

/** 消すことにつながる語があるか。物の名前や説明の中の「消し」「外し」と、「取り消し」（ダイアログを閉じるボタンなどの名前）は、消す指示ではない */
function hasAsk(text: string): boolean {
  const t = withoutMentions(text).replace(/消しゴム|取り?外し(?=可能|でき|式)|取り?消[しすさせそ]?/g, '');
  return hasDestructiveWord(t) || JA_ASK.test(t) || EN_ASK.test(t);
}

/** 「」で書いた名前のあとに続くと、それを押すことを頼んでいないもの（「「削除」ボタンが…」「「削除」は…」「「削除」以外の…」「"Delete" is …」） */
const NOT_OBJECT = /^\s*(?:(?:の?\s*(?:ボタン|リンク|アイコン|項目|メニュー|タブ|文字|表示|メッセージ|ダイアログ)\s*)?(?:が|は|では|でなく|じゃな|以外|の?(?:代わり|かわり)|なし|あり|のみ|だけ\s*表示|の\s*(?:有無|存在|まま|非表示|表示$)|に\s*(?:変化|遷移)|へ\s*遷移|を\s*(?:(?:クリック|タップ|選択)(?:しな|しません|せず|するな|しては)|押(?:さ|しません|すな|しては)|選(?:ば|びません|ぶな|んでは)|[^「」]{1,8}のを?(?:やめ|中止)))|(?:button|link)?\s*(?:(?:is|are|was|were|does|do|should|must|will|has|have)(?:n['’]t)?|can(?:not|['’]t)|won['’]t|appears?|disappears?|shows?)(?![a-z]))/i;
/** 「」の外の「削除」が、画面の様子や打ち消しの主語になっているもの（「削除ボタンが…」「一覧から削除される」「削除に失敗」「削除ではなく」） */
const MENTIONED = /(?:削除|消去|破棄|退会|解約|初期化|リセット)(?:ボタン|リンク|アイコン|メニュー|機能|処理|操作)?(?:が|は(?!\s*(?:こちら|コチラ|ここ))|され|に(?:失敗|成功)|では?なく|じゃな|以外|なし|完了|可能|不可)/g;

/**
 * 手順の文が消すことを頼んでいるか。「削除」と書いてあるだけでは、頼んだとみなさない
 * （「「削除」ボタンが押せない」「「削除」ではなく「保存」を押す」を読み違えて、「削除」を押さないように）
 */
export function asksToDelete(stepText: string): boolean {
  const { masked, restore } = maskQuotes(plain(stepText));
  const marks = [...masked.matchAll(new RegExp(MARK, 'g'))];
  // 「「削除」が表示されたら押す」は、条件に書いた名前を押すこと
  const pressed = /^(?:を?\s*)?(?:押|クリック|タップ|選)/.test(masked.match(CONDITIONAL)?.[1] ?? '');
  if (marks.some((m) => hasAsk(restore(m[0])) && (pressed || !NOT_OBJECT.test(masked.slice(m.index + 2))))) return true;
  const rest = masked.replace(new RegExp(MARK, 'g'), '');
  // 「…が…」とだけ書いた文は、画面の様子（「「りんご」が一覧から削除」）
  if (/が/.test(rest) && !/を/.test(rest) && !PRESS.test(rest)) return false;
  return hasAsk(rest.replace(MENTIONED, ''));
}

/** 手順が頼んでいないのに、消す操作に見える要素を押そうとしているとき、その要素の呼び名。押してよければ undefined（name・hints・shown は destructiveLabel と同じ） */
export function unrequestedDelete(stepText: string, name: string, hints: readonly string[] = [], shown?: string): string | undefined {
  return asksToDelete(stepText) ? undefined : destructiveLabel(name, hints, shown);
}

/** 止めたときの失敗の文 */
export function deleteRefusal(name: string, roleLabel: string): string {
  return `「${name}」（${roleLabel}）は消す操作に見えますが、手順の文に消す指示がないので押しませんでした。消すなら、手順に「削除」などと書いてください`;
}
