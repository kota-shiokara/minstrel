// サイドパネルの画面。chrome.* と DOM を触るのはここ。判断・整形は core/ に任せる。
// 取得はこのページが見えている間だけ行う。開いた時・見える状態に戻った時は、前回の取得から
// 間隔がたっていたときだけ取る。それ以外は、予約した時刻と、更新ボタンだけ（core/pacing.js）。

import { normalizeCollapsed, sectionBadge, toggleCollapsed } from "./core/collapse.js";
import { describeError } from "./core/errors.js";
import {
  decideFetch,
  finished,
  NO_PACING,
  normalizePacing,
  refreshButton,
  resultLabel,
  started,
} from "./core/pacing.js";
import { countLabel, readCache, relativeTime, toCache } from "./core/pulls.js";
import { INBOX_PAGE, SECTIONS } from "./core/query.js";
import { normalizeSettings } from "./core/settings.js";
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
// 同じく session に置く、取得の記録（いつ取ったか・失敗の回数・止められている時刻）。
// パネルを開き直しても、ほかのウィンドウのパネルとも、同じ記録で頻度を守る。
const PACING_KEY = "pacing";

// 取得中であることを、ほかのウィンドウのパネルと共有する鍵（Web Locks）。
const LOCK_NAME = "minstrel-fetch";
// ほかのパネルが取得中だったとき、結果を読みに行くまでの待ち時間。
const LOCK_RETRY_MS = 3000;
// setTimeout に渡す待ち時間の上限。長い待ちは、ここで一度起きて判断し直す。
const MAX_TIMER_MS = 60 * 60_000;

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
  /** 表示している結果を取得した時刻（ミリ秒）。無ければ 0。 */
  fetchedAt: 0,
  /** 取得の記録。chrome.storage.session にあるものの写し。 */
  /** @type {import("./core/pacing.js").Pacing} */
  pacing: { ...NO_PACING },
  /** 次の自動更新の時刻。予約していなければ null。 */
  /** @type {number | null} */
  nextAt: null,
  /** 折りたたんでいる区分の filter。 */
  /** @type {string[]} */
  collapsed: [],
  /** この画面での直近の取得で、応答はあったが、どの区分も読めなかった。 */
  allFailed: false,
  /** 画面の操作（タブを開くなど）に失敗したときの 1 行。 */
  actionError: "",
  loading: false,
  settingsOpen: false,
};

/** @type {ReturnType<typeof setTimeout> | undefined} */
let timer;
/** 更新ボタンが押せるようになる時刻に、表示を直すためのタイマー。 */
/** @type {ReturnType<typeof setTimeout> | undefined} */
let buttonTimer;
/** この画面が、取るかどうかの判断〜取得の途中か。 */
let busy = false;

// ---- 取得 ----

/**
 * session に置いた記録と前回の結果を読み直す。ほかのウィンドウのパネルが取っていれば、それを使う。
 */
async function loadShared() {
  try {
    const stored = await chrome.storage.session.get([CACHE_KEY, PACING_KEY]);
    // 記録が無いとき（保存に失敗していた場合）は、この画面が覚えているものを使い続ける。
    if (stored[PACING_KEY] !== undefined) {
      state.pacing = normalizePacing(stored[PACING_KEY], Date.now());
    }
    const cached = readCache(stored[CACHE_KEY]);
    if (cached && cached.fetchedAt > state.fetchedAt) {
      state.data = cached.data;
      state.fetchedAt = cached.fetchedAt;
      state.allFailed = false;
    }
  } catch {
    // 読めなければ、この画面が覚えているもので判断する。
  }
}

/** @param {boolean} withResult 前回の結果も保存する */
async function saveShared(withResult) {
  try {
    /** @type {Record<string, unknown>} */
    const items = { [PACING_KEY]: state.pacing };
    if (withResult && state.data) items[CACHE_KEY] = toCache(state.data, state.fetchedAt);
    await chrome.storage.session.set(items);
  } catch {
    // 保存できなくても、この画面の中では記録を守れる。
  }
}

/**
 * ほかのパネル（別のウィンドウ）が取得中でなければ work を行う。
 * @param {() => Promise<void>} work
 * @returns {Promise<boolean>} 行ったか（ほかが取得中なら false）
 */
async function withFetchLock(work) {
  if (!navigator.locks) {
    await work();
    return true;
  }
  return navigator.locks.request(LOCK_NAME, { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    await work();
    return true;
  });
}

/** @param {boolean} manual */
function decide(manual) {
  return decideFetch({
    pacing: state.pacing,
    hasResult: state.fetchedAt > 0,
    intervalMinutes: state.settings.intervalMinutes,
    now: Date.now(),
    manual,
  });
}

/** PR を取得して、結果と記録を保存する。取ってよいかの判断は呼ぶ側で済ませておく。 */
async function fetchNow() {
  // 取り始めたことを先に書く（ほかのパネルや、開き直した自分が、続けて取らないように）。
  state.pacing = started(state.pacing, Date.now());
  await saveShared(false);
  state.loading = true;
  render();
  try {
    const result = await fetchPulls();
    const now = Date.now();
    if (result.ok) {
      state.data = result.data;
      // 区分が 1 つでも読めていれば成功として数える。全部だめなら、間隔を延ばす。
      state.allFailed = result.failed > 0 && result.failed === result.data.sections.length;
      if (!state.allFailed) state.fetchedAt = now;
      state.pacing = finished({
        pacing: state.pacing,
        now,
        error: null,
        allFailed: state.allFailed,
      });
      await saveShared(!state.allFailed);
    } else {
      // 前回の結果（state.data）は残し、薄く表示する。
      state.allFailed = false;
      state.pacing = finished({ pacing: state.pacing, now, error: result.error });
      await saveShared(false);
    }
  } finally {
    state.loading = false;
  }
}

/**
 * 取ってよければ取得して、画面に反映する。取らないときは、保存してある結果を出して次を予約する。
 * @param {boolean} manual 利用者が明示的に頼んだか（更新ボタン・設定の保存）
 */
async function attempt(manual) {
  if (busy) return;
  busy = true;
  clearTimeout(timer);
  let ran = false;
  try {
    ran = await withFetchLock(async () => {
      // 判断の直前に読み直す（ほかのパネルが取ったばかりかもしれない）。
      await loadShared();
      if (decide(manual).fetch) await fetchNow();
    });
    // ほかのパネルが取得中。少し待ってから、その結果を読みに行く。
    if (!ran) await loadShared();
  } finally {
    busy = false;
  }
  schedule(ran ? 0 : LOCK_RETRY_MS);
  render();
}

/**
 * 次の自動更新を予約する。ページが見えていない間は予約しない。
 * @param {number} [minDelayMs] 少なくともこれだけ待つ
 */
function schedule(minDelayMs = 0) {
  clearTimeout(timer);
  state.nextAt = null;
  if (document.hidden) return;
  const now = Date.now();
  const decision = decide(false);
  const at = Math.max(decision.fetch ? now : decision.at, now + minDelayMs);
  state.nextAt = at;
  timer = setTimeout(() => void attempt(false), Math.min(MAX_TIMER_MS, at - now));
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
  const { error } = state.pacing;
  if (error && error.kind !== "login-required") {
    const { text, action } = describeError(error);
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
  const now = Date.now();
  if (state.pacing.blockedUntil > now) {
    lines.push(
      make("p", "", `${clock(state.pacing.blockedUntil)} までは、↻ を押しても更新しません。`),
    );
  } else if (state.pacing.failures > 0) {
    lines.push(make("p", "", "取得に失敗したので、次の自動更新までの間隔を延ばしています。"));
  }
  dom.notices.replaceChildren(...lines);
}

/**
 * @param {number} ms
 * @returns {string} 「HH:MM」
 */
function clock(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** @returns {string} */
function statusText() {
  if (state.loading) return "更新中…";
  if (state.allFailed) {
    const next = resultLabel({ fetchedAt: 0, nextAt: state.nextAt, clock });
    return next ? `取得できませんでした・${next}` : "取得できませんでした";
  }
  // 取り直していないときも、いつの結果かと、次の自動更新がいつかを出す。
  return resultLabel({ fetchedAt: state.fetchedAt, nextAt: state.nextAt, clock });
}

/** 更新ボタンを、押せる・押せない（理由つき）に合わせる。 */
function renderRefreshButton() {
  clearTimeout(buttonTimer);
  const button = refreshButton({ pacing: state.pacing, now: Date.now(), clock });
  const label = button.enabled ? "今すぐ更新" : button.reason;
  dom.refresh.disabled = state.loading || !button.enabled;
  dom.refresh.title = label;
  dom.refresh.setAttribute("aria-label", label);
  if (!button.enabled) {
    // 押せるようになる時刻に、表示を直す。
    const wait = Math.min(MAX_TIMER_MS, Math.max(0, button.at - Date.now())) + 50;
    buttonTimer = setTimeout(render, wait);
  }
}

function render() {
  const { error } = state.pacing;
  const needsLogin = error?.kind === "login-required";
  dom.listView.hidden = state.settingsOpen;
  dom.settingsView.hidden = !state.settingsOpen;
  dom.toggleSettings.setAttribute("aria-pressed", String(state.settingsOpen));
  renderRefreshButton();
  dom.status.textContent = statusText();
  dom.status.title = dom.status.textContent;

  renderNotices();
  dom.login.hidden = !needsLogin;
  dom.sections.hidden = state.data === null;
  dom.sections.classList.toggle("stale", error !== null);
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

dom.refresh.addEventListener("click", () => void attempt(true));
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
  // 更新ボタンと同じ扱い（取ったばかり・止められている間は取らず、次の予約だけ新しい間隔に直す）。
  void attempt(true);
});

// ほかのウィンドウのパネルが取得したら、その結果をすぐ出し、次の予約を合わせる（自分では取らない）。
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "session" || busy) return;
  if (!(CACHE_KEY in changes) && !(PACING_KEY in changes)) return;
  void loadShared().then(() => {
    if (busy) return;
    schedule();
    render();
  });
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearTimeout(timer);
    state.nextAt = null;
  } else {
    // 前回の取得から間隔がたっていなければ、ここでは取らない。
    void attempt(false);
  }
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

  // 前回の結果と取得の記録を読み、まず出す。取るかどうかは attempt が決める。
  await loadShared();
  render();
  if (!document.hidden) await attempt(false);
}

void start();
