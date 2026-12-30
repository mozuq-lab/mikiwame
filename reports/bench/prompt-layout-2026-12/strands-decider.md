# 公開の練習用サイトでの計測

- 計測の日時: 2026-12-19T12:23:18.953Z（コード 8df5ff2）
- 計測ID: 付けない（本番と同じ問い合わせ。Ollama に残った計算が使い回されるので、時間は見ない。答えの確率も、使い回され方でわずかに変わり、流すたびに境目の問題が数問入れ替わる）
- （上の行は、計測のあとで手で直した。流したときのスクリプトは「答えは毎回同じ」と書いていたが、そうではないと分かったため。数字には触っていない）
- strands-decider／embeddinggemma／候補12／いまの形: 入力の上限 4096、載っていたモデル 始め strands-decider:latest、embeddinggemma:latest、d3:4b／終わり strands-decider:latest、embeddinggemma:latest、d3:4b
- strands-decider／embeddinggemma／候補12／画面の一覧: 入力の上限 4096、載っていたモデル 始め strands-decider:latest、embeddinggemma:latest、d3:4b／終わり strands-decider:latest、embeddinggemma:latest、d3:4b
- strands-decider／embeddinggemma／候補12／絞った一覧: 入力の上限 4096、載っていたモデル 始め strands-decider:latest、embeddinggemma:latest、d3:4b／終わり strands-decider:latest、embeddinggemma:latest、d3:4b
- jev-e2e のもの以外に載っていたモデル: なし

## 要素選択（記録した画面 61 画面・604 問、確率 0.5 未満は「止める」）

| 設定 | 対象 | 問題数 | 正解 | 採用して正解 | 誤って採用 | 止めた | 差0.7未満 | まとめる前の差0.7未満 | 2段目に回した | 絞り込みで落ちた | エラー | 入力トークン平均 | いまの形に切り替え |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| strands-decider／embeddinggemma／候補12／いまの形 | デモ | 158 | 152（96.2%） | 143 | 3 | 12 | 50（31.6%） | 51（32.3%） | - | 0 | 0 | 486 | 0 |
| strands-decider／embeddinggemma／候補12／いまの形 | 公開・日本語 | 74 | 67（90.5%） | 64 | 4 | 6 | 24（32.4%） | 24（32.4%） | - | 0 | 0 | 423 | 0 |
| strands-decider／embeddinggemma／候補12／いまの形 | 公開・英語 | 372 | 342（91.9%） | 317 | 14 | 41 | 123（33.1%） | 125（33.6%） | - | 5 | 0 | 403 | 0 |
| strands-decider／embeddinggemma／候補12／いまの形 | 全体 | 604 | 561（92.9%） | 524 | 21 | 59 | 197（32.6%） | 200（33.1%） | - | 5 | 0 | 427 | 0 |
| strands-decider／embeddinggemma／候補12／画面の一覧 | デモ | 158 | 152（96.2%） | 149 | 3 | 6 | 23（14.6%） | 25（15.8%） | - | 0 | 0 | 1028 | 12 |
| strands-decider／embeddinggemma／候補12／画面の一覧 | 公開・日本語 | 74 | 72（97.3%） | 69 | 0 | 5 | 14（18.9%） | 14（18.9%） | - | 0 | 0 | 655 | 0 |
| strands-decider／embeddinggemma／候補12／画面の一覧 | 公開・英語 | 372 | 347（93.3%） | 329 | 12 | 31 | 94（25.3%） | 96（25.8%） | - | 5 | 0 | 694 | 134 |
| strands-decider／embeddinggemma／候補12／画面の一覧 | 全体 | 604 | 571（94.5%） | 547 | 15 | 42 | 131（21.7%） | 135（22.4%） | - | 5 | 0 | 777 | 146 |
| strands-decider／embeddinggemma／候補12／絞った一覧 | デモ | 158 | 155（98.1%） | 154 | 2 | 2 | 24（15.2%） | 26（16.5%） | - | 0 | 0 | 637 | 0 |
| strands-decider／embeddinggemma／候補12／絞った一覧 | 公開・日本語 | 74 | 72（97.3%） | 68 | 0 | 6 | 14（18.9%） | 14（18.9%） | - | 0 | 0 | 566 | 0 |
| strands-decider／embeddinggemma／候補12／絞った一覧 | 公開・英語 | 372 | 353（94.9%） | 339 | 12 | 21 | 58（15.6%） | 60（16.1%） | - | 5 | 0 | 535 | 0 |
| strands-decider／embeddinggemma／候補12／絞った一覧 | 全体 | 604 | 580（96.0%） | 561 | 14 | 29 | 96（15.9%） | 100（16.6%） | - | 5 | 0 | 565 | 0 |

### サイト別の正解率（a: 画面の表記どおり / b: 言い換え）

| 設定 | hotel a | hotel b | toolshop a | toolshop b | orangehrm a | orangehrm b | sauce a | sauce b | autoex a | autoex b | demoqa a | demoqa b | demo a | demo b |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| strands-decider／embeddinggemma／候補12／いまの形 | 91.9% | 89.2% | 96.2% | 86.5% | 97.8% | 82.6% | 95.8% | 91.7% | 94.6% | 86.5% | 96.3% | 96.3% | 97.5% | 94.9% |
| strands-decider／embeddinggemma／候補12／画面の一覧 | 100.0% | 94.6% | 96.2% | 90.4% | 95.7% | 82.6% | 100.0% | 100.0% | 94.6% | 83.8% | 100.0% | 100.0% | 98.7% | 93.7% |
| strands-decider／embeddinggemma／候補12／絞った一覧 | 100.0% | 94.6% | 100.0% | 90.4% | 97.8% | 78.3% | 100.0% | 100.0% | 97.3% | 94.6% | 100.0% | 100.0% | 100.0% | 96.2% |
