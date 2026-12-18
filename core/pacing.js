// 取得の頻度を決める。「いま取ってよいか・次はいつか・更新ボタンを押せるか」の判断と、
// そのために覚えておく値（chrome.storage.session に置く）の形。時計は引数で受け取る。
//
// 方針（docs/decisions.md 2026-12-18）:
// - 自動（開いた時・見える状態に戻った時・予約）: 前回の取得から間隔がたっていなければ取らない。
// - 手動（更新ボタン・設定の保存）: すぐ取る。ただし前回の取得開始から 10 秒以内は取らない。
// - 429 で止められている間は、自動でも手動でも取らない。

import { nextDelay } from "./settings.js";

/** @typedef {import("./errors.js").FetchError} FetchError */

/**
 * 取得の記録。パネルを開き直しても、ほかのウィンドウのパネルからも同じものを見る。
 * @typedef {object} Pacing
 * @property {number} startedAt 最後に取得を始めた時刻（ミリ秒）。無ければ 0
 * @property {number} finishedAt 最後に取得を終えた時刻（成否を問わない）。無ければ 0
 * @property {number} failures 続けて失敗した回数（成功したら 0）
 * @property {number} blockedUntil GitHub に止められている（429）間の、再開できる時刻。無ければ 0
 * @property {FetchError | null} error 最後の取得が全体として失敗していたときの内容
 */

/**
 * 取るかどうかの判断。
 * - fresh: 前回の結果がまだ新しい
 * - backoff: 失敗が続いたので間隔を延ばしている
 * - blocked: GitHub に止められている（429）
 * - cooldown: 取得を始めたばかり（連打・同時に開いたパネルの 2 重取得を防ぐ）
 * @typedef {{ fetch: true } | { fetch: false, reason: "fresh" | "backoff" | "blocked" | "cooldown", at: number }} Decision
 */

/** 取得を始めてから、次の取得を始めてよくなるまでの最短の間隔（ミリ秒）。 */
export const MIN_GAP_MS = 10_000;
/** 429 に待ち時間の指定が無かったときに止める長さ（ミリ秒）。 */
export const DEFAULT_BLOCK_MS = 60_000;
/** 429 の待ち時間の指定がどれだけ長くても、これより長くは止めない（ミリ秒）。 */
export const MAX_BLOCK_MS = 24 * 60 * 60_000;

/** @type {Readonly<Pacing>} */
export const NO_PACING = Object.freeze({
  startedAt: 0,
  finishedAt: 0,
  failures: 0,
  blockedUntil: 0,
  error: null,
});

/** @type {ReadonlySet<string>} */
const ERROR_KINDS = new Set([
  "network",
  "login-required",
  "sso-required",
  "rate-limited",
  "forbidden",
  "html-returned",
  "server",
  "rejected",
  "github-error",
  "shape-changed",
  "unexpected",
]);

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null;
}

/**
 * @param {unknown} value
 * @returns {number} 0 以上の有限の数。そうでなければ 0
 */
function time(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * @param {unknown} raw
 * @returns {FetchError | null}
 */
function readError(raw) {
  if (!isRecord(raw) || typeof raw.kind !== "string" || !ERROR_KINDS.has(raw.kind)) return null;
  const kind = /** @type {import("./errors.js").ErrorKind} */ (raw.kind);
  return {
    kind,
    detail: typeof raw.detail === "string" ? raw.detail : "",
    retryAfterSeconds: typeof raw.retryAfterSeconds === "number" ? raw.retryAfterSeconds : null,
  };
}

/**
 * 保存されていた記録を、使える値に直す。壊れていれば「記録なし」。
 * 時計が巻き戻っていた場合に備え、未来の「始めた・終えた時刻」は今に丸め、止める時刻は上限に収める。
 * @param {unknown} raw
 * @param {number} now
 * @returns {Pacing}
 */
export function normalizePacing(raw, now) {
  if (!isRecord(raw)) return { ...NO_PACING };
  const failures = time(raw.failures);
  return {
    startedAt: Math.min(time(raw.startedAt), now),
    finishedAt: Math.min(time(raw.finishedAt), now),
    failures: Math.floor(failures),
    blockedUntil: Math.min(time(raw.blockedUntil), now + MAX_BLOCK_MS),
    error: failures > 0 ? readError(raw.error) : null,
  };
}

/**
 * いま取ってよいか。取らないなら、理由と、取ってよくなる時刻を返す。
 * @param {object} input
 * @param {Pacing} input.pacing
 * @param {boolean} input.hasResult 前回の結果（成功した取得）を持っているか
 * @param {number} input.intervalMinutes 設定の間隔（分）
 * @param {number} input.now
 * @param {boolean} input.manual 利用者が明示的に頼んだか（更新ボタン・設定の保存）
 * @returns {Decision}
 */
export function decideFetch({ pacing, hasResult, intervalMinutes, now, manual }) {
  /** @type {{ reason: "fresh" | "backoff" | "blocked" | "cooldown", at: number }[]} */
  const waits = [{ reason: "blocked", at: pacing.blockedUntil }];
  if (pacing.startedAt > 0) waits.push({ reason: "cooldown", at: pacing.startedAt + MIN_GAP_MS });
  if (!manual) {
    if (pacing.failures > 0) {
      const { delayMs } = nextDelay({ intervalMinutes, failures: pacing.failures });
      waits.push({ reason: "backoff", at: pacing.finishedAt + delayMs });
    } else if (hasResult) {
      // 前回の結果が無い（初回、Chrome を起動し直した直後）なら、待たずに取る。
      waits.push({ reason: "fresh", at: pacing.finishedAt + intervalMinutes * 60_000 });
    }
  }
  // まだ明けていない待ちのうち、いちばん遅いものに合わせる。
  const [latest] = waits.filter((wait) => wait.at > now).sort((a, b) => b.at - a.at);
  return latest ? { fetch: false, ...latest } : { fetch: true };
}

/**
 * 取得を始めたことを記録する。
 * @param {Pacing} pacing
 * @param {number} now
 * @returns {Pacing}
 */
export function started(pacing, now) {
  return { ...pacing, startedAt: now };
}

/**
 * 取得を終えたことを記録する。
 * @param {object} input
 * @param {Pacing} input.pacing
 * @param {number} input.now
 * @param {FetchError | null} input.error 全体としての失敗。成功なら null
 * @param {boolean} [input.allFailed] 応答はあったが、どの区分も読めなかった（失敗として数える）
 * @returns {Pacing}
 */
export function finished({ pacing, now, error, allFailed = false }) {
  if (!error && !allFailed) {
    return { ...pacing, finishedAt: now, failures: 0, blockedUntil: 0, error: null };
  }
  let blockedUntil = 0;
  if (error?.kind === "rate-limited") {
    const asked = error.retryAfterSeconds === null ? 0 : error.retryAfterSeconds * 1000;
    blockedUntil = now + Math.min(MAX_BLOCK_MS, Math.max(DEFAULT_BLOCK_MS, asked));
  }
  return { ...pacing, finishedAt: now, failures: pacing.failures + 1, blockedUntil, error };
}

/**
 * 更新ボタンを押せるか。押せないなら、理由（画面に出す文）と、押せるようになる時刻を返す。
 * @param {object} input
 * @param {Pacing} input.pacing
 * @param {number} input.now
 * @param {(ms: number) => string} input.clock 時刻（ミリ秒）を「HH:MM」にする
 * @returns {{ enabled: true } | { enabled: false, reason: string, at: number }}
 */
export function refreshButton({ pacing, now, clock }) {
  const decision = decideFetch({ pacing, hasResult: true, intervalMinutes: 1, now, manual: true });
  if (decision.fetch) return { enabled: true };
  const reason =
    decision.reason === "blocked"
      ? `GitHub にアクセスが多すぎると言われたため、${clock(decision.at)} までは更新できません`
      : `更新したばかりです（${MIN_GAP_MS / 1000} 秒おいてから押せます）`;
  return { enabled: false, reason, at: decision.at };
}

/**
 * 見出しの横に出す 1 行。「いつの結果か」と「次の自動更新がいつか」。
 * @param {object} input
 * @param {number} input.fetchedAt 表示している結果を取得した時刻。無ければ 0
 * @param {number | null} input.nextAt 次の自動更新の時刻。予約が無ければ null
 * @param {(ms: number) => string} input.clock
 * @returns {string}
 */
export function resultLabel({ fetchedAt, nextAt, clock }) {
  const parts = [];
  if (fetchedAt > 0) parts.push(`${clock(fetchedAt)} の結果`);
  if (nextAt !== null) parts.push(`次の更新 ${clock(nextAt)}`);
  return parts.join("・");
}
