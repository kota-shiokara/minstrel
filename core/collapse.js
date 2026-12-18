// 区分の折りたたみの状態（どの区分を閉じているか）。chrome.storage.local に置く形と、その正規化。

/** @typedef {import("./pulls.js").PullSection} PullSection */

/**
 * 保存されていた状態を、使える値に直す。閉じている区分の filter の並び（`filters` の順）を返す。
 * 既定は全部開いた状態（空の並び）。いまの区分の一覧に無い値・文字列でない値・重複は捨てる。
 * @param {unknown} raw 保存されていた値
 * @param {readonly string[]} filters いま表示する区分の filter
 * @returns {string[]}
 */
export function normalizeCollapsed(raw, filters) {
  if (!Array.isArray(raw)) return [];
  return filters.filter(
    (filter, index) => raw.includes(filter) && filters.indexOf(filter) === index,
  );
}

/**
 * 1 つの区分の開閉を切り替えた後の状態を返す（元の並びは変えない）。
 * 一覧に無い区分を指定されたら、何も変えない。
 * @param {readonly string[]} collapsed 閉じている区分
 * @param {string} filter 切り替える区分
 * @param {readonly string[]} filters いま表示する区分の filter
 * @returns {string[]}
 */
export function toggleCollapsed(collapsed, filter, filters) {
  const current = normalizeCollapsed(collapsed, filters);
  if (!filters.includes(filter)) return current;
  const next = current.includes(filter)
    ? current.filter((value) => value !== filter)
    : [...current, filter];
  return normalizeCollapsed(next, filters);
}

/**
 * 見出しに出す印。折りたたんでいても、その区分の失敗や注意書きに気づけるようにする。
 * @param {PullSection} section
 * @returns {{ kind: "error" | "warning", text: string } | null}
 */
export function sectionBadge(section) {
  if (section.error) return { kind: "error", text: "取得失敗" };
  if (section.warnings.length > 0) return { kind: "warning", text: "注意あり" };
  return null;
}
