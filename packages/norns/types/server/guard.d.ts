/**
 * Whether a definition has to say who may use it. `explicit`: every route,
 * load and action carries `can:` or `public: true`. Usually via `boot({ strict: true })`.
 *
 * @param {'open' | 'explicit'} mode
 */
export function setAccess(mode: "open" | "explicit"): void;
/** Set the app's permission check, used by every `can:`. Usually via `boot({ can })`. */
export function setCan(check: any): void;
/** Set where `audit:` entries go. Usually via `boot({ audit })`. */
export function setAudit(log: any): void;
/**
 * Let the request through or throw a 403. Anything unclear is refused: no
 * check configured is an error, and only `true` passes.
 *
 * @param {Access} access from `accessOf`
 * @param {RequestContext} ctx
 */
export function checkCan({ can, open, where }: Access, ctx: RequestContext): Promise<void>;
/** `can` must be a name or a function. `undefined` from a misspelled constant would open the door. */
export function assertCan(opts: any, where: any): void;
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
export function accessOf(opts: {
    can?: Can;
    public?: true;
}, where: string, shared?: {
    can?: Can;
    public?: true;
}): Access;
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
export function isExplicit(): boolean;
export function placeOf(event: any, name: any): string;
export type Access = {
    can?: Can;
    open: boolean;
    where: string;
};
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
