import assert from "node:assert/strict";
import { test } from "node:test";
import { failure } from "./errors.js";
import { countLabel, readCache, relativeTime, toCache, toSection } from "./pulls.js";

/**
 * 一覧の 1 行を作る。
 * @param {Partial<import("./pulls.js").PullItem>} [overrides]
 * @returns {import("./pulls.js").PullItem}
 */
function item(overrides = {}) {
  return {
    url: "https://github.com/octocat/hello-world/pull/123",
    repo: "octocat/hello-world",
    number: 123,
    title: "検索を速くする",
    isDraft: false,
    author: "hubot",
    commentCount: 2,
    updatedAt: "2026-12-18T01:00:00Z",
    tasks: { done: 1, total: 3 },
    ...overrides,
  };
}

/**
 * @param {Partial<import("./pulls.js").PullSection>} [overrides]
 * @returns {import("./pulls.js").PullSection}
 */
function section(overrides = {}) {
  return {
    filter: "waiting-for-review",
    title: "レビュー待ち",
    unconfirmed: false,
    count: 1,
    items: [item()],
    warnings: [],
    error: null,
    ...overrides,
  };
}

test("区分の定義と読んだ結果から、表示用の区分を作る", () => {
  const def = { filter: "waiting-for-review", title: "レビュー待ち" };
  const content = { count: 5, items: [item()], warnings: ["注意"] };
  assert.deepEqual(toSection(def, { ok: true, content }), {
    filter: "waiting-for-review",
    title: "レビュー待ち",
    unconfirmed: false,
    count: 5,
    items: [item()],
    warnings: ["注意"],
    error: null,
  });
});

test("失敗した区分は、失敗を持った空の区分になる。未確認の印は引き継ぐ", () => {
  const def = { filter: "your-drafts", title: "下書き", unconfirmed: true };
  const result = failure("rejected", "HTTP 404");
  assert.deepEqual(toSection(def, result), {
    filter: "your-drafts",
    title: "下書き",
    unconfirmed: true,
    count: 0,
    items: [],
    warnings: [],
    error: result.error,
  });
});

test("件数は見出しの横に出す形にする", () => {
  assert.equal(countLabel(section({ count: 0, items: [] })), "(0)");
  assert.equal(countLabel(section()), "(1)");
});

test("取り切れていないときは、表示している件数も添える", () => {
  assert.equal(countLabel(section({ count: 42 })), "(42・うち 1 件を表示)");
});

test("失敗した区分には件数を出さない", () => {
  const { error } = failure("server");
  assert.equal(countLabel(section({ count: 0, items: [], error })), "");
});

test("更新日時は、今からどれくらい前かで出す", () => {
  const now = Date.parse("2026-12-18T12:00:00+09:00");
  assert.equal(relativeTime("2026-12-18T11:59:40+09:00", now), "たった今");
  assert.equal(relativeTime("2026-12-18T11:15:00+09:00", now), "45 分前");
  assert.equal(relativeTime("2026-12-18T09:00:00+09:00", now), "3 時間前");
  assert.equal(relativeTime("2026-12-16T12:00:00+09:00", now), "2 日前");
  assert.equal(
    relativeTime("2026-12-18T03:00:00Z", now),
    "たった今",
    "時差の表記が違っても同じ時刻",
  );
});

test("読めない日時や、少し先の日時でもおかしな表示にしない", () => {
  const now = Date.parse("2026-12-18T12:00:00+09:00");
  assert.equal(relativeTime("", now), "");
  assert.equal(relativeTime("not a date", now), "");
  assert.equal(relativeTime("2026-12-18T12:00:30+09:00", now), "たった今");
});

test("保存した前回の結果を読み戻せる", () => {
  const data = { sections: [section(), section({ filter: "needs-action", title: "対応が必要" })] };
  const saved = JSON.parse(JSON.stringify(toCache(data, 1000)));
  assert.deepEqual(readCache(saved), { fetchedAt: 1000, data });
});

test("保存するとき、失敗した区分は残さない", () => {
  const failed = section({ filter: "x", count: 0, items: [], error: failure("server").error });
  const saved = toCache({ sections: [section(), failed] }, 1);
  assert.deepEqual(
    saved.data.sections.map((s) => s.filter),
    ["waiting-for-review"],
  );
});

test("形の違う保存物は捨てる（古い版の保存物を含む）", () => {
  assert.equal(readCache(undefined), null);
  assert.equal(readCache({ fetchedAt: "x", data: { sections: [] } }), null);
  const old = { mine: { count: 0, items: [] }, review: { count: 0, items: [] }, viewerLogin: "" };
  assert.equal(readCache({ fetchedAt: 1, data: old }), null);
  const broken = section({
    items: [/** @type {never} */ ({ url: "https://github.com/o/r/pull/1" })],
  });
  assert.equal(readCache({ fetchedAt: 1, data: { sections: [broken] } }), null);
  const elsewhere = section({ items: [item({ url: "https://example.com/o/r/pull/1" })] });
  assert.equal(readCache({ fetchedAt: 1, data: { sections: [elsewhere] } }), null);
  const withError = section({ error: failure("server").error });
  assert.equal(readCache({ fetchedAt: 1, data: { sections: [withError] } }), null);
});
