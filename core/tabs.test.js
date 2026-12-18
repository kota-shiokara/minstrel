import assert from "node:assert/strict";
import { test } from "node:test";
import { decideOpen, isSamePr, parsePrUrl, pickTab, wantsNewTab } from "./tabs.js";

const PR = "https://github.com/owner/repo/pull/123";

test("PR の URL から owner・repo・番号を取り出す", () => {
  assert.deepEqual(parsePrUrl(PR), { owner: "owner", repo: "repo", number: 123 });
});

test("PR のページでない URL は null", () => {
  for (const url of [
    "https://github.com/owner/repo",
    "https://github.com/owner/repo/pulls",
    "https://github.com/owner/repo/issues/123",
    "https://github.com/owner/repo/pull/",
    "https://github.com/owner/repo/pull/abc",
    "https://github.com/pull/123",
    "https://example.com/owner/repo/pull/123",
    "https://gist.github.com/owner/repo/pull/123",
    "http://github.com/owner/repo/pull/123",
    "chrome://extensions",
    "",
    "not a url",
  ]) {
    assert.equal(parsePrUrl(url), null, url);
  }
});

test("PR の下位ページ・クエリ・フラグメントは同じ PR とみなす", () => {
  for (const suffix of [
    "",
    "/",
    "/files",
    "/commits",
    "/checks",
    "/commits/0123abc",
    "#issuecomment-1",
    "?w=1",
    "/files?w=1#diff-abc",
  ]) {
    assert.equal(isSamePr(PR, `${PR}${suffix}`), true, suffix);
  }
});

test("番号が前方一致するだけの PR は別物", () => {
  assert.equal(isSamePr(PR, "https://github.com/owner/repo/pull/1234"), false);
  assert.equal(isSamePr(PR, "https://github.com/owner/repo/pull/12"), false);
  assert.equal(isSamePr(PR, "https://github.com/owner/repo/pull/123abc"), false);
});

test("別のリポジトリ・別の owner の同じ番号は別物", () => {
  assert.equal(isSamePr(PR, "https://github.com/owner/repo2/pull/123"), false);
  assert.equal(isSamePr(PR, "https://github.com/other/repo/pull/123"), false);
});

test("owner と repo は大文字小文字を区別しない", () => {
  assert.equal(isSamePr(PR, "https://github.com/Owner/REPO/pull/123/files"), true);
});

test("URL の無いタブ・PR でないタブは一致しない", () => {
  assert.equal(isSamePr(PR, undefined), false);
  assert.equal(isSamePr(PR, "https://github.com/owner/repo/issues/123"), false);
});

test("その PR を開いているタブが無ければ null", () => {
  const tabs = [{ id: 1, windowId: 1, url: "https://github.com/owner/repo/pull/1234" }];
  assert.equal(pickTab(PR, tabs, 1), null);
  assert.equal(pickTab(PR, [], 1), null);
});

test("複数あれば、今のウィンドウのタブを優先する", () => {
  const tabs = [
    { id: 1, windowId: 2, url: PR, lastAccessed: 900 },
    { id: 2, windowId: 1, url: `${PR}/files`, lastAccessed: 100 },
  ];
  assert.equal(pickTab(PR, tabs, 1)?.id, 2);
});

test("同じウィンドウ同士なら、最後に見たタブを選ぶ", () => {
  const tabs = [
    { id: 1, windowId: 1, url: PR, lastAccessed: 100 },
    { id: 2, windowId: 1, url: `${PR}/files`, lastAccessed: 900 },
    { id: 3, windowId: 1, url: `${PR}/commits`, lastAccessed: 500 },
  ];
  assert.equal(pickTab(PR, tabs, 1)?.id, 2);
});

test("今のウィンドウに無ければ、ほかのウィンドウで最後に見たタブを選ぶ", () => {
  const tabs = [
    { id: 1, windowId: 2, url: PR, lastAccessed: 100 },
    { id: 2, windowId: 3, url: PR, lastAccessed: 900 },
  ];
  assert.equal(pickTab(PR, tabs, 1)?.id, 2);
});

test("lastAccessed が無ければ、先に並んでいるタブを選ぶ", () => {
  const tabs = [
    { id: 1, windowId: 1, url: PR },
    { id: 2, windowId: 1, url: PR },
  ];
  assert.equal(pickTab(PR, tabs, 1)?.id, 1);
});

test("id の無いタブは選ばない", () => {
  assert.equal(pickTab(PR, [{ windowId: 1, url: PR }], 1), null);
});

test("既に開いていれば、そのタブへ切り替える", () => {
  const tabs = [
    { id: 5, windowId: 1, url: "https://github.com/owner/repo/pull/1234" },
    { id: 7, windowId: 2, url: `${PR}/files` },
  ];
  assert.deepEqual(
    decideOpen({ prUrl: PR, tabs, currentWindowId: 1, activeTabIndex: 3, forceNew: false }),
    { type: "switch", tabId: 7, windowId: 2 },
  );
});

test("開いていなければ、今のタブの右隣に新しいタブで開く", () => {
  assert.deepEqual(
    decideOpen({ prUrl: PR, tabs: [], currentWindowId: 1, activeTabIndex: 3, forceNew: false }),
    { type: "create", url: PR, index: 4 },
  );
});

test("今のタブの位置が分からなければ、位置を指定せずに開く", () => {
  assert.deepEqual(
    decideOpen({
      prUrl: PR,
      tabs: [],
      currentWindowId: null,
      activeTabIndex: null,
      forceNew: false,
    }),
    { type: "create", url: PR, index: null },
  );
});

test("Cmd+クリックは、既に開いていても必ず新しいタブ", () => {
  const tabs = [{ id: 7, windowId: 1, url: PR }];
  assert.deepEqual(
    decideOpen({ prUrl: PR, tabs, currentWindowId: 1, activeTabIndex: 0, forceNew: true }),
    { type: "create", url: PR, index: 1 },
  );
});

test("Cmd / Ctrl を押したクリックと中クリックは「必ず新しいタブ」", () => {
  assert.equal(wantsNewTab({ metaKey: true, ctrlKey: false, button: 0 }), true);
  assert.equal(wantsNewTab({ metaKey: false, ctrlKey: true, button: 0 }), true);
  assert.equal(wantsNewTab({ metaKey: false, ctrlKey: false, button: 1 }), true);
  assert.equal(wantsNewTab({ metaKey: false, ctrlKey: false, button: 0 }), false);
});
