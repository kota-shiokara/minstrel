import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ciLabel,
  countLabel,
  readCache,
  reviewLabel,
  toCiState,
  toPanelData,
  toPullItem,
  toReviewState,
} from "./pulls.js";

/**
 * GraphQL が返す PR の 1 件を作る。
 * @param {Record<string, unknown>} [overrides]
 * @returns {Record<string, unknown>}
 */
function node(overrides = {}) {
  return {
    number: 123,
    title: "検索を速くする",
    url: "https://github.com/owner/repo/pull/123",
    isDraft: false,
    updatedAt: "2026-12-18T01:00:00Z",
    repository: { nameWithOwner: "owner/repo" },
    author: { login: "alice" },
    reviewDecision: "APPROVED",
    commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
    ...overrides,
  };
}

test("reviewDecision を表示用の状態にする", () => {
  assert.equal(toReviewState("APPROVED"), "approved");
  assert.equal(toReviewState("CHANGES_REQUESTED"), "changes-requested");
  assert.equal(toReviewState("REVIEW_REQUIRED"), "review-required");
});

test("reviewDecision が null や知らない値なら、レビュー状態なし", () => {
  assert.equal(toReviewState(null), "none");
  assert.equal(toReviewState(undefined), "none");
  assert.equal(toReviewState("SOMETHING_NEW"), "none");
});

test("statusCheckRollup の state を表示用の状態にする", () => {
  assert.equal(toCiState("SUCCESS"), "success");
  assert.equal(toCiState("FAILURE"), "failure");
  assert.equal(toCiState("ERROR"), "failure");
  assert.equal(toCiState("PENDING"), "pending");
  assert.equal(toCiState("EXPECTED"), "pending");
});

test("CI が無い・知らない値なら、CI 状態なし", () => {
  assert.equal(toCiState(null), "none");
  assert.equal(toCiState("SOMETHING_NEW"), "none");
});

test("状態の表示名。「なし」は何も出さない", () => {
  assert.equal(reviewLabel("approved"), "承認済み");
  assert.equal(reviewLabel("changes-requested"), "変更要求");
  assert.equal(reviewLabel("review-required"), "レビュー待ち");
  assert.equal(reviewLabel("none"), "");
  assert.equal(ciLabel("success"), "CI 成功");
  assert.equal(ciLabel("failure"), "CI 失敗");
  assert.equal(ciLabel("pending"), "CI 実行中");
  assert.equal(ciLabel("none"), "");
});

test("PR の 1 件を行にする", () => {
  assert.deepEqual(toPullItem(node()), {
    url: "https://github.com/owner/repo/pull/123",
    repo: "owner/repo",
    number: 123,
    title: "検索を速くする",
    isDraft: false,
    author: "alice",
    updatedAt: "2026-12-18T01:00:00Z",
    review: "approved",
    ci: "success",
  });
});

test("Draft はそのまま行に持つ", () => {
  assert.equal(toPullItem(node({ isDraft: true }))?.isDraft, true);
});

test("CI の無い PR（statusCheckRollup が null、コミットが空）は CI 状態なし", () => {
  const noRollup = node({ commits: { nodes: [{ commit: { statusCheckRollup: null } }] } });
  assert.equal(toPullItem(noRollup)?.ci, "none");
  assert.equal(toPullItem(node({ commits: { nodes: [] } }))?.ci, "none");
  assert.equal(toPullItem(node({ commits: null }))?.ci, "none");
});

test("作者のアカウントが消えている PR は ghost とする", () => {
  assert.equal(toPullItem(node({ author: null }))?.author, "ghost");
});

test("PR として読めない検索結果は行にしない", () => {
  assert.equal(toPullItem(null), null);
  assert.equal(toPullItem({}), null);
  assert.equal(toPullItem("x"), null);
  assert.equal(toPullItem(node({ url: undefined })), null);
});

test("応答の data を 2 区分にする。並び順は GitHub が返した順のまま", () => {
  const data = toPanelData({
    viewer: { login: "me" },
    mine: { issueCount: 2, nodes: [node({ number: 2 }), node({ number: 1 })] },
    review: { issueCount: 1, nodes: [node({ number: 9, reviewDecision: null })] },
    rateLimit: { cost: 1, remaining: 4990, resetAt: "2026-12-18T02:00:00Z" },
  });
  assert.equal(data.viewerLogin, "me");
  assert.equal(data.mine.count, 2);
  assert.deepEqual(
    data.mine.items.map((item) => item.number),
    [2, 1],
  );
  assert.equal(data.review.count, 1);
  assert.equal(data.review.items[0]?.review, "none");
  assert.deepEqual(data.rateLimit, { remaining: 4990, resetAt: "2026-12-18T02:00:00Z" });
});

test("読めない検索結果は飛ばし、件数は GitHub の総数を使う", () => {
  const data = toPanelData({
    mine: { issueCount: 42, nodes: [node(), null, {}] },
    review: { issueCount: 0, nodes: [] },
  });
  assert.equal(data.mine.items.length, 1);
  assert.equal(data.mine.count, 42);
  assert.equal(data.review.count, 0);
});

test("欠けた応答は空として扱う", () => {
  const empty = { count: 0, items: [] };
  assert.deepEqual(toPanelData(null), {
    mine: empty,
    review: empty,
    viewerLogin: "",
    rateLimit: null,
  });
  assert.deepEqual(toPanelData({ mine: null }).mine, empty);
});

test("件数は見出しの横に出す形にする", () => {
  const item = toPullItem(node());
  assert.ok(item);
  assert.equal(countLabel({ count: 0, items: [] }), "(0)");
  assert.equal(countLabel({ count: 1, items: [item] }), "(1)");
});

test("取り切れていないときは、表示している件数も添える", () => {
  const item = toPullItem(node());
  assert.ok(item);
  assert.equal(countLabel({ count: 42, items: [item] }), "(42・うち 1 件を表示)");
});

test("保存した前回の結果を読み戻せる", () => {
  const data = toPanelData({
    viewer: { login: "me" },
    mine: { issueCount: 1, nodes: [node()] },
    review: { issueCount: 0, nodes: [] },
    rateLimit: { remaining: 10, resetAt: "" },
  });
  const restored = readCache(JSON.parse(JSON.stringify({ fetchedAt: 1000, data })));
  assert.deepEqual(restored, { fetchedAt: 1000, data: { ...data, rateLimit: null } });
});

test("形の違う保存物は捨てる", () => {
  assert.equal(readCache(undefined), null);
  assert.equal(readCache({ fetchedAt: "x", data: {} }), null);
  assert.equal(readCache({ fetchedAt: 1, data: { mine: {}, review: {}, viewerLogin: "" } }), null);
  const broken = { count: 1, items: [{ url: "https://github.com/o/r/pull/1" }] };
  const ok = { count: 0, items: [] };
  assert.equal(
    readCache({ fetchedAt: 1, data: { mine: broken, review: ok, viewerLogin: "" } }),
    null,
  );
  const badState = toPullItem(node());
  assert.ok(badState);
  const withBadState = { count: 1, items: [{ ...badState, ci: "unknown" }] };
  assert.equal(
    readCache({ fetchedAt: 1, data: { mine: withBadState, review: ok, viewerLogin: "" } }),
    null,
  );
});
