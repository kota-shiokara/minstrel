import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SETTINGS, nextDelay, normalizeSettings } from "./settings.js";

test("既定は 3 分ごと", () => {
  assert.equal(DEFAULT_SETTINGS.intervalMinutes, 3);
});

test("保存物が無い・壊れているときは既定の設定", () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings("x"), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings({ intervalMinutes: "abc" }), DEFAULT_SETTINGS);
});

test("保存された設定をそのまま使う", () => {
  assert.deepEqual(normalizeSettings({ intervalMinutes: 10 }), { intervalMinutes: 10 });
});

test("使わなくなった項目（チーム宛てを含めるか）が残っていても、捨てる", () => {
  assert.deepEqual(normalizeSettings({ intervalMinutes: 10, includeTeamReviews: false }), {
    intervalMinutes: 10,
  });
});

test("間隔は 1〜60 分の整数に収める（画面の入力は文字列で来る）", () => {
  assert.equal(normalizeSettings({ intervalMinutes: 0 }).intervalMinutes, 1);
  assert.equal(normalizeSettings({ intervalMinutes: -5 }).intervalMinutes, 1);
  assert.equal(normalizeSettings({ intervalMinutes: 999 }).intervalMinutes, 60);
  assert.equal(normalizeSettings({ intervalMinutes: 2.6 }).intervalMinutes, 3);
  assert.equal(normalizeSettings({ intervalMinutes: "5" }).intervalMinutes, 5);
});

test("次の取得は設定の間隔のあと", () => {
  assert.deepEqual(nextDelay({ intervalMinutes: 3, failures: 0 }), {
    delayMs: 180_000,
    slowed: false,
  });
});

test("失敗が続いたら、1 回ごとに間隔を 2 倍に延ばす", () => {
  assert.deepEqual(nextDelay({ intervalMinutes: 3, failures: 1 }), {
    delayMs: 360_000,
    slowed: true,
  });
  assert.equal(nextDelay({ intervalMinutes: 3, failures: 2 }).delayMs, 720_000);
  assert.equal(nextDelay({ intervalMinutes: 3, failures: 3 }).delayMs, 1_440_000);
});

test("延ばしても 60 分まで。何回失敗しても止めはしない", () => {
  assert.equal(nextDelay({ intervalMinutes: 3, failures: 5 }).delayMs, 3_600_000);
  assert.equal(nextDelay({ intervalMinutes: 3, failures: 500 }).delayMs, 3_600_000);
  assert.deepEqual(nextDelay({ intervalMinutes: 60, failures: 4 }), {
    delayMs: 3_600_000,
    slowed: false,
  });
});

test("GitHub が待ち時間を指定してきたら、それより短くはしない", () => {
  assert.deepEqual(nextDelay({ intervalMinutes: 3, failures: 1, retryAfterSeconds: 1800 }), {
    delayMs: 1_800_000,
    slowed: true,
  });
  assert.equal(
    nextDelay({ intervalMinutes: 3, failures: 1, retryAfterSeconds: 10 }).delayMs,
    360_000,
  );
});
