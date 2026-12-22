/** @typedef {import('./guard.js').RequestContext} RequestContext */
/**
 * How often one visitor may do something.
 *
 * @typedef {Object} Limit
 * @property {number} max requests allowed in one period
 * @property {number} per length of the period in seconds
 * @property {'ip' | 'user' | ((ctx: RequestContext) => string | Promise<string>)} [by]
 *   who is counted: the address (default), the signed-in user, or your own key
 */
/**
 * Where the counts live. `hit` adds one and says how it stands.
 *
 * @typedef {{ hit: (key: string, max: number, per: number) => LimitResult | Promise<LimitResult> }} Limiter
 * @typedef {{ ok: boolean, retryAfter: number }} LimitResult
 */
/**
 * Counts in the memory of this process. On Cloudflare Workers and with several
 * servers each one counts by itself: give `boot({ limiter })` one that is
 * shared (D1, KV, a Durable Object, Redis) where the limit has to be exact.
 *
 * @param {{ size?: number, now?: () => number }} [opts] `size`: most keys kept
 * @returns {Limiter}
 */
export function memoryLimiter({ size, now }?: {
    size?: number;
    now?: () => number;
}): Limiter;
/** Set where `limit:` counts. Usually via `boot({ limiter })`. */
export function setLimiter(value: any): void;
export function assertLimit(limit: any, where: any): void;
/** One household or server has a whole /64 of IPv6 addresses: count it as one. */
export function addressKey(ip: any): any;
/**
 * @param {Limit | undefined} limit
 * @param {RequestContext} ctx
 * @param {string} where
 * @returns {Promise<number>} seconds to wait, 0 when the request may go on
 */
export function overLimit(limit: Limit | undefined, ctx: RequestContext, where: string): Promise<number>;
export const TOO_MANY: "Too many requests. Try again later.";
export type RequestContext = import("./guard.js").RequestContext;
/**
 * How often one visitor may do something.
 */
export type Limit = {
    /**
     * requests allowed in one period
     */
    max: number;
    /**
     * length of the period in seconds
     */
    per: number;
    /**
     * who is counted: the address (default), the signed-in user, or your own key
     */
    by?: "ip" | "user" | ((ctx: RequestContext) => string | Promise<string>);
};
/**
 * Where the counts live. `hit` adds one and says how it stands.
 */
export type Limiter = {
    hit: (key: string, max: number, per: number) => LimitResult | Promise<LimitResult>;
};
/**
 * Where the counts live. `hit` adds one and says how it stands.
 */
export type LimitResult = {
    ok: boolean;
    retryAfter: number;
};
