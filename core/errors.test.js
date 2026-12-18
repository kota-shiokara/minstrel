import assert from "node:assert/strict";
import { test } from "node:test";
import { affectsAll, describeError, failure } from "./errors.js";

test("失敗は、種類・補足・待ち時間を持つ", () => {
  assert.deepEqual(failure("network"), {
    ok: false,
    error: { kind: "network", detail: "", retryAfterSeconds: null },
  });
  assert.deepEqual(failure("rate-limited", "", 60).error.retryAfterSeconds, 60);
});

test("どの区分でも同じになるはずの失敗は、全体に関わる失敗として扱う", () => {
  for (const kind of /** @type {const} */ ([
    "network",
    "login-required",
    "sso-required",
    "rate-limited",
    "forbidden",
    "html-returned",
  ])) {
    assert.equal(affectsAll(failure(kind).error), true, kind);
  }
});

test("区分ごとに結果が違いうる失敗は、その区分だけの失敗として扱う", () => {
  for (const kind of /** @type {const} */ ([
    "server",
    "rejected",
    "github-error",
    "shape-changed",
    "unexpected",
  ])) {
    assert.equal(affectsAll(failure(kind).error), false, kind);
  }
});

test("未ログインは「ログインしてください」と出し、ログインページへの導線を付ける", () => {
  assert.deepEqual(describeError(failure("login-required").error), {
    text: "github.com にログインしてください。",
    action: "login",
  });
});

test("応答の形が違うときは、その可能性と、何が違ったかを伝える", () => {
  assert.deepEqual(describeError(failure("shape-changed", "results が配列ではありません").error), {
    text: "GitHub の応答の形が変わった可能性があります。（results が配列ではありません）",
    action: null,
  });
});

test("ページが返ったときは、ログイン切れと形の変化の両方の可能性を伝える", () => {
  assert.deepEqual(describeError(failure("html-returned").error), {
    text: "データではなくページが返りました。ログインが切れているか、GitHub の応答の形が変わった可能性があります。",
    action: "inbox",
  });
});

test("導線を付けるのは、github.com を見れば手が打てる失敗だけ", () => {
  for (const kind of /** @type {const} */ (["sso-required", "forbidden", "html-returned"])) {
    assert.equal(describeError(failure(kind).error).action, "inbox", kind);
  }
  for (const kind of /** @type {const} */ ([
    "network",
    "rate-limited",
    "server",
    "rejected",
    "github-error",
    "shape-changed",
    "unexpected",
  ])) {
    assert.equal(describeError(failure(kind).error).action, null, kind);
  }
});

test("補足があれば文言の後ろに添える", () => {
  assert.equal(
    describeError(failure("server", "HTTP 503").error).text,
    "GitHub 側で障害が起きているようです。（HTTP 503）",
  );
  assert.equal(
    describeError(failure("network").error).text,
    "GitHub に接続できませんでした。ネットワークを確認してください。",
  );
});
