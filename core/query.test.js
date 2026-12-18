import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildInboxUrl,
  INBOX_ENDPOINT,
  INBOX_HEADERS,
  INBOX_PAGE,
  MAX_PR_AGE,
  SECTIONS,
} from "./query.js";

test("既定の区分は、実機で filter の値を確かめられた 3 つだけ", () => {
  assert.deepEqual(
    SECTIONS.map((section) => section.filter),
    ["needs-action", "waiting-for-review", "ready-to-merge"],
  );
});

test("確かめていない区分を既定に入れるなら、未確認の印を付ける", () => {
  const confirmed = new Set(["needs-action", "waiting-for-review", "ready-to-merge"]);
  for (const section of SECTIONS) {
    if (!confirmed.has(section.filter)) assert.equal(section.unconfirmed, true, section.filter);
  }
});

test("区分には見出しがあり、filter は重複しない", () => {
  for (const section of SECTIONS) assert.ok(section.title.length > 0, section.filter);
  assert.equal(new Set(SECTIONS.map((section) => section.filter)).size, SECTIONS.length);
});

test("取りに行くのは github.com の PR inbox のエンドポイント", () => {
  assert.equal(INBOX_ENDPOINT, "https://github.com/pulls/inbox/queries");
  assert.equal(INBOX_PAGE, "https://github.com/pulls/inbox");
  assert.equal(
    buildInboxUrl("waiting-for-review"),
    "https://github.com/pulls/inbox/queries?filter=waiting-for-review&max_pr_age=1m",
  );
});

test("URL には filter と max_pr_age のほかに何も付けない（個人の情報を載せない）", () => {
  for (const section of SECTIONS) {
    const parsed = new URL(buildInboxUrl(section.filter));
    assert.equal(parsed.origin + parsed.pathname, INBOX_ENDPOINT);
    assert.deepEqual([...parsed.searchParams.keys()], ["filter", "max_pr_age"]);
    assert.equal(parsed.searchParams.get("filter"), section.filter);
    assert.equal(parsed.searchParams.get("max_pr_age"), MAX_PR_AGE);
  }
});

test("filter の値は URL 用に符号化する", () => {
  assert.equal(new URL(buildInboxUrl("a b&c=d")).searchParams.get("filter"), "a b&c=d");
});

test("送るヘッダーは固定の 3 つ。ビルドごとに変わる値や認証の値は入れない", () => {
  assert.deepEqual(
    Object.keys(INBOX_HEADERS).map((name) => name.toLowerCase()),
    ["accept", "x-requested-with", "github-verified-fetch"],
  );
  assert.equal(INBOX_HEADERS.Accept, "application/json");
});
