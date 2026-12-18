// モックの iframe の中で、panel.js より先に読み込まれる。chrome.* と fetch を差し替える。
// 場面は外枠（harness.js）から受け取り、呼び出しは外枠の記録欄に書く。

(() => {
  /** @type {import("./harness.js").Scenario} */
  const scenario = Reflect.get(window.parent, "mockScenario")();
  /** @type {(line: string) => void} */
  const log = Reflect.get(window.parent, "mockLog");

  /**
   * @param {Record<string, unknown>} initial
   * @param {string} name
   */
  function area(initial, name) {
    const store = new Map(Object.entries(initial));
    return {
      /** @param {string | string[]} keys */
      async get(keys) {
        /** @type {Record<string, unknown>} */
        const result = {};
        for (const key of [keys].flat()) if (store.has(key)) result[key] = store.get(key);
        return result;
      },
      /** @param {Record<string, unknown>} items */
      async set(items) {
        for (const [key, value] of Object.entries(items)) store.set(key, value);
        log(`storage.${name}.set: ${Object.keys(items).join(", ")}`);
      },
      /** @param {string} key */
      async remove(key) {
        store.delete(key);
        log(`storage.${name}.remove: ${key}`);
      },
    };
  }

  /**
   * chrome.storage.local の代わり。中身は外枠に置くので、「読み込み直す」や場面の切り替えをまたいで残る
   *（外枠のページごと再読み込みすると消える）。折りたたみの状態が残ることを確かめるため。
   * @param {Record<string, unknown>} initial
   */
  function persistentArea(initial) {
    /** @type {Record<string, unknown>} */
    const kept = Reflect.get(window.parent, "mockLocalStore");
    const local = area({ ...initial, ...kept }, "local");
    return {
      get: local.get,
      /** @param {Record<string, unknown>} items */
      async set(items) {
        Object.assign(kept, items);
        await local.set(items);
      },
      /** @param {string} key */
      async remove(key) {
        delete kept[key];
        await local.remove(key);
      },
    };
  }

  const tabs = scenario.tabs ?? [
    { id: 1, windowId: 1, index: 0, active: true, url: "https://example.com/" },
  ];

  const chromeMock = {
    storage: {
      // 0.1.0 のトークンが残っている状態から始める（起動時に消されることを記録欄で見る）。
      local: persistentArea(scenario.legacyToken ? { token: "mock-legacy-token" } : {}),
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
