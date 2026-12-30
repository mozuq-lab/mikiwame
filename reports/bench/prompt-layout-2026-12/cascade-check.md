# 公開の練習用サイトでの計測

- 計測の日時: 2026-12-19T13:51:24.186Z（コード da930f4）
- 計測ID: 付けない（本番と同じ問い合わせ。Ollama に残った計算が使い回されるので、時間は見ない。答えの確率も、使い回され方でわずかに変わり、流すたびに境目の問題が数問入れ替わる）
- strands-decider>d3:4b／embeddinggemma／候補12／いまの形: 入力の上限 4096、載っていたモデル 始め embeddinggemma:latest、d3:4b、strands-decider:latest／終わり d3:4b、strands-decider:latest、embeddinggemma:latest
- strands-decider>d3:4b／embeddinggemma／候補12／画面の一覧: 入力の上限 4096、載っていたモデル 始め d3:4b、strands-decider:latest、embeddinggemma:latest／終わり d3:4b、strands-decider:latest、embeddinggemma:latest
- strands-decider>d3:4b／embeddinggemma／候補12／絞った一覧: 入力の上限 4096、載っていたモデル 始め d3:4b、strands-decider:latest、embeddinggemma:latest／終わり d3:4b、strands-decider:latest、embeddinggemma:latest
- jev-e2e のもの以外に載っていたモデル: なし

## 要素選択（記録した画面 61 画面・604 問、確率 0.5 未満は「止める」）

| 設定 | 対象 | 問題数 | 正解 | 採用して正解 | 誤って採用 | 止めた | 差0.7未満 | まとめる前の差0.7未満 | 2段目に回した | 絞り込みで落ちた | エラー | 入力トークン平均 | いまの形に切り替え |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| strands-decider>d3:4b／embeddinggemma／候補12／いまの形 | デモ | 158 | 157（99.4%） | 156 | 0 | 2 | 8（5.1%） | 8（5.1%） | 50（31.6%） | 0 | 0 | 651 | 0 |
| strands-decider>d3:4b／embeddinggemma／候補12／いまの形 | 公開・日本語 | 74 | 74（100.0%） | 74 | 0 | 0 | 3（4.1%） | 3（4.1%） | 24（32.4%） | 0 | 0 | 580 | 0 |
| strands-decider>d3:4b／embeddinggemma／候補12／いまの形 | 公開・英語 | 372 | 360（96.8%） | 359 | 7 | 6 | 18（4.8%） | 20（5.4%） | 124（33.3%） | 5 | 0 | 556 | 0 |
| strands-decider>d3:4b／embeddinggemma／候補12／いまの形 | 全体 | 604 | 591（97.8%） | 589 | 7 | 8 | 29（4.8%） | 31（5.1%） | 198（32.8%） | 5 | 0 | 584 | 0 |
| strands-decider>d3:4b／embeddinggemma／候補12／画面の一覧 | デモ | 158 | 156（98.7%） | 156 | 2 | 0 | 2（1.3%） | 3（1.9%） | 25（15.8%） | 0 | 0 | 1200 | 12 |
| strands-decider>d3:4b／embeddinggemma／候補12／画面の一覧 | 公開・日本語 | 74 | 74（100.0%） | 74 | 0 | 0 | 0（0.0%） | 0（0.0%） | 14（18.9%） | 0 | 0 | 764 | 0 |
| strands-decider>d3:4b／embeddinggemma／候補12／画面の一覧 | 公開・英語 | 372 | 361（97.0%） | 361 | 8 | 3 | 17（4.6%） | 19（5.1%） | 96（25.8%） | 5 | 0 | 876 | 134 |
| strands-decider>d3:4b／embeddinggemma／候補12／画面の一覧 | 全体 | 604 | 591（97.8%） | 591 | 10 | 3 | 19（3.1%） | 22（3.6%） | 135（22.4%） | 5 | 0 | 947 | 146 |
| strands-decider>d3:4b／embeddinggemma／候補12／絞った一覧 | デモ | 158 | 155（98.1%） | 155 | 1 | 2 | 3（1.9%） | 4（2.5%） | 26（16.5%） | 0 | 0 | 761 | 0 |
| strands-decider>d3:4b／embeddinggemma／候補12／絞った一覧 | 公開・日本語 | 74 | 74（100.0%） | 74 | 0 | 0 | 0（0.0%） | 0（0.0%） | 14（18.9%） | 0 | 0 | 659 | 0 |
| strands-decider>d3:4b／embeddinggemma／候補12／絞った一覧 | 公開・英語 | 372 | 359（96.5%） | 358 | 7 | 7 | 12（3.2%） | 13（3.5%） | 60（16.1%） | 5 | 0 | 633 | 0 |
| strands-decider>d3:4b／embeddinggemma／候補12／絞った一覧 | 全体 | 604 | 588（97.4%） | 587 | 8 | 9 | 15（2.5%） | 17（2.8%） | 100（16.6%） | 5 | 0 | 669 | 0 |

### サイト別の正解率（a: 画面の表記どおり / b: 言い換え）

| 設定 | hotel a | hotel b | toolshop a | toolshop b | orangehrm a | orangehrm b | sauce a | sauce b | autoex a | autoex b | demoqa a | demoqa b | demo a | demo b |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| strands-decider>d3:4b／embeddinggemma／候補12／いまの形 | 100.0% | 100.0% | 100.0% | 98.1% | 97.8% | 87.0% | 100.0% | 100.0% | 100.0% | 91.9% | 100.0% | 96.3% | 100.0% | 98.7% |
| strands-decider>d3:4b／embeddinggemma／候補12／画面の一覧 | 100.0% | 100.0% | 100.0% | 98.1% | 97.8% | 87.0% | 100.0% | 100.0% | 100.0% | 91.9% | 100.0% | 100.0% | 100.0% | 97.5% |
| strands-decider>d3:4b／embeddinggemma／候補12／絞った一覧 | 100.0% | 100.0% | 100.0% | 96.2% | 97.8% | 87.0% | 100.0% | 100.0% | 100.0% | 91.9% | 100.0% | 96.3% | 100.0% | 96.2% |

strands-decider>d3:4b／embeddinggemma／候補12／いまの形: 2段目に回した率 32.8%
strands-decider>d3:4b／embeddinggemma／候補12／画面の一覧: 2段目に回した率 22.4%
strands-decider>d3:4b／embeddinggemma／候補12／絞った一覧: 2段目に回した率 16.6%
