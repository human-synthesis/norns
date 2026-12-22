/** Whether the app turned the policy on in its hooks. */
export function isStrict(cwd: any): boolean;
/**
 * Every handler a route file exports and what its definition says.
 *
 * @param {string} source
 * @returns {{ name: string, line: number, wrapped: boolean, declared: boolean, options: Map<string, string>, text: string }[]}
 */
export function definitions(source: string): {
    name: string;
    line: number;
    wrapped: boolean;
    declared: boolean;
    options: Map<string, string>;
    text: string;
}[];
/** Whether a comment at this line (1-based) allows the rule and gives a reason. */
export function allowed(lines: any, line: any, rule: any): boolean;
/**
 * @param {string} file
 * @param {string} source
 * @param {{ strict?: boolean }} [opts]
 * @returns {import('./lint.js').Finding[]}
 */
export function lintPolicy(file: string, source: string, { strict }?: {
    strict?: boolean;
}): import("./lint.js").Finding[];
/**
 * The security policy, read from the source: who may use a route is said where
 * the route is, requests go through the wrappers, raw HTML has a reason. In an
 * app that boots with `strict: true` a breach is an error, elsewhere a warning.
 *
 * One place that is right as it is says so in a comment on the line itself or
 * right above it, with the reason:
 *
 *   // norns-allow norns/unwrapped-handler: streams the file itself
 */
export const POLICY: Set<string>;
