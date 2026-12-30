# 計測

結果は [docs/results.md](../docs/results.md)、計測の出力は [reports/bench/](../reports/bench/) にあります。

`bench/e2e.ts` と `bench/public/live.ts` は、省くと `reports/` に同梱している記録を書き換えます。試すだけなら、`--out` で別のフォルダを指定してください。

Ollama に問い合わせる計測は、1度に1つだけ流せます。始めるときに `~/.mikiwame/measure.lock` を取り、ほかの計測が動いていれば、始めずに終わります。

## デモサイトでの計測

```sh
node bench/run.ts --models strands-decider,d3:4b    # モデル比較
node bench/e2e.ts --model "strands-decider>d3:4b"   # シナリオ全体の計測
node bench/e2e.ts --fresh                           # 変更の前後を比べるとき（Ollama に残った答えを使わない）
node bench/session.ts                               # MCP サーバーの形と1操作ずつの形を、会員登録で比べる
```

## 公開サイトでの計測（`bench/public/`）

相手に負荷をかけないよう、どれも1画面ずつ順番に開きます。

記録した画面には、相手のサイトの文章や、ほかの利用者が入れた文字が入ります。公開しないでください（`.gitignore` に入れてあります）。同梱しているのは、デモサイトの記録（`demo-fixtures.json`）だけです。

```sh
# 画面を記録する
node bench/public/capture.ts                        # bench/public/fixtures.json に保存
node bench/public/capture.ts --unseen               # 調整に使っていない3サイトを、bench/public/unseen-fixtures.json に保存
node bench/public/capture.ts --business             # 業務ソフトの公開デモを、bench/public/business-fixtures.json に保存

# 上で記録した画面とデモサイトで測る（記録がなければ、--fixtures bench/public/demo-fixtures.json でデモサイトだけを測る。
# --unseen・--business で記録したものは、そのファイルを --fixtures に渡す）
node bench/public/prune-eval.ts --embed embeddinggemma   # 絞り込みで正解が残る率
node bench/public/run.ts --embed none,embeddinggemma     # 要素選択と画面判定
node bench/public/run.ts --embed embeddinggemma --only ground --top-k 18   # 候補の数を変えて比べる

# examples/public/ のシナリオを、実際のサイトで流す
node bench/public/live.ts
```

## Claude が不具合を見つけられるかの計測（`bench/detect/`）

Claude Code を起動するので、費用がかかります。`run.ts` は、省くと mikiwame と Playwright MCP の両方で流します（片方だけなら `--condition mikiwame`）。先に `--probe` を付けて流すと、費用をかけずに、つながる道具を確かめられます。

```sh
node bench/detect/run.ts --dry-run    # 流す課題と依頼の文を出すだけ
node bench/detect/run.ts              # デモサイトに不具合を仕込んで流す
node bench/detect/business.ts         # 業務ソフトの公開デモで、誤って不具合と報告しないかを見る
node bench/detect/gestures.ts         # ダブルクリックや右クリックに、頼まれなくても気づくかを見る
```

公開デモは、ほかの人も使っています。Claude に操作させるときは `bench/detect/read-only.ts` を付けて、読むだけの通信のほかを止めます（`business.ts` は、自分で付けます）。
