// GitHub の PR inbox のエンドポイントを取りに行く薄い層。外部との通信はこのファイルの fetch だけ。
// どの URL を取るか・返ったものをどう読むかは core/ が決める。
//
// 守ること:
// - 送るのは GET だけ。POST など、GitHub の状態を変えるリクエストは送らない。
// - ログインの Cookie はブラウザが付ける（credentials: "include"）。拡張は Cookie の中身を読まない。
// - 受け取った本文は core/ に渡して読むだけ。保存もログ出力もしない。

import { affectsAll, failure } from "./core/errors.js";
import { interpretInboxResponse } from "./core/inbox.js";
import { toSection } from "./core/pulls.js";
import { buildInboxUrl, INBOX_HEADERS, SECTIONS } from "./core/query.js";

/**
 * 1 区分を取って読む。失敗しても例外は投げず、種類を付けて返す。
 * @param {string} filter
 * @returns {Promise<import("./core/inbox.js").SectionResult>}
 */
async function fetchSection(filter) {
  try {
    const response = await fetch(buildInboxUrl(filter), {
      method: "GET",
      credentials: "include",
      redirect: "follow",
      cache: "no-store",
      headers: INBOX_HEADERS,
    });
    return interpretInboxResponse({
      status: response.status,
      url: response.url,
      retryAfter: response.headers.get("retry-after"),
      text: await response.text(),
    });
  } catch {
    return failure("network");
  }
}

/**
 * 全部の区分を順に取得する。1 回の呼び出しで送るリクエストは、最大で区分の数（1 区分 1 つ）。
 * 全体に関わる失敗（未ログイン・通信不能など）が出たら、残りは送らずに全体を失敗にする。
 * その区分だけの失敗は区分に持たせ、ほかの区分は続けて取る。
 * @returns {Promise<import("./core/pulls.js").FetchResult>}
 */
export async function fetchPulls() {
  /** @type {import("./core/pulls.js").PullSection[]} */
  const sections = [];
  for (const def of SECTIONS) {
    const result = await fetchSection(def.filter);
    if (!result.ok && affectsAll(result.error)) return result;
    sections.push(toSection(def, result));
  }
  return {
    ok: true,
    data: { sections },
    failed: sections.filter((section) => section.error).length,
  };
}
