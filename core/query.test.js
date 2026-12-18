import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRequestBody, buildSearchStrings, GRAPHQL_QUERY, PAGE_SIZE } from "./query.js";

test("自分が出した PR は、開いていてアーカイブされていないものを更新の新しい順に探す", () => {
  const { mine } = buildSearchStrings({ includeTeamReviews: true });
  assert.equal(mine, "is:pr is:open archived:false author:@me sort:updated-desc");
});

test("レビュー依頼は、チーム宛てを含めるなら review-requested を使う", () => {
  const { review } = buildSearchStrings({ includeTeamReviews: true });
  assert.equal(review, "is:pr is:open archived:false review-requested:@me sort:updated-desc");
});

test("レビュー依頼は、チーム宛てを含めないなら user-review-requested を使う", () => {
  const { review } = buildSearchStrings({ includeTeamReviews: false });
  assert.equal(review, "is:pr is:open archived:false user-review-requested:@me sort:updated-desc");
});

test("チーム宛ての設定は、自分が出した PR の検索を変えない", () => {
  assert.equal(
    buildSearchStrings({ includeTeamReviews: true }).mine,
    buildSearchStrings({ includeTeamReviews: false }).mine,
  );
});

test("検索 2 本と利用上限を 1 つのクエリで取る", () => {
  assert.equal(GRAPHQL_QUERY.match(/\bquery\b/g)?.length, 3, "操作は 1 つ（残りは引数名）");
  assert.match(GRAPHQL_QUERY, /mine: search\(type: ISSUE, first: \$first, query: \$mine\)/);
  assert.match(GRAPHQL_QUERY, /review: search\(type: ISSUE, first: \$first, query: \$review\)/);
  assert.match(GRAPHQL_QUERY, /rateLimit \{\s+cost\s+remaining\s+resetAt\s+\}/);
});

test("Draft・レビュー状態・CI を取る", () => {
  for (const field of ["isDraft", "reviewDecision", "statusCheckRollup", "issueCount"]) {
    assert.ok(GRAPHQL_QUERY.includes(field), `${field} を含む`);
  }
});

test("アバターは取らない（通信先を増やさない）", () => {
  assert.ok(!GRAPHQL_QUERY.includes("avatarUrl"));
});

test("クエリの波かっこと丸かっこが釣り合っている", () => {
  /** @param {string} ch */
  const count = (ch) => GRAPHQL_QUERY.split(ch).length - 1;
  assert.equal(count("{"), count("}"));
  assert.equal(count("("), count(")"));
});

test("リクエスト本体は、検索文字列を変数として渡す", () => {
  const body = buildRequestBody({ includeTeamReviews: false });
  assert.equal(body.query, GRAPHQL_QUERY);
  assert.deepEqual(body.variables, {
    ...buildSearchStrings({ includeTeamReviews: false }),
    first: PAGE_SIZE,
  });
  assert.equal(PAGE_SIZE, 30);
});
