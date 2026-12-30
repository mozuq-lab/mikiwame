# 公開の練習用サイトでの計測

- 計測の日時: 2026-12-19T15:32:42.506Z（コード b017bc4）
- 計測ID: 1回の計測（設定1つぶん）で1つのID（前の計測のぶんは効かず、その計測の中では、先頭が同じ問い合わせの計算を使い回せる）
- strands-decider／embeddinggemma／候補12／いまの形（1回目）: 入力の上限 4096、載っていたモデル 始め strands-decider:latest、embeddinggemma:latest、d3:4b／終わり strands-decider:latest、embeddinggemma:latest、d3:4b
- strands-decider／embeddinggemma／候補12／画面の一覧（1回目）: 入力の上限 4096、載っていたモデル 始め strands-decider:latest、embeddinggemma:latest、d3:4b／終わり strands-decider:latest、embeddinggemma:latest、d3:4b
- strands-decider／embeddinggemma／候補12／絞った一覧（1回目）: 入力の上限 4096、載っていたモデル 始め strands-decider:latest、embeddinggemma:latest、d3:4b／終わり strands-decider:latest、embeddinggemma:latest、d3:4b
- strands-decider／embeddinggemma／候補12／いまの形（2回目）: 入力の上限 4096、載っていたモデル 始め strands-decider:latest、embeddinggemma:latest、d3:4b／終わり strands-decider:latest、embeddinggemma:latest、d3:4b
- strands-decider／embeddinggemma／候補12／画面の一覧（2回目）: 入力の上限 4096、載っていたモデル 始め strands-decider:latest、embeddinggemma:latest、d3:4b／終わり strands-decider:latest、embeddinggemma:latest、d3:4b
- strands-decider／embeddinggemma／候補12／絞った一覧（2回目）: 入力の上限 4096、載っていたモデル 始め strands-decider:latest、embeddinggemma:latest、d3:4b／終わり strands-decider:latest、embeddinggemma:latest、d3:4b
- strands-decider／embeddinggemma／候補12／いまの形（3回目）: 入力の上限 4096、載っていたモデル 始め strands-decider:latest、embeddinggemma:latest、d3:4b／終わり strands-decider:latest、embeddinggemma:latest、d3:4b
- strands-decider／embeddinggemma／候補12／画面の一覧（3回目）: 入力の上限 4096、載っていたモデル 始め strands-decider:latest、embeddinggemma:latest、d3:4b／終わり strands-decider:latest、embeddinggemma:latest、d3:4b
- strands-decider／embeddinggemma／候補12／絞った一覧（3回目）: 入力の上限 4096、載っていたモデル 始め strands-decider:latest、embeddinggemma:latest、d3:4b／終わり strands-decider:latest、embeddinggemma:latest、d3:4b
- jev-e2e のもの以外に載っていたモデル: なし

## 要素選択（記録した画面 28 画面・158 問、確率 0.5 未満は「止める」）

| 設定 | 対象 | 問題数 | 正解 | 採用して正解 | 誤って採用 | 止めた | 差0.7未満 | まとめる前の差0.7未満 | 2段目に回した | 絞り込みで落ちた | エラー | 入力トークン平均 | いまの形に切り替え | 中央値 | p95 | 埋め込み中央値 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| strands-decider／embeddinggemma／候補12／いまの形（1回目） | デモ | 158 | 150（94.9%） | 142 | 4 | 12 | 47（29.7%） | 48（30.4%） | - | 0 | 0 | 496 | 0 | 458ms | 668ms | 11ms |
| strands-decider／embeddinggemma／候補12／いまの形（1回目） | 全体 | 158 | 150（94.9%） | 142 | 4 | 12 | 47（29.7%） | 48（30.4%） | - | 0 | 0 | 496 | 0 | 458ms | 668ms | 11ms |
| strands-decider／embeddinggemma／候補12／画面の一覧（1回目） | デモ | 158 | 151（95.6%） | 148 | 3 | 7 | 26（16.5%） | 28（17.7%） | - | 0 | 0 | 1036 | 12 | 321ms | 1396ms | 11ms |
| strands-decider／embeddinggemma／候補12／画面の一覧（1回目） | 全体 | 158 | 151（95.6%） | 148 | 3 | 7 | 26（16.5%） | 28（17.7%） | - | 0 | 0 | 1036 | 12 | 321ms | 1396ms | 11ms |
| strands-decider／embeddinggemma／候補12／絞った一覧（1回目） | デモ | 158 | 155（98.1%） | 153 | 2 | 3 | 22（13.9%） | 24（15.2%） | - | 0 | 0 | 646 | 0 | 605ms | 906ms | 11ms |
| strands-decider／embeddinggemma／候補12／絞った一覧（1回目） | 全体 | 158 | 155（98.1%） | 153 | 2 | 3 | 22（13.9%） | 24（15.2%） | - | 0 | 0 | 646 | 0 | 605ms | 906ms | 11ms |
| strands-decider／embeddinggemma／候補12／いまの形（2回目） | デモ | 158 | 151（95.6%） | 142 | 4 | 12 | 48（30.4%） | 49（31.0%） | - | 0 | 0 | 493 | 0 | 476ms | 697ms | 11ms |
| strands-decider／embeddinggemma／候補12／いまの形（2回目） | 全体 | 158 | 151（95.6%） | 142 | 4 | 12 | 48（30.4%） | 49（31.0%） | - | 0 | 0 | 493 | 0 | 476ms | 697ms | 11ms |
| strands-decider／embeddinggemma／候補12／画面の一覧（2回目） | デモ | 158 | 150（94.9%） | 148 | 3 | 7 | 24（15.2%） | 26（16.5%） | - | 0 | 0 | 1036 | 12 | 328ms | 1416ms | 11ms |
| strands-decider／embeddinggemma／候補12／画面の一覧（2回目） | 全体 | 158 | 150（94.9%） | 148 | 3 | 7 | 24（15.2%） | 26（16.5%） | - | 0 | 0 | 1036 | 12 | 328ms | 1416ms | 11ms |
| strands-decider／embeddinggemma／候補12／絞った一覧（2回目） | デモ | 158 | 154（97.5%） | 153 | 2 | 3 | 21（13.3%） | 23（14.6%） | - | 0 | 0 | 644 | 0 | 633ms | 912ms | 11ms |
| strands-decider／embeddinggemma／候補12／絞った一覧（2回目） | 全体 | 158 | 154（97.5%） | 153 | 2 | 3 | 21（13.3%） | 23（14.6%） | - | 0 | 0 | 644 | 0 | 633ms | 912ms | 11ms |
| strands-decider／embeddinggemma／候補12／いまの形（3回目） | デモ | 158 | 149（94.3%） | 141 | 4 | 13 | 51（32.3%） | 52（32.9%） | - | 0 | 0 | 494 | 0 | 485ms | 706ms | 11ms |
| strands-decider／embeddinggemma／候補12／いまの形（3回目） | 全体 | 158 | 149（94.3%） | 141 | 4 | 13 | 51（32.3%） | 52（32.9%） | - | 0 | 0 | 494 | 0 | 485ms | 706ms | 11ms |
| strands-decider／embeddinggemma／候補12／画面の一覧（3回目） | デモ | 158 | 150（94.9%） | 147 | 3 | 8 | 25（15.8%） | 27（17.1%） | - | 0 | 0 | 1035 | 12 | 329ms | 1433ms | 11ms |
| strands-decider／embeddinggemma／候補12／画面の一覧（3回目） | 全体 | 158 | 150（94.9%） | 147 | 3 | 8 | 25（15.8%） | 27（17.1%） | - | 0 | 0 | 1035 | 12 | 329ms | 1433ms | 11ms |
| strands-decider／embeddinggemma／候補12／絞った一覧（3回目） | デモ | 158 | 155（98.1%） | 153 | 2 | 3 | 22（13.9%） | 24（15.2%） | - | 0 | 0 | 646 | 0 | 644ms | 937ms | 11ms |
| strands-decider／embeddinggemma／候補12／絞った一覧（3回目） | 全体 | 158 | 155（98.1%） | 153 | 2 | 3 | 22（13.9%） | 24（15.2%） | - | 0 | 0 | 646 | 0 | 644ms | 937ms | 11ms |

### サイト別の正解率（a: 画面の表記どおり / b: 言い換え）

| 設定 | demo a | demo b |
|---|---|---|
| strands-decider／embeddinggemma／候補12／いまの形（1回目） | 98.7% | 91.1% |
| strands-decider／embeddinggemma／候補12／画面の一覧（1回目） | 98.7% | 92.4% |
| strands-decider／embeddinggemma／候補12／絞った一覧（1回目） | 100.0% | 96.2% |
| strands-decider／embeddinggemma／候補12／いまの形（2回目） | 98.7% | 92.4% |
| strands-decider／embeddinggemma／候補12／画面の一覧（2回目） | 98.7% | 91.1% |
| strands-decider／embeddinggemma／候補12／絞った一覧（2回目） | 98.7% | 96.2% |
| strands-decider／embeddinggemma／候補12／いまの形（3回目） | 97.5% | 91.1% |
| strands-decider／embeddinggemma／候補12／画面の一覧（3回目） | 97.5% | 92.4% |
| strands-decider／embeddinggemma／候補12／絞った一覧（3回目） | 100.0% | 96.2% |

## 同じ画面が続くときの時間（同じ画面の問題を続けて送る。計測IDは1回の計測で1つ。3 回の繰り返しを合わせて数える）

| 設定 | 1回目 | 2回目 | 3回目以降 | 問題数（1回目／2回目／3回目以降） | モデルの時間の合計（各回） | いまの形より得になるのは |
|---|---|---|---|---|---|---|
| strands-decider／embeddinggemma／候補12／いまの形 | 464ms | 518ms | 463ms | 84／84／306 | 71.3秒／74.1秒／75.5秒 | - |
| strands-decider／embeddinggemma／候補12／画面の一覧 | 1016ms | 1078ms | 261ms | 72／72／294（ほかに36問は「いまの形」で聞いた） | 80.2秒／81.7秒／82.2秒 | 同じ画面で8手順目から |
| strands-decider／embeddinggemma／候補12／絞った一覧 | 624ms | 702ms | 602ms | 84／84／306 | 92.5秒／94.5秒／96.5秒 | 得にならない（50手順まで） |

時間は、モデルの時間の中央値。「いまの形より得になるのは」は、同じ画面で n 手順を行ったときの合計（1回目 + 2回目 + 3回目以降 × (n − 2)）が、いまの形より短くなる最小の n。
