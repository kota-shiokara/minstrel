// GitHub API を呼ぶ薄い層。外部との通信はこのファイルの fetch だけ。
// 何を送るか・応答をどう読むかは core/ が決める。トークンはログにも例外にも出さない。

import { interpretResponse } from "./core/errors.js";
import { buildRequestBody } from "./core/query.js";

const ENDPOINT = "https://api.github.com/graphql";

/**
 * 2 区分の PR を取得する。失敗しても例外は投げず、種類を付けて返す。
 * @param {string} token
 * @param {import("./core/query.js").QueryOptions} options
 * @returns {Promise<import("./core/errors.js").Interpreted>}
 */
export async function fetchPulls(token, options) {
  /** @type {Response} */
  let response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(buildRequestBody(options)),
      cache: "no-store",
    });
  } catch {
    return { ok: false, error: { kind: "network", detail: "" } };
  }

  /** @type {unknown} */
  let body = null;
  try {
    body = await response.json();
  } catch {
    // JSON でない本文（障害時の HTML など）は、本文なしとして扱う。
  }

  return interpretResponse({
    status: response.status,
    rateRemaining: response.headers.get("x-ratelimit-remaining"),
    retryAfter: response.headers.get("retry-after"),
    body,
  });
}
