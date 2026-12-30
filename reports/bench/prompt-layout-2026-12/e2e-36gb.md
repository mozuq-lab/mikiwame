# シナリオ全体の計測（並べ方ごとの初回）

- 計測の日時: 2026-12-25T05:34:37.327Z（コード 0b86fb7）
- 条件: デモのシナリオ 11 本、モデル strands-decider>d3:4b、埋め込み embeddinggemma、並列 4、ロケータのキャッシュなしの初回。並べ方を回しながら 3 回ずつ
- 計測ID: run（none: 付けない／each: 問い合わせごと／run: 1回流すごとに1つ）
- 始めに載っていたモデル: embeddinggemma:latest、d3:4b、strands-decider:latest。mikiwame のもの以外に載っていたモデル: なし

| 並べ方 | 回 | 成功 | モデルの時間の合計 | 全体の時間 | モデル呼び出し | 2段目に回した | 終わったとき載っていたモデル |
|---|---|---|---|---|---|---|---|
| いまの形 | 1 | 11/11 | 57.7秒 | 24.3秒 | 73 | 26 | embeddinggemma:latest、strands-decider:latest、d3:4b |
| 絞った一覧 | 1 | 11/11 | 44.6秒 | 21.6秒 | 71 | 11 | d3:4b、embeddinggemma:latest、strands-decider:latest |
| いまの形 | 2 | 11/11 | 63.6秒 | 25.0秒 | 74 | 28 | strands-decider:latest、embeddinggemma:latest、d3:4b |
| 絞った一覧 | 2 | 11/11 | 44.5秒 | 21.1秒 | 72 | 10 | strands-decider:latest、embeddinggemma:latest、d3:4b |
| いまの形 | 3 | 11/11 | 57.6秒 | 23.8秒 | 73 | 27 | embeddinggemma:latest、strands-decider:latest、d3:4b |
| 絞った一覧 | 3 | 11/11 | 43.2秒 | 21.0秒 | 71 | 10 | strands-decider:latest、d3:4b、embeddinggemma:latest |

| 並べ方 | 成功（各回） | モデルの時間の合計（中央値） | いまの形との比 | 最小〜最大 | ばらつき |
|---|---|---|---|---|---|
| いまの形 | 11/11・11/11・11/11 | 57.7秒 | - | 57.6〜63.6秒 | 10.3% |
| 絞った一覧 | 11/11・11/11・11/11 | 44.5秒 | 77.2% | 43.2〜44.6秒 | 3.1% |

この機械の時間を判定に使えるか（3つとも「はい」なら使える）:
- 計測に使うモデル（strands-decider、d3:4b、embeddinggemma）が、毎回の終わりに同時に載っていた: はい
- 「いまの形」が、毎回全部のシナリオを通った: はい
- 「いまの形」のモデルの時間の合計のばらつき（最大と最小の差÷中央値）が10%以下: いいえ（10.3%）
→ 使えない（36GBの Mac で測り直す）
