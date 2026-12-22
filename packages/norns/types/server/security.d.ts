/**
 * Security headers on every response. A header that the app set itself is
 * kept. What a signed-in person gets is not stored by any cache unless the
 * route says otherwise. The Content-Security-Policy comes from SvelteKit,
 * which knows its own scripts: `nornsConfig({ csp: nornsCsp() })`.
 *
 * @param {SecurityOptions & { dev?: boolean }} [opts]
 * @returns {import('@sveltejs/kit/hooks').Handle}
 */
export function securityHandle(opts?: SecurityOptions & {
    dev?: boolean;
}): import("@sveltejs/kit/hooks").Handle;
/**
 * @typedef {Object} SecurityOptions
 * @property {Record<string, string | false>} [headers] replace a default header, or drop it with `false`
 * @property {number | false} [hsts] seconds browsers stay on https, default 180 days; sent over https only
 * @property {number | false} [maxBody] most bytes `input:` reads from one request, default 1 MB;
 *   a route or action that takes files sets its own `maxBody`
 */
export const MAX_BODY: number;
export type SecurityOptions = {
    /**
     * replace a default header, or drop it with `false`
     */
    headers?: Record<string, string | false>;
    /**
     * seconds browsers stay on https, default 180 days; sent over https only
     */
    hsts?: number | false;
    /**
     * most bytes `input:` reads from one request, default 1 MB;
     * a route or action that takes files sets its own `maxBody`
     */
    maxBody?: number | false;
};
