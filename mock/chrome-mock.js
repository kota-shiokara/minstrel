// モックの iframe の中で、panel.js より先に読み込まれる。chrome.* と fetch を差し替える。
// 場面は外枠（harness.js）から受け取り、呼び出しは外枠の記録欄に書く。トークンの値は記録しない。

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

  const tabs = scenario.tabs ?? [
    { id: 1, windowId: 1, index: 0, active: true, url: "https://example.com/" },
  ];

  const chromeMock = {
    storage: {
      local: area(scenario.hasToken ? { token: "mock-token" } : {}, "local"),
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
   * @param {string} url
   * @param {RequestInit} [init]
   */
  async function fetchMock(url, init) {
    const headers = new Headers(init?.headers);
    /** @type {{ variables?: unknown }} */
    const sent = JSON.parse(String(init?.body ?? "{}"));
    log(
      `fetch: ${init?.method ?? "GET"} ${url} / Authorization: ${headers.has("Authorization") ? "あり" : "なし"} / variables: ${JSON.stringify(sent.variables)}`,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (scenario.response === "network-error") throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(scenario.response.body), {
      status: scenario.response.status,
      headers: scenario.response.headers,
    });
  }

  Object.assign(globalThis, { chrome: chromeMock, fetch: fetchMock });
})();
