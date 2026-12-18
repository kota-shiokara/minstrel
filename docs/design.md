# 設計（初版 2026-12-16）

README の「何を考えているのか」を受けて、最初の設計を書く。
**出典付きの事実**と**推測・要検証**を分けて書く。出典は末尾にまとめた。

## 1. ユーザーに確かめた前提（2026-12-16）

| 問い                             | 答え                                                                               |
| -------------------------------- | ---------------------------------------------------------------------------------- |
| Arc のその機能の何が便利だったか | サイドバーで常に見える／件数が分かる／1クリックで開ける（3つとも）                 |
| 使っている GitHub                | github.com のみ（GHES は対象外）                                                   |
| タイトル以外に見たい情報         | レビュー状態、CI の状態、Draft かどうか                                            |
| 新しいレビュー依頼の通知         | 「件数バッジで十分」「通知も欲しい」「どちらも不要」から **どちらも不要** を選んだ |

解釈（推測）: 「件数が分かる」は便利だった点に挙がっているが、ツールバーのバッジと通知はどちらも不要とのこと。
なので **件数はサイドパネルの中（見出しの横）に出せば足りる**、と読んだ。ツールバーのバッジは既定で出さず、欲しくなったら設定で足せる余地だけ残す。→ 未決事項に残す。

## 2. Arc の機能の実際（調べた結果）

出典のある事実:

- Arc の **Live Folders** という機能で、最初に対応したのが GitHub の PR。作成した・アサインされた・レビューを頼まれた・メンションされた PR に応じてタブが自動で更新される、と報じられている（TechCrunch, 2024-04-11）。
- フィルタとして「Created by Me」「Review Requests」「Drafts」、特定リポジトリの追加がある（allthings.how / windowsreport の解説記事）。
- Arc で GitHub の PR を作ると、設定なしで「Pull Requests」という Live Folder が自動で作られる。サイドバーの右クリックメニューからも追加できる（同上）。
- Arc のヘルプでは、セルフホストや独自ドメインの GitHub Enterprise では動かないとされている（Arc ヘルプセンター。ただし検索結果の要約経由で、本文を直接読んではいない）。

推測:

- Arc ではサイドバー＝タブ一覧そのものなので、PR が「タブのように」常に並んでいたのが体験の核だと思う。Chrome にはタブ一覧のサイドバーが無いので、**Chrome のサイドパネル**で近い体験を作るのが一番近い。
- Arc が Live Folder の PR をどの頻度で取りに行っていたか、どの認証を使っていたかは調べていない（GitHub との連携ログインをしていたはず、くらいの推測）。

## 3. 全体像

```
[ツールバーのアイコン] --クリック--> [サイドパネル（PR 一覧）]
                                         │ 開いている間だけ定期的に取得
                                         ▼
                                  https://api.github.com/graphql
                                  （外部通信はここだけ）
```

- 画面はサイドパネル1枚。ポップアップは作らない。
- **サイドパネルが開いている間だけ** GitHub に問い合わせる。バッジも通知も不要なので、裏で定期取得する理由が無い（Service Worker は最小限か、無しで済むかもしれない）。
- 設定（トークン、更新間隔、表示の細かい好み）はサイドパネル内の歯車か、オプションページ。

## 4. 表示: サイドパネル

出典のある事実（Chrome の sidePanel API ドキュメント）:

- `sidePanel` 権限が必要。Chrome 114 以降・MV3。
- `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` で、ツールバーのアイコンを押すとパネルが開くようにできる（既定は false。manifest に `action` が必要）。
- `chrome.sidePanel.open()` はユーザー操作への応答としてのみ呼べる（Chrome 116 以降）。

推測・要検証:

- タブを切り替えてもパネルが出たままになる「全タブ共通のパネル」にすれば、Arc のサイドバーに近い「常に見える」になるはず。
- Chrome を再起動したとき、サイドパネルが開いた状態で復元されるかは知らない（**要検証**。復元されないなら毎回アイコンを押す1手間が残る）。
- サイドパネルの幅はユーザーが変えられるが、狭いときの表示は詰める必要がある。

### 一覧の形（案）

```
自分が出した PR (3)
  ● owner/repo  #123  タイトル……            ✅ 承認済み  CI ✔
  ◌ owner/repo  #130  [Draft] タイトル……              CI ●
  ● owner/repo2 #45   タイトル……            ⚠ 変更要求  CI ✖

レビュー依頼 (2)
  ● owner/repo  #140  タイトル……  by alice   CI ✔
  ● other/repo  #9    タイトル……  by bob     CI ✖
```

- 見出しの横に件数（「件数が分かる」をここで満たす）。
- 1行 = 1 PR。リポジトリ名・番号・タイトル・Draft・レビュー状態・CI 状態。レビュー依頼の側は作者も出す。
- **1クリックで開く**: 行を押すと PR を開く。どこで開くかは決めどころ（下記）。
- 並び順は更新日の新しい順（GitHub の検索の `sort:updated-desc`）。
- Draft は既定で表示し、薄く見せる。隠す設定は後で足せばよい。

### 行を押したときの開き方（未決）

| 案                                                        | 長所                                                                                    | 短所                                                                                  |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| A. 新しいタブで開く                                       | 権限不要（`chrome.tabs.create` は `tabs` 権限なしで呼べる、と理解している。**要検証**） | 同じ PR を何度も開くとタブが増える                                                    |
| B. 今のタブで開く                                         | タブが増えない                                                                          | 見ていたページが消える                                                                |
| C. 既に開いていればそのタブへ切り替え、無ければ新しいタブ | Arc の「タブとして並んでいる」感覚に一番近い                                            | 開いているタブの URL を見るために `tabs` 権限（または github.com のホスト権限）が要る |

今の傾向: **最初は A**、修飾キー（Cmd+クリック）で B。C は farcaller と同じ「タブがあれば切り替え」の考え方なので、そちらと揃えたくなったら親セッションに相談する（自分では進めない）。

> 以前（初版）は「最初は A」としていたが、2026-12-16 に **C に変えた**。経緯と詳細は次の「行を押したときの開き方（2026-12-16 追記で決定）」。

### 行を押したときの開き方（2026-12-16 追記で決定）

前提の変化: farcaller とは **1つにまとめず別々の拡張のまま** にすると決まった（2026-12-16、ユーザー判断。親セッション経由で共有）。既存タブへの切り替えはこの拡張に自前で持つ。ランチャーから PR を検索する機能は扱わない。

決定: **C. 既に開いていればそのタブへ切り替え、無ければ新しいタブで開く。** Cmd+クリックは「必ず新しいタブで開く」。

理由: Arc では PR がタブとして並んでいて、押せばそのタブに行けた。C がその感覚に一番近い。A のままだと同じ PR のタブが増えていく。

B（今のタブで開く）は外した。サイドパネルは見ているページの横に常に出ているので、押した拍子に見ていたページが消えるのは困る、と考えた（推測。使ってみて欲しくなれば修飾キーで足す）。

#### 同じ PR のタブとみなす範囲

PR の URL は `https://github.com/{owner}/{repo}/pull/{number}`。開いているタブは、その先のページにいることが多い。

- `/pull/123`、`/pull/123/files`、`/pull/123/commits`、`/pull/123/checks`、`/pull/123#issuecomment-…`、`?w=1` などは **同じ PR** とみなす。
- `/pull/1234` は別の PR。単純な前方一致だと誤って当たるので、`/pull/123` の直後が「末尾・`/`・`?`・`#`」のときだけ一致とする。
- owner / repo は大文字小文字を区別しない（GitHub の URL はそう振る舞う、と理解している。推測）。リポジトリ名が変わってリダイレクトされたタブは当たらないが、気にしない。

手順（案）:

1. `chrome.tabs.query({ url: "https://github.com/{owner}/{repo}/pull/{number}*" })` で候補を取る。
2. 上の規則で JS 側でもう一度絞る（`/pull/1234` を除くため）。
3. 複数あれば、**今のウィンドウのもの → 最後に見たもの（`tab.lastAccessed`）** の順で1つ選ぶ。
4. `chrome.tabs.update(tabId, { active: true })` と `chrome.windows.update(windowId, { focused: true })` で前に出す。URL は変えない（`/files` を見ていたならそのまま）。
5. 無ければ `chrome.tabs.create({ url, index: 今のタブの右隣 })`。

要検証:

- `tabs.query` の `url` に渡すマッチパターンで、`*` がパスの末尾として効くか、`#` 以降をどう扱うか。
- `tab.lastAccessed` が使える Chrome のバージョン。使えなければ「今のウィンドウ優先、残りは先頭のもの」で妥協する。
- サイドパネルのページから `chrome.windows.update({ focused: true })` で別ウィンドウを前に出せるか（macOS でフォーカスが移るか）。farcaller の spike で同種の操作を確かめているはずなので、その結果を参照する（向こうの文書を読むだけ。コードは共有しない）。

#### 権限: `tabs` か `https://github.com/*` か

開いているタブの URL を読むには、`tabs` 権限か、そのサイトのホスト権限が要る。

| 案                     | 読めるもの                   | ほかにできてしまうこと                                                                                               | インストール時の警告（推測）        |
| ---------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `tabs`                 | 全タブの URL・タイトル       | なし（ページの中身は読めない）                                                                                       | 閲覧履歴の読み取り                  |
| `https://github.com/*` | github.com のタブの URL だけ | 拡張のページから github.com へ **ログイン Cookie 付きで** リクエストできる。`scripting` を足せばページの中身も読める | github.com のデータの読み取りと変更 |

決定: **`tabs`** にする。読める範囲は広いが、GitHub のアカウントで何かをする力は持たない。6章で「ログイン Cookie を使う案」を権限の重さで棄却したのと筋を揃える。親セッションの共有でも `tabs` 前提だった。

`tabs` で読んだ URL は、PR のタブを探す以外に使わない・保存しない・外へ送らない。設定画面かストアの説明に書く。

#### おまけの案（未決）

`tabs` があるので、一覧の行に「このPRはタブで開いている」印を出せる（`tabs.onUpdated` / `onRemoved` で追う）。Arc のサイドバーで「開いているタブ」が分かった感覚に近い。最初は入れず、使ってみてから決める。

## 5. データの取り方

### 検索クエリ

手元の知識（GitHub の検索ドキュメントに載っているはずだが、今回は読み直していない）:

- 自分が出した PR: `is:pr is:open author:@me`
- レビュー依頼: `is:pr is:open review-requested:@me`
- `review-requested:` は **自分が所属するチーム宛ての依頼も含む**。自分個人宛てだけにしたいときは `user-review-requested:@me` を使う。
- `archived:false` で、アーカイブ済みリポジトリを除ける。

推測:

- レビューを返すと GitHub 側でレビュー依頼が外れるので、レビュー依頼の一覧から自然に消える。作者が再依頼すると戻ってくる。これは「自分の番の PR」の一覧として都合が良い。
- 大きな組織ではチーム宛ての依頼がうるさいかもしれない。既定をどちらにするかは**未決**（ユーザーに聞く）。

### REST か GraphQL か

|                 | REST（`GET /search/issues`）                                                                                          | GraphQL（`search(type: ISSUE)`）                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 1回で取れるもの | PR の基本情報のみ。レビュー状態・CI は PR ごとに追加で取る必要がある                                                  | 2つの検索を1クエリにまとめ、`reviewDecision`・`isDraft`・最新コミットの CI（`statusCheckRollup`）まで一度に取れる |
| 利用上限        | 検索 API は独自の上限（`/rate_limit` の search の limit が 30。分あたりと理解しているが今回は明記箇所を読めていない） | 1時間 5,000 ポイント（認証ユーザー）                                                                              |
| 実装            | 単純だが N+1 の追加リクエストが出る                                                                                   | クエリを1本書けば済む                                                                                             |

結論（暫定）: **GraphQL を使う**。見たい情報（レビュー状態・CI・Draft）が全部1回で取れるのが決め手。

取得したいクエリの形（下書き・未検証）:

```graphql
query {
  mine: search(
    type: ISSUE
    first: 30
    query: "is:pr is:open archived:false author:@me sort:updated-desc"
  ) {
    issueCount
    nodes {
      ...Pr
    }
  }
  review: search(
    type: ISSUE
    first: 30
    query: "is:pr is:open archived:false review-requested:@me sort:updated-desc"
  ) {
    issueCount
    nodes {
      ...Pr
    }
  }
  rateLimit {
    cost
    remaining
    resetAt
  }
}

fragment Pr on PullRequest {
  number
  title
  url
  isDraft
  updatedAt
  repository {
    nameWithOwner
  }
  author {
    login
    avatarUrl
  }
  reviewDecision # APPROVED / CHANGES_REQUESTED / REVIEW_REQUIRED / null
  commits(last: 1) {
    nodes {
      commit {
        statusCheckRollup {
          state
        }
      }
    } # SUCCESS / FAILURE / PENDING / ERROR ...
  }
}
```

要検証:

- `@me` が GraphQL の `search` の query 文字列内で使えるか（使えなければ、先に `viewer { login }` を取って埋め込む）。
- GraphQL の `search` が REST 検索と同じ「分あたり」の上限を共有するのか、ポイントだけで数えられるのか。
- このクエリの実際のコスト（`rateLimit { cost }` で確かめる）。推測では数ポイント。
- `reviewDecision` は、ブランチ保護でレビュー必須になっていないリポジトリでは null になる、と理解している。null のときは「レビュー状態なし」と出すか、個別のレビュー（`latestReviews`）から作るかは spike で決める。

### 更新の頻度と利用上限

- サイドパネルが **開いている間だけ**、既定 **3 分ごと** に取得。加えて「パネルを開いた時」「パネルが見える状態に戻った時（`visibilitychange`）」「手動の更新ボタン」で取得。
- 見積もり（推測）: 1回数ポイント × 1時間20回 ＝ 1時間100ポイント未満。上限 5,000 に対して十分小さい。PAT のポイントは同じユーザーの他のツール（gh CLI など）と共有なので、余裕は大きく取っておく。
- 応答の `rateLimit.remaining` が少なくなったら間隔を延ばし、パネルに「上限が近いので更新を遅らせています」と出す。
- 失敗時（ネットワーク断、401）は前回の結果を薄く残して表示し、エラーを1行出す。前回の結果は `chrome.storage.session` か `local` に置いて、パネルを開いた瞬間に前回分を即表示する。

## 6. 認証

3案を比べた。

| 案                                          | 概要                                                                                                                | 長所                                                                                         | 短所                                                                                                                                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Personal Access Token（PAT）を貼る       | ユーザーが GitHub でトークンを作り、設定画面に貼る                                                                  | 外部サーバー不要・登録不要。fine-grained PAT なら**読み取り専用・必要な権限だけ**に絞れる    | 作る手間・期限切れの更新。トークンが拡張の保存領域に平文で残る                                                                                                                                                       |
| B. OAuth のデバイスフロー                   | 拡張が GitHub にコードを発行させ、ユーザーが github.com でコードを入れて許可                                        | 貼り付け不要でログインらしい体験。クライアントシークレット無しで動く（デバイスフローの仕様） | OAuth App を登録する必要がある。OAuth App のスコープは粗く、private リポジトリを読むには `repo`（読み書き全部）が要る＝**権限最小にならない**。GitHub App にすれば細かくできるが、組織ごとにインストール・承認が要る |
| C. ブラウザの github.com ログイン状態を使う | github.com の Cookie 付きで `https://github.com/pulls` などの HTML を取得して解析、またはコンテンツスクリプトで読む | 設定ゼロ                                                                                     | HTML の解析は GitHub の画面変更ですぐ壊れる。github.com 全体へのホスト権限が要る。CI・レビュー状態を全部取るのは難しい。Cookie で GitHub を操作する拡張は信頼の面でも重い                                            |

結論（暫定）: **A. fine-grained PAT** で始める。

- C は壊れやすさと権限の広さで棄却（2026-12-16）。
- B は体験は良いが、OAuth App だと権限が広すぎ、GitHub App だと登録と組織の承認が要る。個人用ツールとしては手間に見合わない。将来、配布したくなったら再検討。

### PAT の作り方の方針（要検証を含む）

- fine-grained PAT、**リポジトリ: 対象の組織／全リポジトリ（読み取り）**、権限は次だけを想定:
  - Metadata: Read（必須）
  - Pull requests: Read
  - Commit statuses: Read と Checks: Read（CI 状態のため。`statusCheckRollup` にどちらが要るかは**要検証**）
- fine-grained PAT は **リソースオーナー（ユーザーか組織）ごと** に作る。複数の組織の PR を見たいなら、組織ごとにトークンが要るか、組織側で fine-grained PAT が許可されている必要がある（**要検証**。組織の設定で PAT が禁止・承認制のこともある）。ここが厳しければ classic PAT（`repo` スコープ）に逃げるが、権限が広くなるので最後の手段。
- 保存先は `chrome.storage.local`（`sync` には入れない。Google アカウント経由で他の端末に送られないように）。平文で残ることは設定画面に明記する。
- 401 が返ったら「トークンが無効か期限切れ」と出して設定へ誘導。

## 7. 権限を最小にする

manifest（案）:

```json
{
  "manifest_version": 3,
  "name": "GitHub PR Inbox",
  "action": {},
  "side_panel": { "default_path": "panel.html" },
  "permissions": ["sidePanel", "storage"],
  "host_permissions": ["https://api.github.com/*"]
}
```

- `tabs` は入れない（開き方を C にするときだけ必要になる）。

> 2026-12-16 追記: 開き方を C に決めたので **`tabs` を入れる**（理由は4章「権限: `tabs` か `https://github.com/*` か」）。manifest の `permissions` は `["sidePanel", "storage", "tabs"]` になる。上の manifest 案はこの追記で読み替える。
- `alarms`・`notifications` は入れない（バッジも通知も不要なので）。
- `host_permissions` は `api.github.com` だけ。api.github.com は CORS を許可しているので、本当は無くても拡張のページから取れるかもしれない（**推測・要検証**）。取れるなら外して権限をさらに減らす。
- アバター画像（`avatars.githubusercontent.com`）は表示したいが、外部通信先が増える。**最初はアバターを出さず、ログイン名の文字だけ**にする。出すなら通信先として明記する。

## 8. 外部への通信は GitHub だけ

- 通信先は `https://api.github.com/graphql` のみ（アバターを出すなら `avatars.githubusercontent.com` が増える）。
- 解析・エラー収集などの外部サービスは入れない。外部のライブラリも CDN から読まず、使うなら同梱する。
- CSP を明示して、`connect-src` を `https://api.github.com` に絞っておくと、うっかり他へ送るのを防げる（推測。MV3 の `content_security_policy.extension_pages` で書けるはず）。

## 9. 未決事項

1. レビュー依頼に **チーム宛て** を含めるか（`review-requested` か `user-review-requested` か）。
2. ~~行を押したときの開き方（新しいタブ／今のタブ／既存タブへ切り替え）。~~ → 2026-12-16 に決定: 既存タブへ切り替え、無ければ新しいタブ。Cmd+クリックで必ず新しいタブ（4章）。
3. ツールバーのバッジは本当に要らないか（「件数が分かる」をパネル内の件数で満たせるか）。
4. 対象の組織が fine-grained PAT を許可しているか。だめなら classic PAT にするか。
5. `reviewDecision` が null のリポジトリでのレビュー状態の出し方。
6. Chrome 再起動後にサイドパネルが復元されるか。
7. 自分が出した PR で「レビューで変更要求が来た」「CI が落ちた」を目立たせる（色・並び替え）か。

## 10. 次にやること（案）

- spike で確かめたいこと（優先順）:
  1. fine-grained PAT で、GraphQL の上記クエリがそのまま通るか（`@me`、`statusCheckRollup` の権限、コスト）。
  2. 全タブ共通のサイドパネルが、タブ切り替え・再起動でどう振る舞うか。
     2b. （2026-12-16 追記）既存 PR タブへの切り替え: `tabs.query` のマッチパターン、`/pull/1234` の除外、別ウィンドウへのフォーカス。
  3. `host_permissions` 無しで api.github.com に届くか。
- spike は `playground/minstrel-spike/`（MV3、ビルド不要の素の JS。farcaller-spike と同じ作り）に切るのを提案する。作るのはユーザーの了承後。

## 出典

- TechCrunch「Arc Browser's Live Folders will auto-update tabs for you」2024-04-11 https://techcrunch.com/2024/04/11/arc-browsers-live-folders-will-auto-update-tabs-for-you/
- allthings.how「How do Live Folders work in Arc Browser」 https://allthings.how/how-do-live-folders-work-in-arc-browser/
- Windows Report「What are Live folders, and How Do They Work on Arc Browser」 https://windowsreport.com/what-are-live-folders-and-how-do-they-work-on-arc-browser/
- Arc ヘルプセンター（Live Folders） https://resources.arc.net/hc/en-us/articles/22731612065815
- Chrome for Developers「chrome.sidePanel」 https://developer.chrome.com/docs/extensions/reference/api/sidePanel
- GitHub Docs「Rate limits for the REST API」 https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
- GitHub Docs「Rate limits and query limits for the GraphQL API」 https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api
- GitHub Docs「Searching issues and pull requests」（`review-requested` / `user-review-requested` / `author:@me`。**今回は未読**、確認先として記載） https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests

注: 上記は 2026-12-16 に Web 検索の結果（要約）で確かめたもの。各ページの本文を通読したわけではない。GitHub の検索修飾子と、OAuth デバイスフロー・fine-grained PAT の性質は手元の知識で書いており、今回は出典ページを開いていない。
