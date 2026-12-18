// モックの外枠。場面を選び、panel.html に chrome-mock.js を差し込んで iframe に表示する。
// 拡張そのものからは読み込まれない（開発時の確認用）。

import { APP_PAGE, inboxBody, inboxPull, LOGIN_PAGE } from "../core/inbox.fixtures.js";

/**
 * github.com が返す 1 つの応答。body が文字列でなければ JSON にして返す。
 * @typedef {object} MockResponse
 * @property {unknown} body
 * @property {number} [status]
 * @property {string} [url] リダイレクトをたどった後の URL
 * @property {Record<string, string>} [headers]
 */

/**
 * @typedef {object} Scenario
 * @property {string} label
 * @property {Record<string, MockResponse | "network-error">} responses filter の値ごとの応答
 * @property {MockResponse | "network-error"} fallback responses に無い filter への応答
 * @property {boolean} [legacyToken] 0.1.0 のトークンが chrome.storage.local に残っている
 * @property {{ id: number, windowId: number, index: number, active: boolean, url: string, lastAccessed?: number }[]} [tabs]
 * @property {unknown} [cache] chrome.storage.session に入っている前回の結果
 */

const REPO = "example-org/example-repo";
const minutesAgo = (/** @type {number} */ n) => new Date(Date.now() - n * 60_000).toISOString();

/** @type {MockResponse} */
const empty = { body: inboxBody([]) };

/** @type {Record<string, MockResponse>} */
const normal = {
  "needs-action": {
    body: inboxBody([
      inboxPull(
        45,
        "とても長いタイトルの PR。折り返しても 2 行までで切れて、狭いサイドパネルでも崩れないことを確かめるための文章です",
        {
          permalink:
            "https://github.com/example-org/a-very-long-repository-name-for-layout/pull/45",
          repoNameWithOwner: "example-org/a-very-long-repository-name-for-layout",
          commentCount: 12,
          updatedAt: minutesAgo(5),
        },
      ),
    ]),
  },
  "waiting-for-review": {
    body: inboxBody([
      inboxPull(123, "検索結果のキャッシュを追加する", {
        commentCount: 1,
        taskListItemCount: 7,
        completeTaskListItemCount: 5,
        updatedAt: minutesAgo(90),
      }),
      inboxPull(130, "設定画面を作り直す", { isDraft: true, updatedAt: minutesAgo(60 * 30) }),
      inboxPull(140, "タイトルに <b>タグ</b> & 記号が入っている PR", {
        titleHtml: "タイトルに <code>&lt;b&gt;</code> が入っている",
        author: { displayLogin: "hubot" },
        updatedAt: minutesAgo(60 * 24 * 9),
      }),
    ]),
  },
  "ready-to-merge": {
    body: inboxBody([
      inboxPull(9, "依存を更新する", {
        permalink: "https://github.com/octocat/hello-world/pull/9",
        repoNameWithOwner: "octocat/hello-world",
        updatedAt: minutesAgo(1),
      }),
    ]),
  },
};

/** @type {MockResponse} */
const loginRedirect = {
  body: LOGIN_PAGE,
  url: "https://github.com/login?return_to=https%3A%2F%2Fgithub.com%2Fpulls%2Finbox",
};

const cachedResult = {
  fetchedAt: Date.now() - 10 * 60_000,
  data: {
    sections: [
      {
        filter: "waiting-for-review",
        title: "レビュー待ち",
        unconfirmed: false,
        count: 1,
        warnings: [],
        error: null,
        items: [
          {
            url: `https://github.com/${REPO}/pull/123`,
            repo: REPO,
            number: 123,
            title: "検索結果のキャッシュを追加する（前回の結果）",
            isDraft: false,
            author: "octocat",
            commentCount: 1,
            updatedAt: minutesAgo(120),
            tasks: null,
          },
        ],
      },
    ],
  },
};

/** @type {Record<string, Scenario>} */
const scenarios = {
  list: {
    label: "一覧（PR あり。#123 は別ウィンドウ、#140 は今のウィンドウで開いている）",
    responses: normal,
    fallback: empty,
    legacyToken: true,
    tabs: [
      { id: 1, windowId: 1, index: 0, active: false, url: "https://example.com/" },
      { id: 2, windowId: 1, index: 1, active: true, url: `https://github.com/${REPO}/pulls` },
      {
        id: 3,
        windowId: 1,
        index: 2,
        active: false,
        url: "https://github.com/Example-Org/Example-Repo/pull/140/files?w=1",
        lastAccessed: 100,
      },
      { id: 4, windowId: 2, index: 0, active: true, url: `https://github.com/${REPO}/pull/123` },
      { id: 5, windowId: 2, index: 1, active: false, url: `https://github.com/${REPO}/pull/1234` },
    ],
  },
  empty: { label: "0 件（どの区分も PR なし）", responses: {}, fallback: empty },
  login: { label: "未ログイン（ログイン画面に回される）", responses: {}, fallback: loginRedirect },
  loginStale: {
    label: "未ログイン（前回の結果あり）",
    responses: {},
    fallback: loginRedirect,
    cache: cachedResult,
  },
  unauthorized: {
    label: "未ログイン（401 が返る）",
    responses: {},
    fallback: { body: "", status: 401 },
  },
  htmlReturned: {
    label: "データではなくページが返る（ログイン画面ではない HTML）",
    responses: {},
    fallback: { body: APP_PAGE },
  },
  shapeChanged: {
    label: "形が変わった（どの区分も、知っている入れ物が無い）",
    responses: {},
    fallback: { body: { payload: { somethingElse: { items: [] } } } },
  },
  sectionFails: {
    label: "区分ごとの失敗（1 つは形が違う、1 つは 404、1 つは読める）",
    responses: {
      ...normal,
      "needs-action": { body: inboxBody(null) },
      "ready-to-merge": { body: "Not Found", status: 404 },
    },
    fallback: empty,
  },
  partial: {
    label: "一部の項目が読めない・PR 以外が混ざる・総数が読めない",
    responses: {
      "needs-action": {
        body: inboxBody(
          [inboxPull(1, "読める行"), { foo: 1 }, inboxPull(2, "x", { itemType: "issue" })],
          {
            pageInfo: { totalPages: 1, totalCount: 3 },
          },
        ),
      },
      "waiting-for-review": {
        body: inboxBody([{ permalink: `https://github.com/${REPO}/pull/7` }], { pageInfo: null }),
      },
      "ready-to-merge": { body: inboxBody([], { error: "Something went wrong" }) },
    },
    fallback: empty,
  },
  network: { label: "通信に失敗", responses: {}, fallback: "network-error" },
  staleNetwork: {
    label: "通信に失敗（前回の結果あり）",
    responses: {},
    fallback: "network-error",
    cache: cachedResult,
  },
  rateLimited: {
    label: "アクセス過多（429。前回の結果あり）",
    responses: {},
    fallback: { body: "", status: 429, headers: { "retry-after": "600" } },
    cache: cachedResult,
  },
  server: {
    label: "GitHub 側の障害（全区分 503）",
    responses: {},
    fallback: { body: "", status: 503 },
  },
  ssoRedirect: {
    label: "シングルサインオンの画面に回される",
    responses: {},
    fallback: {
      body: "<html><body>SSO</body></html>",
      url: "https://github.com/orgs/example-org/sso",
    },
  },
  many: {
    label: "1 ページに収まらない（総数 42、3 ページ）",
    responses: {
      "waiting-for-review": {
        body: inboxBody(
          Array.from({ length: 20 }, (_, i) => inboxPull(200 + i, `たくさんある PR その ${i + 1}`)),
          { pageInfo: { currentPage: 1, totalPages: 3, totalCount: 42 } },
        ),
      },
    },
    fallback: empty,
  },
};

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

const frame = el("panel", HTMLIFrameElement);
const select = el("scenario", HTMLSelectElement);
const width = el("width", HTMLInputElement);
const log = el("log", HTMLElement);

for (const [key, scenario] of Object.entries(scenarios)) {
  select.append(new Option(scenario.label, key));
}
select.value = new URLSearchParams(location.search).get("scenario") ?? "list";

const clockNote = el("clock", HTMLElement);
/** 時計を進めたぶん（ミリ秒）。 */
let clockOffset = 0;
/** chrome.storage.session の中身。 @type {Record<string, unknown>} */
const sessionStore = {};

function clearSession() {
  for (const key of Object.keys(sessionStore)) delete sessionStore[key];
}

// iframe の中の chrome-mock.js が読む。
Object.assign(window, {
  /** chrome.storage.local の中身。iframe を読み込み直しても残す。 */
  mockLocalStore: {},
  mockSessionStore: sessionStore,
  /** chrome.storage.onChanged の聞き手（開いているパネルのぶん）。 */
  mockStorageListeners: new Set(),
  mockClockOffset: () => clockOffset,
  /** @returns {Scenario | undefined} */
  mockScenario: () => scenarios[select.value],
  /** @param {string} line */
  mockLog: (line) => {
    log.textContent += `${line}\n`;
  },
});

async function load() {
  log.textContent = "";
  frame.style.width = `${width.value}px`;
  const root = new URL("../", location.href).href;
  const html = await (await fetch(`${root}panel.html`, { cache: "no-store" })).text();
  // 相対パスを拡張のルートから解決させ、panel.js より先にモックを読み込む。
  frame.srcdoc = html.replace(
    "<head>",
    `<head><base href="${root}" /><script src="mock/chrome-mock.js"></script>`,
  );
}

/**
 * 時計を進める。予約済みのタイマーは進まないので、続けて「読み込み直す」を押して開き直す。
 * @param {number} ms
 */
function advance(ms) {
  clockOffset += ms;
  clockNote.textContent = `時計: +${Math.round(clockOffset / 1000)} 秒`;
}

el("plus-10s", HTMLButtonElement).addEventListener("click", () => advance(10_000));
el("plus-1m", HTMLButtonElement).addEventListener("click", () => advance(60_000));
el("plus-10m", HTMLButtonElement).addEventListener("click", () => advance(600_000));
el("clear-session", HTMLButtonElement).addEventListener("click", () => {
  clearSession();
  void load();
});

select.addEventListener("change", () => {
  // 場面を変えたら、前の場面の結果と取得の記録は持ち越さない。
  clearSession();
  void load();
});
width.addEventListener("change", load);
el("reload", HTMLButtonElement).addEventListener("click", load);
await load();
