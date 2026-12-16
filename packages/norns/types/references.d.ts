/**
 * Names a component uses but does not declare, over both scripts and the
 * markup. `null` when it does not parse.
 *
 * @param {string} source Svelte source (Pug and Civet already compiled)
 * @returns {Set<string> | null}
 */
export function componentReferences(source: string): Set<string> | null;
/**
 * The same for a JavaScript or TypeScript module.
 *
 * @param {string} code
 * @returns {Set<string> | null}
 */
export function moduleReferences(code: string): Set<string> | null;
