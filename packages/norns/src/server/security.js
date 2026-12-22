import { devWarn } from './dev.js';

/**
 * @typedef {Object} SecurityOptions
 * @property {Record<string, string | false>} [headers] replace a default header, or drop it with `false`
 * @property {number | false} [hsts] seconds browsers stay on https, default 180 days; sent over https only
 * @property {number | false} [maxBody] most bytes `input:` reads from one request, default 1 MB;
 *   a route or action that takes files sets its own `maxBody`
 */

export const MAX_BODY = 1024 * 1024;

const HEADERS = {
	'X-Content-Type-Options': 'nosniff',
	'Referrer-Policy': 'strict-origin-when-cross-origin',
	'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
	'X-Frame-Options': 'SAMEORIGIN',
	'Cross-Origin-Opener-Policy': 'same-origin-allow-popups'
};

/**
 * Security headers on every response. A header that the app set itself is
 * kept. What a signed-in person gets is not stored by any cache unless the
 * route says otherwise. The Content-Security-Policy comes from SvelteKit,
 * which knows its own scripts: `nornsConfig({ csp: nornsCsp() })`.
 *
 * @param {SecurityOptions & { dev?: boolean }} [opts]
 * @returns {import('@sveltejs/kit/hooks').Handle}
 */
export function securityHandle(opts = {}) {
	/** @type {[string, string][]} */
	const headers = [];
	const given = new Map(Object.entries(opts.headers ?? {}).map(([k, v]) => [k.toLowerCase(), [k, v]]));
	for (const [name, value] of Object.entries(HEADERS)) if (!given.has(name.toLowerCase())) headers.push([name, value]);
	for (const [name, value] of given.values()) if (value !== false) headers.push([String(name), String(value)]);
	const hsts = opts.hsts ?? 15_552_000;

	return async ({ event, resolve }) => {
		let response = await resolve(event);
		const add = headers.filter(([name]) => !response.headers.has(name));
		if (hsts && !opts.dev && event.url.protocol === 'https:' && !response.headers.has('strict-transport-security')) add.push(['Strict-Transport-Security', `max-age=${hsts}`]);
		if (/** @type {any} */ (event.locals).user && !response.headers.has('cache-control')) add.push(['Cache-Control', 'private, no-store']);
		if (add.length) {
			try {
				for (const [name, value] of add) response.headers.set(name, value);
			} catch {
				// A response passed on from `fetch` has fixed headers: copy it.
				response = new Response(response.body, response);
				for (const [name, value] of add) response.headers.set(name, value);
			}
		}
		if (opts.dev && response.headers.get('content-type')?.startsWith('text/html') && !response.headers.has('content-security-policy')) {
			devWarn('csp', 'pages have no Content-Security-Policy. Add `csp: nornsCsp()` to nornsConfig() in vite.config.js.');
		}
		return response;
	};
}
