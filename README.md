# minstrel

GitHub の「自分が出した PR」と「自分にレビューが頼まれている PR」を、サイドパネルですぐ確認できる Chrome 拡張。

まだ雛形だけで、機能は実装していません。

## 読み込み方

1. `chrome://extensions` を開き、右上の「デベロッパー モード」をオンにする
2. 「パッケージ化されていない拡張機能を読み込む」でこのディレクトリを選ぶ

コードを変えたら `chrome://extensions` で再読み込みする。

## 開発

```sh
npm install     # 最初に一度（検査の道具だけ。拡張の実行には不要）
npm run check   # manifest の検査・lint・型検査・テスト
npm run fix     # 整形と安全な lint 修正
```

[chrome-extensions-virtual-monorepo](https://github.com/kota-shiokara/chrome-extensions-virtual-monorepo) の配下に clone して開発すると、共通の規約がエージェントに読み込まれます。
