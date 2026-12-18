// モックの iframe の中で、panel.js より先に読み込まれる。chrome.* と fetch を差し替える。
// 場面は外枠（harness.js）から受け取り、呼び出しは外枠の記録欄に書く。

(() => {
  /** @type {import("./harness.js").Scenario} */
  const scenario = Reflect.get(window.parent, "mockScenario")();
  /** @type {(line: string) => void} */
  const log = Reflect.get(window.parent, "mockLog");

  /**
   * chrome.storage.onChanged の聞き手。外枠に置き、同時に開いたパネルの間で共有する。
   * @type {Set<(changes: Record<string, unknown>, area: string) => void>}
   */
  const listeners = Reflect.get(window.parent, "mockStorageListeners");

  /**
   * chrome.storage の代わり。中身は外枠に置くので、「読み込み直す」（＝パネルを開き直す）をまたいで残り、
   * 同時に開いた 2 つのパネルからも同じものが見える（外枠のページごと再読み込みすると消える）。
   * local は場面を切り替えても残り、session は場面の切り替えと「セッションを消す」（＝Chrome を起動し直す）で消える。
   * @param {Record<string, unknown>} initial 外枠にまだ無いときだけ入れる値
   * @param {"local" | "session"} name
   */
  function area(initial, name) {
    /** @type {Record<string, unknown>} */
    const store = Reflect.get(
      window.parent,
      name === "local" ? "mockLocalStore" : "mockSessionStore",
    );
    for (const [key, value] of Object.entries(initial)) if (!(key in store)) store[key] = value;
    return {
      /** @param {string | string[]} keys */
      async get(keys) {
        /** @type {Record<string, unknown>} */
        const result = {};
        // 実物と同じく、読むたびに写しを返す。
        for (const key of [keys].flat())
          if (key in store) result[key] = structuredClone(store[key]);
        return result;
      },
      /** @param {Record<string, unknown>} items */
      async set(items) {
        Object.assign(store, structuredClone(items));
        log(`storage.${name}.set: ${Object.keys(items).join(", ")}`);
        // 実物と同じく、開いているパネル全部（自分も含む）に変化を知らせる。
        const changes = Object.fromEntries(Object.keys(items).map((key) => [key, {}]));
        for (const listener of listeners) listener(changes, name);
      },
      /** @param {string} key */
      async remove(key) {
        delete store[key];
        log(`storage.${name}.remove: ${key}`);
      },
    };
  }

  // 時計。外枠の「時計を進める」で足したぶんだけ、Date.now() を先に進める。
  const realNow = Date.now;
  Date.now = () => realNow() + Reflect.get(window.parent, "mockClockOffset")();

  const tabs = scenario.tabs ?? [
    { id: 1, windowId: 1, index: 0, active: true, url: "https://example.com/" },
  ];

  const chromeMock = {
    storage: {
      onChanged: {
        /** @param {(changes: Record<string, unknown>, area: string) => void} listener */
        addListener(listener) {
          listeners.add(listener);
          // 開き直したとき、閉じたパネルの聞き手を残さない。
          window.addEventListener("pagehide", () => listeners.delete(listener));
        },
      },
      // 0.1.0 のトークンが残っている状態から始める（起動時に消されることを記録欄で見る）。
      local: area(scenario.legacyToken ? { token: "mock-legacy-token" } : {}, "local"),
      session: area(scenario.cache ? { lastResult: scenario.cache } : {}, "session"),
    },
    tabs: {
      /** @param {{ active?: boolean, lastFocusedWindow?: boolean, url?: string }} query */
      async query(query) {
        log(`tabs.query: ${JSON.stringify(query)}`);
        return tabs.filter((tab) => {
          if (query.active && !tab.active) return false;
          if (query.lastFocusedWindow && tab.windowId !== 1) return false;
          if (query.url && !tab.url.startsWith(query.url.replace(/\*$/, ""))) return false;
          return true;
        });
      },
      /** @param {unknown} properties */
      async create(properties) {
        log(`tabs.create: ${JSON.stringify(properties)}`);
        return {};
      },
      /**
       * @param {number} tabId
       * @param {unknown} properties
       */
      async update(tabId, properties) {
        log(`tabs.update: ${tabId} ${JSON.stringify(properties)}`);
        return {};
      },
    },
    windows: {
      /**
       * @param {number} windowId
       * @param {unknown} properties
       */
      async update(windowId, properties) {
        log(`windows.update: ${windowId} ${JSON.stringify(properties)}`);
        return {};
      },
    },
  };

  /**
   * github.com の代わり。URL の filter で区分を見分け、場面の応答を返す。
   * @param {string} url
   * @param {RequestInit} [init]
   */
  async function fetchMock(url, init) {
    const filter = new URL(url).searchParams.get("filter") ?? "";
    const headers = [...new Headers(init?.headers).keys()].join(", ");
    log(
      `fetch: ${init?.method ?? "GET"} ${url} / credentials: ${init?.credentials ?? "(既定)"} / body: ${init?.body ? "あり" : "なし"} / headers: ${headers}`,
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    const page = scenario.responses[filter] ?? scenario.fallback;
    if (page === "network-error") throw new TypeError("Failed to fetch");
    const body = typeof page.body === "string" ? page.body : JSON.stringify(page.body);
    const response = new Response(body, { status: page.status ?? 200, headers: page.headers });
    // リダイレクトをたどった後の URL（ログイン画面に回された、など）を再現する。
    Object.defineProperty(response, "url", { value: page.url ?? url });
    return response;
  }

  Object.assign(globalThis, { chrome: chromeMock, fetch: fetchMock });
})();
