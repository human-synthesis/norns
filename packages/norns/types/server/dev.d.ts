/** @param {boolean} value */
export function setDev(value: boolean): void;
/** Say it once per place. */
export function devWarn(key: any, message: any): void;
/** Path of a field that looks like a stored secret, or null. */
export function findSecret(value: any, depth?: number, path?: string): any;
/**
 * @param {string} where
 * @param {{ request?: Request }} event
 * @param {{ hasInput: boolean, result: any }} seen
 */
export function devCheck(where: string, event: {
    request?: Request;
}, { hasInput, result }: {
    hasInput: boolean;
    result: any;
}): void;
export function isDev(): boolean;
