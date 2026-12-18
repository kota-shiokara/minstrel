// 設定の既定値と、保存物・入力の正規化、次の取得までの待ち時間（docs/design.md 5章）。

/**
 * @typedef {object} Settings
 * @property {number} intervalMinutes 取得の間隔（分）
 */

export const MIN_INTERVAL_MINUTES = 1;
export const MAX_INTERVAL_MINUTES = 60;

/** @type {Readonly<Settings>} */
export const DEFAULT_SETTINGS = Object.freeze({ intervalMinutes: 3 });

/** 失敗が続いたとき、1 回ごとに間隔へ掛ける倍率。 */
export const BACKOFF_FACTOR = 2;
/** 失敗が続いても、これより長くは待たない（分）。 */
export const MAX_BACKOFF_MINUTES = 60;

/**
 * 保存されていた設定（や画面の入力）を、使える値に直す。おかしな値は既定に戻す。
 * 知らない項目（0.2.0 より前の「チーム宛てを含めるか」など）は捨てる。
 * @param {unknown} raw
 * @returns {Settings}
 */
export function normalizeSettings(raw) {
  const source = typeof raw === "object" && raw !== null ? raw : {};
  const interval = "intervalMinutes" in source ? Number(source.intervalMinutes) : Number.NaN;
  return {
    intervalMinutes: Number.isFinite(interval)
      ? Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, Math.round(interval)))
      : DEFAULT_SETTINGS.intervalMinutes,
  };
}

/**
 * 次の取得までの待ち時間。失敗が続いている間は、1 回ごとに間隔を 2 倍に延ばす（上限 60 分）。
 * GitHub が待ち時間を指定してきたとき（retry-after）は、それより短くはしない。
 * @param {object} input
 * @param {number} input.intervalMinutes 設定の間隔（分）
 * @param {number} input.failures 続けて失敗した回数（成功したら 0）
 * @param {number | null} [input.retryAfterSeconds] GitHub が指定した待ち時間（秒）
 * @returns {{ delayMs: number, slowed: boolean }}
 */
export function nextDelay({ intervalMinutes, failures, retryAfterSeconds = null }) {
  const baseMs = intervalMinutes * 60_000;
  const capMs = Math.max(baseMs, MAX_BACKOFF_MINUTES * 60_000);
  const backedOff = Math.min(capMs, baseMs * BACKOFF_FACTOR ** Math.max(0, failures));
  const delayMs = Math.max(backedOff, (retryAfterSeconds ?? 0) * 1000);
  return { delayMs, slowed: delayMs > baseMs };
}
