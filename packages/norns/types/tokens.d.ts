/**
 * @param {string[]} files absolute paths of the `.c` / `.civet` modules
 * @param {(file: string) => string} rel
 * @returns {import('./check.js').CheckDiagnostic[]}
 */
export function checkTokens(files: string[], rel: (file: string) => string): import("./check.js").CheckDiagnostic[];
