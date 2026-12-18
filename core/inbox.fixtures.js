// テストとモック（mock/）で使う、PR inbox の応答の合成フィクスチャ。拡張そのものからは読み込まれない。
// 実機の通信で見えた形に合わせて手で書いたもので、実物の応答を保存したものではない
//（組織・リポジトリ・ユーザー名・ID は架空）。

/**
 * 結果の 1 件。
 * @param {Record<string, unknown>} [overrides]
 * @returns {Record<string, unknown>}
 */
export function inboxItem(overrides = {}) {
  return {
    itemType: "pull_request",
    assignees: [],
    author: { displayLogin: "octocat" },
    authoredByAgent: false,
    category: "WAITING_FOR_REVIEW",
    commentCount: 1,
    commitHeadShaChannel: "xxx",
    agentAttributedUser: null,
    closedAt: null,
    createdAt: "2026-12-17T15:07:51+09:00",
    displayState: "OPEN",
    headSha: "xxx",
    labels: [],
    id: "PR_xxx",
    aliveChannel: null,
    isDraft: false,
    isReadByCurrentUser: true,
    mergeQueueUrl: null,
    mergedAt: null,
    number: 123,
    permalink: "https://github.com/example-org/example-repo/pull/123",
    repoNameWithOwner: "example-org/example-repo",
    stackPosition: null,
    stackSize: null,
    state: "OPEN",
    taskListItemCount: 7,
    completeTaskListItemCount: 5,
    title: "PRのタイトル",
    titleHtml: "PRのタイトル",
    updatedAt: "2026-12-18T15:58:43+09:00",
    ...overrides,
  };
}

/**
 * 番号とタイトルだけ変えた 1 件（URL も番号に合わせる）。
 * @param {number} number
 * @param {string} title
 * @param {Record<string, unknown>} [overrides]
 * @returns {Record<string, unknown>}
 */
export function inboxPull(number, title, overrides = {}) {
  return inboxItem({
    number,
    title,
    titleHtml: title,
    permalink: `https://github.com/example-org/example-repo/pull/${number}`,
    taskListItemCount: 0,
    completeTaskListItemCount: 0,
    commentCount: 0,
    ...overrides,
  });
}

/**
 * 応答の本文（オブジェクト）。
 * @param {unknown} results
 * @param {{ pageInfo?: unknown, error?: unknown }} [options]
 * @returns {Record<string, unknown>}
 */
export function inboxBody(results, options = {}) {
  const length = Array.isArray(results) ? results.length : 0;
  return {
    meta: { title: "Pull requests" },
    payload: {
      pullsInboxSurfaceContentRoute: {
        results,
        pageInfo:
          "pageInfo" in options
            ? options.pageInfo
            : {
                currentPage: 1,
                totalPages: 1,
                totalCount: length,
                openCount: null,
                closedCount: null,
              },
        error: options.error ?? null,
      },
    },
  };
}

/** 未ログインのときに返ると想定しているログイン画面（推測。実物では未確認）。 */
export const LOGIN_PAGE = `<!DOCTYPE html><html><head><meta name="user-login" content=""><title>Sign in to GitHub</title></head>
  <body><form action="/session" accept-charset="UTF-8" method="post">
    <input type="text" name="login" id="login_field"><input type="password" name="password">
  </form></body></html>`;

/** ログインはしているが、JSON ではなくページが返った場合（推測）。 */
export const APP_PAGE = `<!DOCTYPE html><html><head><meta name="user-login" content="octocat"><title>Pull requests</title></head>
  <body><div id="app"></div></body></html>`;
