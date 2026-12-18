// GitHub GraphQL に送るリクエストを組み立てる（docs/design.md 5章）。
// 検索 2 本を 1 クエリにまとめ、Draft・レビュー状態・CI まで一度に取る。

/** 1 区分あたりに取る件数。これを超えた分は件数だけ分かる。 */
export const PAGE_SIZE = 30;

/**
 * 検索の条件。
 * @typedef {object} QueryOptions
 * @property {boolean} includeTeamReviews 自分が所属するチーム宛てのレビュー依頼も含めるか
 */

/**
 * 2 区分の検索文字列を作る。
 * @param {QueryOptions} options
 * @returns {{ mine: string, review: string }}
 */
export function buildSearchStrings(options) {
  const common = "is:pr is:open archived:false";
  const reviewQualifier = options.includeTeamReviews ? "review-requested" : "user-review-requested";
  return {
    mine: `${common} author:@me sort:updated-desc`,
    review: `${common} ${reviewQualifier}:@me sort:updated-desc`,
  };
}

/** 検索文字列は変数で渡すので、クエリ本体は固定。 */
export const GRAPHQL_QUERY = `query MinstrelPulls($mine: String!, $review: String!, $first: Int!) {
  viewer {
    login
  }
  mine: search(type: ISSUE, first: $first, query: $mine) {
    issueCount
    nodes {
      ...Pr
    }
  }
  review: search(type: ISSUE, first: $first, query: $review) {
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
  }
  reviewDecision
  commits(last: 1) {
    nodes {
      commit {
        statusCheckRollup {
          state
        }
      }
    }
  }
}`;

/**
 * POST する JSON の中身を作る。
 * @param {QueryOptions} options
 * @returns {{ query: string, variables: { mine: string, review: string, first: number } }}
 */
export function buildRequestBody(options) {
  const { mine, review } = buildSearchStrings(options);
  return { query: GRAPHQL_QUERY, variables: { mine, review, first: PAGE_SIZE } };
}
