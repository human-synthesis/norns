/**
 * Rules between feature folders (`src/lib/norns/<feature>/`):
 *
 *  1. other code reaches a feature only through `server/public`, `shared/` or
 *     `ui/`, never its service, repo or module;
 *  2. `shared/` and `ui/` also run in the browser, so they never import `server/`;
 *  3. inside a feature, project code is imported by relative path, or tests that
 *     run without Vite cannot find it;
 *  4. one container token has one owner.
 *
 * @param {string} cwd
 * @param {string[]} files absolute paths under `src/`
 * @returns {import('./lint.js').Finding[]}
 */
export function lintBoundaries(cwd: string, files: string[]): import("./lint.js").Finding[];
