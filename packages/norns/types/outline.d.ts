/** Blank out comments, keeping every position and line. */
export function withoutComments(source: any): any;
/** Split at commas that are not inside brackets or strings. */
export function splitArgs(text: any): any[];
/** `(id: number, opts?: ListOpts)` without its types: `id, opts?`. */
export function shortParams(params: any): string;
/** Statements at one indentation: `[{ name?, text, line }]`, each with its block. */
export function blocks(lines: any, indent: any, from?: number, to?: any): {
    line: number;
    lines: any[];
}[];
/** Members of the object that a block's first line opens: the next indentation. */
export function members(block: any): {
    line: any;
    key: any;
    lines: any[];
}[];
/** `src/routes/(site)/blog/[slug]/+page.server.c` → `/blog/[slug]`, or null. */
export function routePath(file: any): any;
/**
 * @param {string} file path, for the kind of module
 * @param {string} source
 */
export function outline(file: string, source: string): {
    exports: ({
        name: any;
        kind: string;
        line: number;
        methods?: undefined;
        params?: undefined;
    } | {
        name: any;
        kind: string;
        methods: {
            name: any;
            params: any;
        }[];
        line: number;
        params?: undefined;
    } | {
        name: any;
        kind: string;
        params: any;
        line: number;
        methods?: undefined;
    })[];
    handlers: ({
        name: string;
        can: any[];
        public: boolean;
        line: any;
    } | {
        name: any;
        can: any[];
        public: boolean;
        line: number;
    })[];
    tokens: any[];
    sql: any[];
    capabilities: any[];
};
export function isCode(file: any): boolean;
export function relativeTo(cwd: any): (file: any) => string;
