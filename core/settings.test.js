import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_SETTINGS,
  LOW_REMAINING,
  nextDelay,
  normalizeSettings,
  normalizeToken,
} from "./settings.js";

test("既定は 3 分ごと", () => {
  assert.equal(DEFAULT_SETTINGS.intervalMinutes, 3);
});

test("保存物が無い・壊れているときは既定の設定", () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings("x"), DEFAULT_SETTINGS);
  assert.deepEqual(
    normalizeSettings({ intervalMinutes: "abc", includeTeamReviews: "yes" }),
    DEFAULT_SETTINGS,
  );
});

test("保存された設定をそのまま使う", () => {
  assert.deepEqual(normalizeSettings({ intervalMinutes: 10, includeTeamReviews: false }), {
    intervalMinutes: 10,
    includeTeamReviews: false,
  });
});

test("間隔は 1〜60 分の整数に収める（画面の入力は文字列で来る）", () => {
  assert.equal(normalizeSettings({ intervalMinutes: 0 }).intervalMinutes, 1);
  assert.equal(normalizeSettings({ intervalMinutes: -5 }).intervalMinutes, 1);
  assert.equal(normalizeSettings({ intervalMinutes: 999 }).intervalMinutes, 60);
  assert.equal(normalizeSettings({ intervalMinutes: 2.6 }).intervalMinutes, 3);
  assert.equal(normalizeSettings({ intervalMinutes: "5" }).intervalMinutes, 5);
});

test("トークンは前後の空白と改行を落とす", () => {
  assert.equal(normalizeToken("  abc\n"), "abc");
  assert.equal(normalizeToken("   "), "");
  assert.equal(normalizeToken(undefined), "");
  assert.equal(normalizeToken(123), "");
});

test("次の取得は設定の間隔のあと", () => {
  assert.deepEqual(nextDelay({ intervalMinutes: 3, remaining: 4900 }), {
    delayMs: 180_000,
    slowed: false,
  });
});

test("残りが分からないときは遅らせない", () => {
  assert.deepEqual(nextDelay({ intervalMinutes: 3, remaining: null }), {
    delayMs: 180_000,
    slowed: false,
  });
});

test("利用上限の残りが少なくなったら間隔を延ばす", () => {
  assert.deepEqual(nextDelay({ intervalMinutes: 3, remaining: LOW_REMAINING - 1 }), {
    delayMs: 900_000,
    slowed: true,
  });
  assert.equal(nextDelay({ intervalMinutes: 3, remaining: 0 }).slowed, true);
  assert.equal(nextDelay({ intervalMinutes: 3, remaining: LOW_REMAINING }).slowed, false);
});
