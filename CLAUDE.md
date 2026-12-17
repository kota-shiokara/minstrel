# minstrel

全拡張に共通の規約は、virtual monorepo の `CLAUDE.md` と `architecture/conventions.md`（このリポジトリの一つ上）にある。ここにはこの拡張だけの事情を書く。

## この拡張について

- 目的: GitHub の「自分が出した PR」と「自分にレビューが頼まれている PR」を、Chrome のサイドパネルですぐ確認できるようにする。
- 設計資料: `~/atelier/playground/thought-experiment/minstrel/`（`README.md` に現在地と結論、`design.md` に設計本体）
- スタック: 素の JS（ビルドなし）
- 検査: `npm run check`
- 通信: 設計上は GitHub API（`https://api.github.com/*`）だけ。まだ実装していない。

## 現状（2026-12-17）

- 雛形を置いただけ。`background.js` と `core/example.js` は見本で、最初の実装で置き換える。
- 試作はまだ無い。設計資料の未決事項（design.md 9章）と「要検証」を確かめながら進める。
- 権限は、使う機能を実装するときに `manifest.json` へ足す（設計上の想定は `sidePanel` `storage` `tabs` と `https://api.github.com/*`）。

## 決めたこと

実装中に決めた、コードからは読み取れない判断を日付付きで追記する。

- 2026-12-16: farcaller とは別の拡張のままにする。既存タブへの切り替えも自前で持つ（ユーザー判断）。
- 2026-12-16: 認証は fine-grained PAT（読み取り専用）を貼る方式から始める。トークンはコード・テスト・コミットに入れない。

## Chrome での確認待ち

エージェントが実機で確かめられなかった項目を、確認の手順つきで書く。ユーザーが確認したら結果を添えて消す。
