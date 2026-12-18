// どの区分を、どの URL から取るか（docs/design.md 5章の 2026-12-18 の追記）。
//
// 取りに行くのは、GitHub の PR inbox（https://github.com/pulls/inbox）の画面が自分で使っている
// 内部のエンドポイント。**公開された API ではない**ので、予告なく変わる。変わったら直す。

/**
 * サイドパネルに出す 1 区分。
 * @typedef {object} SectionDef
 * @property {string} filter エンドポイントの `filter` に渡す値。区分の識別子も兼ねる
 * @property {string} title 見出し
 * @property {boolean} [unconfirmed] 実機で確かめていない値。見出しに「未確認」と出す
 */

/**
 * 表示する区分の一覧。**区分を足す・外す・並べ替えるのはここ。** 1 区分につき 1 リクエスト。
 *
 * いま並んでいるのは、実機の通信で `filter` の値を確かめられたものだけ（2026-12-18）。
 * 値が確定していない区分（下書き、自分へのレビュー依頼）は入れていない。確定したら 1 行足す:
 *
 *   { filter: "<確かめた値>", title: "レビュー依頼" },
 *
 * 確かめる前に試すなら `unconfirmed: true` を付ける。その区分が失敗しても、ほかの区分は出る。
 * @type {readonly Readonly<SectionDef>[]}
 */
export const SECTIONS = Object.freeze([
  Object.freeze({ filter: "needs-action", title: "対応が必要" }),
  Object.freeze({ filter: "waiting-for-review", title: "レビュー待ち" }),
  Object.freeze({ filter: "ready-to-merge", title: "マージできる" }),
]);

/** 区分ごとの一覧を返すエンドポイント。 */
export const INBOX_ENDPOINT = "https://github.com/pulls/inbox/queries";

/** 人が見る inbox のページ（確かめるときに開く）。 */
export const INBOX_PAGE = "https://github.com/pulls/inbox";

/**
 * `max_pr_age` に渡す値。実機で見えたのは `1m` だけで、ほかに取れる値は分かっていない
 *（「1 か月」の意味だと思われるが未確認）。
 */
export const MAX_PR_AGE = "1m";

/**
 * 送るヘッダー。GitHub の画面が送っていたもののうち、固定の 3 つ。
 * `x-github-client-version`（GitHub のビルドごとに変わる値）は送らない。固定値を埋めるとすぐ古くなるため。
 * @type {Readonly<Record<string, string>>}
 */
export const INBOX_HEADERS = Object.freeze({
  Accept: "application/json",
  "X-Requested-With": "XMLHttpRequest",
  "GitHub-Verified-Fetch": "true",
});

/**
 * 1 区分を取る URL。
 * @param {string} filter
 * @returns {string}
 */
export function buildInboxUrl(filter) {
  const params = new URLSearchParams({ filter, max_pr_age: MAX_PR_AGE });
  return `${INBOX_ENDPOINT}?${params}`;
}
