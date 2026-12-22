/**
 * What a change does to the things a reviewer has to look at: permissions,
 * routes, SQL, migrations and public functions. The riskiest come first.
 *
 * @param {string} cwd
 * @param {string} [base] commit to compare the working tree with
 */
export function nornsReview(cwd: string, base?: string): {
    permissions: any[];
    routes: any[];
    migrations: any[];
    sql: any[];
    functions: any[];
};
/** @param {ReturnType<typeof nornsReview>} review */
export function printReview(review: ReturnType<typeof nornsReview>): string;
