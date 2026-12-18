// サイドパネルの画面。chrome.* と DOM を触るのはここ。判断・整形は core/ に任せる。
// 取得はこのページが見えている間だけ行う（開いた時・見える状態に戻った時・一定間隔・手動）。

import { normalizeCollapsed, sectionBadge, toggleCollapsed } from "./core/collapse.js";
import { describeError } from "./core/errors.js";
import { countLabel, readCache, relativeTime, toCache } from "./core/pulls.js";
import { INBOX_PAGE, SECTIONS } from "./core/query.js";
import { nextDelay, normalizeSettings } from "./core/settings.js";
import { decideOpen, wantsNewTab } from "./core/tabs.js";
import { fetchPulls } from "./github.js";

/** @typedef {import("./core/pulls.js").PanelData} PanelData */
/** @typedef {import("./core/pulls.js").PullItem} PullItem */
/** @typedef {import("./core/pulls.js").PullSection} PullSection */

// chrome.storage.local に置くもの。
const SETTINGS_KEY = "settings";
// 折りたたんでいる区分（filter の並び）。ブラウザを閉じても残す。
const COLLAPSED_KEY = "collapsed";
// 0.1.0 がトークンを置いていた場所。もう使わないので、起動のたびに消す。
const LEGACY_TOKEN_KEY = "token";
// chrome.storage.session に置くもの（前回の結果。ブラウザを閉じると消える）。
const CACHE_KEY = "lastResult";

const LOGIN_URL = "https://github.com/login";

const SECTION_FILTERS = SECTIONS.map((section) => section.filter);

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
  login: el("login", HTMLElement),
  loginOpen: el("login-open", HTMLButtonElement),
  sections: el("sections", HTMLElement),
  settingsView: el("settings-view", HTMLElement),
  prefsForm: el("prefs-form", HTMLFormElement),
  intervalInput: el("interval-input", HTMLInputElement),
  prefsSaved: el("prefs-saved", HTMLElement),
  settingsClose: el("settings-close", HTMLButtonElement),
};

const state = {
  settings: normalizeSettings(undefined),
  /** @type {PanelData | null} */
  data: null,
  /** 最後に取得できた時刻（ミリ秒）。 */
  fetchedAt: 0,
  /** @type {import("./core/errors.js").FetchError | null} */
  error: null,
  /** 折りたたんでいる区分の filter。 */
  /** @type {string[]} */
  collapsed: [],
  /** 全体としては応答があったが、どの区分も読めなかった。 */
  allFailed: false,
  /** 続けて失敗した回数。間隔を延ばすのに使う。 */
  failures: 0,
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
 * @param {{ force?: boolean }} [options] force: 取得中でもやり直す（設定を変えたとき）
 */
async function refresh({ force = false } = {}) {
  if (state.loading && !force) return;
  clearTimeout(timer);

  state.generation += 1;
  const generation = state.generation;
  state.loading = true;
  render();

  const result = await fetchPulls();
  // 待っている間に設定が変わっていたら、この結果は使わない。
  if (generation !== state.generation) return;

  state.loading = false;
  if (result.ok) {
    state.data = result.data;
    state.error = null;
    // 区分が 1 つでも読めていれば成功として数える。全部だめなら、間隔を延ばす。
    state.allFailed = result.failed > 0 && result.failed === result.data.sections.length;
    state.failures = state.allFailed ? state.failures + 1 : 0;
    if (!state.allFailed) {
      state.fetchedAt = Date.now();
      await saveCache();
    }
  } else {
    // 前回の結果（state.data）は残し、薄く表示する。
    state.error = result.error;
    state.allFailed = false;
    state.failures += 1;
  }
  schedule();
  render();
}

/** 次の取得を予約する。ページが見えていない間は予約しない。 */
function schedule() {
  clearTimeout(timer);
  const { delayMs, slowed } = nextDelay({
    intervalMinutes: state.settings.intervalMinutes,
    failures: state.failures,
    retryAfterSeconds: state.error?.retryAfterSeconds ?? null,
  });
  state.slowed = slowed;
  if (document.hidden) return;
  timer = setTimeout(() => void refresh(), delayMs);
}

async function saveCache() {
  try {
    if (state.data) {
      await chrome.storage.session.set({ [CACHE_KEY]: toCache(state.data, state.fetchedAt) });
    }
  } catch {
    // 前回の結果を残せなくても、表示は続けられる。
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
    await openInNewTab(url, "PR を開けませんでした。");
  }
}

/**
 * github.com のページ（ログインページなど）を新しいタブで開く。
 * @param {string} url
 * @param {string} failedText 開けなかったときに出す 1 行
 */
async function openInNewTab(url, failedText) {
  state.actionError = "";
  try {
    await chrome.tabs.create({ url });
  } catch {
    state.actionError = failedText;
    render();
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
 * @returns {HTMLLIElement}
 */
function renderItem(item) {
  const link = make("a", item.isDraft ? "pull draft" : "pull");
  link.href = item.url;
  link.target = "_blank";
  link.rel = "noreferrer";

  const title = make("span", "title");
  if (item.isDraft) title.append(make("span", "tag", "Draft"));
  // タイトルは文字として入れる（GitHub が返す HTML 版は使わない）。
  title.append(item.title || "（タイトルなし）");

  const meta = make("span", "meta");
  meta.append(make("span", "repo", `${item.repo} #${item.number}`));
  if (item.author) meta.append(make("span", "author", `by ${item.author}`));
  if (item.commentCount !== null && item.commentCount > 0) {
    meta.append(make("span", "", `コメント ${item.commentCount}`));
  }
  if (item.tasks) meta.append(make("span", "", `タスク ${item.tasks.done}/${item.tasks.total}`));
  const updated = relativeTime(item.updatedAt, Date.now());
  if (updated) meta.append(make("span", "", updated));

  link.append(title, meta);
  const li = make("li", "");
  li.append(link);
  return li;
}

/**
 * @param {PullSection} section
 * @returns {HTMLElement}
 */
function renderSection(section) {
  const collapsed = state.collapsed.includes(section.filter);
  const bodyId = `section-body-${section.filter}`;

  // 見出しそのものがボタン。押すと、その区分の一覧を折りたたむ／開く。
  const toggle = make("button", "section-toggle");
  toggle.type = "button";
  toggle.dataset.filter = section.filter;
  toggle.setAttribute("aria-expanded", String(!collapsed));
  toggle.setAttribute("aria-controls", bodyId);
  toggle.append(make("span", "chevron"), make("span", "section-title", section.title));
  if (section.unconfirmed) toggle.append(make("span", "tag", "未確認"));
  toggle.append(make("span", "count", countLabel(section)));
  // 折りたたんでいても、失敗や注意書きがあることは見出しで分かるようにする。
  const badge = sectionBadge(section);
  if (badge) toggle.append(make("span", `badge ${badge.kind}`, badge.text));
  const heading = make("h2", "section-heading");
  heading.append(toggle);

  const list = make("ul", "pulls");
  if (section.error) {
    // この区分だけの失敗。ほかの区分はそのまま出す。
    list.append(make("li", "empty error", describeError(section.error).text));
  } else if (section.items.length === 0) {
    // 件数はあるのに 1 件も読めなかったときは「ありません」と言わない。
    const text = section.count > 0 ? "一覧を読み取れませんでした。" : "ありません。";
    list.append(make("li", "empty", text));
  } else {
    list.append(...section.items.map(renderItem));
  }

  const body = make("div", "section-body");
  body.id = bodyId;
  body.hidden = collapsed;
  body.append(...section.warnings.map((warning) => make("p", "note", warning)), list);

  const node = make("section", "");
  node.append(heading, body);
  return node;
}

/**
 * 区分の開閉を切り替える。押したボタンにフォーカスを残すため、画面は作り直さずその場で書き換える。
 * @param {HTMLButtonElement} toggle
 */
async function toggleSection(toggle) {
  const filter = toggle.dataset.filter ?? "";
  state.collapsed = toggleCollapsed(state.collapsed, filter, SECTION_FILTERS);
  const collapsed = state.collapsed.includes(filter);
  toggle.setAttribute("aria-expanded", String(!collapsed));
  const body = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
  if (body) body.hidden = collapsed;
  try {
    await chrome.storage.local.set({ [COLLAPSED_KEY]: state.collapsed });
  } catch {
    // 保存できなくても、この場の開閉はできている。次に開いたときは前の状態に戻る。
  }
}

function renderNotices() {
  /** @type {HTMLElement[]} */
  const lines = [];
  // 未ログインは、帯ではなく下の案内（#login）で伝える。
  if (state.error && state.error.kind !== "login-required") {
    const { text, action } = describeError(state.error);
    const line = make("p", "error", text);
    if (action === "inbox") {
      const button = make("button", "link", "github.com で確かめる");
      button.type = "button";
      button.addEventListener(
        "click",
        () => void openInNewTab(INBOX_PAGE, "GitHub を開けませんでした。"),
      );
      line.append(" ", button);
    }
    lines.push(line);
  }
  if (state.actionError) lines.push(make("p", "error", state.actionError));
  if (state.slowed) {
    lines.push(make("p", "", "取得に失敗したので、次の自動更新までの間隔を延ばしています。"));
  }
  dom.notices.replaceChildren(...lines);
}

/** @returns {string} */
function statusText() {
  if (state.loading) return "更新中…";
  if (state.allFailed) return "取得できませんでした";
  if (state.fetchedAt === 0) return "";
  const time = new Date(state.fetchedAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  return state.error ? `前回の結果（${time}）` : `最終更新 ${time}`;
}

function render() {
  const needsLogin = state.error?.kind === "login-required";
  dom.listView.hidden = state.settingsOpen;
  dom.settingsView.hidden = !state.settingsOpen;
  dom.toggleSettings.setAttribute("aria-pressed", String(state.settingsOpen));
  dom.refresh.disabled = state.loading;
  dom.status.textContent = statusText();

  renderNotices();
  dom.login.hidden = !needsLogin;
  dom.sections.hidden = state.data === null;
  dom.sections.classList.toggle("stale", state.error !== null);
  if (state.data) dom.sections.replaceChildren(...state.data.sections.map(renderSection));
}

/** @param {boolean} open */
function setSettingsOpen(open) {
  state.settingsOpen = open;
  if (open) {
    dom.intervalInput.value = String(state.settings.intervalMinutes);
    dom.prefsSaved.textContent = "";
  }
  render();
}

// ---- 操作 ----

/** @param {MouseEvent} event */
function onListClick(event) {
  if (!(event.target instanceof Element)) return;
  const toggle = event.target.closest("button.section-toggle");
  if (toggle instanceof HTMLButtonElement) {
    if (event.button === 0) void toggleSection(toggle);
    return;
  }
  const link = event.target.closest("a.pull");
  if (!(link instanceof HTMLAnchorElement)) return;
  // 左クリックと中クリックだけを扱う。そのままにするとパネル自体が移動してしまうので止める。
  if (event.button !== 0 && event.button !== 1) return;
  event.preventDefault();
  void openPull(link.href, wantsNewTab(event));
}

dom.sections.addEventListener("click", onListClick);
dom.sections.addEventListener("auxclick", onListClick);

dom.refresh.addEventListener("click", () => void refresh());
dom.toggleSettings.addEventListener("click", () => setSettingsOpen(!state.settingsOpen));
dom.loginOpen.addEventListener(
  "click",
  () => void openInNewTab(LOGIN_URL, "ログインページを開けませんでした。"),
);
dom.settingsClose.addEventListener("click", () => setSettingsOpen(false));

dom.prefsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  state.settings = normalizeSettings({ intervalMinutes: dom.intervalInput.value });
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
  try {
    // 0.1.0 で保存したトークンが残っていたら消す（もう使わない。値は読まない）。
    await chrome.storage.local.remove(LEGACY_TOKEN_KEY);
  } catch {
    // 消せなくても動作には関係しない。次の起動でまた試す。
  }
  const stored = await chrome.storage.local.get([SETTINGS_KEY, COLLAPSED_KEY]);
  state.settings = normalizeSettings(stored[SETTINGS_KEY]);
  // いまの区分の一覧に無い区分の状態は、ここで読み捨てる。
  state.collapsed = normalizeCollapsed(stored[COLLAPSED_KEY], SECTION_FILTERS);

  // 前回の結果があれば、取得を待たずにまず出す。
  try {
    const cached = readCache((await chrome.storage.session.get(CACHE_KEY))[CACHE_KEY]);
    if (cached) {
      state.data = cached.data;
      state.fetchedAt = cached.fetchedAt;
    }
  } catch {
    // 読めなければ、取得した結果を待つ。
  }
  render();
  if (!document.hidden) await refresh();
}

void start();
