/**
 * `norns hooks`: let git run the fast checks before each commit. The hook is a
 * file in the repository, `.githooks/pre-commit`; this points git at it. Other
 * hooks are never replaced.
 *
 * @param {string} cwd
 * @returns {string} what was done, or why nothing was
 */
export function installHooks(cwd: string): string;
export function hookText(command: any): string;
