# 公開の練習用サイトでの計測


## 要素選択（記録した画面 61 画面・604 問、確率 0.5 未満は「止める」）

| 設定 | 対象 | 問題数 | 正解 | 絞り込みで落ちた | 誤って採用 | 止めた | 中央値 | p95 | 埋め込み中央値 |
|---|---|---|---|---|---|---|---|---|---|
| strands-decider>d3:4b（差0.85未満で2段目）／embeddinggemma | デモ | 158 | 98.7% | 0 | 1 | 1 | 696ms | 1029ms | 7ms |
| strands-decider>d3:4b（差0.85未満で2段目）／embeddinggemma | 公開・日本語 | 74 | 100.0% | 0 | 0 | 0 | 421ms | 932ms | - |
| strands-decider>d3:4b（差0.85未満で2段目）／embeddinggemma | 公開・英語 | 372 | 97.8% | 4 | 5 | 5 | 390ms | 961ms | 9ms |
| strands-decider>d3:4b（差0.85未満で2段目）／embeddinggemma | 全体 | 604 | 98.3% | 4 | 6 | 6 | 431ms | 967ms | 8ms |

### サイト別の正解率（a: 画面の表記どおり / b: 言い換え）

| 設定 | hotel a | hotel b | toolshop a | toolshop b | orangehrm a | orangehrm b | sauce a | sauce b | autoex a | autoex b | demoqa a | demoqa b | demo a | demo b |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| strands-decider>d3:4b（差0.85未満で2段目）／embeddinggemma | 100.0% | 100.0% | 100.0% | 100.0% | 97.8% | 91.3% | 100.0% | 100.0% | 100.0% | 94.6% | 100.0% | 96.3% | 100.0% | 97.5% |

strands-decider>d3:4b（差0.85未満で2段目）／embeddinggemma: 2段目に回した率 57.3%
