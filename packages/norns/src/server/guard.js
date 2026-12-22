import { error, isActionFailure, isRedirect } from '@sveltejs/kit';
import { publicIssues } from './redact.js';
import { validate, ValidationError } from './validate.js';

/** @typedef {import('@sveltejs/kit').RequestEvent} RequestEvent */
/** @typedef {import('./container.js').Container} Container */

/**
 * @typedef {Object} RequestContext
 * @property {Container} container
 * @property {RequestEvent} event
 * @property {any} user
 */

/**
 * What a request needs. A name is handed to the app's own `can` (see `boot`);
 * a function decides by itself. Checks that need a record belong in the service.
 *
 * @typedef {string | ((ctx: RequestContext) => boolean | Promise<boolean>)} Can
 */

/**
 * One line of the audit log.
 *
 * @typedef {{ action: string, target?: string | null, detail?: any }} AuditEntry
 */

/**
 * What to log after success: the action's name, or a function of the outcome.
 * Return nothing to skip the entry.
 *
 * @typedef {string | ((ctx: RequestContext & { input: any, result: any }) => AuditEntry | null | undefined | void)} Audit
 */

/** @type {((user: any, name: string, ctx: RequestContext) => boolean | Promise<boolean>) | null} */
let canCheck = null;
/** @type {((entry: AuditEntry, ctx: RequestContext) => any) | null} */
let auditLog = null;

/** @type {'open' | 'explicit'} */
let accessMode = 'open';

/**
 * Whether a definition has to say who may use it. `explicit`: every route,
 * load and action carries `can:` or `public: true`. Usually via `boot({ strict: true })`.
 *
 * @param {'open' | 'explicit'} mode
 */
export function setAccess(mode) {
	if (mode !== 'open' && mode !== 'explicit') throw new Error("boot(): `access` is 'open' or 'explicit'");
	accessMode = mode;
}

export const isExplicit = () => accessMode === 'explicit';

const undeclared = (where) => new Error(`${where}: say who may use it, with \`can: '…'\` or \`public: true\``);

/** Set the app's permission check, used by every `can:`. Usually via `boot({ can })`. */
export function setCan(check) {
	canCheck = check ?? null;
}

/** Set where `audit:` entries go. Usually via `boot({ audit })`. */
export function setAudit(log) {
	auditLog = log ?? null;
}

/**
 * Let the request through or throw a 403. Anything unclear is refused: no
 * check configured is an error, and only `true` passes.
 *
 * @param {Access} access from `accessOf`
 * @param {RequestContext} ctx
 */
export async function checkCan({ can, open, where }, ctx) {
	if (can === undefined) {
		// Defined before boot() ran, so `accessOf` could not refuse it.
		if (!open && isExplicit()) throw undeclared(where);
		return;
	}
	if (typeof can !== 'function' && !canCheck) {
		throw new Error(`can: '${can}' needs the app's permission check: boot({ can: (user, name) => … })`);
	}
	const ok = typeof can === 'function' ? await can(ctx) : await /** @type {any} */ (canCheck)(ctx.user, can, ctx);
	if (ok !== true) throw error(403, 'You do not have permission to do that');
}

/** `can` must be a name or a function. `undefined` from a misspelled constant would open the door. */
export function assertCan(opts, where) {
	if ('can' in opts && !(typeof opts.can === 'function' || (typeof opts.can === 'string' && opts.can))) {
		throw new Error(`${where}: \`can\` must be a permission name or a function`);
	}
}

/** @typedef {{ can?: Can, open: boolean, where: string }} Access */

/**
 * Who may use one definition; a wrong or missing answer stops the app here
 * rather than on the first request that should have been refused.
 *
 * @param {{ can?: Can, public?: true }} opts
 * @param {string} where
 * @param {{ can?: Can, public?: true }} [shared] used when `opts` says nothing
 * @returns {Access}
 */
export function accessOf(opts, where, shared = {}) {
	for (const o of [opts, shared]) {
		assertCan(o, where);
		if ('public' in o && o.public !== true) throw new Error(`${where}: \`public\` can only be \`true\``);
		if ('public' in o && 'can' in o) throw new Error(`${where}: \`can\` and \`public\` exclude each other`);
	}
	const from = 'can' in opts || 'public' in opts ? opts : shared;
	const access = { can: from.can, open: from.public === true, where };
	if (access.can === undefined && !access.open && isExplicit()) throw undeclared(where);
	return access;
}

/** Name of a definition as seen from outside: `POST /notes/[id]`. */
export const placeOf = (event, name) => `${name} ${event.route?.id ?? event.url.pathname}`;

/**
 * Run the handler, then write the audit entry if it succeeded. A redirect is
 * a success; `fail()`, an error and an error response are not.
 *
 * @template T
 * @param {Audit | undefined} audit
 * @param {RequestContext} ctx
 * @param {any} input
 * @param {() => T} run
 * @returns {Promise<Awaited<T>>}
 */
export async function audited(audit, ctx, input, run) {
	if (audit === undefined) return await run();
	if (!auditLog) throw new Error('audit: needs a log: boot({ audit: (entry, ctx) => … })');
	let result;
	let redirected = null;
	try {
		result = await run();
	} catch (e) {
		if (!isRedirect(e)) throw e;
		redirected = e;
	}
	const failed = isActionFailure(result) || (result instanceof Response && result.status >= 400);
	if (!failed) {
		const entry = typeof audit === 'string' ? { action: audit } : audit({ ...ctx, input, result });
		if (entry) await auditLog(entry, ctx);
	}
	if (redirected) throw redirected;
	return /** @type {any} */ (result);
}

/** The URL's query through a schema; a wrong one is a 400. */
export function parseQuery(schema, url) {
	if (schema === undefined) return undefined;
	try {
		return validate(schema, Object.fromEntries(url.searchParams));
	} catch (e) {
		if (e instanceof ValidationError) {
			const issues = publicIssues(e.issues);
			throw error(400, new ValidationError(issues).message, { issues });
		}
		throw e;
	}
}
