/**
 * `norns check` — compile-check every Norns source file the way the build
 * does, without running the build.
 *
 *   - `.n` / `.svelte` (any extension in the project's `extensions`) go
 *     through the project's own preprocess chain (Pug, Civet, auto-imports —
 *     the `sveltekit()` options in `vite.config.js`) and then the Svelte
 *     compiler.
 *   - `.c` / `.civet` modules go through the Civet compiler.
 *
 * Errors carry `file:line:column` in the *source* file: norns-core maps Pug
 * and Civet errors itself and hands Svelte a source map for the rest. A
 * project with another preprocessor that gives no map gets positions in the
 * preprocessed output, marked `mapped: false`.
 *
 * @typedef {{
 *   file: string,
 *   line: number | null,
 *   column: number | null,
 *   message: string,
 *   stage: 'civet' | 'pug' | 'preprocess' | 'svelte',
 *   code?: string,
 *   frame?: string | null,
 *   mapped: boolean
 * }} CheckDiagnostic
 *
 * @typedef {{ files: number, errors: CheckDiagnostic[], warnings: CheckDiagnostic[] }} CheckResult
 */
/**
 * Load the project's Svelte/SvelteKit options (`preprocess`, `extensions`, …).
 *
 * SvelteKit 3: the options are passed to the `sveltekit()` plugin in
 * `vite.config.js`, so resolve the Vite config and read them back from the
 * `vite-plugin-sveltekit-setup` plugin's API. A legacy `svelte.config.js` is
 * still honoured first, for projects that haven't moved yet. Returns null when
 * neither is found.
 *
 * @param {string} cwd
 * @returns {Promise<Record<string, any> | null>}
 */
export function loadSvelteConfig(cwd: string): Promise<Record<string, any> | null>;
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
/**
 * @param {{
 *   cwd?: string,
 *   preprocess?: any,
 *   extensions?: string[],
 *   srcDir?: string,
 *   warnings?: boolean
 * }} [opts]
 * @returns {Promise<CheckResult>}
 */
export function nornsCheck(opts?: {
    cwd?: string;
    preprocess?: any;
    extensions?: string[];
    srcDir?: string;
    warnings?: boolean;
}): Promise<CheckResult>;
/**
 * Pretty-print a check result. Returns the error count.
 *
 * @param {CheckResult} result
 * @returns {number}
 */
export function printCheck(result: CheckResult): number;
/** @param {string} file */
export function isComponentFile(file: string, extensions?: string[]): boolean;
/**
 * `norns check` — compile-check every Norns source file the way the build
 * does, without running the build.
 *
 *   - `.n` / `.svelte` (any extension in the project's `extensions`) go
 *     through the project's own preprocess chain (Pug, Civet, auto-imports —
 *     the `sveltekit()` options in `vite.config.js`) and then the Svelte
 *     compiler.
 *   - `.c` / `.civet` modules go through the Civet compiler.
 *
 * Errors carry `file:line:column` in the *source* file: norns-core maps Pug
 * and Civet errors itself and hands Svelte a source map for the rest. A
 * project with another preprocessor that gives no map gets positions in the
 * preprocessed output, marked `mapped: false`.
 */
export type CheckDiagnostic = {
    file: string;
    line: number | null;
    column: number | null;
    message: string;
    stage: "civet" | "pug" | "preprocess" | "svelte";
    code?: string;
    frame?: string | null;
    mapped: boolean;
};
/**
 * `norns check` — compile-check every Norns source file the way the build
 * does, without running the build.
 *
 *   - `.n` / `.svelte` (any extension in the project's `extensions`) go
 *     through the project's own preprocess chain (Pug, Civet, auto-imports —
 *     the `sveltekit()` options in `vite.config.js`) and then the Svelte
 *     compiler.
 *   - `.c` / `.civet` modules go through the Civet compiler.
 *
 * Errors carry `file:line:column` in the *source* file: norns-core maps Pug
 * and Civet errors itself and hands Svelte a source map for the rest. A
 * project with another preprocessor that gives no map gets positions in the
 * preprocessed output, marked `mapped: false`.
 */
export type CheckResult = {
    files: number;
    errors: CheckDiagnostic[];
    warnings: CheckDiagnostic[];
};
