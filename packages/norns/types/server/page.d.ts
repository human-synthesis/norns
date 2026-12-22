export namespace page {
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
    function load<T, Q = any>(opts: {
        can?: import("./guard.js").Can;
        public?: true;
        limit?: import("./limit.js").Limit;
        query?: Schema<Q>;
        handler: (ctx: LoadContext<Q>) => T;
    }): (event: ServerLoadEvent) => Promise<Awaited<T>>;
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
    function actions<I, S>(spec: { [K in keyof I]: Action<I[K]>; } & S, opts?: {
        can?: import("./guard.js").Can;
        public?: true;
    }): { [K in keyof S]: S[K] extends {
        run: (...args: any[]) => infer R;
    } ? WrappedAction<R> : never; };
}
export type ServerLoadEvent = import("@sveltejs/kit").ServerLoadEvent;
export type RequestEvent = import("@sveltejs/kit").RequestEvent;
export type Container = import("./container.js").Container;
export type Issue = import("./validate.js").Issue;
/**
 * A schema whose parsed value is `T`: Standard Schema, or a function.
 */
export type Schema<T> = {
    readonly "~standard": {
        readonly types?: {
            readonly output: T;
        } | undefined;
    };
} | ((raw: any) => T);
export type Action<Input> = {
    input?: Schema<Input>;
    can?: import("./guard.js").Can;
    public?: true;
    limit?: import("./limit.js").Limit;
    maxBody?: number;
    echo?: false | string[];
    audit?: import("./guard.js").Audit;
    run: (ctx: ActionContext<Input>) => any;
};
/**
 * What an action hands to the page: its own result, or the failed validation.
 */
export type WrappedAction<Output> = (event: RequestEvent) => Promise<Awaited<Output> | {
    status: number;
    data: {
        errors: Issue[];
        values: any;
    };
}>;
export type LoadContext<Query = any> = {
    /**
     * the URL's parameters, through `query`
     */
    query: Query;
    container: Container;
    event: ServerLoadEvent;
    params: ServerLoadEvent["params"];
    url: ServerLoadEvent["url"];
    user: any;
};
export type ActionContext<Input = any> = {
    /**
     * parsed form data (after validation)
     */
    input: Input;
    container: Container;
    event: RequestEvent;
    user: any;
};
