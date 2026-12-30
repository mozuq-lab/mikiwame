# 公開の練習用サイトでの計測

- 計測の日時: 2026-12-25T13:06:41.965Z（コード fbc7c47+変更あり）
- 計測ID: 付けない（本番と同じ問い合わせ。Ollama に残った計算が使い回されるので、時間は見ない。答えの確率も、使い回され方でわずかに変わり、流すたびに境目の問題が数問入れ替わる）
- strands-decider>d3:4b／embeddinggemma／候補12: 入力の上限 4096、載っていたモデル 始め d3:4b、strands-decider:latest、embeddinggemma:latest／終わり strands-decider:latest、d3:4b、embeddinggemma:latest
- mikiwame のもの以外に載っていたモデル: なし

## 要素選択（記録した画面 12 画面・170 問、確率 0.5 未満は「止める」）

| 設定 | 対象 | 問題数 | 正解 | 採用して正解 | 誤って採用 | 止めた | 差0.7未満 | まとめる前の差0.7未満 | 2段目に回した | 絞り込みで落ちた | エラー | 入力トークン平均 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| strands-decider>d3:4b／embeddinggemma／候補12 | 公開・英語 | 170 | 164（96.5%） | 163 | 5 | 2 | 18（10.6%） | 18（10.6%） | 66（38.8%） | 1 | 0 | 611 |
| strands-decider>d3:4b／embeddinggemma／候補12 | 全体 | 170 | 164（96.5%） | 163 | 5 | 2 | 18（10.6%） | 18（10.6%） | 66（38.8%） | 1 | 0 | 611 |

### サイト別の正解率（a: 画面の表記どおり / b: 言い換え）

| 設定 | bstack a | bstack b | xyzbank a | xyzbank b | parabank a | parabank b |
|---|---|---|---|---|---|---|
| strands-decider>d3:4b／embeddinggemma／候補12 | 96.6% | 93.1% | 100.0% | 90.5% | 100.0% | 97.1% |

strands-decider>d3:4b／embeddinggemma／候補12: 2段目に回した率 38.8%
