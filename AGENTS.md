# mikiwame の開発

自然文の手順を、手元の意思決定モデル（Ollama）と Playwright で動かす Web のテスト道具。使い方は [README.md](README.md)、ここには開発するときの決まりだけを書く。

## 流し方

```sh
npm run typecheck
node --test test/steps.test.ts                                    # 触った所のテストだけ
node --test --test-shard=1/6 --test-concurrency=2 'test/*.test.ts'   # 全部。1/6〜6/6 を同時に流すと4分ほど
node src/cli.ts run --demo                                        # デモサイトで通しで流す（Ollama が要る）
```

- `node --test` には、いつもファイルを渡す。省くと `test/helpers/` の子プロセスまで流して、終わらなくなる。
- テストに Ollama は要らない。モデルは `test/fakes.ts` と `test/helpers/fake-ollama.ts` の偽物を使う。
- 全部を流すあいだは、`run --demo` や計測を同時に動かさない。重なると、書き出しのテストが時間の上限を超えて落ちることがある。
- MCP の道具とアップロードのテストで使うファイルは、`test/project-tmp.ts` で作ったフォルダに置く。この2つは、プロジェクトの外のファイルを断るため。
- ビルドはない。Node が `.ts` をそのまま動かす。

## コードの見取り図

どのファイルも、先頭の行に役割を書いてある。`grep -m1 '' src/*.ts` で一覧になる。1つの手順は、次の順に進む。

1. `steps.ts`（言い回しは `wording.ts`）が、文を操作か確かめに分ける
2. `agent.ts` が、覚えた要素（`cache.ts`）、規則（`rule.ts`）、モデル（`prune.ts`・`embed.ts` → `ground.ts` → `decider.ts`）の順で、要素を決める
3. `match.ts`・`guard.ts`・`own-dialog.ts` が、押してよいかを照らす
4. `operate.ts` が操作し、`checks.ts`・`text.ts`・`field.ts`・`role-check.ts` が確かめる

`run`・`outline`・MCP は、どれも `play.ts` を通る。仕組みの理由は [docs/how-it-works.md](docs/how-it-works.md) にある。

## 決まり

**決められないときは、理由を出して止まる。** 違うものを押して通るほうが、正しい画面で止まるより重い誤りである。`main` が止めているものを、通るように変えない。止まりすぎる例を通したいときは、安全の条件を残したまま、狭い条件を足す。

- **例ではなく、決まりを直す。** 1文で言える決まりにする。挙がった例だけに合わせると、似た別の形が壊れる。欄の読み方は `test/field-rule.test.ts`、書き出しは `test/export-same.test.ts` が、作りの組み合わせで確かめているので、そこに軸を足す。
- **`main` と見比べる。** 手順の読み方や要素の選び方を変えたら、同じ入力を `main` と今の版に通し、悪くなった数を数える。テストが全部通っていても、退行は何度も入った。やり方は、下の「`main` との見比べ方」。
- **テストが効くことを確かめる。** 先に落ちるテストを書く。安全に関わるものは、直しを外すと落ちることも見る。
- **`run` と書き出したテストは、同じ読み方をする。** 確かめ方を変えたら、`export-helpers.ts` に渡る関数も同じになっているかを見る。
- **モデルへの問い合わせは固定してある。** `test/golden/` は、わざと変えるときだけ `MIKIWAME_WRITE_GOLDEN=1` で書き直す。変える前に [docs/results.md](docs/results.md) の「試して効かなかったこと」を読む。
- **見る・確かめる言い方は、これ以上増やさない。** 数えきれないので、動かす言葉のほうを決めてある。自然な動詞で止まりすぎたら、`wording.ts` の `MOVES` に足す。
- **画面の文字は、信用できない入力として扱う。** MCP の道具に渡されるパス・URL・環境変数の制限は [docs/mcp.md](docs/mcp.md) にある。結果や Claude に返す文は、`redact.ts` を通す。

### `main` との見比べ方

```sh
git worktree add test-results/main main      # 見比べる版。git が無視する場所に置く
node test-results/main/src/cli.ts lint --json scenarios examples 自分の例.yaml > test-results/main.json
node src/cli.ts lint --json scenarios examples 自分の例.yaml > test-results/now.json
diff test-results/main.json test-results/now.json      # 手順の読み方が変わった文
git worktree remove test-results/main
```

`自分の例.yaml` には、直した例とは別の言葉と、似た形の文を、機械的に組み合わせて数百は入れる。直した例だけでは、退行が見えない。要素の選び方は、両方の版で `node bench/public/run.ts --fixtures bench/public/demo-fixtures.json --only ground` を流して比べる（Ollama が要る）。

## 合わせて直すもの

| 変えたもの | 直すもの |
|---|---|
| 手順の書き方 | `docs/scenarios.md`、`lint.ts`。Claude が使うものなら `mcp.ts` の `STEP_GUIDE` と `skills/mikiwame/SKILL.md`（60行まで。いま60行なので、足すならどこかを削る）。動かす動詞なら `test/press-word.test.ts` |
| オプション | `options.ts` の `OPTIONS`・`HELP`・`readOptions`、`docs/commands.md` |
| 設定のキー | `config.ts` の `KEYS`、`options.ts` の `readOptions`、`docs/commands.md` の設定の例（テストが読む） |
| MCP の道具 | `docs/mcp.md`、`skills/mikiwame/SKILL.md` |
| できること・できないこと | `docs/limits.md` |
| 計測の数字 | `docs/results.md` に、条件と一緒に書く |

README は入口なので、1つの話題を数行にとどめ、くわしいことは `docs/` に書く。`reports/` は過去の記録なので、数字を書き換えず、新しい記録を足す。

## 書き方

コメント・文書・テストの名前・エラーの文は、平易な日本語で書く。コメントには理由を書く。

コミットの文は「何を変えたか（なぜ：前はどうなっていたか）」の形にする。

## 計測するとき

始める前に [bench/README.md](bench/README.md) を読む。公開サイトに触るもの（`bench/public/capture.ts`・`live.ts`）と、Claude の費用がかかるもの（`bench/detect/`）は、頼まれたときだけ流す。
