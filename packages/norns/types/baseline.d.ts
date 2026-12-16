/**
 * @param {string} cwd
 * @param {import('./check.js').CheckDiagnostic[]} errors
 * @param {{ update?: boolean, partial?: boolean }} [opts] `partial`: not every file was checked
 */
export function applyBaseline(cwd: string, errors: import("./check.js").CheckDiagnostic[], { update, partial }?: {
    update?: boolean;
    partial?: boolean;
}): {
    errors: import("./check.js").CheckDiagnostic[];
    known: number;
    stale: number;
};
/**
 * Type errors an app had when checking started. They do not fail the check;
 * anything beyond them does. Entries carry no line numbers, so editing the
 * file around one does not bring it back.
 *
 *   { "src/lib/X.n": { "ts2339 Property 'a' does not exist …": 2 } }
 */
export const BASELINE_FILE: "norns-check-baseline.json";
