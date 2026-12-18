// GitHub の PR inbox のエンドポイント（/pulls/inbox/queries）の応答を読む。
// **応答の形に頼る処理はこのファイルだけに置く。** GitHub が形を変えて壊れたら、ここを直す。
// 文字列と数値だけを扱う（chrome.* も DOM も使わない）。受け取った本文は保存もログ出力もしない。
//
// 知っている形（実機の通信で見えたもの、2026-12-18）:
//   { payload: { pullsInboxSurfaceContentRoute: {
//       results: [ { itemType: "pull_request", permalink, repoNameWithOwner, number, title,
//                    author: { displayLogin }, isDraft, commentCount, updatedAt,
//                    taskListItemCount, completeTaskListItemCount, … } ],
//       pageInfo: { currentPage, totalPages, totalCount, … },
//       error: null } } }
// 知らないキーは無視する。欠けたキーがあっても、読める項目だけで行を出す。

import { failure } from "./errors.js";
import { isRecord } from "./pulls.js";

/** @typedef {import("./pulls.js").PullItem} PullItem */
/** @typedef {import("./errors.js").FetchError} FetchError */

/**
 * `fetch` の結果から、判断に要るものだけを抜き出したもの。
 * @typedef {object} RawResponse
 * @property {number} status HTTP ステータス
 * @property {string} url リダイレクトをたどった後の URL
 * @property {string | null} retryAfter `retry-after` ヘッダー
 * @property {string} text 本文
 */

/**
 * 1 区分を読んだ結果。warnings は、読めはしたが怪しい点の説明。
 * @typedef {object} SectionContent
 * @property {number} count GitHub 上の総数。items の数より多いことがある
 * @property {PullItem[]} items
 * @property {string[]} warnings
 */

/** @typedef {{ ok: true, content: SectionContent } | { ok: false, error: FetchError }} SectionResult */

const ORIGIN = "https://github.com";
const CHANGED = "GitHub の応答の形が変わった可能性があります。";
const MAX_DETAIL_LENGTH = 200;

/** PR の URL のパス。`/owner/repo/pull/123`。 */
const PULL_PATH = /^\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\/?$/;
const REPO_NAME = /^[\w.-]+\/[\w.-]+$/;

/**
 * @param {string} text
 * @returns {string}
 */
function clip(text) {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > MAX_DETAIL_LENGTH ? `${oneLine.slice(0, MAX_DETAIL_LENGTH)}…` : oneLine;
}

/**
 * `retry-after` ヘッダー（秒数）を読む。読めなければ null。
 * @param {string | null} header
 * @returns {number | null}
 */
function retrySeconds(header) {
  if (header === null || !/^\s*\d+\s*$/.test(header)) return null;
  return Number(header);
}

/**
 * 回された先の URL が、ログインや再確認の画面かを見る。
 * @param {string} url
 * @returns {"login-required" | "sso-required" | null}
 */
function redirectedTo(url) {
  /** @type {URL} */
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.hostname !== "github.com") return null;
  const path = parsed.pathname;
  // /login（ログイン）、/session・/sessions/…（2 段階認証や端末の確認）。
  if (/^\/(?:login|sessions?)(?:\/|$)/.test(path)) return "login-required";
  if (/^\/(?:orgs|enterprises)\/[^/]+\/sso(?:\/|$)/.test(path)) return "sso-required";
  return null;
}

/**
 * 0 以上の整数ならその値、そうでなければ null。
 * @param {unknown} value
 * @returns {number | null}
 */
function count(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * 開く URL を決める。`permalink` が github.com の PR の URL ならそれを使い、
 * だめならリポジトリ名と番号から組み立てる。どちらもだめなら null（その行は出さない）。
 * @param {Record<string, unknown>} item
 * @returns {{ url: string, repo: string, number: number } | null}
 */
function locate(item) {
  const { permalink, repoNameWithOwner, number } = item;
  if (typeof permalink === "string" && permalink.startsWith(`${ORIGIN}/`)) {
    const match = PULL_PATH.exec(permalink.slice(ORIGIN.length).replace(/[?#].*$/, ""));
    if (match?.[1] && match[2]) {
      const parsed = Number(match[2]);
      return { url: `${ORIGIN}/${match[1]}/pull/${parsed}`, repo: match[1], number: parsed };
    }
  }
  const parsed = count(number);
  if (typeof repoNameWithOwner === "string" && REPO_NAME.test(repoNameWithOwner) && parsed) {
    return {
      url: `${ORIGIN}/${repoNameWithOwner}/pull/${parsed}`,
      repo: repoNameWithOwner,
      number: parsed,
    };
  }
  return null;
}

/**
 * 結果の 1 件を行にする。開く URL が決まらないものは null。
 * `titleHtml` は使わない（HTML を画面に差し込まない）。
 * @param {Record<string, unknown>} item
 * @returns {PullItem | null}
 */
function toPullItem(item) {
  const location = locate(item);
  if (!location) return null;
  const author = isRecord(item.author) ? item.author.displayLogin : null;
  const total = count(item.taskListItemCount);
  const done = count(item.completeTaskListItemCount);
  return {
    ...location,
    title: typeof item.title === "string" ? item.title : "",
    isDraft: item.isDraft === true,
    author: typeof author === "string" ? author : "",
    commentCount: count(item.commentCount),
    updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : "",
    // タスクが 1 つも無い PR には出さない。
    tasks: total !== null && total > 0 ? { done: Math.min(done ?? 0, total), total } : null,
  };
}

/**
 * 応答の `error` を 1 行の説明にする。形は分かっていないので、文字列か `message` を拾い、だめなら JSON のまま。
 * @param {unknown} error
 * @returns {string}
 */
function describeRouteError(error) {
  if (typeof error === "string") return clip(error);
  if (isRecord(error) && typeof error.message === "string") return clip(error.message);
  return clip(JSON.stringify(error) ?? "");
}

/**
 * JSON として読めなかった本文が何だったかを見分ける。
 * @param {string} text
 * @returns {SectionResult}
 */
function notJson(text) {
  if (!/^\s*<(?:!doctype|html)\b/i.test(text)) {
    return failure("shape-changed", "JSON として読めませんでした");
  }
  // ログインフォームがあるか、「誰もログインしていない」と書かれていれば未ログイン。
  const loggedOut =
    /<form\b[^>]*\saction\s*=\s*["']\/session["']/i.test(text) ||
    /<meta\b[^>]*\sname\s*=\s*["']user-login["'][^>]*\scontent\s*=\s*["']["']/i.test(text);
  return failure(loggedOut ? "login-required" : "html-returned");
}

/**
 * 1 区分の応答を解釈する。
 * @param {RawResponse} raw
 * @returns {SectionResult}
 */
export function interpretInboxResponse(raw) {
  const { status } = raw;
  if (status === 429) return failure("rate-limited", "", retrySeconds(raw.retryAfter));

  const redirected = redirectedTo(raw.url);
  if (redirected) return failure(redirected);

  if (status === 401) return failure("login-required");
  if (status === 403) return failure("forbidden");
  if (status === 400 || status === 404 || status === 422) {
    return failure("rejected", `HTTP ${status}`);
  }
  if (status >= 500) return failure("server", `HTTP ${status}`);
  if (status < 200 || status >= 300) return failure("unexpected", `HTTP ${status}`);

  /** @type {unknown} */
  let body;
  try {
    body = JSON.parse(raw.text);
  } catch {
    return notJson(raw.text);
  }

  const route =
    isRecord(body) && isRecord(body.payload) ? body.payload.pullsInboxSurfaceContentRoute : null;
  if (!isRecord(route)) {
    return failure("shape-changed", "payload.pullsInboxSurfaceContentRoute がありません");
  }

  const hasError = route.error !== null && route.error !== undefined;
  const { results } = route;
  if (!Array.isArray(results)) {
    return hasError
      ? failure("github-error", describeRouteError(route.error))
      : failure("shape-changed", "results が配列ではありません");
  }

  /** @type {PullItem[]} */
  const items = [];
  let unread = 0;
  let otherTypes = 0;
  for (const result of results) {
    if (!isRecord(result)) {
      unread += 1;
    } else if (typeof result.itemType === "string" && result.itemType !== "pull_request") {
      // PR 以外の種類（知らない種類を含む）は、PR として出さない。
      otherTypes += 1;
    } else {
      const item = toPullItem(result);
      if (item) items.push(item);
      else unread += 1;
    }
  }

  if (hasError && items.length === 0) {
    return failure("github-error", describeRouteError(route.error));
  }
  if (items.length === 0 && unread > 0) {
    return failure("shape-changed", `${unread} 件の項目を 1 件も読み取れませんでした`);
  }

  /** @type {string[]} */
  const warnings = [];
  if (hasError) {
    warnings.push(`GitHub がエラーも返しました（${describeRouteError(route.error)}）。`);
  }
  if (unread > 0) warnings.push(`${unread} 件の項目を読み取れませんでした。${CHANGED}`);
  if (otherTypes > 0) warnings.push(`PR 以外の項目 ${otherTypes} 件は表示していません。`);

  const pageInfo = isRecord(route.pageInfo) ? route.pageInfo : {};
  const totalCount = count(pageInfo.totalCount);
  const totalPages = count(pageInfo.totalPages);
  if (totalCount === null) {
    warnings.push(`総数（pageInfo.totalCount）を読み取れませんでした。${CHANGED}`);
  } else if (totalCount < items.length) {
    warnings.push(`総数（${totalCount}）より多い ${items.length} 件を読み取りました。${CHANGED}`);
  }
  // 2 ページ目以降は取らない。総数が読めず、ページが複数あることだけ分かるときは、1 件多く数えて
  // 「取り切れていない」ことが見出しで分かるようにする。
  const atLeast = totalPages !== null && totalPages > 1 ? items.length + 1 : items.length;

  return {
    ok: true,
    content: { count: Math.max(totalCount ?? atLeast, items.length), items, warnings },
  };
}
