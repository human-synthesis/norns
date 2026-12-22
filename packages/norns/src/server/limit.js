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
export function memoryLimiter({ size = 10_000, now = Date.now } = {}) {
	/** @type {Map<string, { count: number, until: number }>} */
	const seen = new Map();
	return {
		hit(key, max, per) {
			const time = now();
			let entry = seen.get(key);
			if (!entry || entry.until <= time) {
				seen.delete(key);
				if (seen.size >= size) {
					for (const [k, e] of seen) if (e.until <= time) seen.delete(k);
					if (seen.size >= size) seen.delete(/** @type {string} */ (seen.keys().next().value));
				}
				entry = { count: 0, until: time + per * 1000 };
				seen.set(key, entry);
			}
			entry.count++;
			return { ok: entry.count <= max, retryAfter: Math.max(1, Math.ceil((entry.until - time) / 1000)) };
		}
	};
}

/** @type {Limiter} */
let limiter = memoryLimiter();

/** Set where `limit:` counts. Usually via `boot({ limiter })`. */
export function setLimiter(value) {
	limiter = value ?? memoryLimiter();
}

export function assertLimit(limit, where) {
	if (limit === undefined) return;
	const good = (n) => Number.isFinite(n) && n > 0;
	const by = limit?.by;
	if (!good(limit?.max) || !good(limit?.per) || !(by === undefined || by === 'ip' || by === 'user' || typeof by === 'function')) {
		throw new Error(`${where}: \`limit\` must be { max, per } (requests, seconds), with \`by\` 'ip', 'user' or a function`);
	}
}

/** One household or server has a whole /64 of IPv6 addresses: count it as one. */
export function addressKey(ip) {
	if (!ip.includes(':') || ip.includes('.')) return ip;
	const [head, tail] = ip.split('%')[0].split('::');
	const left = head ? head.split(':') : [];
	const right = tail ? tail.split(':') : [];
	const all = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
	return `${all.slice(0, 4).map((p) => p.replace(/^0+(?=.)/, '').toLowerCase()).join(':')}::/64`;
}

function address(event) {
	try {
		return addressKey(event.getClientAddress());
	} catch {
		return 'unknown'; // one shared count is stricter than none
	}
}

/**
 * @param {Limit | undefined} limit
 * @param {RequestContext} ctx
 * @param {string} where
 * @returns {Promise<number>} seconds to wait, 0 when the request may go on
 */
export async function overLimit(limit, ctx, where) {
	if (limit === undefined) return 0;
	const by = limit.by ?? 'ip';
	const who = typeof by === 'function' ? `key:${await by(ctx)}` : by === 'user' && ctx.user?.id != null ? `user:${ctx.user.id}` : `ip:${address(ctx.event)}`;
	const { ok, retryAfter } = await limiter.hit(`${where} ${who}`, limit.max, limit.per);
	return ok ? 0 : retryAfter;
}

export const TOO_MANY = 'Too many requests. Try again later.';
