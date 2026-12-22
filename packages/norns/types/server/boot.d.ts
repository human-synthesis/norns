/**
 * Create a fresh root container with no features registered. Useful for tests
 * that want full control over what's bound.
 *
 * @returns {Container}
 */
export function createApp(): Container;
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
export function boot(opts?: {
    strict?: boolean;
    access?: "open" | "explicit";
    security?: boolean | import("./security.js").SecurityOptions;
    limiter?: import("./limit.js").Limiter;
    dev?: boolean;
    features?: Record<string, FeatureModule | unknown>;
    extraHandle?: import("@sveltejs/kit/hooks").Handle | import("@sveltejs/kit/hooks").Handle[];
    handleError?: import("@sveltejs/kit/hooks").HandleServerError;
    serializer?: import("./route.js").Serializer | null;
    can?: (user: any, name: string, ctx: import("./guard.js").RequestContext) => boolean | Promise<boolean>;
    audit?: (entry: import("./guard.js").AuditEntry, ctx: import("./guard.js").RequestContext) => any;
}): Promise<{
    container: Container;
    handle: import("@sveltejs/kit/hooks").Handle;
    handleError: import("@sveltejs/kit/hooks").HandleServerError;
}>;
export type ModuleRegister = (app: Container) => void | Promise<void>;
export type FeatureModule = {
    default?: ModuleRegister;
} | ModuleRegister;
import { Container } from './container.js';
