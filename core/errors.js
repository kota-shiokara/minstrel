// 取得の失敗の種類と、画面に出す文言（docs/design.md 5・6章）。
// 応答そのものを読むのは core/inbox.js。

/**
 * 失敗の種類。
 * - network: 通信そのものに失敗した
 * - login-required: github.com にログインしていない（ログイン画面や再確認の画面に回された）
 * - sso-required: 組織のシングルサインオンの画面に回された
 * - rate-limited: アクセスが多すぎると言われた（429）
 * - forbidden: アクセスを拒否された（403）
 * - html-returned: JSON ではなく HTML のページが返った（ログイン画面とは断定できないもの）
 * - server: GitHub 側の障害（5xx）
 * - rejected: その区分の問い合わせを受け付けてもらえなかった（400 / 404 / 422）
 * - github-error: 応答の `error` に何か入っていた
 * - shape-changed: 応答は返ったが、知っている形ではなかった
 * - unexpected: 上のどれでもない
 * @typedef {"network" | "login-required" | "sso-required" | "rate-limited" | "forbidden" | "html-returned" | "server" | "rejected" | "github-error" | "shape-changed" | "unexpected"} ErrorKind
 */

/**
 * @typedef {object} FetchError
 * @property {ErrorKind} kind
 * @property {string} detail 補足（HTTP の状態、何が違ったか）。無ければ空文字
 * @property {number | null} retryAfterSeconds GitHub が指定した待ち時間（秒）。無ければ null
 */

/**
 * @param {ErrorKind} kind
 * @param {string} [detail]
 * @param {number | null} [retryAfterSeconds]
 * @returns {{ ok: false, error: FetchError }}
 */
export function failure(kind, detail = "", retryAfterSeconds = null) {
  return { ok: false, error: { kind, detail, retryAfterSeconds } };
}

/**
 * どの区分でも同じ結果になるはずの失敗。1 つ出たら、残りの区分は取りに行かない。
 * @type {ReadonlySet<ErrorKind>}
 */
const WHOLE_KINDS = new Set([
  "network",
  "login-required",
  "sso-required",
  "rate-limited",
  "forbidden",
  "html-returned",
]);

/**
 * 全体に関わる失敗か（そうでなければ、その区分だけの失敗）。
 * @param {FetchError} error
 * @returns {boolean}
 */
export function affectsAll(error) {
  return WHOLE_KINDS.has(error.kind);
}

/** @type {Record<ErrorKind, string>} */
const MESSAGES = {
  network: "GitHub に接続できませんでした。ネットワークを確認してください。",
  "login-required": "github.com にログインしてください。",
  "sso-required": "組織のシングルサインオンの認証が必要です。github.com で認証してください。",
  "rate-limited": "GitHub へのアクセスが多すぎると言われました。しばらくすると再開します。",
  forbidden: "GitHub にアクセスを拒否されました。",
  "html-returned":
    "データではなくページが返りました。ログインが切れているか、GitHub の応答の形が変わった可能性があります。",
  server: "GitHub 側で障害が起きているようです。",
  rejected:
    "GitHub がこの区分の問い合わせを受け付けませんでした。区分の指定が変わった可能性があります。",
  "github-error": "GitHub がエラーを返しました。",
  "shape-changed": "GitHub の応答の形が変わった可能性があります。",
  unexpected: "予期しない応答が返りました。",
};

/**
 * 失敗したときに画面へ出す導線。
 * - login: ログインページを開く
 * - inbox: github.com の PR inbox を開く（実物の画面を見て確かめる・認証する）
 * @typedef {"login" | "inbox" | null} ErrorAction
 */

/** @type {Partial<Record<ErrorKind, ErrorAction>>} */
const ACTIONS = {
  "login-required": "login",
  "sso-required": "inbox",
  forbidden: "inbox",
  "html-returned": "inbox",
};

/**
 * 画面に 1 行で出す文言と、添える導線。
 * @param {FetchError} error
 * @returns {{ text: string, action: ErrorAction }}
 */
export function describeError(error) {
  const base = MESSAGES[error.kind];
  return {
    text: error.detail === "" ? base : `${base}（${error.detail}）`,
    action: ACTIONS[error.kind] ?? null,
  };
}
