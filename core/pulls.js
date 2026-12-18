// GraphQL の応答（data）を、サイドパネルに出す形へ変換する（docs/design.md 4・5章）。

/** @typedef {"approved" | "changes-requested" | "review-required" | "none"} ReviewState */
/** @typedef {"success" | "failure" | "pending" | "none"} CiState */

/**
 * 一覧の 1 行。
 * @typedef {object} PullItem
 * @property {string} url PR の URL
 * @property {string} repo `owner/repo`
 * @property {number} number
 * @property {string} title
 * @property {boolean} isDraft
 * @property {string} author 作者のログイン名
 * @property {string} updatedAt ISO 8601
 * @property {ReviewState} review
 * @property {CiState} ci
 */

/**
 * 一覧の 1 区分。count は GitHub 上の総数で、items の数より多いことがある。
 * @typedef {object} PullSection
 * @property {number} count
 * @property {PullItem[]} items
 */

/**
 * @typedef {object} RateLimit
 * @property {number} remaining
 * @property {string} resetAt ISO 8601
 */

/**
 * サイドパネルに出すデータ全体。
 * @typedef {object} PanelData
 * @property {PullSection} mine 自分が出した PR
 * @property {PullSection} review レビュー依頼
 * @property {string} viewerLogin トークンの持ち主。取れなければ空文字
 * @property {RateLimit | null} rateLimit
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * `reviewDecision` を表示用の状態にする。
 * null（レビュー必須でないリポジトリなど）や知らない値は「なし」。
 * @param {unknown} decision
 * @returns {ReviewState}
 */
export function toReviewState(decision) {
  switch (decision) {
    case "APPROVED":
      return "approved";
    case "CHANGES_REQUESTED":
      return "changes-requested";
    case "REVIEW_REQUIRED":
      return "review-required";
    default:
      return "none";
  }
}

/**
 * `statusCheckRollup.state` を表示用の状態にする。
 * CI が無い（null）・知らない値は「なし」。
 * @param {unknown} state
 * @returns {CiState}
 */
export function toCiState(state) {
  switch (state) {
    case "SUCCESS":
      return "success";
    case "FAILURE":
    case "ERROR":
      return "failure";
    case "PENDING":
    case "EXPECTED":
      return "pending";
    default:
      return "none";
  }
}

/** @type {Record<ReviewState, string>} */
const REVIEW_LABELS = {
  approved: "承認済み",
  "changes-requested": "変更要求",
  "review-required": "レビュー待ち",
  none: "",
};

/** @type {Record<CiState, string>} */
const CI_LABELS = {
  success: "CI 成功",
  failure: "CI 失敗",
  pending: "CI 実行中",
  none: "",
};

/**
 * レビュー状態の表示名。「なし」は空文字（何も出さない）。
 * @param {ReviewState} state
 * @returns {string}
 */
export function reviewLabel(state) {
  return REVIEW_LABELS[state];
}

/**
 * CI 状態の表示名。「なし」は空文字（何も出さない）。
 * @param {CiState} state
 * @returns {string}
 */
export function ciLabel(state) {
  return CI_LABELS[state];
}

/**
 * 最新コミットの CI の state を取り出す。無ければ null。
 * @param {unknown} commits
 * @returns {unknown}
 */
function rollupState(commits) {
  if (!isRecord(commits) || !Array.isArray(commits.nodes)) return null;
  const last = commits.nodes.at(-1);
  if (!isRecord(last) || !isRecord(last.commit)) return null;
  const rollup = last.commit.statusCheckRollup;
  return isRecord(rollup) ? rollup.state : null;
}

/**
 * 検索結果の 1 件を行にする。PR として読めないもの（null、空のオブジェクトなど）は null。
 * @param {unknown} node
 * @returns {PullItem | null}
 */
export function toPullItem(node) {
  if (!isRecord(node)) return null;
  const { url, number, title } = node;
  if (typeof url !== "string" || typeof number !== "number" || typeof title !== "string") {
    return null;
  }
  const repo = isRecord(node.repository) ? node.repository.nameWithOwner : null;
  // 作者のアカウントが消えていると author は null になる。GitHub の表示に合わせて ghost とする。
  const author = isRecord(node.author) ? node.author.login : null;
  return {
    url,
    repo: typeof repo === "string" ? repo : "",
    number,
    title,
    isDraft: node.isDraft === true,
    author: typeof author === "string" ? author : "ghost",
    updatedAt: typeof node.updatedAt === "string" ? node.updatedAt : "",
    review: toReviewState(node.reviewDecision),
    ci: toCiState(rollupState(node.commits)),
  };
}

/**
 * @param {unknown} search
 * @returns {PullSection}
 */
function toSection(search) {
  if (!isRecord(search)) return { count: 0, items: [] };
  const nodes = Array.isArray(search.nodes) ? search.nodes : [];
  /** @type {PullItem[]} */
  const items = [];
  for (const node of nodes) {
    const item = toPullItem(node);
    if (item) items.push(item);
  }
  // 並び順は GitHub の検索（sort:updated-desc）のまま。ここでは並べ替えない。
  const count = typeof search.issueCount === "number" ? search.issueCount : items.length;
  return { count: Math.max(count, items.length), items };
}

/**
 * @param {unknown} rateLimit
 * @returns {RateLimit | null}
 */
function toRateLimit(rateLimit) {
  if (!isRecord(rateLimit) || typeof rateLimit.remaining !== "number") return null;
  return {
    remaining: rateLimit.remaining,
    resetAt: typeof rateLimit.resetAt === "string" ? rateLimit.resetAt : "",
  };
}

/**
 * GraphQL の応答の `data` を表示用データにする。欠けている部分は空として扱う。
 * @param {unknown} data
 * @returns {PanelData}
 */
export function toPanelData(data) {
  const root = isRecord(data) ? data : {};
  const login = isRecord(root.viewer) ? root.viewer.login : null;
  return {
    mine: toSection(root.mine),
    review: toSection(root.review),
    viewerLogin: typeof login === "string" ? login : "",
    rateLimit: toRateLimit(root.rateLimit),
  };
}

/**
 * 見出しの横に出す件数。取り切れていないときは、そのことが分かる形にする。
 * @param {PullSection} section
 * @returns {string}
 */
export function countLabel(section) {
  return section.count > section.items.length
    ? `(${section.count}・うち ${section.items.length} 件を表示)`
    : `(${section.count})`;
}

/**
 * 保存しておいた前回の結果を読み戻す。形が違えば null（古い版の保存物などを捨てる）。
 * @param {unknown} raw
 * @returns {{ fetchedAt: number, data: PanelData } | null}
 */
export function readCache(raw) {
  if (!isRecord(raw) || typeof raw.fetchedAt !== "number" || !isRecord(raw.data)) return null;
  const { mine, review, viewerLogin } = raw.data;
  if (!isSection(mine) || !isSection(review) || typeof viewerLogin !== "string") return null;
  return { fetchedAt: raw.fetchedAt, data: { mine, review, viewerLogin, rateLimit: null } };
}

/**
 * @param {unknown} value
 * @returns {value is PullSection}
 */
function isSection(value) {
  return (
    isRecord(value) &&
    typeof value.count === "number" &&
    Array.isArray(value.items) &&
    value.items.every(isPullItem)
  );
}

/**
 * @param {unknown} value
 * @returns {value is PullItem}
 */
function isPullItem(value) {
  return (
    isRecord(value) &&
    typeof value.url === "string" &&
    typeof value.repo === "string" &&
    typeof value.number === "number" &&
    typeof value.title === "string" &&
    typeof value.isDraft === "boolean" &&
    typeof value.author === "string" &&
    typeof value.updatedAt === "string" &&
    typeof value.review === "string" &&
    reviewLabel(/** @type {ReviewState} */ (value.review)) !== undefined &&
    typeof value.ci === "string" &&
    ciLabel(/** @type {CiState} */ (value.ci)) !== undefined
  );
}
