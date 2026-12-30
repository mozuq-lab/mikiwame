# コマンドとオプション

`npm link` すると、`node src/cli.ts` の代わりに `mikiwame` と書けます。

## 使い方の例

```sh
# 使いはじめるファイル（設定・.gitignore・Claude Code の .mcp.json とスキル）を、自分のアプリのフォルダに作る
cd ~/dev/my-app && node /path/to/mikiwame/src/cli.ts init --base-url http://localhost:5173 --server "npm run dev"

# この機械で動くかを確かめる（動かないときは、変える設定が出る）
node src/cli.ts doctor

# デモサイト（こもれび雑貨店）を立ち上げて、scenarios/ を全部流す
node src/cli.ts run --demo

# 自分のサイトに対して
node src/cli.ts run scenarios/ --base-url http://localhost:3000
# 開発サーバーを起動してから流し、終わったら止める（もう応答していれば、起動せずに使う）
node src/cli.ts run scenarios/ --base-url http://localhost:5173 --server "npm run dev"
# ログインした状態を保存して、ほかのシナリオはそこから始める
node src/cli.ts run scenarios/setup/login.yaml --save-storage-state auth.state.json
node src/cli.ts run scenarios/ --storage-state auth.state.json
# スマホの幅で流す（横へのはみ出しと、表示されない画像は、どの幅でも手順の注意として出る）
node src/cli.ts run scenarios/ --viewport 390x844

# 画面を巡回して、異常のありそうな画面を仕分ける
node src/cli.ts triage http://localhost:3000
# ログインしてから巡回する（リンクのない管理画面は --seed で起点に加える）
node src/cli.ts triage http://localhost:3000 --setup scenarios/setup/login-and-cart.yaml --seed /admin/products
# 最初に出る Cookie の確認などは、済ませた印の Cookie を付けて出さないようにする（--demo のときは自動で付く）
node src/cli.ts triage http://localhost:3000 --cookie consent=all

# 見せるモード：ブラウザを表示し、操作する要素を枠で囲んで、手順と選び方を画面に出しながら流す
node src/cli.ts run --demo --show --grep 購入する --cache-file .mikiwame-cache/show.json --clear-cache   # モデルで選ぶ
node src/cli.ts run --demo --show --grep 購入する --cache-file .mikiwame-cache/show.json                 # 保存したロケータで動く
node src/cli.ts run --demo --show --grep 購入する --cache-file .mikiwame-cache/show.json --cookie demo_variant=b   # 改修後の画面で自己修復

# 画面の要素の一覧と、シナリオに書くときの例を出す（シナリオを書くとき用）
node src/cli.ts outline http://localhost:3000/login
# ログインした後の画面など、URLを開くだけでは見られない画面は、シナリオを途中まで進めてから出す
node src/cli.ts outline --base-url http://localhost:3000 --after scenarios/03-cart.yaml:3

# 手順をどう解釈するかと、誤りやすい書き方を、実行する前に確かめる
node src/cli.ts lint scenarios/

# 手順1つについて、モデルに見せる候補とモデルの選択を確認する
node src/cli.ts inspect http://localhost:3000/login "ログインボタンを押す"

# 実行結果を Playwright Test のコードに書き出す（通ったシナリオだけが動く。失敗したものは test.fixme になる）
node src/cli.ts export reports/latest/results.json --out exported
npx playwright test   # 要る準備は、下の「Playwright Test への書き出し」

# run と mcp で使った量（手順・モデル呼び出し・Claude に返した文字数）を集計する
node src/cli.ts usage --days 30
```

## 書き換えの案

`run` の結果の終わりには、モデルで要素を決めた手順に「書き換えの案」が出ます（`ログインボタンを押す → 「ログイン」をクリック` など）。案のとおりに書くと、次からはモデルを呼ばずに同じ要素に決まります。書き換えても同じ要素に決まり、操作の種類が変わらないことを確かめた案だけを出します。記録した画面の604問では、モデルが要った424問のうち327問に案が出て、案の手順はどれもモデルを呼ばずに正解の要素に決まりました。

## 使った量の記録

`run` と `mcp` は、終わるたびに数（手順・モデル呼び出し・キャッシュと表記一致で決まった数・道具の呼び出しの回数・Claude に返した文字数）だけを `~/.mikiwame/usage.jsonl` に1行残します。URL・シナリオの名前・手順の文・画面の文字は残さず、どこにも送りません。残さないなら環境変数 `MIKIWAME_USAGE=off` にします。

## 見せるモード

見せるモードでは、操作の前に、要素を囲む枠と画面下の説明を1.5秒ずつ出します（`--show-ms` で変えられます）。説明には、手順の文、要素をどう特定したか（モデルか、保存済みのロケータか、モデルが迷って2段目に聞き直したか）、候補を何個に絞ったか、確率が出ます。手順にないポップアップを閉じたとき、規則やモデルで確認したときも表示します。説明は操作の前に消すので、要素の抜き出しや画面の判定には混ざりません。`--video` を付けると、シナリオごとの録画がレポートの出力先の `videos/` に残ります。

## 画面の巡回（triage）

同じサイトの中のリンクをたどって画面を開き、画面ごとに次のことを見て、当てはまる画面を挙げます。1つでもあれば、終了コードは1です。

- エラー画面か、システムのエラーの文が出ている（モデルが判定）
- ページが見つからない画面である（モデルが判定）
- `undefined`・`NaN`・`{{ }}` のような、プログラムの値がそのまま出ている（モデルと規則）
- あるはずの内容がなく、画面がほとんど空である（モデルが判定）
- 400番以上の応答と、JavaScript のエラー（規則）

ログアウト・削除・取り消し・配信停止・無効化のように、開くだけで何かが変わりそうなリンクは、開かずに一覧で知らせます（URL の語と、リンクの文字・題・絵の説明で見分けます。「退会について」のような案内のページは開きます）。ほかのサイトへ転送された画面は、判定せずに、転送された先と一緒に知らせます。`--setup` のシナリオで使った `{{env.NAME}}` の値は、結果に出しません。

表示されない画像と横へのはみ出しは、巡回では見ません。`run` の手順の注意として出ます。

## Playwright Test への書き出し

書き出したテストを自分のアプリのフォルダで動かすには、Playwright Test と、次の設定が要ります。

```sh
npm install -D @playwright/test
npx playwright install chromium
```

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'exported',
  use: {
    baseURL: 'http://localhost:3000',
    locale: 'ja-JP',
    viewport: { width: 1280, height: 900 },   // run で --viewport を変えたなら、同じ大きさにする
  },
});
```

アプリを起動してから、`npx playwright test` で流します。書き出したテストは、次のように動きます。

- 書き出すのは手順の文ではなく、流したときに実際にした操作です。作り込んだ選択欄は開いて選択肢を押し、切り替えは状態を見てから押し、開いたタブが自分で閉じたら元のタブに戻ります。
- 書き出したテストは、記録したロケータで要素を指すのでモデルなしで動きます（`一番上の「承認」をクリック` も、記録したときに押した行を指します）。
- 操作のあとは、mikiwame と同じく、通信と画面の変化が落ち着くのを待ってから、次の手順に進みます（まだ変わっていない画面で確かめが通ったり、同じ名前のボタンを2回押したりしないように。クリックしても何も変わらなければ、1.5秒まで待ちます。時計のように動き続ける画面では2.5秒で、返事の来ない通信のある画面では5秒ほどで、待つのをやめます）。
- そのぶん、操作1つにつき0.3秒ほど長くかかります。
- 待った時間は、テストの時間の上限（既定30秒）に数えません。
- testid や id で要素を指す手順は、押す前に、要素の名前が記録したときと同じかも確かめます（同じ印のまま「保存」が「すべて削除」に変わっていたら、押さずに失敗します。件数・時刻・曜日・「NEW」の印だけの違いは見ませんが、「発送準備中」が「発送済み」に変わるなど、名前の言葉が変わったときも失敗します）。
- チェックボックスと切り替えは、押したあと画面が落ち着いてから、その状態のままかを見ます（通信が失敗して元に戻る画面で、通ってしまわないように）。
- 途中で出たダイアログは、同じ題のものが出たら、記録したときに押したボタンで閉じます（「未読が12件あります」のように、題が毎回変わるものは閉じられません）。
- 題が同じでも中の文が違うもの（「確認: 注文を確定しますか？」など）には、「閉じる」「キャンセル」のような閉じるだけのボタンのほかは押しません。
- 同じ回に流したほかのシナリオで閉じたものも、題と中の文が同じなら、出たら閉じます。
- ブラウザのダイアログ（confirm など）には、手順で決めた答えか、OK を返します（答えを決めた操作のあとは、確認が遅れて出るのを、その操作で始まった通信が終わってから2秒まで待ちます）。
- 消す操作の確かめ（「3件を削除しますか？」）は、手順が消すことを頼んでいなければ、キャンセルします。
- 文字と URL の確かめは、mikiwame と同じ読み方の関数（`seeText`・`noText` など）をファイルの頭に添えて行います。
- `{{env.NAME}}` の環境変数がなければ、名前を挙げて失敗します。
- 失敗したシナリオは、残りの手順が抜けていて、動かすと通ってしまうので、`test.fixme` にして動かないようにします。
- 要素を1つに決めるロケータを作れなかった手順があるシナリオも同じで、どの手順かを `export` が知らせます。
- 書き出し先に、mikiwame が書き出したものでないファイルや、別のシナリオから書き出した同じ名前のファイルがあれば、上書きせずに止まります。
- 言語と画面の大きさは、`playwright.config.ts` で記録したときに合わせてください（ファイルの頭に書いてあります）。
- 自然文の検証（`確認: …`）だけは、書き出したコードからも Ollama に問い合わせます（環境変数 `MIKIWAME_MODEL` で、`a>b` の二段構えや、3段以上も指定できます。生成型のモデル（`gen:`）と `lexical` は使えないので、記録したときのモデルにあれば、抜いて聞きます）。
- シナリオの `cookies` は同じものを付けます。
- `--cookie` と設定ファイルの `cookies`・`storageState` は、秘密のことがあるので書き出しません（要るなら `playwright.config.ts` で付けます）。

## 実行中に起きた異常

手順は通ったのに、裏でサーバーがエラーを返していた、画面のスクリプトが落ちていた、ということがあります。mikiwame は、手順の実行中にページで起きた次の2つを拾い、起きた手順に付けて知らせます。

- 捕まえられなかった JavaScript のエラー
- 500番台の応答（画面そのもの、XHR、fetch）

console.error、400番台の応答、通信の失敗（`--block` で止めた通信を含む）は拾いません。正常な画面でも普通に起きるからです。通信の失敗をそのまま投げた JavaScript のエラー（止めた広告の部品を `import()` で読もうとした、など）も拾いません。応答が返ったうえでのエラー（404 で部品が読めない、など）は、アプリの不具合なので拾います。聞くのは、操作中のタブと、手順で開いた新しいタブです。

| 出る場所 | 出方 |
|---|---|
| 端末 | 手順の下に `⚠ HTTP 500: POST /api/reports`。集計に「ページの異常 N 件」の1行 |
| HTML レポート | 手順のセルに同じ行 |
| 要約（`summary.json`、`run --json`） | 通った手順は弱い合格の `why`、失敗した手順は `step.incidents`、失敗の手前の手順は `suspects`。件数は `stats.incidents` |
| MCP サーバー | 手順の結果の `注意:` の行 |

同じ文は「（N回）」にまとめ、1つの手順に出すのは3行・各200字までです（超えた分は件数だけ）。手順と手順のあいだに起きたものは、次の手順に付きます。最初に画面を開く間に起きたものは、最初の手順とは分けて「画面を開く間」として出します。何も起きなければ、出力は変わりません。

既定では知らせるだけで、合否は変えません。`run --strict`（設定ファイルでは `strict: true`）を付けると、異常の付いた手順を失敗にします（失敗の種類は `page-error`）。画面を開く間に起きていたら、手順を実行せずに止めます。


## 主なオプション

全部の一覧は `mikiwame --help` で見られます。

| オプション | 意味 | 既定 |
|---|---|---|
| `--base-url <URL>` | テスト対象の URL（環境変数 `MIKIWAME_BASE_URL` でも指定可）。Basic 認証のあるサイトは `http://ユーザー名:パスワード@ホスト` と書く（認証に使い、結果やレポートには出さない） | |
| `--model <指定>` | 意思決定モデル。`a>b` で二段構え、`gen:モデル` で生成LLM、`lexical` でモデルなし（要素は文字の重なりで選ぶ。`確認: …` のようにモデルが判定する確かめは、合格にせず失敗にする） | Apple Silicon では `strands-decider>d3:4b`、それ以外は `d3:2b>d3:4b`（環境変数 `MIKIWAME_MODEL` でも指定可） |
| `--workers <数>` | 並列に動かすシナリオ数 | 4 |
| `--grep <文字>` | 名前・タグ・ファイル名で絞る | |
| `--cookie 名前=値` | 全シナリオに設定するCookie | |
| `--block <正規表現>` | URLが一致する通信を止める（広告や解析タグなど。複数可） | |
| `--no-cache` / `--clear-cache` | ロケータのキャッシュを使わない／消す | |
| `--report <フォルダ>` | レポートと要約の出力先 | `reports/latest` |
| `--verbose` | 端末に、通った手順のくわしい結果も出す | |
| `--max-pages <数>` | triage：巡回する画面数の上限 | 40 |
| `--top-k <数>` | モデルに見せる候補の数（最大25） | 12 |
| `--embed <モデル\|none>` | 候補が多い画面の絞り込みに使う埋め込みモデル（環境変数 `MIKIWAME_EMBED` でも指定可）。入っていなければ、始める前に止まる。使わないなら `none` | `embeddinggemma` |
| `--min-probability <値>` | 選んだ要素の確率がこれ未満なら、操作せずに失敗にする | 0.5 |
| `--min-margin <値>` | 二段構えで、1位と2位の差がこれ未満なら2段目に聞く | 0.7 |
| `--model-timeout <秒>` | モデルの答えを待つ時間。超えたら、答えなかったものとして扱う（埋め込みはこの半分） | 30 |
| `--load-timeout <秒>` | 始める前の点検で、モデルの読み込みを待つ時間（埋め込みはこの半分） | 120 |
| `--strict` | run：ページで JavaScript のエラーか500番台の応答が起きた手順を、失敗にする | 知らせるだけ |
| `--vision-judge` | 画面判定にスクリーンショットも渡す（画像対応モデルのみ） | |
| `--trace` | Playwright のトレースを保存 | |
| `--show` | 見せるモード（ブラウザを表示し、要素と選び方を画面に出してから操作する。並列は1） | |
| `--show-ms <ミリ秒>` | 見せるモードで、表示してから操作するまでの時間 | 1500 |
| `--video` | シナリオごとに画面を録画する | |
| `--headed` | ブラウザを表示する（表示だけで、速さは変えない） | |
| `--json` | run：標準出力に要約の JSON だけを出す。outline・lint：結果を JSON で出す。結果を出せずに止まったときは、どれも `{"ok": false, "error": "理由"}` を出す | |
| `--server <コマンド>` | 動作確認の前に起動するサーバー。`--base-url` が応答するまで待ち、終わったら止める。もう応答していれば起動しない。止めるときは、後始末を3秒まで待つ。コマンドの終わりに `&` を付けない（コマンドが先に終わると失敗にし、裏で動かしたサーバーも止める） | |
| `--server-timeout <秒>` | サーバーが応答するまで待つ時間 | 120 |
| `--storage-state <ファイル>` / `--save-storage-state <ファイル>` | ログインした状態（Playwright の storageState）から始める／通ったシナリオ（1つだけ）の終わりの状態を残す | |
| `--viewport <幅x高さ>` | 画面の大きさ | 1280x900 |
| `--allow-origin <URL>` | 移ってよいサイト（複数可。対象のサイトはいつも含む）。指定すると、ほかのサイトへの画面の移動（新しいタブも、サーバーの転送も）を止めて、その手順を失敗にする。画像などの読み込みは止めない | 止めない |
| `--mask <正規表現>` | mcp：Claude に返す文のうち、これに合う文字を「［伏せた値］」にする（メールアドレスなど。複数可） | |
| `--env-allow <名前>` | mcp：手順の `{{env.NAME}}` に使える環境変数（複数可）。ほかの名前を使う手順は断る。値を使えるのは、対象のサイトと `--allow-origin` のサイトの画面だけ | どれも使えない |
| `--after <YAML>[:N]` | outline：シナリオを N 番目の手順まで進めてから一覧を取る（N を省くと最後まで）。途中の手順が失敗したら、その画面の一覧を出して終了コード1 | |

意思決定モデルは、使わない間も30分は読み込んだままにします。Ollama の既定の5分だと、結果を読んで手順を直している間にモデルが外れ、読み込み直しに d3:4b で16秒かかるためです。時間は環境変数 `MIKIWAME_KEEP_ALIVE`（Ollama の `keep_alive` と同じ書き方。`10m`、`2h` など）で変えられます。

## 設定ファイル

次の内容は `mikiwame.config.yaml` にも書けます。同じものを何か所かで指定したときは、コマンドライン、環境変数、設定ファイルの順に優先します。`block`・`allowOrigins`・`mask`・`envAllow` は、設定ファイルのものとコマンドラインのものを合わせて使います。`cookies` も合わせ、同じ名前ならコマンドラインの値にします。`--trace`・`--video`・`--headed`・`--show`・`--grep`・`--no-cache` のような、その回だけの指定は書けません。書けないキー、知らないキー、型の違う値、範囲の外の数があれば、始める前に、そのキーを挙げて止まります（終了コード2）。

```yaml
baseUrl: http://localhost:3000
model: strands-decider>d3:4b
workers: 4
embed: embeddinggemma
cookies: { consent: all }   # 値に {{env.NAME}} を書ける。triage・inspect・outline に、baseUrl と違うサイトの URL を渡したときは付けない
block: [googlesyndication, doubleclick]
scenarios: [scenarios]
report: reports/latest
cacheFile: .mikiwame-cache/locators.json
topK: 12
minProbability: 0.5
minMargin: 0.7
maxPages: 40       # triage で巡回する画面数の上限
modelTimeout: 30   # 秒
loadTimeout: 120   # 秒
# visionJudge: true
# strict: true     # ページの異常が起きた手順を、失敗にする（書かなければ、知らせるだけ）
# server: npm run dev            # または { command: npm run dev, timeout: 180 }
# storageState: auth.state.json
# viewport: 390x844
# allowOrigins: [https://accounts.example.com]
# mask: ['[\w.+-]+@[\w-]+(\.[\w-]+)+']
# envAllow: [TEST_PASSWORD]                 # MCP の手順で使える環境変数
```
