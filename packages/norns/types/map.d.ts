/**
 * The app at a glance, for someone (or an agent) about to change it: what each
 * feature offers to the others, its container tokens, and every route with who
 * may use it. Without a name everything, in as few words as possible; with one,
 * that feature with full types.
 *
 * @param {string} cwd
 * @param {string} [only] feature name
 */
export function nornsMap(cwd: string, only?: string): {
    features: {
        name: string;
        file: string;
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
        tokens: any[];
    }[];
    routes: {
        path: any;
        file: string;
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
    }[];
};
/** @param {ReturnType<typeof nornsMap>} map */
export function printMap(map: ReturnType<typeof nornsMap>, full?: boolean): string;
