// 行を押したとき、どのタブで PR を開くかを決める（docs/design.md 4章「行を押したときの開き方」）。
// 既にその PR を開いているタブがあれば切り替え、無ければ新しいタブ。

/**
 * @typedef {object} PrRef
 * @property {string} owner 小文字にしたもの
 * @property {string} repo 小文字にしたもの
 * @property {number} number
 */

/**
 * `chrome.tabs.Tab` のうち、判断に使う部分。
 * @typedef {object} TabInfo
 * @property {number} [id]
 * @property {number} windowId
 * @property {string} [url]
 * @property {number} [lastAccessed] 最後に見た時刻（ミリ秒）。古い Chrome には無い
 */

/**
 * @typedef {{ type: "switch", tabId: number, windowId: number } | { type: "create", url: string, index: number | null }} OpenAction
 */

const PR_PATH = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/.*)?$/;

/**
 * github.com の PR のページ（`/files` などの下位ページを含む）の URL から、どの PR かを取り出す。
 * PR のページでなければ null。owner / repo は大文字小文字を区別しないので小文字に揃える。
 * @param {string} url
 * @returns {PrRef | null}
 */
export function parsePrUrl(url) {
  /** @type {URL} */
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "github.com") return null;
  // pathname に ? と # 以降は入らない。番号の直後が末尾か / のときだけ一致する（/pull/1234 を除く）。
  const match = PR_PATH.exec(parsed.pathname);
  if (!match) return null;
  const [, owner = "", repo = "", number = ""] = match;
  return { owner: owner.toLowerCase(), repo: repo.toLowerCase(), number: Number(number) };
}

/**
 * タブの URL が、その PR のページか。
 * @param {string} prUrl
 * @param {string | undefined} tabUrl
 * @returns {boolean}
 */
export function isSamePr(prUrl, tabUrl) {
  if (tabUrl === undefined) return false;
  const pr = parsePrUrl(prUrl);
  const tab = parsePrUrl(tabUrl);
  return (
    pr !== null &&
    tab !== null &&
    pr.owner === tab.owner &&
    pr.repo === tab.repo &&
    pr.number === tab.number
  );
}

/**
 * その PR を開いているタブを 1 つ選ぶ。今のウィンドウのもの → 最後に見たもの、の順。無ければ null。
 * @template {TabInfo} T
 * @param {string} prUrl
 * @param {readonly T[]} tabs
 * @param {number | null} currentWindowId
 * @returns {T | null}
 */
export function pickTab(prUrl, tabs, currentWindowId) {
  /** @type {T | null} */
  let best = null;
  for (const tab of tabs) {
    if (tab.id === undefined || !isSamePr(prUrl, tab.url)) continue;
    if (best === null || isBetter(tab, best, currentWindowId)) best = tab;
  }
  return best;
}

/**
 * @param {TabInfo} candidate
 * @param {TabInfo} current
 * @param {number | null} currentWindowId
 * @returns {boolean}
 */
function isBetter(candidate, current, currentWindowId) {
  const candidateHere = candidate.windowId === currentWindowId;
  const currentHere = current.windowId === currentWindowId;
  if (candidateHere !== currentHere) return candidateHere;
  // lastAccessed が無い Chrome では差が付かず、先に見つかったもの（タブの並びで先頭）が残る。
  return (candidate.lastAccessed ?? 0) > (current.lastAccessed ?? 0);
}

/**
 * 行を押したときの動きを決める。
 * @param {object} input
 * @param {string} input.prUrl 開きたい PR の URL
 * @param {readonly TabInfo[]} input.tabs 開いているタブ
 * @param {number | null} input.currentWindowId 今のウィンドウ
 * @param {number | null} input.activeTabIndex 今のタブの位置。分からなければ null
 * @param {boolean} input.forceNew 必ず新しいタブで開くか（Cmd+クリック）
 * @returns {OpenAction}
 */
export function decideOpen({ prUrl, tabs, currentWindowId, activeTabIndex, forceNew }) {
  if (!forceNew) {
    const tab = pickTab(prUrl, tabs, currentWindowId);
    // 切り替えるだけで URL は変えない（/files を見ていたならそのまま）。
    if (tab && tab.id !== undefined) {
      return { type: "switch", tabId: tab.id, windowId: tab.windowId };
    }
  }
  // 新しいタブは今のタブの右隣に開く。
  return { type: "create", url: prUrl, index: activeTabIndex === null ? null : activeTabIndex + 1 };
}

/**
 * クリックが「必ず新しいタブで開く」操作か。macOS は Cmd、それ以外は Ctrl。中クリックも同じ扱い。
 * @param {{ metaKey: boolean, ctrlKey: boolean, button: number }} event
 * @returns {boolean}
 */
export function wantsNewTab(event) {
  return event.metaKey || event.ctrlKey || event.button === 1;
}
