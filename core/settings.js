// 設定の既定値と、保存物・入力の正規化、次の取得までの待ち時間（docs/design.md 5・6章）。

/**
 * @typedef {object} Settings
 * @property {number} intervalMinutes 取得の間隔（分）
 * @property {boolean} includeTeamReviews チーム宛てのレビュー依頼も含めるか
 */

export const MIN_INTERVAL_MINUTES = 1;
export const MAX_INTERVAL_MINUTES = 60;

/** @type {Readonly<Settings>} */
export const DEFAULT_SETTINGS = Object.freeze({ intervalMinutes: 3, includeTeamReviews: true });

/** 残りがこれを下回ったら取得を遅らせる。PAT の上限はほかの道具と共有なので余裕を大きく取る。 */
export const LOW_REMAINING = 500;
/** 遅らせるときに間隔へ掛ける倍率。 */
export const SLOW_FACTOR = 5;

/**
 * 保存されていた設定（や画面の入力）を、使える値に直す。おかしな値は既定に戻す。
 * @param {unknown} raw
 * @returns {Settings}
 */
export function normalizeSettings(raw) {
  const source = typeof raw === "object" && raw !== null ? raw : {};
  const interval = "intervalMinutes" in source ? Number(source.intervalMinutes) : Number.NaN;
  const team = "includeTeamReviews" in source ? source.includeTeamReviews : undefined;
  return {
    intervalMinutes: Number.isFinite(interval)
      ? Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, Math.round(interval)))
      : DEFAULT_SETTINGS.intervalMinutes,
    includeTeamReviews: typeof team === "boolean" ? team : DEFAULT_SETTINGS.includeTeamReviews,
  };
}

/**
 * 貼られたトークンを整える（前後の空白や改行を落とす）。文字列でなければ空文字。
 * @param {unknown} input
 * @returns {string}
 */
export function normalizeToken(input) {
  return typeof input === "string" ? input.trim() : "";
}

/**
 * 次の取得までの待ち時間。利用上限の残りが少ないときは間隔を延ばす。
 * @param {object} input
 * @param {number} input.intervalMinutes 設定の間隔（分）
 * @param {number | null} input.remaining 利用上限の残り。分からなければ null
 * @returns {{ delayMs: number, slowed: boolean }}
 */
export function nextDelay({ intervalMinutes, remaining }) {
  const baseMs = intervalMinutes * 60_000;
  const slowed = remaining !== null && remaining < LOW_REMAINING;
  return { delayMs: slowed ? baseMs * SLOW_FACTOR : baseMs, slowed };
}
