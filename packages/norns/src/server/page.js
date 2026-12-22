import { error, fail } from '@sveltejs/kit';
import { validate, ValidationError } from './validate.js';
import { readBody, getSerializer } from './route.js';
import { devCheck } from './dev.js';
import { accessOf, audited, checkCan, parseQuery, placeOf } from './guard.js';
import { assertLimit, overLimit, TOO_MANY } from './limit.js';
import { echoValues, publicIssues } from './redact.js';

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
 *   public?: true,
 *   limit?: import('./limit.js').Limit,
 *   maxBody?: number,
 *   echo?: false | string[],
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
	 * Wrap a SvelteKit `load`. `can` is checked first (`public: true` says that
	 * everyone may); `query` takes the same schemas as in `route()`, such as
	 * `listQuery()`.
	 *
	 * @template T
	 * @template [Q=any]
	 * @param {{ can?: import('./guard.js').Can, public?: true, limit?: import('./limit.js').Limit, query?: Schema<Q>, handler: (ctx: LoadContext<Q>) => T }} opts
	 * @returns {(event: ServerLoadEvent) => Promise<Awaited<T>>}
	 */
	load(opts) {
		if (typeof opts?.handler !== 'function') {
			throw new Error('page.load(): `handler` is required');
		}
		const access = accessOf(opts, 'page.load()');
		assertLimit(opts.limit, 'page.load()');
		return async (event) => {
			const ctx = { container: event.locals.container, event, user: event.locals.user };
			const where = placeOf(event, 'load');
			const wait = await overLimit(opts.limit, ctx, where);
			if (wait) throw error(429, TOO_MANY);
			await checkCan(access, ctx);
			const query = parseQuery(opts.query, event.url);
			const result = await opts.handler({ ...ctx, query, params: event.params, url: event.url });
			devCheck(where, event, { hasInput: false, result });
			return result;
		};
	},

	/**
	 * Wrap a SvelteKit `actions` object. Each action takes
	 * `{ can? | public?, limit?, input?, maxBody?, echo?, audit?, run }`: who
	 * may, how often, the schema, the most bytes it reads, what to log after
	 * success, and the handler. `opts.can` (or `opts.public`) covers every
	 * action that has neither.
	 *
	 * A failed validation returns `{ errors, values }` to fill the form again.
	 * `values` leaves out files and fields named like a password or token;
	 * `echo` lists the fields to return instead, or `false` for none.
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
	 * @param {{ can?: import('./guard.js').Can, public?: true }} [opts]
	 * @returns {{ [K in keyof S]: S[K] extends { run: (...args: any[]) => infer R } ? WrappedAction<R> : never }}
	 */
	actions(spec, opts = {}) {
		/** @type {Record<string, (event: RequestEvent) => Promise<any>>} */
		const out = {};
		for (const [name, def] of Object.entries(spec)) {
			if (typeof def?.run !== 'function') {
				throw new Error(`page.actions(): action "${name}" missing \`run\` function`);
			}
			const access = accessOf(def, `page.actions(): action "${name}"`, opts);
			assertLimit(def.limit, `page.actions(): action "${name}"`);
			out[name] = async (event) => {
				const ctx = { container: event.locals.container, event, user: event.locals.user };
				const where = placeOf(event, `?/${name}`);
				const wait = await overLimit(def.limit, ctx, where);
				if (wait) {
					event.setHeaders?.({ 'retry-after': String(wait) });
					return fail(429, { errors: [{ kind: 'validation', message: TOO_MANY }], values: {} });
				}
				await checkCan(access, ctx);
				let raw = null;
				let input;
				if (def.input !== undefined) {
					raw = await readBody(event.request, getSerializer(), def.maxBody);
					try {
						input = validate(def.input, raw);
					} catch (e) {
						if (e instanceof ValidationError) {
							return fail(400, { errors: publicIssues(e.issues), values: echoValues(raw, def.echo) });
						}
						throw e;
					}
				}
				const result = await audited(def.audit, ctx, input, () => def.run({ ...ctx, input }));
				devCheck(where, event, { hasInput: def.input !== undefined, result });
				return result;
			};
		}
		return /** @type {any} */ (out);
	}
};
