export namespace page {
    /**
     * Wrap a SvelteKit `load`.
     *
     * @template T
     * @param {{ handler: (ctx: LoadContext) => T }} opts
     * @returns {(event: ServerLoadEvent) => Promise<Awaited<T>>}
     */
    function load<T>(opts: {
        handler: (ctx: LoadContext) => T;
    }): (event: ServerLoadEvent) => Promise<Awaited<T>>;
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
    function actions<I, S>(spec: { [K in keyof I]: Action<I[K]>; } & S): { [K in keyof S]: S[K] extends {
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
export type LoadContext = {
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
