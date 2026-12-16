export class Shadow {
    /**
     * @param {string} cwd
     * @param {{ preprocess: any, extensions: string[], autoImport?: any, signature: string }} project
     */
    constructor(cwd: string, project: {
        preprocess: any;
        extensions: string[];
        autoImport?: any;
        signature: string;
    });
    cwd: string;
    project: {
        preprocess: any;
        extensions: string[];
        autoImport?: any;
        signature: string;
    };
    dir: string;
    src: string;
    require: NodeJS.Require;
    pipeline: any[];
    /** @type {Map<string, ShadowFile>} shadow path → origin */
    files: Map<string, ShadowFile>;
    /** @type {Map<string, string>} package file → shadow path */
    external: Map<string, string>;
    /** @type {string[]} */
    queue: string[];
    /** Convert the whole project, and the package components it uses. */
    build(only?: any): Promise<void>;
    preprocess: typeof import("svelte/compiler").preprocess;
    routes: Set<string>;
    convert(file: any, target: any): Promise<void>;
    component(source: any, file: any): Promise<{
        code: any;
        map: any;
    }>;
    module(source: any, file: any): Promise<{
        code: any;
        map: any;
    }>;
    /** Point imports of `.n` / `.c` files at their shadow copies. */
    rewriteImports(code: any, file: any, target: any): any;
    shadowSpecifier(spec: any, file: any, target: any): any;
    /**
     * Untyped `$props()` get a type on the same line: in a page or layout a
     * marker for `typeRouteProps`, elsewhere one read from the defaults, with
     * every prop optional.
     */
    typeProps(code: any, file: any): Promise<any>;
    routeKind(file: any): string;
    /** Props of a page or layout come from its own `load` and `actions`. */
    typeRouteProps(code: any, file: any, target: any): any;
    writeConfig(only: any): void;
    /** Write only what changed. */
    write(target: any, code: any): void;
    /** Remove copies of files that are gone. */
    clean(): void;
    /** One hash over everything the type checker will read. */
    fingerprint(): string;
}
/**
 * The shadow tree: the project rewritten as plain Svelte + TypeScript, so the
 * ordinary type checker can read it. It is a disposable cache under
 * `.svelte-kit/norns/` that nothing else reads; never edit or commit it.
 *
 *   src/lib/X.n          → src/lib/X.svelte   (Pug rendered, Civet → TypeScript)
 *   src/lib/x.c          → src/lib/x.ts
 *   package components   → _pkg/<package>/…   (only those the app uses)
 *
 * Every file keeps the source map of its conversion, so a type error is
 * reported on the line the user wrote.
 */
export type ShadowFile = {
    file: string;
    map: any;
    shift?: number;
};
