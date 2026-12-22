/** @typedef {{ package: string, id: string, severity: string, title: string, url: string }} Advisory */
/** The advisories in the JSON of `bun audit`, `npm audit` or `pnpm audit`. */
export function advisoriesOf(json: any): Advisory[];
/**
 * @param {string} cwd
 * @param {{ audit?: boolean, base?: string }} [opts] `base`: commit to compare with, default HEAD
 */
export function nornsSecurity(cwd: string, { audit: withAudit, base }?: {
    audit?: boolean;
    base?: string;
}): Promise<{
    ok: boolean;
    findings: import("./lint.js").Finding[];
    known: number;
    risks: {
        file: string;
        at?: string;
        text: string;
    }[];
    reviewSkipped: string;
    advisories: Advisory[];
    auditSkipped: string;
}>;
/** @param {Awaited<ReturnType<typeof nornsSecurity>>} result */
export function printSecurity(result: Awaited<ReturnType<typeof nornsSecurity>>, max?: number): string;
export type Advisory = {
    package: string;
    id: string;
    severity: string;
    title: string;
    url: string;
};
