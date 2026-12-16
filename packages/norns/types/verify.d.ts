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
 * @returns {Promise<boolean>} whether every step passed
 */
export function nornsVerify(cwd: string, print?: (line: string) => void): Promise<boolean>;
