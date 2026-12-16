/**
 * Type-check the project through its shadow tree.
 *
 * @param {string} cwd
 * @param {{ preprocess: any, extensions: string[], autoImport?: any, signature: string }} project
 * @param {string[] | null} [only] absolute paths; check these and what they depend on
 * @returns {Promise<{ errors: CheckDiagnostic[], skipped?: string }>}
 */
export function checkTypes(cwd: string, project: {
    preprocess: any;
    extensions: string[];
    autoImport?: any;
    signature: string;
}, only?: string[] | null): Promise<{
    errors: CheckDiagnostic[];
    skipped?: string;
}>;
export type CheckDiagnostic = import("./check.js").CheckDiagnostic;
