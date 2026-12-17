// サービスワーカー。chrome.* を呼ぶのはこの層（と UI）だけにし、判断は core/ に置く。
import { greeting } from "./core/example.js";

chrome.runtime.onInstalled.addListener(() => {
  console.log(greeting(chrome.runtime.getManifest().name));
});
