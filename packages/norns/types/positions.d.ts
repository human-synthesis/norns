/**
 * Source position of a position in the preprocessed output.
 *
 * @param {any} map    source map from Svelte's `preprocess`
 * @param {number} line   1-based
 * @param {number} column 0-based
 * @returns {{ line: number, column: number } | null} both 1-based
 */
export function originalPosition(map: any, line: number, column: number): {
    line: number;
    column: number;
} | null;
/**
 * @param {string} source
 * @param {number} line 1-based
 * @param {number | null} column 1-based
 * @returns {string}
 */
export function codeFrame(source: string, line: number, column: number | null): string;
