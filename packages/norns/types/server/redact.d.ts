/** Whether a field of this name holds something that is never shown again. */
export function isSecretName(name: any): boolean;
/**
 * The input to show again: without files and without secret fields.
 *
 * @param {any} raw
 * @param {boolean | string[]} [echo] `false`: nothing; a list: only these fields, whatever their name
 */
export function echoValues(raw: any, echo?: boolean | string[]): any;
/**
 * Validation issues without the input that schema libraries attach to them
 * (Valibot puts the whole object into every path item). A message about a
 * secret field does not quote its value.
 *
 * @param {any[]} issues
 * @returns {Issue[]}
 */
export function publicIssues(issues: any[]): Issue[];
export type Issue = import("./validate.js").Issue;
