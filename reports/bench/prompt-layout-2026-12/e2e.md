# シナリオ全体の計測（並べ方ごとの初回）

- 計測の日時: 2026-12-19T15:20:03.171Z（コード b017bc4）
- 条件: デモのシナリオ 11 本、モデル strands-decider>d3:4b、埋め込み embeddinggemma、並列 4、ロケータのキャッシュなしの初回。並べ方を回しながら 3 回ずつ
- 計測ID: run（none: 付けない／each: 問い合わせごと／run: 1回流すごとに1つ）
- 始めに載っていたモデル: embeddinggemma:latest、strands-decider:latest、d3:4b。jev-e2e のもの以外に載っていたモデル: なし

| 並べ方 | 回 | 成功 | モデルの時間の合計 | 全体の時間 | モデル呼び出し | 2段目に回した | 終わったとき載っていたモデル |
|---|---|---|---|---|---|---|---|
| いまの形 | 1 | 11/11 | 223.4秒 | 74.9秒 | 92 | 27 | strands-decider:latest、embeddinggemma:latest、d3:4b |
| 画面の一覧 | 1 | 11/11 | 281.8秒 | 95.1秒 | 91 | 13 | strands-decider:latest、embeddinggemma:latest、d3:4b |
| 絞った一覧 | 1 | 11/11 | 170.8秒 | 65.1秒 | 91 | 9 | strands-decider:latest、d3:4b、embeddinggemma:latest |
| いまの形 | 2 | 11/11 | 208.0秒 | 71.4秒 | 92 | 25 | strands-decider:latest、embeddinggemma:latest、d3:4b |
| 画面の一覧 | 2 | 11/11 | 289.8秒 | 97.8秒 | 92 | 12 | strands-decider:latest、embeddinggemma:latest、d3:4b |
| 絞った一覧 | 2 | 11/11 | 177.8秒 | 66.9秒 | 92 | 10 | strands-decider:latest、d3:4b、embeddinggemma:latest |
| いまの形 | 3 | 11/11 | 213.4秒 | 76.0秒 | 92 | 26 | strands-decider:latest、embeddinggemma:latest、d3:4b |
| 画面の一覧 | 3 | 11/11 | 300.8秒 | 100.1秒 | 93 | 14 | strands-decider:latest、d3:4b、embeddinggemma:latest |
| 絞った一覧 | 3 | 11/11 | 186.8秒 | 69.4秒 | 90 | 10 | strands-decider:latest、embeddinggemma:latest、d3:4b |

| 並べ方 | 成功（各回） | モデルの時間の合計（中央値） | いまの形との比 | 最小〜最大 | ばらつき |
|---|---|---|---|---|---|
| いまの形 | 11/11・11/11・11/11 | 213.4秒 | - | 208.0〜223.4秒 | 7.2% |
| 画面の一覧 | 11/11・11/11・11/11 | 289.8秒 | 135.8% | 281.8〜300.8秒 | 6.6% |
| 絞った一覧 | 11/11・11/11・11/11 | 177.8秒 | 83.3% | 170.8〜186.8秒 | 9.0% |

この機械の時間を判定に使えるか（3つとも「はい」なら使える）:
- 計測に使うモデル（strands-decider、d3:4b、embeddinggemma）が、毎回の終わりに同時に載っていた: はい
- 「いまの形」が、毎回全部のシナリオを通った: はい
- 「いまの形」のモデルの時間の合計のばらつき（最大と最小の差÷中央値）が10%以下: はい（7.2%）
→ 使える
