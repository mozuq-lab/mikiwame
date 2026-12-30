# 公開の練習用サイトでの計測

- 計測の日時: 2026-12-25T13:23:14.688Z（コード c0158e4+変更あり）
- 計測ID: 付けない（本番と同じ問い合わせ。Ollama に残った計算が使い回されるので、時間は見ない。答えの確率も、使い回され方でわずかに変わり、流すたびに境目の問題が数問入れ替わる）
- strands-decider>d3:4b／embeddinggemma／候補12: 入力の上限 4096、載っていたモデル 始め strands-decider:latest、d3:4b、embeddinggemma:latest／終わり d3:4b、embeddinggemma:latest、strands-decider:latest
- mikiwame のもの以外に載っていたモデル: なし

## 要素選択（記録した画面 12 画面・170 問、確率 0.5 未満は「止める」）

| 設定 | 対象 | 問題数 | 正解 | 採用して正解 | 誤って採用 | 止めた | 差0.7未満 | まとめる前の差0.7未満 | 2段目に回した | 絞り込みで落ちた | エラー | 入力トークン平均 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| strands-decider>d3:4b／embeddinggemma／候補12 | 公開・英語 | 170 | 167（98.2%） | 166 | 2 | 2 | 14（8.2%） | 14（8.2%） | 64（37.6%） | 1 | 0 | 609 |
| strands-decider>d3:4b／embeddinggemma／候補12 | 全体 | 170 | 167（98.2%） | 166 | 2 | 2 | 14（8.2%） | 14（8.2%） | 64（37.6%） | 1 | 0 | 609 |

### サイト別の正解率（a: 画面の表記どおり / b: 言い換え）

| 設定 | bstack a | bstack b | xyzbank a | xyzbank b | parabank a | parabank b |
|---|---|---|---|---|---|---|
| strands-decider>d3:4b／embeddinggemma／候補12 | 96.6% | 96.6% | 100.0% | 95.2% | 100.0% | 100.0% |

strands-decider>d3:4b／embeddinggemma／候補12: 2段目に回した率 37.6%
