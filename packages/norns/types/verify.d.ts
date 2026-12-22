/** Svelte and Vite warnings by kind: code → count. */
export function groupWarnings(out: any): Map<any, any>;
/**
 * The lines worth reading: from the first that reports a failure, without
 * progress output, passing tests and repeats.
 */
export function failureLines(out: any, max?: number): any;
/**
 * @param {string} cwd
 * @param {(line: string) => void} [print]
 * @param {{ changed?: boolean }} [opts] `changed`: the fast round before a commit; checks only the
 *   changed files and leaves out the build and the dependency audit
 * @returns {Promise<boolean>} whether every step passed
 */
export function nornsVerify(cwd: string, print?: (line: string) => void, { changed }?: {
    changed?: boolean;
}): Promise<boolean>;
