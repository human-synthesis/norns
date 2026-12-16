import { error, isActionFailure, isRedirect } from '@sveltejs/kit';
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
 * @param {Can | undefined} can
 * @param {RequestContext} ctx
 */
export async function checkCan(can, ctx) {
	if (can === undefined) return;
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
		if (e instanceof ValidationError) throw error(400, e.message, { issues: e.issues });
		throw e;
	}
}
