import { fail } from '@sveltejs/kit';
import { validate, ValidationError } from './validate.js';
import { readBody, getSerializer } from './route.js';

/** @typedef {import('@sveltejs/kit').ServerLoadEvent} ServerLoadEvent */
/** @typedef {import('@sveltejs/kit').RequestEvent} RequestEvent */
/** @typedef {import('./container.js').Container} Container */
/** @typedef {import('./validate.js').Issue} Issue */

/**
 * A schema whose parsed value is `T`: Standard Schema, or a function.
 *
 * @template T
 * @typedef {{ readonly '~standard': { readonly types?: { readonly output: T } | undefined } } | ((raw: any) => T)} Schema
 */

/**
 * @template Input
 * @typedef {{ input?: Schema<Input>, run: (ctx: ActionContext<Input>) => any }} Action
 */

/**
 * What an action hands to the page: its own result, or the failed validation.
 *
 * @template Output
 * @typedef {(event: RequestEvent) => Promise<Awaited<Output> | { status: number, data: { errors: Issue[], values: any } }>} WrappedAction
 */

/**
 * @typedef {Object} LoadContext
 * @property {Container} container
 * @property {ServerLoadEvent} event
 * @property {ServerLoadEvent['params']} params
 * @property {ServerLoadEvent['url']} url
 * @property {any} user
 */

/**
 * @template [Input=any]
 * @typedef {Object} ActionContext
 * @property {Input} input parsed form data (after validation)
 * @property {Container} container
 * @property {RequestEvent} event
 * @property {any} user
 */

/**
 * Wrappers for `+page.server.c` exports — `load` and `actions`. They mirror
 * `route()` but: (a) `load` returns its result as data (no JSON wrapper), and
 * (b) actions return `fail(400, ...)` on validation rather than throwing
 * `error(400)`, which is the SvelteKit-idiomatic shape for forms.
 */
export const page = {
	/**
	 * Wrap a SvelteKit `load`.
	 *
	 * @template T
	 * @param {{ handler: (ctx: LoadContext) => T }} opts
	 * @returns {(event: ServerLoadEvent) => Promise<Awaited<T>>}
	 */
	load(opts) {
		if (typeof opts?.handler !== 'function') {
			throw new Error('page.load(): `handler` is required');
		}
		return async (event) => {
			return await opts.handler({
				container: event.locals.container,
				event,
				params: event.params,
				url: event.url,
				user: event.locals.user
			});
		};
	},

	/**
	 * Wrap a SvelteKit `actions` object. Each action takes `{ input?, run }`
	 * — `input` is a schema, `run` is the handler.
	 *
	 * The body is read with the same reader as `route()`, so the app-wide
	 * serializer's `parseBody` applies here too. Note that SvelteKit itself
	 * only dispatches form-encoded POSTs to actions (anything else is a 415
	 * before this code runs); clients posting JSON or TRON must target a
	 * `+server.c` route.
	 *
	 * @template I parsed input per action
	 * @template S the actions themselves, for the type of their results
	 * @param {{ [K in keyof I]: Action<I[K]> } & S} spec
	 * @returns {{ [K in keyof S]: S[K] extends { run: (...args: any[]) => infer R } ? WrappedAction<R> : never }}
	 */
	actions(spec) {
		/** @type {Record<string, (event: RequestEvent) => Promise<any>>} */
		const out = {};
		for (const [name, def] of Object.entries(spec)) {
			if (typeof def?.run !== 'function') {
				throw new Error(`page.actions(): action "${name}" missing \`run\` function`);
			}
			out[name] = async (event) => {
				let raw = null;
				let input;
				if (def.input !== undefined) {
					raw = await readBody(event.request, getSerializer());
					try {
						input = validate(def.input, raw);
					} catch (e) {
						if (e instanceof ValidationError) {
							return fail(400, { errors: e.issues, values: raw });
						}
						throw e;
					}
				}
				return def.run({
					input,
					container: event.locals.container,
					event,
					user: event.locals.user
				});
			};
		}
		return /** @type {any} */ (out);
	}
};
