import assert from "node:assert/strict";
import { test } from "node:test";
import { describeError, describeWarning, interpretResponse } from "./errors.js";

/**
 * @param {Partial<import("./errors.js").RawResponse>} overrides
 * @returns {import("./errors.js").RawResponse}
 */
function response(overrides) {
  return { status: 200, rateRemaining: null, retryAfter: null, body: null, ...overrides };
}

/**
 * @param {import("./errors.js").Interpreted} result
 * @returns {import("./errors.js").FetchError}
 */
function errorOf(result) {
  assert.equal(result.ok, false);
  if (result.ok) throw new Error("失敗のはず");
  return result.error;
}

test("データが返れば成功", () => {
  const data = { mine: { issueCount: 0, nodes: [] } };
  assert.deepEqual(interpretResponse(response({ body: { data } })), {
    ok: true,
    data,
    warning: "",
  });
});

test("データと errors が両方返ったら、取れた分は成功として扱い、警告を付ける", () => {
  const body = {
    data: { mine: { issueCount: 1, nodes: [] } },
    errors: [{ type: "FORBIDDEN", message: "Resource not accessible by personal access token" }],
  };
  const result = interpretResponse(response({ body }));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.warning, "Resource not accessible by personal access token");
});

test("401 はトークンが無効か期限切れ", () => {
  const error = errorOf(interpretResponse(response({ status: 401, body: { message: "Bad" } })));
  assert.equal(error.kind, "unauthorized");
});

test("403 で残りが 0 なら利用上限", () => {
  const result = interpretResponse(response({ status: 403, rateRemaining: "0" }));
  assert.equal(errorOf(result).kind, "rate-limited");
});

test("403 で retry-after が付いていれば利用上限（二次的な上限）", () => {
  const result = interpretResponse(response({ status: 403, retryAfter: "60" }));
  assert.equal(errorOf(result).kind, "rate-limited");
});

test("403 でヘッダーが読めなくても、本文が rate limit と言っていれば利用上限", () => {
  const body = { message: "API rate limit exceeded for user ID 1." };
  assert.equal(errorOf(interpretResponse(response({ status: 403, body }))).kind, "rate-limited");
});

test("429 は利用上限", () => {
  assert.equal(errorOf(interpretResponse(response({ status: 429 }))).kind, "rate-limited");
});

test("それ以外の 403 は権限不足。GitHub の説明を添える", () => {
  const body = { message: "Resource protected by organization SAML enforcement." };
  const error = errorOf(interpretResponse(response({ status: 403, rateRemaining: "4000", body })));
  assert.equal(error.kind, "forbidden");
  assert.equal(error.detail, "Resource protected by organization SAML enforcement.");
});

test("5xx は GitHub 側の障害", () => {
  assert.equal(errorOf(interpretResponse(response({ status: 502 }))).kind, "server");
});

test("その他のステータスは予期しない応答", () => {
  const error = errorOf(interpretResponse(response({ status: 404 })));
  assert.equal(error.kind, "unexpected");
  assert.equal(error.detail, "HTTP 404");
});

test("200 でも errors に RATE_LIMITED があれば利用上限", () => {
  const body = { errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] };
  assert.equal(errorOf(interpretResponse(response({ body }))).kind, "rate-limited");
});

test("200 でデータが無く errors だけなら、問い合わせの失敗。説明を添える", () => {
  const body = { errors: [{ message: "Field 'x' doesn't exist on type 'PullRequest'" }] };
  const error = errorOf(interpretResponse(response({ body })));
  assert.equal(error.kind, "graphql");
  assert.equal(error.detail, "Field 'x' doesn't exist on type 'PullRequest'");
});

test("200 で本文が読めなければ予期しない応答", () => {
  assert.equal(errorOf(interpretResponse(response({ body: null }))).kind, "unexpected");
  assert.equal(errorOf(interpretResponse(response({ body: { data: null } }))).kind, "unexpected");
});

test("長い説明は 1 行に詰めて切る", () => {
  const body = { message: `a\n  b ${"x".repeat(500)}` };
  const { detail } = errorOf(interpretResponse(response({ status: 403, body })));
  assert.ok(detail.startsWith("a b xxx"));
  assert.equal(detail.length, 201);
  assert.ok(detail.endsWith("…"));
});

test("トークンを直せば解決しうる失敗には、設定への導線を出す", () => {
  for (const kind of /** @type {const} */ (["no-token", "unauthorized", "forbidden"])) {
    assert.equal(describeError({ kind, detail: "" }).offerSettings, true, kind);
  }
  for (const kind of /** @type {const} */ ([
    "network",
    "rate-limited",
    "server",
    "graphql",
    "unexpected",
  ])) {
    assert.equal(describeError({ kind, detail: "" }).offerSettings, false, kind);
  }
});

test("401 は「無効か期限切れ」と出し、GitHub の説明は足さない", () => {
  const { text } = describeError({ kind: "unauthorized", detail: "Bad credentials" });
  assert.equal(text, "トークンが無効か、期限が切れています。設定で貼り直してください。");
});

test("説明があれば文言の後ろに添える", () => {
  const { text } = describeError({ kind: "forbidden", detail: "SAML" });
  assert.equal(text, "トークンの権限が足りないか、組織がこのトークンを許可していません。（SAML）");
  assert.equal(
    describeError({ kind: "network", detail: "" }).text,
    "GitHub に接続できませんでした。ネットワークを確認してください。",
  );
});

test("一部が欠けたときの文言", () => {
  assert.equal(describeWarning("x"), "一部の情報を取得できませんでした（x）");
});
