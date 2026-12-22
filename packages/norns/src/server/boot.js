import { sequence } from '@sveltejs/kit/hooks';
import { Container } from './container.js';
import { contextHandle } from './handle/context.js';
import { errorHandle } from './handle/error.js';
import { isDev, setDev } from './dev.js';
import { setAccess, setAudit, setCan } from './guard.js';
import { setLimiter } from './limit.js';
import { setMaxBody, setSerializer } from './route.js';
import { MAX_BODY, securityHandle } from './security.js';

/**
 * Create a fresh root container with no features registered. Useful for tests
 * that want full control over what's bound.
 *
 * @returns {Container}
 */
export function createApp() {
	return new Container();
}

/** @typedef {(app: Container) => void | Promise<void>} ModuleRegister */
/** @typedef {{ default?: ModuleRegister } | ModuleRegister} FeatureModule */

/**
 * Boot a Norns app: builds the root container, runs every feature's
 * `module.c` registration, and returns the SvelteKit hooks ready to wire into
 * `src/hooks.server.c`.
 *
 * Typical use in a consumer app:
 *
 *   import { boot } from '@human-synthesis/norns/server';
 *
 *   const app = await boot({
 *     features: import.meta.glob('./lib/*\/server/module.c', { eager: true })
 *   });
 *   export const { handle, handleError, container } = app;
 *
 * A small feature can be one file, `server/public.c`: include it in the glob
 * (`{module,public}.c`). It needs a default export only to bind something.
 *
 * Each `module.c` must default-export a function `(app) -> ...` that calls
 * `app.bind(...)` / `app.single(...)` / `app.migrations(...)`.
 *
 * `strict: true` is the policy for new apps: every route, load and action says
 * who may use it (`can:` or `public: true`), and every response gets the
 * security headers and a body limit. `norns lint` reads the same switch and
 * reports breaches of the policy as errors. `access` and `security` set the two
 * halves one by one.
 *
 * @param {{
 *   strict?: boolean,
 *   access?: 'open' | 'explicit',
 *   security?: boolean | import('./security.js').SecurityOptions,
 *   limiter?: import('./limit.js').Limiter,
 *   dev?: boolean,
 *   features?: Record<string, FeatureModule | unknown>,
 *   extraHandle?: import('@sveltejs/kit/hooks').Handle | import('@sveltejs/kit/hooks').Handle[],
 *   handleError?: import('@sveltejs/kit/hooks').HandleServerError,
 *   serializer?: import('./route.js').Serializer | null,
 *   can?: (user: any, name: string, ctx: import('./guard.js').RequestContext) => boolean | Promise<boolean>,
 *   audit?: (entry: import('./guard.js').AuditEntry, ctx: import('./guard.js').RequestContext) => any
 * }} [opts]
 * @returns {Promise<{
 *   container: Container,
 *   handle: import('@sveltejs/kit/hooks').Handle,
 *   handleError: import('@sveltejs/kit/hooks').HandleServerError
 * }>}
 */
export async function boot(opts = {}) {
	const container = createApp();

	// App-wide route() response serializer (e.g. tronSerializer() from
	// @human-synthesis/norns-tron/server). Omit to keep plain JSON.
	if (opts.serializer !== undefined) setSerializer(opts.serializer);

	// What `can:` and `audit:` in page and route definitions call.
	if (opts.can !== undefined) setCan(opts.can);
	if (opts.audit !== undefined) setAudit(opts.audit);

	// Before the first `await`, so that it is set when SvelteKit loads a route.
	const access = opts.access ?? (opts.strict ? 'explicit' : undefined);
	if (access !== undefined) setAccess(access);
	const security = opts.security ?? opts.strict ?? false;
	const secure = security === true ? {} : security;
	if (secure) setMaxBody(secure.maxBody ?? MAX_BODY);
	if (opts.limiter !== undefined) setLimiter(opts.limiter);
	if (opts.dev !== undefined) setDev(opts.dev);

	if (opts.features) {
		for (const [path, mod] of Object.entries(opts.features)) {
			const register = /** @type {ModuleRegister | undefined} */ (
				typeof mod === 'function' ? mod : mod?.default
			);
			// A feature of one file is its `public`; it binds nothing unless it wants to.
			if (register === undefined && /\/public\.\w+$/.test(path)) continue;
			if (typeof register !== 'function') {
				throw new Error(
					`Norns: ${path} must default-export a function (app) -> ... — got ${typeof register}`
				);
			}
			await register(container);
		}
	}

	const extras = opts.extraHandle
		? Array.isArray(opts.extraHandle)
			? opts.extraHandle
			: [opts.extraHandle]
		: [];

	const handle = sequence(contextHandle(container), ...(secure ? [securityHandle({ dev: isDev(), ...secure })] : []), ...extras);
	const handleError = opts.handleError ?? errorHandle();

	return { container, handle, handleError };
}
