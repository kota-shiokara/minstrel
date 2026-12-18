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

## 設計

検討の経緯と設計は [docs/](./docs/) にある。まず [docs/README.md](./docs/README.md)（現在地と結論）を読み、設計本体は [docs/design.md](./docs/design.md)。未決事項は design.md の 9 章。

文書は追記が基本で、変えたときは末尾の更新履歴に残す。

## 現状（2026-12-17）

- 雛形を置いただけ。`background.js` と `core/example.js` は見本で、最初の実装で置き換える。試作はまだ無い。
- 通信先は GitHub API（`https://api.github.com/*`）だけにする想定。まだ実装していない。
- 権限は、使う機能を実装するときに `manifest.json` へ足す（想定は `sidePanel` `storage` `tabs` と `https://api.github.com/*`）。

## 決めたこと

実装中に決めた、コードからは読み取れない判断を日付付きで追記する。

- 2026-12-16: farcaller とは別の拡張のままにする。既存タブへの切り替えも自前で持つ（ユーザー判断）。
- 2026-12-16: 認証は fine-grained PAT（読み取り専用）を貼る方式から始める。トークンはコード・テスト・コミットに入れない。

## Chrome での確認待ち

実機でしか確かめられない項目を、確認の手順つきで書く。確認できたら結果を添えて消す。
