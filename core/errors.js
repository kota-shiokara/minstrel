// GitHub API の応答を「成功」か「どの種類の失敗か」に分ける（docs/design.md 5・6章）。
// ここで作る文言にトークンは決して含めない。

import { isRecord } from "./pulls.js";

/**
 * 失敗の種類。
 * - no-token: トークンが未設定
 * - network: 通信そのものに失敗した
 * - unauthorized: トークンが無効か期限切れ（401）
 * - rate-limited: 利用上限に達した
 * - forbidden: トークンの権限が足りない、組織がトークンを認めていない など（403）
 * - server: GitHub 側の障害（5xx）
 * - graphql: クエリが受け付けられなかった（データなしで errors が返った）
 * - unexpected: 上のどれでもない
 * @typedef {"no-token" | "network" | "unauthorized" | "rate-limited" | "forbidden" | "server" | "graphql" | "unexpected"} ErrorKind
 */

/**
 * @typedef {object} FetchError
 * @property {ErrorKind} kind
 * @property {string} detail GitHub が返した説明など。無ければ空文字
 */

/**
 * `fetch` の結果から、判断に要るものだけを抜き出したもの。
 * @typedef {object} RawResponse
 * @property {number} status HTTP ステータス
 * @property {string | null} rateRemaining `x-ratelimit-remaining` ヘッダー
 * @property {string | null} retryAfter `retry-after` ヘッダー
 * @property {unknown} body JSON として読んだ本文。読めなければ null
 */

/**
 * warning は、データは取れたが一部が欠けたときの説明（無ければ空文字）。
 * @typedef {{ ok: true, data: unknown, warning: string } | { ok: false, error: FetchError }} Interpreted
 */

const MAX_DETAIL_LENGTH = 200;

/**
 * @param {string} text
 * @returns {string}
 */
function clip(text) {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > MAX_DETAIL_LENGTH ? `${oneLine.slice(0, MAX_DETAIL_LENGTH)}…` : oneLine;
}

/**
 * GraphQL の errors 配列を `{ type, message }` の並びにする。
 * @param {unknown} body
 * @returns {{ type: string, message: string }[]}
 */
function graphqlErrors(body) {
  if (!isRecord(body) || !Array.isArray(body.errors)) return [];
  return body.errors.filter(isRecord).map((error) => ({
    type: typeof error.type === "string" ? error.type : "",
    message: typeof error.message === "string" ? error.message : "",
  }));
}

/**
 * REST 形式のエラー本文（`{ "message": "…" }`）の説明。
 * @param {unknown} body
 * @returns {string}
 */
function bodyMessage(body) {
  return isRecord(body) && typeof body.message === "string" ? body.message : "";
}

/**
 * @param {ErrorKind} kind
 * @param {string} [detail]
 * @returns {Interpreted}
 */
function failure(kind, detail = "") {
  return { ok: false, error: { kind, detail: clip(detail) } };
}

/**
 * GitHub GraphQL API の応答を解釈する。
 * @param {RawResponse} response
 * @returns {Interpreted}
 */
export function interpretResponse(response) {
  const { status, body } = response;
  const errors = graphqlErrors(body);
  const firstMessage = errors[0]?.message ?? "";
  const message = bodyMessage(body) || firstMessage;

  if (status === 401) return failure("unauthorized", message);

  if (status === 403 || status === 429) {
    const limited =
      status === 429 ||
      response.rateRemaining === "0" ||
      response.retryAfter !== null ||
      /rate limit/i.test(message);
    return failure(limited ? "rate-limited" : "forbidden", message);
  }

  if (status >= 500) return failure("server", message);
  if (status < 200 || status >= 300) return failure("unexpected", message || `HTTP ${status}`);

  if (errors.some((error) => error.type === "RATE_LIMITED")) {
    return failure("rate-limited", firstMessage);
  }

  const data = isRecord(body) ? body.data : null;
  if (!isRecord(data)) {
    return errors.length > 0
      ? failure("graphql", firstMessage)
      : failure("unexpected", "応答にデータがありません");
  }

  // データと errors が両方返ることがある（一部のリポジトリだけ読めない、など）。取れた分は出す。
  return { ok: true, data, warning: clip(firstMessage) };
}

/** @type {Record<ErrorKind, string>} */
const MESSAGES = {
  "no-token": "GitHub のトークンが設定されていません。",
  network: "GitHub に接続できませんでした。ネットワークを確認してください。",
  unauthorized: "トークンが無効か、期限が切れています。設定で貼り直してください。",
  "rate-limited": "GitHub API の利用上限に達しました。しばらくすると再開します。",
  forbidden: "トークンの権限が足りないか、組織がこのトークンを許可していません。",
  server: "GitHub 側で障害が起きているようです。",
  graphql: "GitHub が問い合わせを受け付けませんでした。",
  unexpected: "予期しない応答が返りました。",
};

/** トークンを直せば解決しうる失敗。設定への導線を出す。 */
const NEEDS_SETTINGS = new Set(["no-token", "unauthorized", "forbidden"]);

/**
 * サイドパネルに 1 行で出す文言と、設定への導線を出すかどうか。
 * @param {FetchError} error
 * @returns {{ text: string, offerSettings: boolean }}
 */
export function describeError(error) {
  const base = MESSAGES[error.kind];
  // 401 は理由が決まっているので、GitHub の説明（"Bad credentials"）は足さない。
  const showDetail = error.detail !== "" && error.kind !== "unauthorized";
  return {
    text: showDetail ? `${base}（${error.detail}）` : base,
    offerSettings: NEEDS_SETTINGS.has(error.kind),
  };
}

/**
 * 一部が欠けたときに出す文言。
 * @param {string} warning
 * @returns {string}
 */
export function describeWarning(warning) {
  return `一部の情報を取得できませんでした（${warning}）`;
}
