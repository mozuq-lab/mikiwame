# 公開の練習用サイトで動かすシナリオ

テスト自動化の練習用に公開されているサイトに対して、日本語の手順で書いたシナリオです。
英語のサイトでも手順は日本語で、画面の表記を引かずに意味で書いたものを混ぜています。

| ディレクトリ | サイト | ベースURL |
|---|---|---|
| hotel | HOTEL PLANISPHERE（日本語） | https://hotel-example-site.takeyaqa.dev |
| sauce | Sauce Demo | https://www.saucedemo.com |
| toolshop | Practice Software Testing (Toolshop) | https://practicesoftwaretesting.com |
| orangehrm | OrangeHRM（デモ） | https://opensource-demo.orangehrmlive.com |
| autoex | Automation Exercise | https://automationexercise.com |
| demoqa | DemoQA | https://demoqa.com |

```sh
node src/cli.ts run examples/public/hotel --base-url https://hotel-example-site.takeyaqa.dev --workers 1

# 広告の多いサイトは、広告の通信を止めて流す（広告が差し込むリンクや全画面広告が操作の邪魔をするため）
node src/cli.ts run examples/public/autoex --base-url https://automationexercise.com --workers 1 \
  --block googlesyndication --block doubleclick --block adservice
```

相手は公開のサイトなので、並列数を上げたり繰り返し流したりしないでください。
まとめて流すときは `node bench/public/live.ts` を使います（サイトごとに1本ずつ順番に流す）。
