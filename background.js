// サービスワーカー。ツールバーのアイコンを押すとサイドパネルが開くようにするだけ。
// 状態は持たない。GitHub への問い合わせはサイドパネルのページ（panel.js）が行う。

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((error) => {
  console.error("サイドパネルの設定に失敗しました", error);
});
