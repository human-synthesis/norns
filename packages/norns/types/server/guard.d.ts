/** Set the app's permission check, used by every `can:`. Usually via `boot({ can })`. */
export function setCan(check: any): void;
/** Set where `audit:` entries go. Usually via `boot({ audit })`. */
export function setAudit(log: any): void;
/**
 * Let the request through or throw a 403. Anything unclear is refused: no
 * check configured is an error, and only `true` passes.
 *
 * @param {Can | undefined} can
 * @param {RequestContext} ctx
 */
export function checkCan(can: Can | undefined, ctx: RequestContext): Promise<void>;
/** `can` must be a name or a function. `undefined` from a misspelled constant would open the door. */
export function assertCan(opts: any, where: any): void;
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
export function audited<T>(audit: Audit | undefined, ctx: RequestContext, input: any, run: () => T): Promise<Awaited<T>>;
/** The URL's query through a schema; a wrong one is a 400. */
export function parseQuery(schema: any, url: any): any;
export type RequestEvent = import("@sveltejs/kit").RequestEvent;
export type Container = import("./container.js").Container;
export type RequestContext = {
    container: Container;
    event: RequestEvent;
    user: any;
};
/**
 * What a request needs. A name is handed to the app's own `can` (see `boot`);
 * a function decides by itself. Checks that need a record belong in the service.
 */
export type Can = string | ((ctx: RequestContext) => boolean | Promise<boolean>);
/**
 * One line of the audit log.
 */
export type AuditEntry = {
    action: string;
    target?: string | null;
    detail?: any;
};
/**
 * What to log after success: the action's name, or a function of the outcome.
 * Return nothing to skip the entry.
 */
export type Audit = string | ((ctx: RequestContext & {
    input: any;
    result: any;
}) => AuditEntry | null | undefined | void);
