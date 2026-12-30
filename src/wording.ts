// 手順の文を読むときの、言い回しの一覧（日本語と英語）
//
// 語を足すときは、似た一覧（クリック・タップ・押す… など）にも要るかを、ここで見比べる。
// QUOTE の付いたものは、「」の中身を印に置き換えた文（steps.ts の maskQuotes）に当てる

// ---- 「」と、その中身の印 ----

export const Q_OPEN = '[「『"“\']';
export const Q_CLOSE = '[」』"”\']';
/** 「」の中身の代わりに置いた印（maskQuotes） */
export const MARK = '[\\uE000-\\uF8FF]';
export const quoted = `${Q_OPEN}(${MARK})${Q_CLOSE}`;
/** 中身を取り出さない引用 */
export const QUOTE = `${Q_OPEN}${MARK}${Q_CLOSE}`;

// ---- 操作 ----

/** 値を変える言い方（「「数量」を「2」に…」） */
export const CHANGE = '(?:する|変更(?:する)?|設定(?:する)?|変える|書き換える|直す|増やす|減らす|上げる|下げる)';
export const DRAG = '(?:ドラッグ(?:\\s*(?:&|＆|・?アンド・?|・|して)?\\s*ドロップ)?|ドロップ)';
/** 押すと書いた文。「押せる」「クリックできる」「クリック可能」は、押せるかどうかの様子で、押す指示ではない */
export const PRESS = /(?:クリック|タップ|押下)(?!\s*(?:でき(?!れば)|可能|不可))|押(?!下|せ(?!ば))|click(?!able)|press|tap/i;
/** 欄にカーソルを置く指示。「フォーカスモードを開く」「カーソル設定」は、名前の中の語 */
export const FOCUSES = /フォーカス(?:し|する|させ|を.*(?:当て|移|置|合わせ)|$)|カーソル(?:を.*(?:置|合わせ|移|当て|入れ|持って|動か)|$)/;
/** 欄を押すだけでよい文の終わり方。「選んだ商品の備考を書き直す」のような、途中にある語は数えない */
export const OPENS = /(?:クリック|タップ|押|開|フォーカス|カーソル|選|移|入る|入り|入っ|表示|出す|出し|展開|広げ)(?:を(?:する|し|行|実行|当て|合わせ|置|移))?[^をにへ]*$/;
export const OPENS_EN = /^(?:click|press|tap|hit|open|focus|select|choose|go)\b/i;
/** オンとオフ。英字は、大文字・小文字・全角のどれでも書く */
export const OFF = '(?:オフ|(?<![a-zａ-ｚ])[oｏ][fｆ]{2}(?![a-zａ-ｚ]))';
export const ON = '(?:オン|(?<![a-zａ-ｚ])[oｏ][nｎ](?![a-zａ-ｚ]))';
/** 時間の長さ（「3秒」「数分」「一定時間」）。時刻（「10時30分」）と、ほかの言葉の一部（「人数分」「第2分科会」「24時間営業」「3分の1」）は、違う */
const SPAN = '(?<![0-9０-９第]|[0-9０-９]時)(?:[0-9０-９]+|(?<![一-龠])数|一定)\\s*(?:秒|分|時間)';
/** 時間が来て、ひとりでにすることを書いた言葉（「3秒後に」「自動で」「一定時間が過ぎると」）。「30分のコース」「1時間後の枠」は、名前 */
export const BY_ITSELF = new RegExp(`自動(?:更新|保存|再生|送信|入力|遷移|切り?替え)?(?:で|的)|自動の(?:処理|機能|動作)|勝手に|ひとりでに|時間が|${SPAN}(?!\\s*後?の)`);
/** いつするかを書いた言葉（「送信時に」「入力中に」）。仕組みの決まりのことが多い。「最後に」「その後、」「開始日時に」「一覧の中で」は、順番や場所 */
export const WHEN = /(?:とき|(?<!日)時|際|(?<!の)中|(?<!最|その)後|(?<!名)前|(?:サーバー|仕組み|裏|バックエンド)側|たび|都度|ごと|毎|おき)(?:に|で|は|、)/;
/** 相手を「を」「に」で書いた、手でする動き（「…すること」と書いても、操作としか読めないもの） */
export const BY_HAND = new RegExp(`を\\s*(?:押す|開く|閉じる|選ぶ|外す|はずす|空にする|読み込み直す|(?:(?:ダブル|右)?(?:クリック|タップ)|押下|長押し|選択|再読み込み)(?:を)?する|${ON}にする|${OFF}にする|${QUOTE}\\s*(?:に|まで)\\s*${CHANGE})$`
  + `|チェックを\\s*(?:入れる|付ける|つける)$|^${QUOTE}\\s*に\\s*チェック(?:を)?する$|に\\s*マウスを\\s*(?:乗せる|載せる)$|に(?:は)?\\s*${QUOTE}\\s*(?:と|を)\\s*(?:入力|記入)する$|を\\s*${QUOTE}\\s*に\\s*(?:ドラッグ|ドロップ|添付|アップロード)する$`, 'i');
/** 画面がするとしか読めない動き（「エラーを表示すること」「入力した値を保持すること」「完了画面に遷移すること」）。「一覧に戻ること」は、人がすることもある */
export const SCREEN_DOES = /(?:(?:表示|保持|維持)する|非表示にする|[にへ]\s*(?:遷移|リダイレクト|ジャンプ)する)$/;
/** チェックを外す文 */
export const UNCHECK = new RegExp(`外す|外して|はずす|解除|未チェック|未選択|アンチェック|uncheck|untick|deselect|unselect|${OFF}`, 'i');
export const TURN_OFF = new RegExp(`${UNCHECK.source}|無効|切る|切って|止める|止めて|停止|やめる|やめて|turn\\s+off|disable|deactivate|opt(?:ing)?[ -]?out`, 'i');
export const TURN_ON = new RegExp(`有効|${ON}|入れる|入れて|つける|つけて|付ける|付けて|turn\\s+on|enable`, 'i');
/** オンにするとしか読めない文（TURN_ON のほかに、「同意する」「受け取る」など） */
export const SAYS_ON = new RegExp(`${TURN_ON.source}|チェック|同意|承諾|承認|了承|許可|許諾|希望する|受け取る|受信する|受け入れ|選ぶ|選択|(?<![a-z])(?:check|tick|select|agree|accept|allow|activate)|(?:を|の利用を)\\s*(?:始める|開始する)`, 'i');
/** いまと逆の状態にする文（「「ダークモード」を切り替える」） */
export const FLIPS = /切り?替え|反転|(?<![a-z])(?:toggle|flip)(?![a-z])/i;
/** 打ち消しや、断る意味の言葉。欄の名前にあれば、オンにすることが「しない」になる（「お知らせを受け取らない」） */
export const NEGATIVE = /無効|停止|止め|切る|オフ|解除|やめ|ミュート|ない|せず|断[るりっわ]|拒[否みむん]|禁[止じ]|辞退|不要|非(?:公開|表示|通知)|解約|退会|除外|(?<![a-z])(?:off|mute|disable|stop|don['’]?t|no|not|never|un(?:subscribe|follow|check|link)|opt(?:ing)?[ -]?out|decline|refuse|reject|deny|block|hide|exclude)(?![a-z])/i;
/** マウスを載せる言い方（「マウスを乗せる」「カーソルを合わせる」）。「カーソルを置く・移す」は、欄にカーソルを入れる言い方なので当てない */
const POINTER = '(?:(?:マウス)?(?:の)?(?:カーソル|ポインター?)|マウス)';
export const HOVER = `(?:${POINTER}を\\s*(?:乗せる|載せる|のせる|合わせる|あわせる|重ねる|当てる|あてる)|マウスを\\s*(?:置く|移動(?:する)?|動かす)|(?<!フォーカスを\\s*)(?:乗せる|合わせる)|(?:マウス\\s*)?ホバー(?:する)?|マウスオーバー(?:する)?)`;

// ---- 画面の様子 ----

/** 「「…」（alert）が表示されている」と書ける、部品の役割（ARIA の名前）。NOTICE_ROLES は、お知らせの欄 */
export const NOTICE_ROLES = ['alert', 'status', 'log'];
export const ROLES = [...NOTICE_ROLES, 'alertdialog', 'button', 'checkbox', 'combobox', 'dialog', 'heading', 'img', 'link', 'list', 'listbox', 'menu', 'menuitem', 'navigation', 'option', 'progressbar', 'radio', 'radiogroup', 'region', 'searchbox', 'slider', 'spinbutton', 'switch', 'tab', 'table', 'tabpanel', 'textbox'];
/** 欄の名前の、うしろに付く印（「氏名 必須」「メール*」「（任意）」）と、前に付く印（「* 氏名」）。前の「任意保険」の「任意」は、名前の一部 */
const [MARK_AFTER, MARK_BEFORE] = ['(?:[*＊※]|[（(［\\[【]?\\s*(?:必須|任意|required|optional)\\s*[）)］\\]】]?)', '(?:[*＊※]|[（(［\\[【]\\s*(?:必須|任意|required|optional)\\s*[）)］\\]】])'];
/** 名前から、前とうしろに付いた印を除く */
export const withoutMarks = (name: string): string => name.replace(new RegExp(`^\\s*(?:${MARK_BEFORE}\\s*)+(?=\\S)|(?<=\\S)\\s*(?:${MARK_AFTER}\\s*)+$`, 'gi'), '').trim();
export const SHOWN = '(?:(?:表示|書かれ)(?:されて)?(?:いる|ている)?|表示(?:される|された)|書いて(?:ある|いる)|出ている|出る|出た|現れる|現れた|見えている|見える)';
export const NOT_SHOWN = '(?:表示されていない|表示されない|表示されなくなる|非表示(?:になる|になっている|である)?|出ていない|出ない|出なくなる|見えていない|見えない|見えなくなる|消えている|消える|消えた|なくなっている|なくなる|なくなった|ない)';
/** 画面のほうが動く・変わる動き。人がする操作ではない */
const HAPPENS = '(?:なる|変わる|替わる|減る|増える|出る|消える|現れる|あらわれる|見える|見つかる|始まる|終わる|届く|残る|並ぶ|伸びる|縮む|違う|異なる|空く|光る|外れる|一致する|存在する|成功する|失敗する|足りる|超える|上回る|下回る|満たす)';
const HAPPENED = '(?:なった|変わった|替わった|減った|増えた|出た|消えた|現れた|見えた|見つかった|始まった|終わった|届いた|残った|外れた|一致した|成功した|失敗した)';
/** 操作する相手を「を」で書けば、同じ語でも操作（「画面を出る」「受付を終わる」「一覧から出る」） */
const NOT_ACTED = '(?<!を\\s*|から\\s*(?=出))';
const COUNTED = '(?:[¥￥$]?\\s*[0-9０-９][0-9０-９,，.]*\\s*[^\\s0-9をにへでがは]{0,3}|[一二三四五六七八九十]+\\s*(?:つ|個|件|行|人|枚|本|冊))';
/**
 * 画面の様子を言い切る文の終わり。操作ではなく、確かめ。
 * 受け身（される）・できる・ある／ない・画面のほうが動く語で終わる文と、「…が」「…は」で始めて様子で終わる文
 */
export const CLAIM_END = new RegExp([
  '[てで]い(?:る|た)', 'である', '押せ(?:る|た)', '[^\\s」』”"]ない', '[てで]ある',
  `[がはもに]\\s*(?:画面に\\s*)?(?:(?:[0-9０-９]+|[一二三四五六七八九十])\\s*(?:つ|個|件|行|人|枚|本|冊)?\\s*)?ある`, `${QUOTE}\\s*(?:[がはもに]|では)\\s*ない`,
  // 受け身。「入れる」「離れる」「忘れる」は、れ の前が ア段の字ではないので当たらない
  '(?:さ|[かがたなばまらわ])れ(?:る|た|なかった|なくなる)', 'でき(?:る|た|なくなる)', '含む', 'こと', '[せけめねべれえ]なくなる', '(?:超える|上回る|下回る)',
  `${NOT_ACTED}(?:${HAPPENS}|${HAPPENED})`,
  // 「…と表示」「…が非表示」「合計は3,000円」
  `(?<!っ|ちゃん)と\\s*(?:画面に\\s*)?(?:表示|出力|記載)`, `(?:が|は)\\s*(?:非表示|表示|無効|有効|空(?:欄)?|${COUNTED})`,
  // 「…が」のあとに、操作する相手（を・に・へ・で・と）がない（「登録が完了する」「メニューが開く」）
  'が(?!ん)[^をにへとでが、]*(?:[うくぐすつぬぶむる]|[いっん]?[ただ]|い)',
  // 「画面がトップページに遷移する」
  '^[^をにへでと]*が[^を]*(?:遷移|移動|リダイレクト|ジャンプ)(?:する|した)', '^[^をにへでと]*が[^を]*[にへ]\\s*(?:戻る|進む|移る)',
  // 名詞で終わるもの（「「りんご」の削除が完了」「「削除」が「追加」と同じ」「「削除」ボタンなし」「押せない状態」）
  'が[^を]*(?:完了|終了|失敗|成功|削除|追加|保存|登録|更新|変更|反映|送信|作成|同じ|以上|以下|未満|不可|可能)', 'に(?:失敗|成功)', `^${QUOTE}[^を]*(?:なし|無し|あり|有り|のみ|(?:のみ|だけ)表示|有無|存在|のまま|の非表示|非?活性)`, '^[^を]*[がは][^を]*(?:状態|まま)',
].map((e) => (e.startsWith('^') ? `${e}(?:こと)?$` : `(?:${e})(?:こと)?$`)).join('|'));
/** 英語で画面の様子を言い切る文（「"Saved" is displayed」「The cart shows 3 items」） */
/** 英語で、様子を言う言葉（「is」「should」「cannot」）。名前だけの文や、押す・開くの文には出てこない */
export const COPULA_EN = /\b(?:is|are|was|were|be|been|being|should|must|shall|will|would|can|cannot|has|have)\b|\b(?:is|are|was|were|should|must|will|would|can|does|do)n['’]t\b/i;
/** 英語で、押す操作ではない文（打ち消し・人や物が主語・しておく・避ける） */
export const NOT_PRESS_EN = /\b(?:not|no|never|nothing|none|without|nor|neither)\b|n['’]t\b|^(?:i|we|you|it|they|he|she|there|this|that|user|users)\b|^(?:avoid|skip|leave|keep|ignore|refrain|omit|exclude|prevent|ensure|expect|assert|verify|validate|make\s+sure|set|change|type|enter|fill|input|write|put|scroll|wait)\b/i;
const PART_EN = '(?:button|link|icon|checkbox|switch|toggle|option|menu\\s+item)';
/**
 * 英語で、部品を見る・探すだけの文（「Look at the "Remove" button」「Find the "Remove" button」）。見つけて押す文（「Find the "Remove" button and click it」）には当てない。
 * 「Find "Order history"」のように、ボタンの名前のことがある動詞は、部品の言葉（button など）があるときだけ。「View the "Invoices" link」は、開く文とも読める
 */
export const LOOKS_EN = new RegExp(`^(?!.*\\b(?:click|press|tap|hit|push|select|choose|open|and|then)\\b)(?:(?:(?:take|have)\\s+a\\s+(?:\\w+\\s+)?look\\s+at|look\\s+(?:\\w+\\s+)?(?:at|for)|inspect|examine|double[\\s-]?check|(?:confirm|see|find|note)\\s+(?:the\\s+)?presence\\s+of)\\b.*${QUOTE}`
  + `|(?:see|review|confirm|find|locate|observe|spot|notice|note|watch|monitor|identify|glance\\s+at|(?:search|test)\\s+for)\\b.*(?:${QUOTE}\\s+${PART_EN}\\b|\\b${PART_EN}\\s+${QUOTE})|view\\b.*${QUOTE}\\s+(?:button|icon|checkbox)\\b)`, 'i');
/** 英語で、押す要素の名前をそのまま書いた文（「Click No thanks」「Press Don't allow」「Open the Must-haves collection」）。大文字で始まり、ほかの文が続かない */
export const NAME_EN = /^(?:[Cc]lick|[Pp]ress|[Tt]ap|[Hh]it|[Oo]pen|[Ss]elect|[Cc]hoose)\s+(?:on\s+)?(?:the\s+)?(?=[A-Z])(?!.*(?:[,;\uE000-\uF8FF]|\b(?:and|if|when|until|unless|while|but|so|then|once|after|before|is|was|should)\b|(?<!\b(?:you|we|they) )\bare\b))|^(?:[Ss]et|[Cc]hange|[Vv]alidate)\s+(?:the\s+)?[a-zA-Z]+(?:\s+[a-zA-Z]+)?$|^(?:[Vv]erify|[Cc]onfirm)\s+you\b/;
export const CLAIM_EN = new RegExp(`^(?:${QUOTE}|(?:the|a|an|there|it|this|that|no)(?=\\s)).*\\s(?:(?:is|are|was|were|has|have|should|must|does|do|will)(?:\\s+not|n['’]t)?|appears?|disappears?|becomes?|remains?|shows?|displays?|exists?|contains?|cannot|can(?:\\s+not|['’]t)|won['’]t)(?:\\s|$)`, 'i');
/** 「「…」が」で始めて、「を」も押す動詞もない文。人がする操作ではなく、画面の様子 */
export const QUOTED_SUBJECT = new RegExp(`^${QUOTE}\\s*(?:の?\\s*[^\\s「」をがはに]{0,12}\\s*)?が(?!ん)[^を]*(?<!の\\s*${QUOTE})$`);
const INTO = '(?:[にへ]\\s*(?:行く|進む|移る|戻る|入る|移動(?:する)?|遷移(?:する)?|アクセス(?:する)?)|から\\s*出る)$';
/** それ自身が進んだり移ったりする、画面の部品（「画面が次のページに進む」「カードが隣の列に移動する」）。ほかの言葉の「…が」は、行き先の説明のことがある */
const MOVES_ITSELF = `(?:[^をがは]*(?:画面|ページ|タブ|ブラウザ|サイト|表示|URL|フォーカス|カーソル|処理|進捗|ステップ|カード|行|列|項目|アイコン|ボタン|メニュー|つまみ|スライダー|スライド)|${QUOTE}[^をがは]*)`;
/** 行き先の名前を説明する言葉の終わり（「書いた記事」「届かない場合」「一番安い商品」）。「支払い画面」の「い」は、説明ではない */
const DESCRIBING = '(?:た|ない|[^\\s払扱違使願問]い)(?=[一-龠ァ-ヴA-Za-z])';
/** 「…が」が、行き先を説明しているだけの文（「未読がある通知に進む」「IDが「3」の行の「表示」に進む」「田中さんが書いた記事に進む」）。操作 */
export const INTO_DESCRIBED = new RegExp(`^(?!${MOVES_ITSELF}が[^をた]*$)[^を]*が[^をにへ「」]*${DESCRIBING}[^をにへ]+(?:[にへ]\\s*(?:行く|進む|戻る|アクセス(?:する)?))$|^[^を]*が\\s*(?:(?:ある|いる|ない|[^をにへ「」]*?(?:[てで](?:いる|ある)|された|付いた|ついた))\\s*[^をにへ\\s][^を]*?|[^を]*の\\s*${QUOTE}\\s*(?:の?\\s*(?:ボタン|リンク|画面|ページ|タブ))?\\s*)${INTO}`);
/** 行き先の説明とも、画面の様子とも読める文（「IDが「3」の行に進む」） */
export const INTO_UNCLEAR = new RegExp(`^[^を]*が\\s*${QUOTE}\\s*の[^を「」]*${INTO}|^(?!${MOVES_ITSELF}が)[^を]*が[^をにへ「」]*(?:[うくぐすつぬぶむるただなの]|[^\\s払扱違使願問]い)(?=[一-龠ァ-ヴA-Za-z])[^をにへ]+${INTO}`);
/**
 * 条件を付けた文（「お知らせが表示されたら閉じる」「「もっと見る」があれば押す」）。1つ目の組が、条件のあとの部分。
 * 操作か、画面の様子かは、条件のあとで決まる
 */
export const CONDITIONAL = /^.*が[^を]*(?:[ただ]ら|なら(?!な[いかくけ]|[ずぬんば])|(?<!例)[えけげせてねべめれ]ば|(?:場合|とき)(?:は|には)?|時(?:は|には|、)|[てで]から|[ただ](?:後|あと|のち)に?|(?<=[れいきしちりえけせてねめべ])次第)[、,\s]*((?![にへのがで])[^を]+)$/;
/** 条件のあとに書いて、人がすることと読めるもの（「…が出たら閉じる」「…が終わったら保存する」）。進む・移動する・終了するは、画面がひとりでにすることもある */
export const THEN_BY_HAND = /^[^がは]*(?:と\s*(?:入力|記入)(?:する)?|(?:押す|開く|閉じる|選ぶ|消す|(?:クリック|タップ|選択|同意|承諾|承認|許可|拒否|スキップ|保存|登録|送信|検索|キャンセル|確定|削除|追加|購入|注文|ログイン|ログアウト|再読み込み|リロード)(?:する)?))$/;
/** 「…が」のあとに、「を」で書いた相手がなく、言い切りで終わる文（「商品が一覧に載る」「合計が「100」と一致」）。人がする操作とは読めない */
export const HAPPENING = new RegExp(`^(?!.*(?:${INTO}|にする$))[^を]*が(?!ん)[^を]*(?:[うくぐすつぬぶむる]|い|一致|なし)$`);
/** 次に出るブラウザのダイアログ（「次の確認ダイアログ」「次のアラート」「次の確認で…」「このあとのダイアログ」） */
export const NEXT_DIALOG = '^(?:次(?:の|に(?:出る|出てくる|現れる|表示される|開く))|(?:この|その)?(?:あと|後)(?:の|に(?:出る|出てくる|表示される)))\\s*(?:ブラウザの)?\\s*(?:(?:確認|入力|警告)?\\s*(?:の)?\\s*(?:ダイアログ|アラート|プロンプト)|confirm|alert|prompt|(?:確認|警告)(?:の?メッセージ|(?=\\s*(?:で|は|には|に|を))))\\s*';

/** 出ているダイアログのことを書いた文（「確認ダイアログでキャンセルを押す」「ダイアログをキャンセルする」「確認が出たらキャンセルを押す」）。ブラウザのダイアログなら、出たときにもう答えている */
export const IN_DIALOG = /^(?:もし\s*)?(?:「[^」]*」\s*(?:の|という)?\s*)?(?:(?:表示された|出てきた|出た|開いた|この|その)\s*)?(?:(?:ブラウザの)?\s*(?:確認|入力|警告)?\s*の?\s*(?:ダイアログ|アラート|プロンプト|ポップアップ)|(?:確認|警告)(?:の?メッセージ)?(?=\s*(?:で|が\s*(?:出|表示され)))|confirm|prompt)\s*(?:で|の|を|に|が\s*(?:出|表示され|開)[^、をはが]*(?:ら|ば|とき|場合))/i;
/** ブラウザのダイアログのボタン（「」で囲んだ名前の全体）と、「」の外に書いた答え方 */
export const DIALOG_BUTTON = /^(?:キャンセル|OK|はい|いいえ|cancel|yes|no)$/i;
export const DIALOG_ANSWER = /キャンセル|OK|はい|いいえ|承諾|承認|了承|拒否|却下|を\s*閉じる|cancel|(?<![a-z])(?:yes|no)(?![a-z])/i;

// ---- 1つの手順に、2つ以上のことを書いた文 ----

export const SEVERAL_TEXTS = new RegExp(`${QUOTE}(?:\\s*(?:と|や|も|、|,|，|・|および|及び)\\s*${QUOTE})+\\s*(?:という文字|という表示|の文字)?\\s*(?:と|は|が|も)\\s*(?:画面に)?\\s*(?:表示|書かれ|ない|消え|出る|現れ|なくな)`);
export const SEVERAL_FIELDS = new RegExp(`${QUOTE}\\s*(?:に|へ|で|を)\\s*${QUOTE}`);
/** 1つ目の組の、値のあとで切ったもの（「氏名に「山田」、年齢」「氏名を「山田」に、年齢」）。欄の名前に「」がなくても分かる */
export const FIELD_AND_NEXT = new RegExp(`(?:に|へ|で|から|を)\\s*${QUOTE}\\s*(?:に|と|を)?\\s*[、,，]`);
/** 値が2つ以上ある（「「検索」に「りんご」と「みかん」を入力」）。1つ目の値までが、対象として読まれたもの */
export const SEVERAL_VALUES = new RegExp(`(?:に|へ|で|から)\\s*${QUOTE}\\s*(?:と|か|や|、|,|，|・|または|もしくは|あるいは|および|に続けて)\\s*$`);
/** 欄のある区画を「で」で指したもの（「「お届け先」で「氏名」」）は、1つの欄 */
export const FIELD_IN_SECTION = new RegExp(`^${QUOTE}\\s*で\\s*${QUOTE}(?:\\s*の\\s*欄)?$`);
/** 2つ以上の「」を並べた対象（「「利用規約」と「個人情報の取り扱い」」）。どちらか1つだけを操作して通ってしまう */
export const SEVERAL_TARGETS = new RegExp(`${QUOTE}\\s*(?:(?:と|や|、|,|，|・|および|及び|並びに|and|&)\\s*)?${QUOTE}\\s*(?:の?\\s*(?:ボタン|リンク|チェックボックス|チェック|欄|項目|タブ|メニュー|両方|それぞれ))?\\s*(?:を|[にへ]?(?:も|だけ|のみ))?$`);
/**
 * 「…して「送信」を押す」のように、動作を「て」でつないだ文。前の動作か後ろの動作の、片方だけをして通ってしまう。
 * 「支払い方法として「代金引換」を選ぶ」の「として」や、「押して開いたメニューの「設定」」のような場所の説明は、当てない
 */
export const CHAINED = new RegExp(`(?:(?<![と関対際な連])し|待っ|押し|選ん|外し|開い|入れ|付け|つけ|乗せ|(?<!と)合わせ|打っ|書い|変え|戻っ|閉じ|送っ)[てで](?:から)?[、,\\s]*${QUOTE}.*(?:クリック|押す|押下|タップ|選択|選ぶ|入力|チェック|送信|アップロード|添付|開く|ホバー|乗せる|表示|出る|出て|消え|なる|なって|押せ)`);
/** 「て」を使わない続け方（「「A」を押し、「B」を押す」「「A」を押す。「B」を押す」「「A」を押すと「B」と表示される」「オフにして保存する」「「検索」欄でEnterキーを押す」） */
export const CHAINED_PLAIN = new RegExp(
  `(?:クリックし|タップし|選択し|入力し|アップロードし|添付し|チェックし|変更し|押し|外し|選び|入れ|付け|開き|閉じ)[、,\\s]*${QUOTE}.*(?:クリック|押す|押下|タップ|選択|選ぶ|入力|チェック|送信|アップロード|添付|開く|表示)`
  + `|(?:クリック|タップ|選択|入力|送信)(?:する)?。.*\\S|(?:押す|選ぶ|開く|入れる|外す)。.*\\S`
  + `|(?:押す|選ぶ|開く|(?:クリック|タップ|選択|入力)する)と[、,\\s]*(?:${QUOTE}|画面|次の).*(?:表示|出る|なる|移る|開く|変わる)`
  + `|(?:押す|選ぶ|開く|(?:クリック|タップ|選択|入力)する)と[、,\\s]*\\S.*(?:表示される|出る|なる|移る|変わる)(?:(?:こと|の)\\s*を\\s*(?:目視で?)?(?:確認|検証|確かめ).*)?$`
  + `|(?:オン|オフ)にし(?:て|、).*\\S`
  + `|(?:入力し|入れ|選択し|選ん|押し|クリックし)[てで](?:から)?[、,\\s]*(?:Enter|Return|エンター|リターン|Tab|タブ|Escape|Esc|エスケープ)\\s*(?:キー)?\\s*を?\\s*押`);
export const CHAINED_EN = new RegExp(`^(?:click|type|press|select|choose|check|uncheck|fill|enter|go|open|hover|upload|attach)\\b.*\\band\\s+(?:then\\s+)?(?:click|type|press|select|choose|check|uncheck|fill|enter|go|open|hover|upload|attach)\\b.*${QUOTE}`, 'i');
/** 欄を指してキーを押す文（「「検索」欄でEnterキーを押す」「「本文」でCtrl+Aを押す」）。1つ目の組がキーの名前で、2つ目が「キー」。そのまま読むと、欄を押すだけで、キーを押さずに通る */
export const KEY_ON_FIELD = new RegExp(`^.+(?:で|に|から)\\s*(${QUOTE}|[^\\s「」をがはにで][^「」をがはにで]{0,24}?)\\s*(キー)?\\s*を\\s*(?:押す|入力(?:する)?)$`, 'i');
/** 規則に当たった動作の語の後ろに残っていてよいもの（「（入力）しておく」「（全角）」「（貼り付け）る」「（選択）肢から選ぶ」など） */
export const TAIL_OK = /^(?:する|る|した|し(?:直す|なおす)|[しん]?[てで](?:おく|みる)?|肢の?中?から\s*(?:選ぶ|選択(?:する)?))?\s*(?:（[^）]*）|\([^)]*\))?\s*$/;
const NOT_STATE = '(?![いあおみ]|くださ|下さ|き|の)';
const ACTING = '(?:クリック|タップ|押下|選択|入力|送信|アップロード|添付|チェック|変更|移動|アクセス|ホバー)';
/** 操作をしてから、の言い方（「…して」「…すると」「…したら」）。後ろに文が続く */
const AND_THEN = `(?:${ACTING}(?:して${NOT_STATE}|したら|すると${NOT_STATE}|すれば)|(?:押|外)(?:して${NOT_STATE}|したら|すと${NOT_STATE}|せば)`
  + `|選(?:んで${NOT_STATE}|んだら|ぶと${NOT_STATE}|べば)|開(?:いて${NOT_STATE}|いたら|くと${NOT_STATE}|けば)|入れ(?:て${NOT_STATE}|たら|ると${NOT_STATE}|れば))(?:から|も)?\\s*\\S`;
/** 操作の語で切って、別の文を続ける言い方（「…と入力、エラーが」「…を選択しエラーが」）。「選択し直した」は1つの動作 */
const AND_COMMA = `(?:${ACTING}(?:する|し)?|押し|外し|選び|開き|入れ)\\s*[、,，]|${ACTING}し(?=${QUOTE}|[ァ-ヴA-Za-z]|(?![直続終忘始切])[一-龠])`;
/**
 * 確かめの前に、操作を書いた文（「…と入力してもエラーが表示されない」「/cart に移動して合計が表示されている」）。確かめだけを読むと、操作をしないまま通る。
 * 操作する相手を「」やパスで書いていれば、操作とみなす。書き方がゆるい文（「保存を押すと…」）は、画面の文を引いたもの
 * （「変更すると料金がかかる旨」）や、できることの確かめ（「選択して購入できる」）のこともあるので、そうでないときだけ
 */
export const ACTS_FIRST = new RegExp(`(?:${QUOTE}|(?:^|\\s)(?:/|https?:)\\S*?)\\s*(?:の?\\s*[^\\s、。]{1,8}?)?\\s*[をにへと]\\s*(?:${AND_THEN}|${AND_COMMA})`
  + `|[をにへと]\\s*${AND_THEN}(?!.*(?:旨|という|との|こと[がはも]|でき(?:る|ない)))`);

/** 入れる・選ぶ・変える、のあとに、別の動きを続けた文（「検索欄に「いちご」と入れて検索する」「商品をカートに入れてレジに進む」）。「カートに入れて購入するをクリック」は、ボタンの名前 */
export const FILLS_FIRST = new RegExp(`[をにと]\\s*(?:(?:入力|選択|変更|設定|添付|アップロード|チェック|検索)し[てたす]|入れ(?:て|たら)|選ん[でだ])(?:から)?${NOT_STATE}[、,\\s]*\\S(?!.*を\\s*(?:クリック|タップ|押))`);
/** 押したあとに、別の相手への動きを続けた文（「「破棄」を押して確認ダイアログでキャンセルを押す」「「送信」をクリックして一覧に戻る」）。1つ目の組が、続きの文。「押して開く」「押して確認画面に進む」は、押した結果 */
export const PRESSES_FIRST = new RegExp(`${QUOTE}[^をがは、]{0,8}を\\s*(?:(?:クリック|タップ|押下)(?:して|したら|すると)|押(?:して|したら|すと))(?:から)?[、,\\s]*((?!.*(?:開いた|出た|現れた|表示された)).*(?:クリック|タップ|押す|押下|選ぶ|選択|入力|キャンセル|添付|アップロード|戻る)(?:する)?)$`);

// ---- 切り出した対象に残った、読んでいない言葉 ----

/** 手順のつなぎに使う記号（「…をクリック ／ …と表示されている」「…を押す → …」） */
const JOINT = '(?:[／→⇒➡]|\\s/\\s|->|=>)';
/** 操作の言葉のあとを、記号でつないだ文 */
export const JOINED = new RegExp(`[をにへ]\\s*[^\\sをにへ]{0,12}(?:クリック|タップ|押下|選択|入力|送信|添付|アップロード|(?:押|消|外)す|開く|選ぶ|(?:入れ|付け|つけ|閉じ)る)(?:する)?\\s*${JOINT}\\s*\\S`);
/** 対象の中の切れ目。ここまでが1つの文になっていれば、別の手順や確かめ */
const BREAK = new RegExp(`(?<![0-9０-９])[,，]|[,，](?![0-9０-９])|[、。;；]|${JOINT}`);
/** 条件や前置きで終わるもの（「…が表示されたら、」「…の場合、」「返品について／」）は、別の手順ではない */
const LEADS_ON = /(?:[ただ]ら|[えけげせてねべめれ]ば|なら|(?:場合|とき|時|後|あと|ため)[はにの]?|として|[てで]から|次第|まま|に(?:ついて|関して|て)|[をにはがへもの])$/;
/** 部品や場所の名前だけの言葉（「欄」「画面」「さん」「横の入力欄」） */
const KIND = '(?:ボタン|リンク|(?:入力|選択|記入)?欄|項目|チェック(?:ボックス|欄)?|ラジオ(?:ボタン)?|スイッチ|トグル|タブ|メニュー|アイコン|行|列|枠|カード|プルダウン|セレクト(?:ボックス)?|リスト|スライダー|テキスト(?:ボックス|エリア)|フィールド|ボックス|エリア|画面|ページ|フォーム|セル|パネル|区画|セクション|コース|プラン|さん|様)';
/** 「」のすぐ後ろで、次の「」を説明する言葉（「に進んで」は、別の動作なので違う。「の行の」「がいる行の」「の右にある」）と、区画を指す「で」、部品の名前（「「予約」画面「確定」ボタン」） */
const TO_NEXT = new RegExp(`^(?:.*(?:[のるたい]|という|[内中横隣下上右左前後])|[^がはをて]*(?:(?<![のん])で|では|から|にて|より)[、,]?|${KIND}|の[^をがはてに、]{1,8}は)$`);
/** 場所や欄を言ってから、読点で区切ったもの（「の行で、個数」「画面で、一番上の予約」「の欄に、」「ボタンを、」）。読点までが、ここの前半 */
const PLACE_THEN = /^(?:ところ|[^をがと、。,，;；／→]){0,12}(?:(?<!ん)で|の|に|から|にて|では|にある)[、,](?!.*(?:ない|せず))|^[^をがとはに、。,，;；／→]{0,8}を[、,]$/;
/** 「「担当」が「林」の行」の「が」。項目の名前と値で、行を指す */
const ROW_BY_VALUE = /^の(?:行|列|商品|カード|項目|予約|注文|人)/;
/** 英語で、行を値で指した言葉（「on the row that has "Suzuki"」「in the row where the name is "Suzuki"」） */
export const EN_ROW_WITH = new RegExp(`\\b(row|item|card|cell|line|entry|section)\\s+(?:(?:that|which)\\s+(?:has|have|contains?|says|reads)|where\\s+(?:the\\s+)?[\\w ]{1,20}?\\s+is)(?=\\s*(?:$|${QUOTE}))`, 'i');
/** 最後の「」のあとの説明（「の欄」「という商品」「が付いた行」）。「と名」「、高さ」は、2つ目の欄 */
const OF_LAST = /^(?:の|という|と(?:書|表示|ある)|に(?:ある|関する)|が(?!.*で)|から)(?!.*て(?![いあ]))/;
/** 英語で、2つの「」の間に文が入っているもの */
const EN_CLAUSE = /\b(?:is|are|was|be|and|or|then|not|no|but|if|while|without|except|excluding|\w+n['’]t)\b/i;

/** 欄の様子を書いた前置き（「「氏名」が空のまま「送信」をクリック」「「規約」に同意していない状態で…」）。この「」は、行や区画の名前ではない。済ませておく動作（「…を入れた状態で」）は、読み飛ばさない */
export const LEFT_AS = /^\s*(?:が\s*(?:空|空白|空欄|未入力|未記入|未選択|オフ|オン)の|[にをが][^「」、。]{0,16}(?:ない|無い))\s*(?:まま|状態で)(?:で)?\s*[、,]?\s*$/;
/** 読点の前に置く、操作ではない言葉（「最後にもう一度、」「とりあえず、」「前と同様、」「…の状態で、」「画面左下にある、」「…に出るポップアップで、」「…が表示されるので、」「内容を確認の上、」） */
const LEAD_IN = /(?:(?:もう|いま|再)一度|とりあえず|同様|(?:ところ|画面|ページ|状態|場面|表示|設定|一覧|表|リスト|案内|お知らせ|ダイアログ|ポップアップ|ウィンドウ|モーダル|パネル|メニュー|タブ|フォーム|欄|区画|カード|行|列|段|枠|ブラウザ|サイト|アプリ|スマホ|パソコン|部分|箇所|エリア|セクション|ヘッダー|フッター|バー|[上下左右横隣中内先前後側])で|において|(?:出る|開く|現れる|見える|[れい]る|ある)ので|(?:確認|理解|了承|承知)の(?:上|うえ)(?:で)?|に(?:ある|出る|出ている|出てくる|並んでいる|(?:表示|記載)される|(?:表示|記載)されている))$/;

/**
 * 切り出した対象（「」の中身を印にしたもの）に、読んでいない手順や確かめが残っていれば、その言葉。書き方の例を1つずつ断ると、隣の言い回しが漏れるので、
 * 「」のあとに続いてよい言葉のほうを決める。押す手順（loose）の対象は、動作の言葉まで入っているので、最後の「」のあとは、切れ目だけを見る
 */
export function leftover(target: string, loose: boolean): string | undefined {
  const t = target.replace(/（[^（）]*）|\([^()]*\)/g, '').trim();
  const [lead, ...after] = t.split(new RegExp(QUOTE));
  const clause = lead.split(BREAK).slice(0, -1).find((part) => /[をにがはとへも]\s*\S/.test(part) && !LEADS_ON.test(part.trim()) && !LEAD_IN.test(part.trim()));
  if (clause !== undefined) return clause.trim();
  const reads = (spaced: string, i: number): boolean => {
    const s = spaced.trim();
    if (i < after.length - 1) {
      if (/^[\x00-\x7f]+$/.test(s)) return !BREAK.test(spaced) && !EN_CLAUSE.test(s.replace(EN_ROW_WITH, '$1'));
      if (/^(?:の?(?:列|欄|項目))?が$/.test(s) && ROW_BY_VALUE.test(after[i + 1].trim())) return true;
      if (loose && (/^[をにへはがと]$/.test(s) || LEFT_AS.test(s))) return true;
      return PLACE_THEN.test(s) || (TO_NEXT.test(s) && !BREAK.test(s.replace(/で[、,]$/, 'で')));
    }
    // 「「氏名」に、「山田」と入力」の「に、」は、欄を指す助詞
    if (/^(?:には|[をにへでは])?[、,]?$/.test(s)) return true;
    if (PLACE_THEN.test(s)) return true;
    if (BREAK.test(spaced)) return false;
    if (loose) return true;
    if (/^[\x00-\x7f]+$/.test(s)) return !EN_CLAUSE.test(s);
    // 「最低「100」最高」の「最高」は、2つ目の欄。「「りんご」数量」「お届け先の「氏名」カナ」は、1つの欄
    return OF_LAST.test(s) || (!/^[をにがはとへも]/.test(s) && (i > 0 || lead === '' || /[ので、]$/.test(lead) || IS_KIND.test(s)));
  };
  return after.find((s, i) => !reads(s, i))?.trim();
}
const IS_KIND = new RegExp(`^(?:[横隣右左上下]の)?(?:${KIND}|入力|選択|記入)(?:の.*)?$`);

/** ✓を入れるとはっきり分かる相手（「「規約」のチェックボックスをチェックする」「Check the "Agree" box」「Check off "Agree"」） */
const TICKABLE = /チェック(?:ボックス|欄)|ラジオ|スイッチ|トグル|[□☐]|\b(?:(?:check|tick)[\s-]?box(?:es)?|box|switch|toggle|radio)\b|^off\b|\boff$/i;
const LOOK_OF = '(?:(?:初期|設定)?状態|有無|様子|見た目|見え方|読み方|文言|表記|初期値|オン[・／/]?オフ|件数)';
/** 見て確かめる物の様子（「「通知」の状態をチェックする」「通知の状態をチェックする」）。「の」がなければ、画面の表記そのもの（「件数」）のことがある */
const ITS_LOOK = new RegExp(`の\\s*${LOOK_OF}$|${QUOTE}[^「」]*(?:${LOOK_OF}|表示|内容|中身|の値)$|${QUOTE}[^「」]*(?:目視|ダブル)`);
const LOOK_OF_EN = '(?:state|status|presence|absence|existence|value|text|wording|spelling|label|default|appearance|visibility|count)';
/** 「Check for "…"」「Check the presence of "…"」「Check the label on the "…" switch」「Check "…" exists」「Check the "…" switch state」 */
const ITS_LOOK_EN = new RegExp(`^(?:for|on|out|over|through)\\b.*${QUOTE}|\\b${LOOK_OF_EN}\\s+(?:of|for|on|in)\\s.*${QUOTE}|${QUOTE}(?:(?:\\s+${PART_EN})?['’]s\\b.*|.*\\b(?:exists?|(?:dis)?appears?|shows?(?:\\s+up)?|works?|visible|displayed|shown|present|enabled|disabled|state|status|value|text|wording|spelling))$`, 'i');
/**
 * 「チェックする」「Check "…"」は、✓を入れる文にも、見て確かめる文にも読める。target は、切り出した対象（「」の中身を印にしたもの）。
 * tick: ✓を入れる相手を、はっきり書いている。look: 状態や文言など、見て確かめる物の様子を書いているので、操作と読まない。
 * either: どちらにも読めるので、当たった要素がチェックの状態を持つときだけ操作する。相手の種類（「タスク」「商品」）は数えきれないので、
 * look は確かな言葉だけにして、残りは、要素を見て決める
 */
export function ticks(target: string): 'tick' | 'either' | 'look' {
  const t = target.replace(/（[^（）]*）|\([^()]*\)/g, '').replace(/\s*(?:を|も|は)?\s*$/, '').trim();
  return (/[^\x00-\x7f]/.test(t.replace(new RegExp(QUOTE, 'g'), '')) ? ITS_LOOK : ITS_LOOK_EN).test(t) ? 'look' : TICKABLE.test(t) ? 'tick' : 'either';
}

const TE = 'て(?:(?:おいて|みて)?(?:ください|下さい|ね)?|おく|おきます|みる|みます)';
const PART = '(?:ボタン|リンク|アイコン|チェックボックス|スイッチ|入力欄)';
const VERIFIES = '(?:(?:再|再度)?(?:確認|検証|チェック|目視)(?:する)?|確かめる)';
const LOOKS = '(?:見る|眺める|探す|見つける|調べる|読む|(?:目視|点検|検査|観察)(?:する)?)';
/** 見る・確かめる動詞の、言い切り以外の終わり方（「…を確認して」「…を見てください」「…をチェックしておいてください」「…をチェック！」）を、言い切りにする */
export function plainLook(t: string): string {
  const bare = t.replace(/[!！]+$/, '');
  const said = bare
    .replace(new RegExp(`^please\\s+(?=(?:check|verify|confirm|look|take|have|see|find|inspect|examine|double)\\b.*${QUOTE})`, 'i'), '')
    .replace(new RegExp(`(チェック|確認|検証|目視|点検|検査|観察)(?:し${TE}|しましょう|しなさい|しろ|せよ)$`), '$1する')
    .replace(new RegExp(`(見|調べ|眺め|見つけ|確かめ)(?:${TE}|ます|ましょう|なさい|よう|ろ)$`), '$1る')
    .replace(new RegExp(`(探|読)(?:する|し${TE}|んで(?:ください|おく|みる)?|します|みます|しましょう|みましょう)$`), (_, v: string) => (v === '探' ? '探す' : '読む'));
  // 「今すぐ登録！」のような名前は、「！」も含めて、書いたとおりにする
  return said === bare && !new RegExp(`(?:${VERIFIES}|${LOOKS})$`).test(bare) ? t : said;
}

/**
 * 部品を見る・確かめるだけの文（「「削除」ボタンの確認」「「削除」をもう一度確認する」「「削除」ボタンを調べる」「「削除」ボタンの色を見る」「「完了」と出ていることを見る」）。
 * 「「注文履歴」を見る」「「山田」の詳細を見る」「「請求書」タブを見る」は、ボタンの名前や、開く文のことがあるので、当てない
 */
export const ONLY_LOOKS = new RegExp(`${QUOTE}\\s*(?:の?\\s*${PART}\\s*)?(?:を|も|について|に関して)\\s*[^「」て、をが押]{0,10}${VERIFIES}$`
  + `|${QUOTE}\\s*の?\\s*${PART}\\s*の?\\s*(?:表示|存在|目視|動作|状態)?\\s*(?:の\\s*)?(?:確認|検証)$`
  + `|(?:${PART}\\s*(?:を|も)|${QUOTE}.*[るいた](?:(?:こと|の)\\s*を|か(?:どうか)?\\s*を?))\\s*[^をがにへ「」]{0,6}${LOOKS}$`
  + `|${QUOTE}\\s*(?:の?\\s*${PART}\\s*)?の\\s*(?:色|位置|文字|大きさ|表示|${LOOK_OF})\\s*を\\s*[^をがにへ「」]{0,6}(?:${VERIFIES}|${LOOKS})$`);

// 部品を名指しした文（「「削除」ボタンを把握する」）で、押すかどうか。見る・確かめる言い方は数えきれないので、動かす意味の動詞のほうを決めておき、
// 文の最後の動詞がそのどれでもなければ、押さない（知らない動詞は、書き直しを頼むだけで済む。押してしまうと、戻せないことがある）

/** 動かす意味の動詞の、変わらない部分 */
const MOVES = 'クリック|タップ|タッチ|ポチッ?|プッシュ|プレス|click|press|push|tap|押下?|(?<!な)おす|おし(?!え)|開[始閉]?|ひら[いくけ]|閉|選択?|切り?替|使用?|利用|実行|操作|起動|作動|発火|有効化?|無効化?|オン|オフ|オープン|スタート|ストップ|リトライ|アクセス|ジャンプ|変更|設定|指定|遷移|広げ|展開|折りたた|折り畳|適用|解除|登録|追加|削除|停止|再生|再開|送信?|移動|消去|保存|ダウンロード|アップロード|取得|読み込|編集|コピー|複製|共有|作成|差し替|修正|更新|並[べび]替|絞り込|非表示|呼び出|トグル|増や|減ら|承認|却下|許可|拒否|同意|確定|決定|完了|キャンセル|取り消|中止|やり直|再試行|繰り返|試|触|さわ|ふれ|叩|たた[いき]|踏|たど|辿';
/** ほかの動詞の後ろに付くと、別の意味になるもの（「見つけ出す」「読み直す」「見に行く」） */
const MOVES_ALONE = '(?<![一-龠々](?:(?!に)[ぁ-ん]){0,2})(?<!(?:見|[しみびきりべめけ])に)(?:進|戻|行|い[くきこ]|飛|移|入|出|隠|動か|変え|消|切|始|止|外|はず|付け|(?<!み)つけ|かけ|作|直)';
const MOVES_END = new RegExp(`(?:${MOVES}|${MOVES_ALONE})[ぁ-んー~]*(?:直[ぁ-ん]*)?$`, 'i');
/** 動かしてから、ほかのことをする（「押して結果を待つ」「押下し一覧を開く」「クリックすることで表示する」「押したら閉じる」）。「移動後の画面」は、移動しない */
const MOVES_THEN = new RegExp(`(?:${MOVES}|${MOVES_ALONE})(?:[ぁ-ん]{0,3}[てで]|し(?=[^ぁ-ん])|(?:する)?ことで|[ぁ-ん]{0,3}たら|[ぁ-ん]{0,2}後(?!の)|の(?:うえ|上))`, 'i');
/** 「出ている」「設定されている」「追加してある」。動かしたあとの様子で、動かしてからほかのことをする「〜て」ではない */
const STAYS = /[てで](?:い(?:る|た|ない|なかった|ます|ません)|あ(?:る|った|ります))/g;
/** 動かす前で止める（「押す前に中止する」） */
const BEFORE_MOVE = new RegExp(`(?:${MOVES}|${MOVES_ALONE})[ぁ-ん]{0,3}直?前[にで]`, 'i');
/** 動きの中身が「を」の前にある言い方（「表示確認を行う」「押下をする」） */
const DOES_WHAT = /^(?:する|します|し(?:て|ましょう).*|行[うっいな].*|おこな.*|実施.*|実行.*)$/;
/** 動きの言葉ではない、回数・順番・頼む言葉（「「登録」ボタンをもう1回」「「登録」ボタンをお願いします」）。これだけなら、部品の名前だけを書いた文と同じ */
const NO_VERB = '(?:(?:(?:もう|あと)\\s*)?[0-9一二三四五]+\\s*(?:回|度)(?:だけ|ずつ)?|必ず|再度|今?すぐに?|先に|最初に|最後に|次に|続けて|軽く|そのまま|よろしく|お願い(?:します|いたします)?)';
const NO_VERBS = new RegExp(`^(?:${NO_VERB}\\s*)+|(?:\\s*${NO_VERB})+$`, 'g');
const PART_JA = '(?:ボタン|リンク|アイコン)';
/** 部品を名指しして、何かをする文の、動きの言葉（「「削除」ボタンを把握する」の「把握する」）。「」がなければ、「招待リンクをコピー」のように中身のことがあるので、ボタンだけ */
const DOES_TO_PART = new RegExp(`(?:${QUOTE}\\s*(?:の|という)?\\s*(${PART_JA})|[^\\s、。をがにへ]ボタン)\\s*(?:\\([^()]*\\)|自体|全体|付近|周辺|など|等|だけ|の\\s*((?:(?!${QUOTE}|${PART_JA})[^、。をにへ]){1,12}))?\\s*(を|に|へ|も|について)\\s*((?:(?!${QUOTE}|${PART_JA})[^、。])+)$`);
/** 部品の手前で止める（「「確定」ボタンの直前まで進む」） */
const SHORT_OF_PART = new RegExp(`${PART_JA}\\s*の\\s*(?:手|直)?前(?:で|まで)`);

/** 英語の、動かす意味の動詞 */
const MOVES_EN = new Set(('click press tap hit push touch hold open reopen close dismiss select deselect unselect choose pick follow visit navigate go access jump browse head load proceed continue return use utilize try activate deactivate trigger invoke initiate execute '
  + 'toggle switch turn enable disable expand collapse unfold fold launch run start stop play pause resume restart reset submit double right long move mouse hover drag focus bring pull minimize maximize mute unmute refresh reload retry repeat reclick '
  + 'log sign download upload save get send share apply accept allow agree approve reject decline deny confirm cancel create add remove delete edit modify change rename copy duplicate set update clear undo redo print export import archive begin tick operate employ exit publish post reply finish complete pay order buy search filter sort join leave register subscribe unsubscribe').split(' '));
/** ほかの言葉が続くと、別の意味になるもの（「Take a photo of the …」「Hold off on the …」「Go through the …」）。すぐ後ろが部品のときだけ */
const LIGHT_EN = /^(?:get|hold|try|turn|set|start|stop|pause|run|focus|leave|move|pull|bring|follow|pay)$/;
/** 行き先か出入りの言葉がいるもの（「Go to the …」「Log in with the …」） */
const GOES_EN = /^(?:go|log|sign)$/;
const SHOWS_EN = /^(?:show|display|view|reveal)$/;
/** 「When the user clicks …」の、動く人。後ろに動詞（clicks・tapped）が続くときだけ（「the user icon」は、アイコンの名前） */
const SUBJECT_EN = '(?:i|you|we|he|she|they|(?:(?:the|an?)\\s+)?(?:user|admin|administrator|customer|visitor|member|guest|tester|operator)(?=\\s+(?:[a-z]+ly\\s+)?[a-z]+(?:s|ed)\\s))';
const LEAD_EN = new RegExp(`^(?:(?:(?:(?:when|given|after|once|if|but)\\s+)?${SUBJECT_EN}|(?:could|can|would|will)\\s+you|please|kindly|just|simply|also|again|and|then|now|next|first|instead|once|(?!(?:apply|reply)\\b)[a-z]+ly)\\b[\\s,]*)+`, 'i');
const THE = '(?:the|an?|this|that|each|both|every|all|my|your|our|its)';
/** 部品をじかに指す「the big "Pay"」。「the label of the "Pay"」は、別のもの */
const ITSELF_EN = `${THE}\\s+(?:(?!(?:of|for|about|on|in|to|with|from|and)\\b)[a-z]+\\s+){0,3}(?:${QUOTE}|button)`;
const OF_PART_EN = new RegExp(`^[a-z]+\\s+(?:[a-z]+\\s+)+of\\s+${THE}\\s+(?:[a-z]+\\s+){0,3}${QUOTE}`, 'i');
const DOES_TO_PART_EN = new RegExp(`^(?!(?:in|on|at|under|near|from|inside|within|by|with|when|after|before|while|if|once|given|as|for|until|${THE})\\b)([a-z]+)\\s+((?:[a-z]+\\s+){0,3}?)${THE}\\s+(?:.*${QUOTE}\\s+(?:button|(link|icon))|(?:(?!${QUOTE}).)*\\bbutton)s?\\b`, 'i');
/** 「Finish the order with the "Pay" button」は、そのボタンでする文 */
const BY_PART_EN = new RegExp(`(?:\\b(?:using|via|by)|(?<!^compar.*|\\b(?:yourself|familiar|acquainted)\\s)\\bwith|^[a-z]+\\s+${THE}\\s.*\\bthrough)\\s+(?:the\\s+)?(?:[a-z]+\\s+){0,3}(?:${QUOTE}\\s+)?(?:button|link|icon)\\b`, 'i');
/** 後ろに書いた、押す動き（「Find the "Pay" button and click it」「Try pressing the …」） */
const THEN_PRESS_EN = /(?:\b(?:and|then|to|try|start)|[,;])\s+(?:[a-z]+ly\s+)?(?:click|press|tap|hit|push|open|select|choose|use)(?:p?ing)?\b|\ba\s+(?:click|press|tap)\b|^[a-z]+\s+(?:clicks|presses|taps)\b|^(?:single|double|right|left|middle|force)[\s-]click/i;

/** 「presses」「using」「tapped」を、元の形で見る */
const movesEn = (verb: string) => [verb, verb.replace(/s$/, ''), verb.replace(/es$/, ''), verb.replace(/(?:ing|ed)$/, ''), verb.replace(/(?:ing|ed)$/, 'e'), verb.replace(/(.)\1(?:ing|ed)$/, '$1')].find((v) => MOVES_EN.has(v));

/** 部品を名指しした文の動詞が、動かす意味のものでなければ、その変わらない部分（「把握」「read」）。押すのは、当たった要素の動作がそれのときだけ（isActionOf） */
export function unknownVerb(t: string): string | undefined {
  const said = t.normalize('NFKC').trim().replace(/[\s!?。.♪~]+$/, '').replace(LEAD_EN, '');
  if (SHORT_OF_PART.test(said)) return '手前';
  const [, part, of, by, does] = said.match(DOES_TO_PART) ?? [];
  if (does !== undefined) {
    const act = does.replace(/\([^()]*\)/g, '').trim().replace(NO_VERBS, '');
    const parts = [...(of && by === 'を' ? [of] : []), ...act.split('を')].map((x) => x.trim());
    // 「表示確認を行う」の動きは、行うではなく、確認
    if (parts.length > 1 && DOES_WHAT.test(parts.at(-1)!)) parts.pop();
    const last = parts.at(-1)!;
    const stem = last.match(/((?:[一-龠々]+(?:(?![をにでとはが])[ぁ-ん]){1,2})*[一-龠々]+|[ァ-ヴー]{2,}|[a-z]{2,})[ぁ-ん]*$/i)?.[1].toLowerCase() ?? last;
    if (BEFORE_MOVE.test(act)) return stem;
    const [head, ...objects] = of && by === 'を' ? parts.slice(1) : parts;
    // 「…ボタンに視線を移す」は、移すものが別にある
    if (!act || FOCUSES.test(t) || (head !== undefined && MOVES_THEN.test(MOVES_END.test(last) ? head : head.replace(STAYS, 'た'))) || (objects.length ? PRESS : MOVES_END).test(last)) return undefined;
    if ((by === 'に' && /^し|^する/.test(act)) || (part && part !== 'ボタン' && /^(?:再?表示)[ぁ-ん]*$/.test(act))) return undefined;
    return stem;
  }
  const [, first, between, small] = said.match(DOES_TO_PART_EN) ?? [];
  if (first === undefined || THEN_PRESS_EN.test(said) || BY_PART_EN.test(said)) return undefined;
  const verb = first.toLowerCase();
  const moves = movesEn(verb);
  const itself = new RegExp(`^\\S+\\s+${between}${ITSELF_EN}`, 'i').test(said);
  // 「Save a photo of the "Pay" button」は、ボタンの写真で、ボタンではない
  if (OF_PART_EN.test(said) && !PRESS.test(verb) && verb !== 'open') return `${verb} …`;
  if (moves && GOES_EN.test(moves)) return /^(?:(?:back|on|in|out)\s+)?(?:to|into|in|out|from)\s+$/i.test(between) ? undefined : verb;
  if (moves && (!LIGHT_EN.test(moves) || (itself && (!between || (moves === 'turn' ? /^(?:on|off)\s+$/i : /^(?:to|up|down|out)\s+$/i).test(between))))) return undefined;
  if (small && itself && SHOWS_EN.test(verb.replace(/s$/, ''))) return undefined;
  return itself ? verb : `${verb} …`;
}

/** 要素の名前が、その動詞の動作か（「招待リンクをコピー」と「コピー」、「Share link」と「share」）。「レビューを削除」の動作は削除で、「Delete thread」に read はない */
export function isActionOf(name: string, verb: string): boolean {
  const shown = name.normalize('NFKC').toLowerCase().replace(/\([^()]*\)/g, '').trim();
  if (/^[a-z]+$/.test(verb)) return shown.match(/[a-z]+/)?.[0] === verb;
  const last = shown.replace(/[^\p{L}\p{N}ー々]+$/u, '');
  return last.endsWith(verb) || last.replace(/[ぁ-ん]+$/, '').endsWith(verb);
}

// ---- 書けない手順 ----

/** 動作を否定した文の終わり。「〜が…ない」は、画面の様子の確かめなので当てない（refuseUnsupported で見る） */
export const NOT_DO = new RegExp(
  '(?:クリック|タップ|押下|長押し|選択|入力|同意|アップロード|添付|ホバー|ドラッグ|ドロップ|送信|確定|登録|削除|チェック)\\s*(?:は|を)?\\s*しない$'
  + '|(?:を|に|は|も)\\s*(?:押さない|押し続けない|選ばない|外さない|消さない|入れない|付けない|つけない|触らない|開かない|閉じない|戻さない|移さない|出さない|使わない|送らない|乗せない|合わせない|打たない|書かない)$'
  + `|(?:しては|押しては|選んでは|入れては)(?:いけない|ならない)$|(?:しない|押さない|選ばない)(?:こと|ようにする)$|(?:する|押す|選ぶ|開く|入れる|外す)(?:な|の(?:を|は)?\\s*(?:やめる|中止(?:する)?|スキップ(?:する)?|避ける|控える))$|(?:して|押して|選んで|入れて|外して|開いて)は(?:だめ|ダメ|駄目)$|${QUOTE}\\s*(?:を|は)?\\s*しない$`);
/** 「」で名前を挙げて、それではないほうをする文（「「削除」は押さずに「戻る」を押す」「「削除」ではなく「保存」を押す」「「削除」以外のボタンを押す」）。挙げた名前のほうを押すことがある */
export const NOT_THIS = new RegExp(`${QUOTE}\\s*(?:の?\\s*[^\\s、。をがは「」]{0,8}\\s*)?(?:(?:を|は|も|に(?:は)?)\\s*)?(?:(?:クリック|タップ|選択|入力|チェック|操作|送信|削除)(?:せず|しないで|しないまま)|(?:押さ|選ば|外さ|触ら|開か|入れ|付け|つけ|使わ|消さ)(?:ず|ないで|ないまま)|(?:では|じゃ|で)なく|以外|の?(?:代わり|かわり))`);
/**
 * 「」の言葉のない行や、その次の行のものを操作する文（「「状態」が「未処理」ではない行の「却下」を押す」「「山田」の次の行の「編集」」）。「」の言葉のある行を探すので、反対の行を押すことがある。
 * 「少ない」、必須でない欄、条件（「届かない場合の」）は、行を打ち消したものではない
 */
const UNLIKE = '(?:(?<!少|必須では|必須で)(?:ない|無い)(?!\\s*(?:状態|場合|まま|順|限り|とき|時|際|の(?:で|に)|なら|うち))|と(?:は)?(?:異なる|違う|ちがう)|を除(?:く|いた))';
export const NOT_THAT_ROW = new RegExp(`${QUOTE}[^「」、。]*?(?:${UNLIKE}\\s*(?:[^「」、。をにがはで（）()]{1,12}?\\s*(?:[のをにで]|から|$)|${Q_OPEN})|の(?:(?:ほか|他)|(?:(?:[1１一]|ひと)つ|すぐ)?(?:次|上|下|前|後ろ?|あと|隣|となり))の\\s*(?:行|段|件|もの)(?!目))`);
/** 数を増減する言い方 */
export const STEP_BY = '(?:増やす|減らす|上げる|下げる)';
/** 数え方が付いているときだけ、増減と読む言い方（「プラン2を追加」「グループ2に追加」は、名前の中の数） */
const ADD = '(?:足(?:す|します)|加え(?:る|ます)|(?:追加|増加|減少|購入|注文|選択)(?:する|します|させる|させます)?|買(?:う|います)|選(?:ぶ|びます))';
export const COUNTER = '(?:[つ個件人名枚本冊台点回]|段階|部屋)';
/** 足す・買うものの数え方（「3行追加」「2箱購入」）。増減（COUNTER）には使わない（「表示を3列に減らす」は、ボタンのことがある） */
const GOODS = `(?:${COUNTER}|[行列箱泊袋組杯匹皿]|セット|ケース|パック|ページ|人前|人分)`;
/** 数え方のあとに続くと、名前の一部になる語（「3人グループに追加」「2ページ目に追加」「2個入りセット」） */
const IN_NAME = '(?!\\s*(?:グループ|チーム|クラス|セット|パーティー?|プラン|コース|部屋|部|組|班|簿|用|入り|分の|目|以上|番))';
const NUMBER = '(?:[+-]?[0-9][0-9.,]*|[二三四五六七八九十]+|[数何]|\\{\\{[^{}]*\\}\\})';
/** 2以上の数か、変数（{{n}}。流すまで数が分からない）に、数え方の付いたもの（「3」「三つ」「2人」「1,000円」「10%」）。全角は半角にしてから当てる */
export const SEVERAL = /^(?:(?!\+?0*1(?:\.0+)?(?![0-9.,]))[+-]?[0-9][0-9.,]*|[二三四五六七八九十]+|[数何](?=[つ個件回度人])|\{\{[^{}]*\}\})\s*[^\s0-9をにへでがは「」]{0,3}$/;
const ONLY = '(?:だけ|ずつ|分)?';
const PRESSED = '(?:ダブル|右)?\\s*(?:クリック|タップ|押|選択|選ぶ|入力)';
const IN_A_ROW = '(?:ほど|くらい|ぐらい|程度|以上|も|連続(?:で|して)?|続けて|だけ|ずつ|[、,]|\\s)*';
/** 増減の幅や、押す回数を書いた所（1つ目の組が、数）。SEVERAL に当たる数なら、1回の操作ではできない */
export const AMOUNTS = [
  `${quoted}\\s*${COUNTER}?\\s*${ONLY}\\s*(?:${STEP_BY}|${ADD})$`,
  `(${NUMBER}\\s*[^\\s0-9をにへでがは「」]{0,3}?)\\s*${ONLY}\\s*${STEP_BY}$`,
  `(${NUMBER}\\s*${GOODS})\\s*${ONLY}\\s*${ADD}$`,
  // 「「りんご」を2点カートに追加」「2点をカートに入れる」。「3件目に追加」「第3回に追加」「3人グループに追加」は、追加する先の名前
  `(?<!第|[0-9.,])(${NUMBER}\\s*${GOODS})${IN_NAME}\\s*${ONLY}(?:\\s*を)?\\s*[、,]?\\s*[^を0-9]{1,16}[にへ]\\s*(?:${ADD}|入れ(?:る|ます))$`,
  // 「カートにりんごを2個入れる」「「削除」を2つ押す」
  `[をに]\\s*(${NUMBER}\\s*${GOODS})\\s*${ONLY}\\s*(?:入れ(?:る|ます)|押(?:す|します)|(?:クリック|タップ)(?:する|します)?)$`,
  `(?:を|${QUOTE})\\s*[×xX✕✖*]\\s*(${NUMBER})$`,
  `(${NUMBER}\\s*倍)\\s*に\\s*${STEP_BY}$`,
  `を\\s*${quoted}\\s*[回度]${IN_A_ROW}${PRESSED}`,
  // 「3回「+」をクリック」「「+」をクリック（3回）」。「2回目の」「3回払い」「第3回」は、名前の中の数
  `(?<!第|もう\\s*|[0-9.,])(${NUMBER}\\s*[回度])(?:分)?${IN_A_ROW}(?:${PRESSED}|(?:${QUOTE}|繰り返|\\)|$)(?<=${PRESSED}.*)|${QUOTE}(?=.*${PRESSED}))`,
].map((re) => new RegExp(re));
/** 押す回数を「」で囲んだもの（「「+」を「3回」クリック」）。「回」まで書いてあるときだけ */
export const QUOTED_TIMES = new RegExp(`を\\s*${quoted}\\s*${IN_A_ROW}${PRESSED}`);
/** 回数を数で書かずに、何度も・残らず、と書いた文（「連打する」「「削除」をすべて押す」「すべての「削除」をクリック」） */
export const REPEATED = new RegExp(`連打(?:する|します)?$|(?:連続(?:で|して)?|繰り返し(?:て)?|くり返し(?:て)?)\\s*${PRESSED}|${QUOTE}\\s*(?:の?\\s*(?:ボタン|リンク|項目))?\\s*(?:を|も)\\s*(?:すべて|全て|全部|それぞれ|1つずつ|順に)\\s*${PRESSED}|^(?:すべて|全て|全部|各|それぞれ)の?\\s*${QUOTE}.*${PRESSED}`);
export const TIMES_EN = /^(?:(?:double|right)[\s-]*)?(?:click|press|tap)\b.*\b(?:twice|thrice|(?:[2-9]|\d{2,}|two|three|four|five|six|seven|eight|nine|ten|several|many|\{\{[^{}]*\}\})\s+times)\b/i;
/** できない操作。文の終わりにあるか、続けて押す・クリックする文だけを見る（名前の一部にある語には当てない） */
export const UNSUPPORTED = new RegExp('(?:長押し|スワイプ|フリック|ピンチ(?:イン|アウト)?|スクロール)\\s*(?:を)?\\s*(?:する)?$|キーを\\s*押し(?:ながら|たまま)'
  // ブラウザやウィンドウの操作（画面の中の要素ではない）
  + '|^(?!.*(?:ボタン|リンク|アイコン|メニュー)\\s*を\\s*(?:クリック|タップ|押)|ブラウザを\\s*(?:更新|再読み込み|リロード|戻)|.*' + QUOTE + '\\s*に\\s*' + CHANGE + '$)(?:ブラウザ|ウィンドウ|ウインドウ)(?:の\\s*(?:タブ|ウィンドウ|ウインドウ|サイズ|幅|大きさ))?\\s*を|(?:スクリーンショット|スクショ|画面キャプチャ)を?\\s*(?:撮る|とる|取る|撮影(?:する)?|保存(?:する)?)$');
/** キーで何かをする文（「Enterキーで送信する」「Escキーでダイアログを閉じる」）。そのまま読むと、キーを押さずに、文中の語に近い要素を押す */
export const BY_KEY = /(?:((?:Enter|Return|エンター|リターン|Escape|Esc|エスケープ)\s*(?:キー)?|(?:[A-Za-z0-9+＋]+|タブ|スペース|矢印|デリート)\s*キー)|キーボード|ショートカット)\s*(?:で|を使って|により)\s*\S/i;
/** 操作を頼む文の終わりではないもの（「ログインした」「ログインしたい」「押されたはず」）。頼まれていないのに押さない */
export const NOT_ASKED = /(?<!な)(?<=[ぁ-ん一-龠])[ただ]$|(?<=[ぁ-ん一-龠])たい$|(?:はず|べき|かも(?:しれない)?|だろう|でしょう|らしい|みたい|ほしい)(?:である)?$|[せらかさたまわ]ず(?:に)?$/;
