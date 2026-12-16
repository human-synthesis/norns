import { fail } from '@sveltejs/kit';
import { validate, ValidationError } from './validate.js';
import { readBody, getSerializer } from './route.js';
import { assertCan, audited, checkCan, parseQuery } from './guard.js';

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
 * @typedef {{
 *   input?: Schema<Input>,
 *   can?: import('./guard.js').Can,
 *   audit?: import('./guard.js').Audit,
 *   run: (ctx: ActionContext<Input>) => any
 * }} Action
 */

/**
 * What an action hands to the page: its own result, or the failed validation.
 *
 * @template Output
 * @typedef {(event: RequestEvent) => Promise<Awaited<Output> | { status: number, data: { errors: Issue[], values: any } }>} WrappedAction
 */

/**
 * @template [Query=any]
 * @typedef {Object} LoadContext
 * @property {Query} query the URL's parameters, through `query`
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
	 * Wrap a SvelteKit `load`. `can` is checked first; `query` takes the same
	 * schemas as in `route()`, such as `listQuery()`.
	 *
	 * @template T
	 * @template [Q=any]
	 * @param {{ can?: import('./guard.js').Can, query?: Schema<Q>, handler: (ctx: LoadContext<Q>) => T }} opts
	 * @returns {(event: ServerLoadEvent) => Promise<Awaited<T>>}
	 */
	load(opts) {
		if (typeof opts?.handler !== 'function') {
			throw new Error('page.load(): `handler` is required');
		}
		assertCan(opts, 'page.load()');
		return async (event) => {
			const ctx = { container: event.locals.container, event, user: event.locals.user };
			await checkCan(opts.can, ctx);
			const query = parseQuery(opts.query, event.url);
			return await opts.handler({ ...ctx, query, params: event.params, url: event.url });
		};
	},

	/**
	 * Wrap a SvelteKit `actions` object. Each action takes
	 * `{ can?, input?, audit?, run }`: who may, the schema, what to log after
	 * success, and the handler. `opts.can` covers every action that has no `can`
	 * of its own.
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
	 * @param {{ can?: import('./guard.js').Can }} [opts]
	 * @returns {{ [K in keyof S]: S[K] extends { run: (...args: any[]) => infer R } ? WrappedAction<R> : never }}
	 */
	actions(spec, opts = {}) {
		assertCan(opts, 'page.actions()');
		/** @type {Record<string, (event: RequestEvent) => Promise<any>>} */
		const out = {};
		for (const [name, def] of Object.entries(spec)) {
			if (typeof def?.run !== 'function') {
				throw new Error(`page.actions(): action "${name}" missing \`run\` function`);
			}
			assertCan(def, `page.actions(): action "${name}"`);
			out[name] = async (event) => {
				const ctx = { container: event.locals.container, event, user: event.locals.user };
				await checkCan(def.can ?? opts.can, ctx);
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
				return audited(def.audit, ctx, input, () => def.run({ ...ctx, input }));
			};
		}
		return /** @type {any} */ (out);
	}
};
