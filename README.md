# minstrel

GitHub の「自分が出した PR」と「自分にレビューが頼まれている PR」を、サイドパネルですぐ確認できる Chrome 拡張。

## 使い方

### 読み込み方

1. `chrome://extensions` を開き、右上の「デベロッパー モード」をオンにする
2. 「パッケージ化されていない拡張機能を読み込む」でこのディレクトリを選ぶ

コードを変えたら `chrome://extensions` で再読み込みする。

### 一覧を見る

1. このブラウザで github.com にログインしておく。
2. ツールバーの minstrel のアイコンを押すと、サイドパネルが開く。
3. GitHub の PR inbox（`https://github.com/pulls/inbox`）と同じ区分で、PR が件数付きで並ぶ。いま出しているのは「対応が必要」「レビュー待ち」「マージできる」の 3 つ。行を押すと、その PR を既に開いているタブがあれば切り替え、無ければ新しいタブで開く。Cmd+クリック（Windows / Linux は Ctrl+クリック）と中クリックは必ず新しいタブ。

区分の見出しを押すと、その区分の一覧を折りたたむ／開く（Tab で見出しに移り、Enter か Space でも同じ）。折りたたんでも見出しと件数は残り、その区分に失敗や注意書きがあれば見出しに「取得失敗」「注意あり」と出る。折りたたんだ区分も取得は続ける。開閉の状態は区分ごとに覚えていて、パネルを開き直しても、Chrome を再起動しても残る。

一覧を取り直すのは、次のときだけ。**パネルを開くたびには取らない。**

- **開いたとき・見える状態に戻ったとき**: 前回の取得から更新間隔（既定 3 分。設定で変えられる）がたっていたときだけ取る。たっていなければ、前回の結果をそのまま出す。前回の結果が無いとき（初回、Chrome を起動し直した直後）は取る。
- **開いている間**: 「前回の取得 + 更新間隔」の時刻に取る。
- **右上の ↻ を押したとき**: すぐ取る。ただし、取得を始めてから 10 秒間は押せない。GitHub に「アクセスが多すぎる」（429）と言われたあとは、GitHub が指定した時刻まで押せない（いつまでかは画面に出る）。

右上に「HH:MM の結果・次の更新 HH:MM」と出るので、いつの結果か、次に自動で取り直すのがいつかが分かる。

トークンなどの設定は要らない。ログインしていないときは「github.com にログインしてください」と出るので、「ログインページを開く」からログインし、右上の ↻ を押す。

### ショートカット

Mac は `Cmd+S`、それ以外は `Alt+S` で、ツールバーのアイコンを押したのと同じ動きをする（サイドパネルを開く。開いているときに閉じるかは Chrome のバージョンによる。[docs/chrome-checks.md](./docs/chrome-checks.md)）。

- `Cmd+S` は Chrome の「ページを別名で保存」と重なる。割り当てが効いている間、そのキーではページを保存できない。
- ほかの拡張や Chrome の機能と重なると、Chrome が既定の割り当てを外すことがある。そのときは `chrome://extensions/shortcuts` で「拡張機能を有効にする」に自分でキーを割り当てる。キーを変えたいときも同じ場所。

macOS で `Cmd+S` を拡張に使い、Chrome の「ページを別名で保存」は別のキーで使い続けたいときは、Chrome 側のメニュー項目のキーを移す（macOS の機能。手順は未確認で、確認項目は [docs/chrome-checks.md](./docs/chrome-checks.md) の 4b）。

1. システム設定 →「キーボード」→「キーボードショートカット…」→「アプリのショートカット」を開く。
2. 「＋」を押し、アプリケーションに Google Chrome を選ぶ。
3. メニュータイトルに、Chrome の「ファイル」メニューに出ている項目名を、文字どおりに入れる（「ページを別名で保存…」。末尾の「…」まで同じにする）。
4. キーボードショートカットに、別のキー（例: `Option+Cmd+S`）を入れて「完了」を押す。

### 権限と通信先

- 通信先は github.com だけ。**送るのは、PR inbox の一覧を読み取る GET だけ**で、GitHub の状態を変えるリクエストは送らない。外部のサービスは使わない。
- ログインの Cookie はブラウザがリクエストに付ける。拡張は Cookie の中身を読まないし、保存もしない。
- 権限は `sidePanel`・`storage`・`tabs` と、`https://github.com/*`（github.com へのアクセス）。
- 問い合わせ先は GitHub の画面用の内部エンドポイントで、公開された API ではない。予告なく変わることがある。

詳しくは [docs/data-and-permissions.md](./docs/data-and-permissions.md)、一覧が出なくなったときは [docs/troubleshooting.md](./docs/troubleshooting.md)。

## 開発

```sh
npm install     # 最初に一度（検査の道具だけ。拡張の実行には不要）
npm run check   # manifest の検査・lint・型検査・テスト
npm run fix     # 整形と安全な lint 修正
```

Chrome に読み込まなくても、モックのページで見た目と操作をある程度確かめられる（手順は [docs/structure.md](./docs/structure.md) の「モックで画面を見る」）。

文書は [docs/](./docs/) にある。

| 文書                                                           | 何があるか                                                   |
| -------------------------------------------------------------- | ------------------------------------------------------------ |
| [docs/README.md](./docs/README.md)                             | 文書の索引、検討の経緯と結論                                 |
| [docs/design.md](./docs/design.md)                             | 設計の本体（未決事項は 9 章）                                |
| [docs/status.md](./docs/status.md)                             | 現状（できること・まだ無いもの）                             |
| [docs/decisions.md](./docs/decisions.md)                       | 決めたこと（日付付き。未決事項の仮置きを含む）               |
| [docs/chrome-checks.md](./docs/chrome-checks.md)               | Chrome の実機での確認待ちと、確認済みの記録                  |
| [docs/structure.md](./docs/structure.md)                       | ファイルの構成、区分を足す・外す方法、モックで画面を見る方法 |
| [docs/data-and-permissions.md](./docs/data-and-permissions.md) | 通信先と扱うデータ、権限の詳しい説明                         |
| [docs/troubleshooting.md](./docs/troubleshooting.md)           | 壊れたときの出方と直す場所                                   |

## オーナー情報

- 個人で開発・管理しているリポジトリ。
- オーナー: GitHub の [kota-shiokara](https://github.com/kota-shiokara)
- 連絡は、このリポジトリの GitHub の Issue で。
- ライセンスは [LICENSE](./LICENSE) を参照。
