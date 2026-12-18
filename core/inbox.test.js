import assert from "node:assert/strict";
import { test } from "node:test";
import { APP_PAGE, inboxBody, inboxItem, inboxPull, LOGIN_PAGE } from "./inbox.fixtures.js";
import { interpretInboxResponse } from "./inbox.js";

const URL_OK = "https://github.com/pulls/inbox/queries?filter=waiting-for-review&max_pr_age=1m";

/**
 * @param {unknown} body 本文。文字列ならそのまま、それ以外は JSON にする
 * @param {Partial<import("./inbox.js").RawResponse>} [overrides]
 * @returns {import("./inbox.js").SectionResult}
 */
function interpret(body, overrides = {}) {
  return interpretInboxResponse({
    status: 200,
    url: URL_OK,
    retryAfter: null,
    text: typeof body === "string" ? body : JSON.stringify(body),
    ...overrides,
  });
}

/**
 * @param {import("./inbox.js").SectionResult} result
 * @returns {import("./inbox.js").SectionContent}
 */
function okOf(result) {
  if (!result.ok) throw new Error(`成功のはず: ${result.error.kind} ${result.error.detail}`);
  return result.content;
}

/**
 * @param {import("./inbox.js").SectionResult} result
 * @returns {import("./errors.js").FetchError}
 */
function errorOf(result) {
  if (result.ok) throw new Error("失敗のはず");
  return result.error;
}

test("実機で見えた形の応答から、行に出す項目を読む", () => {
  const content = okOf(interpret(inboxBody([inboxItem()])));
  assert.deepEqual(content, {
    count: 1,
    items: [
      {
        url: "https://github.com/example-org/example-repo/pull/123",
        repo: "example-org/example-repo",
        number: 123,
        title: "PRのタイトル",
        isDraft: false,
        author: "octocat",
        commentCount: 1,
        updatedAt: "2026-12-18T15:58:43+09:00",
        tasks: { done: 5, total: 7 },
      },
    ],
    warnings: [],
  });
});

test("行は応答に並んでいる順のまま返す", () => {
  const body = inboxBody([inboxPull(3, "c"), inboxPull(1, "a"), inboxPull(2, "b")]);
  assert.deepEqual(
    okOf(interpret(body)).items.map((item) => item.number),
    [3, 1, 2],
  );
});

test("0 件は、警告なしの成功", () => {
  assert.deepEqual(okOf(interpret(inboxBody([]))), { count: 0, items: [], warnings: [] });
});

test("タイトルは title を使い、titleHtml は使わない", () => {
  const item = inboxItem({
    title: "Fix <b> & co",
    titleHtml: "Fix <code>&lt;b&gt;</code> &amp; co",
  });
  assert.equal(okOf(interpret(inboxBody([item]))).items[0]?.title, "Fix <b> & co");
});

test("Draft・タスクなし・コメントなしをそのまま持つ", () => {
  const item = inboxItem({ isDraft: true, taskListItemCount: 0, commentCount: 0 });
  const [read] = okOf(interpret(inboxBody([item]))).items;
  assert.equal(read?.isDraft, true);
  assert.equal(read?.tasks, null);
  assert.equal(read?.commentCount, 0);
});

test("知らないキーは無視する", () => {
  const item = inboxItem({ somethingNew: { nested: true }, reviewDecision: "APPROVED" });
  const [read] = okOf(interpret(inboxBody([item]))).items;
  assert.deepEqual(Object.keys(read ?? {}).sort(), [
    "author",
    "commentCount",
    "isDraft",
    "number",
    "repo",
    "tasks",
    "title",
    "updatedAt",
    "url",
  ]);
});

test("欠けたキーがあっても、読める項目だけで行を出す", () => {
  const item = { permalink: "https://github.com/example-org/example-repo/pull/7" };
  assert.deepEqual(okOf(interpret(inboxBody([item]))), {
    count: 1,
    items: [
      {
        url: "https://github.com/example-org/example-repo/pull/7",
        repo: "example-org/example-repo",
        number: 7,
        title: "",
        isDraft: false,
        author: "",
        commentCount: null,
        updatedAt: "",
        tasks: null,
      },
    ],
    warnings: [],
  });
});

test("型の違う値は、その項目だけ「なし」にする", () => {
  const item = inboxItem({
    title: 5,
    author: "octocat",
    isDraft: "yes",
    commentCount: "1",
    updatedAt: null,
    taskListItemCount: -1,
  });
  const [read] = okOf(interpret(inboxBody([item]))).items;
  assert.equal(read?.title, "");
  assert.equal(read?.author, "");
  assert.equal(read?.isDraft, false);
  assert.equal(read?.commentCount, null);
  assert.equal(read?.updatedAt, "");
  assert.equal(read?.tasks, null);
});

test("permalink が無ければ、リポジトリ名と番号から URL を組み立てる", () => {
  const item = inboxItem({
    permalink: undefined,
    repoNameWithOwner: "octocat/hello-world",
    number: 9,
  });
  assert.equal(
    okOf(interpret(inboxBody([item]))).items[0]?.url,
    "https://github.com/octocat/hello-world/pull/9",
  );
});

test("permalink の ? や # 以降は落とし、PR そのものの URL にする", () => {
  const item = inboxItem({
    permalink: "https://github.com/octocat/hello-world/pull/9?notification=1#discussion",
  });
  const [read] = okOf(interpret(inboxBody([item]))).items;
  assert.equal(read?.url, "https://github.com/octocat/hello-world/pull/9");
  assert.equal(read?.repo, "octocat/hello-world");
  assert.equal(read?.number, 9);
});

test("github.com 以外や PR 以外を指す permalink は、開く URL にしない", () => {
  for (const permalink of [
    "https://example.com/example-org/example-repo/pull/1",
    "https://github.com.example.com/example-org/example-repo/pull/1",
    "javascript:alert(1)",
    "https://github.com/example-org/example-repo/issues/1",
    "/example-org/example-repo/pull/1",
  ]) {
    // リポジトリ名と番号も使えないようにして、permalink だけで判断させる。
    const item = inboxItem({ permalink, repoNameWithOwner: "x", number: 0 });
    const error = errorOf(interpret(inboxBody([item])));
    assert.equal(error.kind, "shape-changed", permalink);
  }
});

test("permalink がおかしくても、リポジトリ名と番号が読めればそちらで開く", () => {
  const item = inboxItem({ permalink: "https://example.com/x/y/pull/1" });
  assert.equal(
    okOf(interpret(inboxBody([item]))).items[0]?.url,
    "https://github.com/example-org/example-repo/pull/123",
  );
});

test("読めない項目があれば、読めた分を出して警告する", () => {
  const body = inboxBody([inboxItem(), null, { itemType: "pull_request" }], {
    pageInfo: { totalPages: 1, totalCount: 3 },
  });
  const content = okOf(interpret(body));
  assert.equal(content.items.length, 1);
  assert.equal(content.count, 3);
  assert.deepEqual(content.warnings, [
    "2 件の項目を読み取れませんでした。GitHub の応答の形が変わった可能性があります。",
  ]);
});

test("1 件も読めなければ、応答の形が変わった可能性", () => {
  const error = errorOf(interpret(inboxBody([{ foo: 1 }, { bar: 2 }])));
  assert.equal(error.kind, "shape-changed");
  assert.equal(error.detail, "2 件の項目を 1 件も読み取れませんでした");
});

test("PR 以外の種類の項目は出さず、その数を伝える", () => {
  const body = inboxBody([
    inboxItem(),
    inboxItem({ itemType: "issue" }),
    inboxItem({ itemType: "x" }),
  ]);
  const content = okOf(interpret(body));
  assert.equal(content.items.length, 1);
  assert.deepEqual(content.warnings, ["PR 以外の項目 2 件は表示していません。"]);
});

test("PR 以外の項目しか無ければ、0 件として出し、その数を伝える", () => {
  const content = okOf(interpret(inboxBody([inboxItem({ itemType: "issue" })])));
  assert.deepEqual(content.items, []);
  assert.deepEqual(content.warnings, ["PR 以外の項目 1 件は表示していません。"]);
});

test("itemType が無い項目は、PR として読んでみる", () => {
  const item = inboxItem({ itemType: undefined });
  assert.equal(okOf(interpret(inboxBody([item]))).items.length, 1);
});

test("件数は pageInfo.totalCount。複数ページあるときは、読めた数より多くなる", () => {
  const body = inboxBody([inboxPull(1, "a"), inboxPull(2, "b")], {
    pageInfo: { currentPage: 1, totalPages: 3, totalCount: 55 },
  });
  const content = okOf(interpret(body));
  assert.equal(content.count, 55);
  assert.equal(content.items.length, 2);
  assert.deepEqual(content.warnings, []);
});

test("総数が読めなければ警告する。複数ページと分かるなら、取り切れていないことが分かる件数にする", () => {
  const changed =
    "総数（pageInfo.totalCount）を読み取れませんでした。GitHub の応答の形が変わった可能性があります。";
  const none = okOf(interpret(inboxBody([inboxItem()], { pageInfo: null })));
  assert.equal(none.count, 1);
  assert.deepEqual(none.warnings, [changed]);
  const pages = okOf(interpret(inboxBody([inboxItem()], { pageInfo: { totalPages: 2 } })));
  assert.equal(pages.count, 2);
  assert.deepEqual(pages.warnings, [changed]);
});

test("総数より多く読めたら警告し、件数は読めた数に合わせる", () => {
  const body = inboxBody([inboxPull(1, "a"), inboxPull(2, "b")], { pageInfo: { totalCount: 1 } });
  const content = okOf(interpret(body));
  assert.equal(content.count, 2);
  assert.match(content.warnings[0] ?? "", /^総数（1）より多い 2 件を読み取りました。/);
});

test("results が配列でなければ、応答の形が変わった可能性", () => {
  for (const results of [null, {}, "x"]) {
    const error = errorOf(interpret(inboxBody(results)));
    assert.equal(error.kind, "shape-changed");
    assert.equal(error.detail, "results が配列ではありません");
  }
});

test("payload の入れ物が無ければ、応答の形が変わった可能性", () => {
  for (const body of [
    {},
    { payload: {} },
    { payload: { somethingElse: { results: [] } } },
    [],
    1,
  ]) {
    const error = errorOf(interpret(body));
    assert.equal(error.kind, "shape-changed");
    assert.equal(error.detail, "payload.pullsInboxSurfaceContentRoute がありません");
  }
});

test("error に何か入っていたら、GitHub のエラーとして説明を添える", () => {
  const text = errorOf(interpret(inboxBody([], { error: "Something went wrong" })));
  assert.equal(text.kind, "github-error");
  assert.equal(text.detail, "Something went wrong");
  const object = errorOf(interpret(inboxBody(null, { error: { message: "Timed out", code: 1 } })));
  assert.equal(object.kind, "github-error");
  assert.equal(object.detail, "Timed out");
  const unknown = errorOf(interpret(inboxBody([], { error: { type: "X" } })));
  assert.equal(unknown.detail, '{"type":"X"}');
});

test("error があっても行が読めたら、行を出して警告する", () => {
  const content = okOf(interpret(inboxBody([inboxItem()], { error: "partial" })));
  assert.equal(content.items.length, 1);
  assert.deepEqual(content.warnings, ["GitHub がエラーも返しました（partial）。"]);
});

test("長いエラーの説明は 1 行に詰めて切る", () => {
  const error = errorOf(interpret(inboxBody([], { error: `a\n  b ${"x".repeat(500)}` })));
  assert.ok(error.detail.startsWith("a b xxx"));
  assert.equal(error.detail.length, 201);
});

test("ログイン画面に回されたら、未ログイン", () => {
  for (const url of [
    "https://github.com/login?return_to=https%3A%2F%2Fgithub.com%2Fpulls%2Finbox",
    "https://github.com/session",
    "https://github.com/sessions/two-factor/app",
    "https://github.com/sessions/verified-device",
  ]) {
    assert.equal(errorOf(interpret(LOGIN_PAGE, { url })).kind, "login-required", url);
  }
});

test("401 は未ログイン", () => {
  assert.equal(errorOf(interpret("", { status: 401 })).kind, "login-required");
});

test("URL が変わっていなくても、ログイン画面の HTML が返れば未ログイン", () => {
  assert.equal(errorOf(interpret(LOGIN_PAGE)).kind, "login-required");
});

test("ログイン画面とは言えない HTML が返ったら、未ログインとは決めつけない", () => {
  assert.equal(errorOf(interpret(APP_PAGE)).kind, "html-returned");
  assert.equal(errorOf(interpret("  <html><body>x</body></html>")).kind, "html-returned");
});

test("JSON でも HTML でもない本文は、応答の形が変わった可能性", () => {
  for (const text of ["", "not json", "{broken"]) {
    const error = errorOf(interpret(text));
    assert.equal(error.kind, "shape-changed");
    assert.equal(error.detail, "JSON として読めませんでした");
  }
});

test("シングルサインオンの画面に回されたら、その旨を伝える", () => {
  for (const url of [
    "https://github.com/orgs/example-org/sso?return_to=%2Fpulls%2Finbox",
    "https://github.com/enterprises/example-enterprise/sso",
  ]) {
    assert.equal(errorOf(interpret("", { url })).kind, "sso-required", url);
  }
});

test("よそのホストの /login は、GitHub のログイン画面とはみなさない", () => {
  const result = interpret(inboxBody([inboxItem()]), { url: "https://example.com/login" });
  assert.equal(result.ok, true);
});

test("429 はアクセス過多。retry-after が秒数なら持ち帰る", () => {
  const limited = errorOf(interpret("", { status: 429, retryAfter: "120" }));
  assert.equal(limited.kind, "rate-limited");
  assert.equal(limited.retryAfterSeconds, 120);
  assert.equal(errorOf(interpret("", { status: 429 })).retryAfterSeconds, null);
  assert.equal(
    errorOf(interpret("", { status: 429, retryAfter: "Fri, 18 Dec 2026 00:00:00 GMT" }))
      .retryAfterSeconds,
    null,
  );
});

test("400・404・422 は、その区分の問い合わせが受け付けられなかった", () => {
  for (const status of [400, 404, 422]) {
    const error = errorOf(interpret("", { status }));
    assert.equal(error.kind, "rejected");
    assert.equal(error.detail, `HTTP ${status}`);
  }
});

test("403 は拒否、5xx は GitHub 側の障害、その他は予期しない応答", () => {
  assert.equal(errorOf(interpret("", { status: 403 })).kind, "forbidden");
  const server = errorOf(interpret("", { status: 502 }));
  assert.equal(server.kind, "server");
  assert.equal(server.detail, "HTTP 502");
  const other = errorOf(interpret("", { status: 418 }));
  assert.equal(other.kind, "unexpected");
  assert.equal(other.detail, "HTTP 418");
});
