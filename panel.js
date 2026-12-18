// サイドパネルの画面。chrome.* と DOM を触るのはここ。判断・整形は core/ に任せる。
// 取得はこのページが見えている間だけ行う（開いた時・見える状態に戻った時・一定間隔・手動）。

import { fetchPulls } from "./api.js";
import { describeError, describeWarning } from "./core/errors.js";
import { ciLabel, countLabel, readCache, reviewLabel, toPanelData } from "./core/pulls.js";
import { nextDelay, normalizeSettings, normalizeToken } from "./core/settings.js";
import { decideOpen, wantsNewTab } from "./core/tabs.js";

/** @typedef {import("./core/pulls.js").PanelData} PanelData */
/** @typedef {import("./core/pulls.js").PullItem} PullItem */
/** @typedef {import("./core/pulls.js").PullSection} PullSection */

// chrome.storage.local に置くもの（トークンは sync に入れない）。
const TOKEN_KEY = "token";
const SETTINGS_KEY = "settings";
// chrome.storage.session に置くもの（前回の結果。ブラウザを閉じると消える）。
const CACHE_KEY = "lastResult";

/**
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
function el(id, type) {
  const node = document.getElementById(id);
  if (!(node instanceof type)) throw new Error(`#${id} が見つかりません`);
  return node;
}

const dom = {
  status: el("status", HTMLElement),
  refresh: el("refresh", HTMLButtonElement),
  toggleSettings: el("toggle-settings", HTMLButtonElement),
  listView: el("list-view", HTMLElement),
  notices: el("notices", HTMLElement),
  setup: el("setup", HTMLElement),
  setupOpen: el("setup-open", HTMLButtonElement),
  sections: el("sections", HTMLElement),
  mineCount: el("mine-count", HTMLElement),
  mineList: el("mine-list", HTMLUListElement),
  reviewCount: el("review-count", HTMLElement),
  reviewList: el("review-list", HTMLUListElement),
  viewer: el("viewer", HTMLElement),
  settingsView: el("settings-view", HTMLElement),
  tokenForm: el("token-form", HTMLFormElement),
  tokenState: el("token-state", HTMLElement),
  tokenInput: el("token-input", HTMLInputElement),
  tokenRemove: el("token-remove", HTMLButtonElement),
  prefsForm: el("prefs-form", HTMLFormElement),
  intervalInput: el("interval-input", HTMLInputElement),
  teamInput: el("team-input", HTMLInputElement),
  prefsSaved: el("prefs-saved", HTMLElement),
  settingsClose: el("settings-close", HTMLButtonElement),
};

const state = {
  token: "",
  settings: normalizeSettings(undefined),
  /** @type {PanelData | null} */
  data: null,
  /** 最後に取得できた時刻（ミリ秒）。 */
  fetchedAt: 0,
  /** @type {import("./core/errors.js").FetchError | null} */
  error: null,
  warning: "",
  /** 画面の操作（タブを開くなど）に失敗したときの 1 行。 */
  actionError: "",
  loading: false,
  slowed: false,
  settingsOpen: false,
  /** 取得のたびに増やす。古い取得の結果を捨てるために使う。 */
  generation: 0,
};

/** @type {ReturnType<typeof setTimeout> | undefined} */
let timer;

// ---- 取得 ----

/**
 * PR を取得して画面に反映する。
 * @param {{ force?: boolean }} [options] force: 取得中でもやり直す（トークンや設定を変えたとき）
 */
async function refresh({ force = false } = {}) {
  if (state.loading && !force) return;
  clearTimeout(timer);
  if (state.token === "") {
    render();
    return;
  }

  state.generation += 1;
  const generation = state.generation;
  state.loading = true;
  render();

  const result = await fetchPulls(state.token, {
    includeTeamReviews: state.settings.includeTeamReviews,
  });
  // 待っている間にトークンや設定が変わっていたら、この結果は使わない。
  if (generation !== state.generation) return;

  state.loading = false;
  if (result.ok) {
    state.data = toPanelData(result.data);
    state.fetchedAt = Date.now();
    state.error = null;
    state.warning = result.warning;
    await saveCache();
  } else {
    // 前回の結果（state.data）は残し、薄く表示する。
    state.error = result.error;
  }
  schedule();
  render();
}

/** 次の取得を予約する。ページが見えていない間は予約しない。 */
function schedule() {
  clearTimeout(timer);
  const remaining =
    state.error?.kind === "rate-limited" ? 0 : (state.data?.rateLimit?.remaining ?? null);
  const { delayMs, slowed } = nextDelay({
    intervalMinutes: state.settings.intervalMinutes,
    remaining,
  });
  state.slowed = slowed;
  if (document.hidden || state.token === "") return;
  timer = setTimeout(() => void refresh(), delayMs);
}

async function saveCache() {
  try {
    await chrome.storage.session.set({
      [CACHE_KEY]: { fetchedAt: state.fetchedAt, data: state.data },
    });
  } catch {
    // 前回の結果を残せなくても、表示は続けられる。
  }
}

async function clearResult() {
  state.generation += 1;
  state.loading = false;
  state.data = null;
  state.fetchedAt = 0;
  state.error = null;
  state.warning = "";
  try {
    await chrome.storage.session.remove(CACHE_KEY);
  } catch {
    // 消せなくても、次に取得できれば上書きされる。
  }
}

// ---- PR を開く ----

/**
 * 既にその PR を開いているタブがあれば切り替え、無ければ新しいタブで開く。
 * @param {string} url
 * @param {boolean} forceNew 必ず新しいタブで開く
 */
async function openPull(url, forceNew) {
  state.actionError = "";
  try {
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    // タブの URL は、この場で PR のタブを探すためだけに使う（保存も送信もしない）。
    const tabs = forceNew ? [] : await chrome.tabs.query({ url: "https://github.com/*" });
    const action = decideOpen({
      prUrl: url,
      tabs,
      currentWindowId: active?.windowId ?? null,
      activeTabIndex: active?.index ?? null,
      forceNew,
    });
    if (action.type === "switch") {
      await chrome.tabs.update(action.tabId, { active: true });
      await chrome.windows.update(action.windowId, { focused: true });
      return;
    }
    /** @type {chrome.tabs.CreateProperties} */
    const properties = { url: action.url };
    if (action.index !== null) properties.index = action.index;
    if (active) properties.windowId = active.windowId;
    await chrome.tabs.create(properties);
  } catch {
    try {
      await chrome.tabs.create({ url });
    } catch {
      state.actionError = "PR を開けませんでした。";
      render();
    }
  }
}

// ---- 表示 ----

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {string} className
 * @param {string} [text]
 * @returns {HTMLElementTagNameMap[K]}
 */
function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {PullItem} item
 * @param {boolean} showAuthor レビュー依頼の側では作者も出す
 * @returns {HTMLLIElement}
 */
function renderItem(item, showAuthor) {
  const link = make("a", item.isDraft ? "pull draft" : "pull");
  link.href = item.url;
  link.target = "_blank";
  link.rel = "noreferrer";

  const title = make("span", "title");
  if (item.isDraft) title.append(make("span", "tag", "Draft"));
  title.append(item.title);

  const meta = make("span", "meta");
  meta.append(make("span", "repo", `${item.repo} #${item.number}`));
  if (showAuthor) meta.append(make("span", "author", `by ${item.author}`));
  const review = reviewLabel(item.review);
  if (review) meta.append(make("span", `state ${item.review}`, review));
  const ci = ciLabel(item.ci);
  if (ci) meta.append(make("span", `state ${item.ci}`, ci));

  link.append(title, meta);
  const li = make("li", "");
  li.append(link);
  return li;
}

/**
 * @param {HTMLUListElement} list
 * @param {HTMLElement} count
 * @param {PullSection} section
 * @param {{ showAuthor: boolean, emptyText: string }} options
 */
function renderSection(list, count, section, { showAuthor, emptyText }) {
  count.textContent = countLabel(section);
  if (section.items.length === 0) {
    // 件数はあるのに 1 件も読めなかったとき（権限不足など）は「ありません」と言わない。
    const text = section.count > 0 ? "一覧を取得できませんでした。" : emptyText;
    list.replaceChildren(make("li", "empty", text));
    return;
  }
  list.replaceChildren(...section.items.map((item) => renderItem(item, showAuthor)));
}

function renderNotices() {
  /** @type {HTMLElement[]} */
  const lines = [];
  if (state.error && state.token !== "") {
    const { text, offerSettings } = describeError(state.error);
    const line = make("p", "error", text);
    if (offerSettings) {
      const button = make("button", "link", "設定を開く");
      button.type = "button";
      button.addEventListener("click", () => setSettingsOpen(true));
      line.append(" ", button);
    }
    lines.push(line);
  }
  if (state.actionError) lines.push(make("p", "error", state.actionError));
  if (state.warning && !state.error) lines.push(make("p", "", describeWarning(state.warning)));
  if (state.slowed && state.token !== "") {
    lines.push(make("p", "", "GitHub API の利用上限が近いので、更新を遅らせています。"));
  }
  dom.notices.replaceChildren(...lines);
}

/** @returns {string} */
function statusText() {
  if (state.token === "") return "";
  if (state.loading) return "更新中…";
  if (state.fetchedAt === 0) return "";
  const time = new Date(state.fetchedAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  return state.error ? `前回の結果（${time}）` : `最終更新 ${time}`;
}

function render() {
  const hasToken = state.token !== "";
  dom.listView.hidden = state.settingsOpen;
  dom.settingsView.hidden = !state.settingsOpen;
  dom.toggleSettings.setAttribute("aria-pressed", String(state.settingsOpen));
  dom.refresh.disabled = !hasToken || state.loading;
  dom.status.textContent = statusText();

  renderNotices();
  dom.setup.hidden = hasToken;
  dom.sections.hidden = !hasToken || state.data === null;
  dom.sections.classList.toggle("stale", state.error !== null);
  if (state.data) {
    renderSection(dom.mineList, dom.mineCount, state.data.mine, {
      showAuthor: false,
      emptyText: "開いている PR はありません。",
    });
    renderSection(dom.reviewList, dom.reviewCount, state.data.review, {
      showAuthor: true,
      emptyText: "レビュー依頼はありません。",
    });
    dom.viewer.textContent = state.data.viewerLogin ? `@${state.data.viewerLogin} として取得` : "";
  }

  dom.tokenState.textContent = hasToken
    ? "設定済みです。貼り直すと置き換わります（保存済みのトークンは表示しません）。"
    : "未設定です。";
  dom.tokenRemove.disabled = !hasToken;
}

/** @param {boolean} open */
function setSettingsOpen(open) {
  state.settingsOpen = open;
  if (open) {
    dom.tokenInput.value = "";
    dom.intervalInput.value = String(state.settings.intervalMinutes);
    dom.teamInput.checked = state.settings.includeTeamReviews;
    dom.prefsSaved.textContent = "";
  }
  render();
}

// ---- 操作 ----

/** @param {MouseEvent} event */
function onListClick(event) {
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest("a.pull");
  if (!(link instanceof HTMLAnchorElement)) return;
  // 左クリックと中クリックだけを扱う。そのままにするとパネル自体が移動してしまうので止める。
  if (event.button !== 0 && event.button !== 1) return;
  event.preventDefault();
  void openPull(link.href, wantsNewTab(event));
}

for (const list of [dom.mineList, dom.reviewList]) {
  list.addEventListener("click", onListClick);
  list.addEventListener("auxclick", onListClick);
}

dom.refresh.addEventListener("click", () => void refresh());
dom.toggleSettings.addEventListener("click", () => setSettingsOpen(!state.settingsOpen));
dom.setupOpen.addEventListener("click", () => setSettingsOpen(true));
dom.settingsClose.addEventListener("click", () => setSettingsOpen(false));

dom.tokenForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const token = normalizeToken(dom.tokenInput.value);
  if (token === "") {
    dom.tokenState.textContent = "トークンを入力してください。";
    return;
  }
  await chrome.storage.local.set({ [TOKEN_KEY]: token });
  dom.tokenInput.value = "";
  state.token = token;
  await clearResult();
  setSettingsOpen(false);
  void refresh({ force: true });
});

dom.tokenRemove.addEventListener("click", async () => {
  await chrome.storage.local.remove(TOKEN_KEY);
  state.token = "";
  clearTimeout(timer);
  await clearResult();
  render();
});

dom.prefsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  state.settings = normalizeSettings({
    intervalMinutes: dom.intervalInput.value,
    includeTeamReviews: dom.teamInput.checked,
  });
  await chrome.storage.local.set({ [SETTINGS_KEY]: state.settings });
  dom.intervalInput.value = String(state.settings.intervalMinutes);
  dom.prefsSaved.textContent = "保存しました。";
  void refresh({ force: true });
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearTimeout(timer);
  else void refresh();
});

// ---- 起動 ----

async function start() {
  const stored = await chrome.storage.local.get([TOKEN_KEY, SETTINGS_KEY]);
  state.token = normalizeToken(stored[TOKEN_KEY]);
  state.settings = normalizeSettings(stored[SETTINGS_KEY]);

  // 前回の結果があれば、取得を待たずにまず出す。
  if (state.token !== "") {
    try {
      const cached = readCache((await chrome.storage.session.get(CACHE_KEY))[CACHE_KEY]);
      if (cached) {
        state.data = cached.data;
        state.fetchedAt = cached.fetchedAt;
      }
    } catch {
      // 読めなければ、取得した結果を待つ。
    }
  }
  render();
  if (!document.hidden) await refresh();
}

void start();
