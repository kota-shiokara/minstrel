// サイドパネルに出すデータの形と、その表記（docs/design.md 4・5章）。
// GitHub の応答からこの形を作るのは core/inbox.js。

/** @typedef {import("./errors.js").FetchError} FetchError */
/** @typedef {import("./query.js").SectionDef} SectionDef */

/**
 * 一覧の 1 行。応答から読めなかった項目は「なし」（空文字・null）になる。
 * @typedef {object} PullItem
 * @property {string} url PR の URL（必ず https://github.com/ で始まる）
 * @property {string} repo `owner/repo`
 * @property {number} number
 * @property {string} title 読めなければ空文字
 * @property {boolean} isDraft
 * @property {string} author 作者のログイン名。読めなければ空文字
 * @property {number | null} commentCount
 * @property {string} updatedAt ISO 8601。読めなければ空文字
 * @property {{ done: number, total: number } | null} tasks タスクリストの進み。無ければ null
 */

/**
 * 一覧の 1 区分。error があるときは、その区分だけ取得に失敗している（items は空）。
 * @typedef {object} PullSection
 * @property {string} filter 区分の識別子（core/query.js の SECTIONS の filter）
 * @property {string} title 見出し
 * @property {boolean} unconfirmed 実機で確かめていない区分
 * @property {number} count GitHub 上の総数。items の数より多いことがある
 * @property {PullItem[]} items
 * @property {string[]} warnings 読めはしたが怪しい点
 * @property {FetchError | null} error
 */

/**
 * サイドパネルに出すデータ全体。
 * @typedef {object} PanelData
 * @property {PullSection[]} sections
 */

/**
 * 2 区分以上をまとめた結果。全体に関わる失敗（未ログインなど）のときだけ ok: false。
 * @typedef {{ ok: true, data: PanelData, failed: number } | { ok: false, error: FetchError }} FetchResult
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 区分の定義と、その区分を読んだ結果から、表示用の 1 区分を作る。
 * @param {Readonly<SectionDef>} def
 * @param {import("./inbox.js").SectionResult} result
 * @returns {PullSection}
 */
export function toSection(def, result) {
  const base = { filter: def.filter, title: def.title, unconfirmed: def.unconfirmed === true };
  return result.ok
    ? { ...base, ...result.content, error: null }
    : { ...base, count: 0, items: [], warnings: [], error: result.error };
}

/**
 * 見出しの横に出す件数。取り切れていないときは、そのことが分かる形にする。失敗した区分には出さない。
 * @param {PullSection} section
 * @returns {string}
 */
export function countLabel(section) {
  if (section.error) return "";
  return section.count > section.items.length
    ? `(${section.count}・うち ${section.items.length} 件を表示)`
    : `(${section.count})`;
}

/**
 * 更新日時を「3 時間前」の形にする。読めない日時は空文字。
 * @param {string} iso
 * @param {number} now 今の時刻（ミリ秒）
 * @returns {string}
 */
export function relativeTime(iso, now) {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "たった今";
  if (minutes < 60) return `${minutes} 分前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 時間前`;
  return `${Math.floor(hours / 24)} 日前`;
}

/**
 * 保存しておいた前回の結果を読み戻す。形が違えば null（古い版の保存物などを捨てる）。
 * @param {unknown} raw
 * @returns {{ fetchedAt: number, data: PanelData } | null}
 */
export function readCache(raw) {
  if (!isRecord(raw) || typeof raw.fetchedAt !== "number" || !isRecord(raw.data)) return null;
  const { sections } = raw.data;
  if (!Array.isArray(sections) || !sections.every(isSection)) return null;
  return { fetchedAt: raw.fetchedAt, data: { sections } };
}

/**
 * 保存する形にする。失敗した区分は残さない（次に開いたとき、古い失敗を出さないため）。
 * @param {PanelData} data
 * @param {number} fetchedAt
 * @returns {{ fetchedAt: number, data: PanelData }}
 */
export function toCache(data, fetchedAt) {
  return { fetchedAt, data: { sections: data.sections.filter((section) => !section.error) } };
}

/**
 * @param {unknown} value
 * @returns {value is PullSection}
 */
function isSection(value) {
  return (
    isRecord(value) &&
    typeof value.filter === "string" &&
    typeof value.title === "string" &&
    typeof value.unconfirmed === "boolean" &&
    typeof value.count === "number" &&
    Array.isArray(value.items) &&
    value.items.every(isPullItem) &&
    Array.isArray(value.warnings) &&
    value.warnings.every((warning) => typeof warning === "string") &&
    value.error === null
  );
}

/**
 * @param {unknown} value
 * @returns {value is PullItem}
 */
function isPullItem(value) {
  if (!isRecord(value)) return false;
  const { tasks } = value;
  return (
    typeof value.url === "string" &&
    value.url.startsWith("https://github.com/") &&
    typeof value.repo === "string" &&
    typeof value.number === "number" &&
    typeof value.title === "string" &&
    typeof value.isDraft === "boolean" &&
    typeof value.author === "string" &&
    (value.commentCount === null || typeof value.commentCount === "number") &&
    typeof value.updatedAt === "string" &&
    (tasks === null ||
      (isRecord(tasks) && typeof tasks.done === "number" && typeof tasks.total === "number"))
  );
}
