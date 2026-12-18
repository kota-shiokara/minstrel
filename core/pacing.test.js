import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_BLOCK_MS,
  decideFetch,
  finished,
  MAX_BLOCK_MS,
  MIN_GAP_MS,
  NO_PACING,
  normalizePacing,
  refreshButton,
  resultLabel,
  started,
} from "./pacing.js";

const MIN = 60_000;
const T0 = 1_000_000_000;
const clock = (/** @type {number} */ ms) => `t+${Math.round((ms - T0) / 1000)}s`;

/** @param {Partial<import("./pacing.js").Pacing>} [over] */
const pacing = (over = {}) => ({ ...NO_PACING, ...over });

/** @param {Partial<Parameters<typeof decideFetch>[0]>} over */
const decide = (over) =>
  decideFetch({
    pacing: pacing(),
    hasResult: true,
    intervalMinutes: 3,
    now: T0,
    manual: false,
    ...over,
  });

/** @type {import("./errors.js").FetchError} */
const networkError = { kind: "network", detail: "", retryAfterSeconds: null };

test("記録も前回の結果も無ければ（初回・Chrome 再起動直後）、開いたときに取る", () => {
  assert.deepEqual(decide({ hasResult: false }), { fetch: true });
});

test("前回の取得から間隔がたっていなければ、開いても取らない。次は「前回 + 間隔」", () => {
  const p = pacing({ startedAt: T0 - 61_000, finishedAt: T0 - 60_000 });
  assert.deepEqual(decide({ pacing: p }), { fetch: false, reason: "fresh", at: T0 + 2 * MIN });
});

test("間隔ちょうど、または過ぎていれば取る", () => {
  const p = pacing({ startedAt: T0 - 3 * MIN - 1000, finishedAt: T0 - 3 * MIN });
  assert.deepEqual(decide({ pacing: p }), { fetch: true });
  assert.deepEqual(decide({ pacing: p, now: T0 + 10 * MIN }), { fetch: true });
});

test("間隔の設定を変えたら、次の時刻もその場で変わる", () => {
  const p = pacing({ startedAt: T0 - 2 * MIN, finishedAt: T0 - 2 * MIN });
  assert.deepEqual(decide({ pacing: p, intervalMinutes: 1 }), { fetch: true });
  assert.deepEqual(decide({ pacing: p, intervalMinutes: 10 }), {
    fetch: false,
    reason: "fresh",
    at: T0 + 8 * MIN,
  });
});

test("結果を持っていなくても、取得を終えた記録が新しく失敗も無いなら取る（結果を保存できなかった場合）", () => {
  const p = pacing({ startedAt: T0 - MIN, finishedAt: T0 - MIN });
  assert.deepEqual(decide({ pacing: p, hasResult: false }), { fetch: true });
});

test("取ったばかりのときの「次」は、10 秒後ではなく「前回 + 間隔」", () => {
  const p = pacing({ startedAt: T0 - 1000, finishedAt: T0 - 500 });
  assert.deepEqual(decide({ pacing: p }), {
    fetch: false,
    reason: "fresh",
    at: T0 - 500 + 3 * MIN,
  });
});

test("手動は、間隔の途中でも取る", () => {
  const p = pacing({ startedAt: T0 - 61_000, finishedAt: T0 - 60_000 });
  assert.deepEqual(decide({ pacing: p, manual: true }), { fetch: true });
});

test("取得を始めてから 10 秒以内は、手動でも自動でも取らない", () => {
  const p = pacing({ startedAt: T0 - 4000 });
  const expected = { fetch: false, reason: "cooldown", at: T0 - 4000 + MIN_GAP_MS };
  assert.deepEqual(decide({ pacing: p, manual: true }), expected);
  // ほかのウィンドウのパネルが取り始めた直後に開いた場合（結果はまだ無い）。
  assert.deepEqual(decide({ pacing: p, hasResult: false }), expected);
  assert.deepEqual(decide({ pacing: p, manual: true, now: T0 + 6000 }), { fetch: true });
});

test("失敗したら間隔を延ばし、開き直しても延ばした時刻までは自動で取らない", () => {
  const once = finished({ pacing: started(pacing(), T0), now: T0 + 500, error: networkError });
  assert.equal(once.failures, 1);
  assert.deepEqual(once.error, networkError);
  assert.equal(once.blockedUntil, 0);
  // 1 回失敗: 3 分 × 2 = 6 分。前回の結果が無くても守る。
  assert.deepEqual(decide({ pacing: once, hasResult: false, now: T0 + 5 * MIN }), {
    fetch: false,
    reason: "backoff",
    at: T0 + 500 + 6 * MIN,
  });
  assert.deepEqual(decide({ pacing: once, now: T0 + 7 * MIN }), { fetch: true });

  const twice = finished({ pacing: once, now: T0 + 7 * MIN, error: networkError });
  assert.equal(twice.failures, 2);
  assert.equal(
    /** @type {{ at: number }} */ (decide({ pacing: twice, now: T0 + 8 * MIN })).at,
    T0 + 19 * MIN,
  );
});

test("通常の失敗による延長の間も、手動では取れる", () => {
  const p = finished({ pacing: started(pacing(), T0), now: T0, error: networkError });
  assert.deepEqual(decide({ pacing: p, manual: true, now: T0 + MIN }), { fetch: true });
});

test("どの区分も読めなかった取得は、失敗として数える", () => {
  const p = finished({ pacing: started(pacing(), T0), now: T0, error: null, allFailed: true });
  assert.equal(p.failures, 1);
  assert.equal(p.error, null);
  assert.equal(decide({ pacing: p, now: T0 + 4 * MIN }).fetch, false);
});

test("429 で待ち時間を指定されたら、その間は手動でも取らない", () => {
  /** @type {import("./errors.js").FetchError} */
  const error = { kind: "rate-limited", detail: "", retryAfterSeconds: 600 };
  const p = finished({ pacing: started(pacing(), T0), now: T0, error });
  assert.equal(p.blockedUntil, T0 + 10 * MIN);
  const expected = { fetch: false, reason: "blocked", at: T0 + 10 * MIN };
  assert.deepEqual(decide({ pacing: p, now: T0 + 9 * MIN }), expected);
  assert.deepEqual(decide({ pacing: p, now: T0 + 9 * MIN, manual: true }), expected);
  assert.deepEqual(decide({ pacing: p, now: T0 + 10 * MIN, manual: true }), { fetch: true });
  // 指定が明けても、自動は延ばした間隔（6 分）と長いほうを守る。ここでは指定のほうが長い。
  assert.deepEqual(decide({ pacing: p, now: T0 + 10 * MIN }), { fetch: true });
});

test("429 に待ち時間の指定が無ければ 1 分止める。指定が長すぎても 1 日まで", () => {
  /** @type {import("./errors.js").FetchError} */
  const bare = { kind: "rate-limited", detail: "", retryAfterSeconds: null };
  assert.equal(
    finished({ pacing: pacing(), now: T0, error: bare }).blockedUntil,
    T0 + DEFAULT_BLOCK_MS,
  );
  const short = finished({ pacing: pacing(), now: T0, error: { ...bare, retryAfterSeconds: 5 } });
  assert.equal(short.blockedUntil, T0 + DEFAULT_BLOCK_MS);
  // 指定が短くても、自動は延ばした間隔（6 分）を守る。
  assert.deepEqual(decide({ pacing: short, now: T0 + 2 * MIN }), {
    fetch: false,
    reason: "backoff",
    at: T0 + 6 * MIN,
  });
  const huge = finished({ pacing: pacing(), now: T0, error: { ...bare, retryAfterSeconds: 1e9 } });
  assert.equal(huge.blockedUntil, T0 + MAX_BLOCK_MS);
});

test("成功したら、失敗の回数・止められた時刻・失敗の内容を消す", () => {
  const failed = finished({
    pacing: pacing(),
    now: T0,
    error: { kind: "rate-limited", detail: "", retryAfterSeconds: 60 },
  });
  const ok = finished({
    pacing: started(failed, T0 + 2 * MIN),
    now: T0 + 2 * MIN + 300,
    error: null,
  });
  assert.deepEqual(ok, {
    startedAt: T0 + 2 * MIN,
    finishedAt: T0 + 2 * MIN + 300,
    failures: 0,
    blockedUntil: 0,
    error: null,
  });
});

test("記録は書き換えずに、新しいものを返す", () => {
  const before = pacing({ failures: 1 });
  started(before, T0);
  finished({ pacing: before, now: T0, error: null });
  assert.deepEqual(before, pacing({ failures: 1 }));
  assert.deepEqual(NO_PACING, pacing());
});

test("保存物が無い・壊れているときは「記録なし」", () => {
  assert.deepEqual(normalizePacing(undefined, T0), NO_PACING);
  assert.deepEqual(normalizePacing("x", T0), NO_PACING);
  assert.deepEqual(
    normalizePacing(
      { startedAt: "1", finishedAt: -5, failures: Number.NaN, blockedUntil: null },
      T0,
    ),
    NO_PACING,
  );
});

test("保存した記録を読み戻せる。知らない種類の失敗は捨てる", () => {
  const saved = finished({
    pacing: started(pacing(), T0 - 1000),
    now: T0 - 500,
    error: networkError,
  });
  assert.deepEqual(normalizePacing(JSON.parse(JSON.stringify(saved)), T0), saved);
  assert.equal(normalizePacing({ ...saved, error: { kind: "made-up" } }, T0).error, null);
  // 失敗の回数が 0 なら、失敗の内容は持たない。
  assert.equal(normalizePacing({ ...saved, failures: 0 }, T0).error, null);
});

test("時計が巻き戻っていても、いつまでも取れなくはならない", () => {
  const future = {
    startedAt: T0 + 99 * MIN,
    finishedAt: T0 + 99 * MIN,
    failures: 0,
    blockedUntil: T0 * 5,
  };
  const p = normalizePacing(future, T0);
  assert.equal(p.startedAt, T0);
  assert.equal(p.finishedAt, T0);
  assert.equal(p.blockedUntil, T0 + MAX_BLOCK_MS);
  assert.deepEqual(decide({ pacing: { ...p, blockedUntil: 0 }, now: T0 + 3 * MIN }), {
    fetch: true,
  });
});

test("更新ボタン: ふだんは押せる。始めて 10 秒以内は押せず、理由を出す", () => {
  assert.deepEqual(refreshButton({ pacing: pacing(), now: T0, clock }), { enabled: true });
  const p = pacing({ startedAt: T0 - MIN, finishedAt: T0 - MIN });
  assert.deepEqual(refreshButton({ pacing: p, now: T0, clock }), { enabled: true });
  assert.deepEqual(refreshButton({ pacing: pacing({ startedAt: T0 - 1000 }), now: T0, clock }), {
    enabled: false,
    reason: "更新したばかりです（10 秒おいてから押せます）",
    at: T0 + 9000,
  });
});

test("更新ボタン: 429 で止められている間は押せず、いつ再開できるかを出す", () => {
  const p = pacing({
    startedAt: T0 - MIN,
    finishedAt: T0 - MIN,
    failures: 1,
    blockedUntil: T0 + 90_000,
  });
  assert.deepEqual(refreshButton({ pacing: p, now: T0, clock }), {
    enabled: false,
    reason: "GitHub にアクセスが多すぎると言われたため、t+90s までは更新できません",
    at: T0 + 90_000,
  });
});

test("いつの結果か、次の自動更新がいつかを 1 行にする", () => {
  assert.equal(
    resultLabel({ fetchedAt: T0, nextAt: T0 + 180_000, clock }),
    "t+0s の結果・次の更新 t+180s",
  );
  assert.equal(resultLabel({ fetchedAt: T0, nextAt: null, clock }), "t+0s の結果");
  assert.equal(resultLabel({ fetchedAt: 0, nextAt: T0 + 60_000, clock }), "次の更新 t+60s");
  assert.equal(resultLabel({ fetchedAt: 0, nextAt: null, clock }), "");
});
