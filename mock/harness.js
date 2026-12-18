// モックの外枠。場面を選び、panel.html に chrome-mock.js を差し込んで iframe に表示する。
// 拡張そのものからは読み込まれない（開発時の確認用）。

/**
 * @typedef {object} MockResponse
 * @property {number} status
 * @property {Record<string, string>} [headers]
 * @property {unknown} body
 */

/**
 * @typedef {object} Scenario
 * @property {string} label
 * @property {boolean} hasToken
 * @property {MockResponse | "network-error"} response
 * @property {{ id: number, windowId: number, index: number, active: boolean, url: string, lastAccessed?: number }[]} [tabs]
 * @property {unknown} [cache] chrome.storage.session に入っている前回の結果
 */

/**
 * @param {number} number
 * @param {string} title
 * @param {Record<string, unknown>} [overrides]
 */
function pr(number, title, overrides = {}) {
  return {
    number,
    title,
    url: `https://github.com/acme/widgets/pull/${number}`,
    isDraft: false,
    updatedAt: "2026-12-18T01:00:00Z",
    repository: { nameWithOwner: "acme/widgets" },
    author: { login: "me" },
    reviewDecision: null,
    commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
    ...overrides,
  };
}

/** @param {string} state */
const ci = (state) => ({ nodes: [{ commit: { statusCheckRollup: { state } } }] });

const mineNodes = [
  pr(123, "検索結果のキャッシュを追加する", { reviewDecision: "APPROVED", commits: ci("SUCCESS") }),
  pr(130, "設定画面を作り直す", { isDraft: true, commits: ci("PENDING") }),
  pr(
    45,
    "とても長いタイトルの PR。折り返しても 2 行までで切れて、狭いサイドパネルでも崩れないことを確かめるための文章です",
    {
      url: "https://github.com/acme/a-very-long-repository-name-for-layout/pull/45",
      repository: { nameWithOwner: "acme/a-very-long-repository-name-for-layout" },
      reviewDecision: "CHANGES_REQUESTED",
      commits: ci("FAILURE"),
    },
  ),
  pr(7, "レビュー必須でないリポジトリの PR（状態なし）"),
];

const reviewNodes = [
  pr(140, "API のエラー処理を直す", {
    author: { login: "alice" },
    reviewDecision: "REVIEW_REQUIRED",
    commits: ci("SUCCESS"),
  }),
  pr(9, "依存を更新する", {
    url: "https://github.com/other/tools/pull/9",
    repository: { nameWithOwner: "other/tools" },
    author: { login: "bob" },
    commits: ci("ERROR"),
  }),
];

/**
 * @param {unknown[]} mine
 * @param {unknown[]} review
 * @param {{ mineCount?: number, remaining?: number }} [options]
 */
function data(mine, review, { mineCount = mine.length, remaining = 4990 } = {}) {
  return {
    viewer: { login: "me" },
    mine: { issueCount: mineCount, nodes: mine },
    review: { issueCount: review.length, nodes: review },
    rateLimit: { cost: 1, remaining, resetAt: "2026-12-18T02:00:00Z" },
  };
}

const okResponse = { status: 200, body: { data: data(mineNodes, reviewNodes) } };

const cachedResult = {
  fetchedAt: Date.now() - 10 * 60_000,
  data: {
    viewerLogin: "me",
    rateLimit: null,
    mine: {
      count: 1,
      items: [
        {
          url: "https://github.com/acme/widgets/pull/123",
          repo: "acme/widgets",
          number: 123,
          title: "検索結果のキャッシュを追加する（前回の結果）",
          isDraft: false,
          author: "me",
          updatedAt: "2026-12-18T01:00:00Z",
          review: "approved",
          ci: "success",
        },
      ],
    },
    review: { count: 0, items: [] },
  },
};

/** @type {Record<string, Scenario>} */
const scenarios = {
  list: {
    label: "一覧（PR あり。#123 は別ウィンドウ、#140 は今のウィンドウで開いている）",
    hasToken: true,
    response: okResponse,
    tabs: [
      { id: 1, windowId: 1, index: 0, active: false, url: "https://example.com/" },
      { id: 2, windowId: 1, index: 1, active: true, url: "https://github.com/acme/widgets/pulls" },
      {
        id: 3,
        windowId: 1,
        index: 2,
        active: false,
        url: "https://github.com/Acme/Widgets/pull/140/files?w=1",
        lastAccessed: 100,
      },
      {
        id: 4,
        windowId: 2,
        index: 0,
        active: true,
        url: "https://github.com/acme/widgets/pull/123",
      },
      {
        id: 5,
        windowId: 2,
        index: 1,
        active: false,
        url: "https://github.com/acme/widgets/pull/1234",
      },
    ],
  },
  empty: {
    label: "空（PR なし）",
    hasToken: true,
    response: { status: 200, body: { data: data([], []) } },
  },
  noToken: { label: "トークン未設定", hasToken: false, response: okResponse },
  unauthorized: {
    label: "401（トークンが無効）",
    hasToken: true,
    response: { status: 401, body: { message: "Bad credentials" } },
  },
  forbidden: {
    label: "403（組織がトークンを許可していない）",
    hasToken: true,
    response: {
      status: 403,
      headers: { "x-ratelimit-remaining": "4000" },
      body: { message: "Resource protected by organization SAML enforcement." },
    },
  },
  network: { label: "通信に失敗", hasToken: true, response: "network-error" },
  staleNetwork: {
    label: "通信に失敗（前回の結果あり）",
    hasToken: true,
    response: "network-error",
    cache: cachedResult,
  },
  rateLimited: {
    label: "利用上限に達した（前回の結果あり）",
    hasToken: true,
    response: {
      status: 403,
      headers: { "x-ratelimit-remaining": "0" },
      body: { message: "API rate limit exceeded" },
    },
    cache: cachedResult,
  },
  lowRemaining: {
    label: "利用上限が近い",
    hasToken: true,
    response: { status: 200, body: { data: data(mineNodes, reviewNodes, { remaining: 120 }) } },
  },
  partial: {
    label: "一部だけ取得できた（data と errors）",
    hasToken: true,
    response: {
      status: 200,
      body: {
        data: data(mineNodes.slice(0, 1), [null]),
        errors: [
          { type: "FORBIDDEN", message: "Resource not accessible by personal access token" },
        ],
      },
    },
  },
  many: {
    label: "30 件を超える",
    hasToken: true,
    response: {
      status: 200,
      body: {
        data: data(
          Array.from({ length: 30 }, (_, i) => pr(200 + i, `たくさんある PR その ${i + 1}`)),
          reviewNodes,
          { mineCount: 42 },
        ),
      },
    },
  },
  graphql: {
    label: "クエリが拒否された",
    hasToken: true,
    response: {
      status: 200,
      body: { errors: [{ message: "Field 'x' doesn't exist on type 'PullRequest'" }] },
    },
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

// iframe の中の chrome-mock.js が読む。
Object.assign(window, {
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

select.addEventListener("change", load);
width.addEventListener("change", load);
el("reload", HTMLButtonElement).addEventListener("click", load);
await load();

export {};
