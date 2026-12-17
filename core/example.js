// core/ には chrome.* を呼ばない純粋な関数だけを置く（Node でそのままテストできる）。
// このファイルは雛形の見本。最初の実装で置き換える。

/**
 * @param {string} name
 * @returns {string}
 */
export function greeting(name) {
  return `${name} installed`;
}
