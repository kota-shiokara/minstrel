import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeCollapsed, sectionBadge, toggleCollapsed } from "./collapse.js";
import { failure } from "./errors.js";

const FILTERS = ["needs-action", "waiting-for-review", "ready-to-merge"];

/**
 * @param {Partial<import("./pulls.js").PullSection>} [overrides]
 * @returns {import("./pulls.js").PullSection}
 */
function section(overrides = {}) {
  return {
    filter: "waiting-for-review",
    title: "レビュー待ち",
    unconfirmed: false,
    count: 0,
    items: [],
    warnings: [],
    error: null,
    ...overrides,
  };
}

test("既定は全部開いた状態", () => {
  assert.deepEqual(normalizeCollapsed(undefined, FILTERS), []);
  assert.deepEqual(normalizeCollapsed(null, FILTERS), []);
  assert.deepEqual(normalizeCollapsed("needs-action", FILTERS), []);
  assert.deepEqual(normalizeCollapsed({ "needs-action": true }, FILTERS), []);
});

test("保存されていた状態を読み戻す。並びは区分の一覧の順にそろえる", () => {
  assert.deepEqual(normalizeCollapsed(["ready-to-merge", "needs-action"], FILTERS), [
    "needs-action",
    "ready-to-merge",
  ]);
});

test("一覧から無くなった区分の状態・文字列でない値・重複は読み捨てる", () => {
  const raw = ["gone", "needs-action", 1, null, "needs-action", { filter: "ready-to-merge" }];
  assert.deepEqual(normalizeCollapsed(raw, FILTERS), ["needs-action"]);
});

test("区分の一覧に同じ filter が重なっていても、状態は 1 つ", () => {
  assert.deepEqual(normalizeCollapsed(["a"], ["a", "b", "a"]), ["a"]);
});

test("開いている区分を切り替えると閉じ、もう一度で開く", () => {
  const closed = toggleCollapsed([], "waiting-for-review", FILTERS);
  assert.deepEqual(closed, ["waiting-for-review"]);
  assert.deepEqual(toggleCollapsed(closed, "waiting-for-review", FILTERS), []);
});

test("切り替えは、ほかの区分の状態を変えない。元の並びも変えない", () => {
  const before = Object.freeze(["ready-to-merge"]);
  assert.deepEqual(toggleCollapsed(before, "needs-action", FILTERS), [
    "needs-action",
    "ready-to-merge",
  ]);
  assert.deepEqual(before, ["ready-to-merge"]);
});

test("一覧に無い区分を切り替えようとしても、何も変えない（古い値はこのとき落ちる）", () => {
  assert.deepEqual(toggleCollapsed(["needs-action", "gone"], "gone", FILTERS), ["needs-action"]);
});

test("見出しの印: 失敗した区分は「取得失敗」、注意書きがあれば「注意あり」、どちらも無ければ出さない", () => {
  assert.equal(sectionBadge(section()), null);
  assert.deepEqual(sectionBadge(section({ warnings: ["x"] })), {
    kind: "warning",
    text: "注意あり",
  });
  assert.deepEqual(sectionBadge(section({ error: failure("server").error })), {
    kind: "error",
    text: "取得失敗",
  });
});
