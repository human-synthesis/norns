/** @typedef {import('./container.js').Container} Container */
/** @typedef {import('./list.js').ListQuery} ListQuery */
/**
 * SQL on whichever driver the app bound: D1, bun:sqlite, better-sqlite3, a
 * Drizzle instance over one of them, or an object with `all/get/run(sql, params)`.
 *
 * @typedef {Object} Sql
 * @property {(text: string, params?: any[]) => Promise<any[]>} all
 * @property {(text: string, params?: any[]) => Promise<any>} get first row or null
 * @property {(text: string, params?: any[]) => Promise<any>} run
 */
/** @returns {Sql} */
export function sqlOf(db: any): Sql;
/**
 * @template T, E
 * @typedef {Object} ResourceOptions
 * @property {string} [table] default: the resource's name
 * @property {string} [db] container token of the database, default `'db'`
 * @property {string[]} [search] columns that `query.q` looks in
 * @property {string[]} [sort] columns a client may sort by, default `['id']`
 * @property {string} [defaultSort]
 * @property {'asc' | 'desc'} [defaultDir]
 * @property {number} [pageSize]
 * @property {number} [maxPageSize]
 * @property {string} [owner] column that names whose row it is. The resource is then opened
 *   with `notes(container, user.id)`: every query is limited to that owner, and `create`
 *   writes it. `notes.all(container)` reads everyone's, for admin pages and jobs
 * @property {boolean} [timestamps] keep `created_at` and `updated_at` (milliseconds)
 * @property {string[]} [fields] column names, for a schema that does not list its own
 * @property {(ctx: { sql: Sql, table: string, container: Container, self: Crud<T>, row: (raw: any) => Row<T>, owner: Owner | null }) => E} [extend]
 *   more functions, with your own SQL; they may replace the standard ones. With `owner`
 *   that SQL has to filter by it: null means everyone's rows were asked for
 */
/** @typedef {string | number | bigint} Owner */
/**
 * @template T
 * @typedef {T & { id: number, created_at?: number, updated_at?: number }} Row
 */
/**
 * @template T
 * @typedef {Object} Crud
 * @property {(query?: Partial<ListQuery>, where?: Partial<T>) => Promise<{ data: Row<T>[], total: number, page: number, pageSize: number }>} list
 * @property {(id: number | string) => Promise<Row<T> | null>} get
 * @property {(input: T) => Promise<Row<T>>} create
 * @property {(id: number | string, patch: Partial<T>) => Promise<Row<T> | null>} update null when there is no such row
 * @property {(id: number | string) => Promise<boolean>} remove false when there is no such row
 */
/**
 * The usual create, read, update, delete and paged list over one table, typed
 * by its schema:
 *
 *   export notes := resource 'notes', noteSchema, { search: ['title'], sort: ['updated_at'], timestamps: true }
 *
 *   notes(container).create input
 *   page.load { query: notes.query, handler: ({ container, query }) => notes(container).list(query) }
 *
 * Only the schema's fields are written; others are ignored. Input is not
 * validated here: do that where it enters, with `input:` in the action or
 * route. There are no joins, relations or query builder. Anything beyond one
 * table is SQL in `extend`.
 *
 * @template T
 * @template [E={}]
 * @param {string} name
 * @param {import('./page.js').Schema<T>} schema
 * @param {ResourceOptions<T, E>} [options]
 * @returns {((container: Container, owner?: Owner) => Omit<Crud<T>, keyof E> & E) & { all: (container: Container) => Omit<Crud<T>, keyof E> & E, query: (raw: any) => ListQuery, schema: import('./page.js').Schema<T> }}
 */
export function resource<T, E = {}>(name: string, schema: import("./page.js").Schema<T>, options?: ResourceOptions<T, E>): ((container: Container, owner?: Owner) => Omit<Crud<T>, keyof E> & E) & {
    all: (container: Container) => Omit<Crud<T>, keyof E> & E;
    query: (raw: any) => ListQuery;
    schema: import("./page.js").Schema<T>;
};
export type Container = import("./container.js").Container;
export type ListQuery = import("./list.js").ListQuery;
/**
 * SQL on whichever driver the app bound: D1, bun:sqlite, better-sqlite3, a
 * Drizzle instance over one of them, or an object with `all/get/run(sql, params)`.
 */
export type Sql = {
    all: (text: string, params?: any[]) => Promise<any[]>;
    /**
     * first row or null
     */
    get: (text: string, params?: any[]) => Promise<any>;
    run: (text: string, params?: any[]) => Promise<any>;
};
export type ResourceOptions<T, E> = {
    /**
     * default: the resource's name
     */
    table?: string;
    /**
     * container token of the database, default `'db'`
     */
    db?: string;
    /**
     * columns that `query.q` looks in
     */
    search?: string[];
    /**
     * columns a client may sort by, default `['id']`
     */
    sort?: string[];
    defaultSort?: string;
    defaultDir?: "asc" | "desc";
    pageSize?: number;
    maxPageSize?: number;
    /**
     * column that names whose row it is. The resource is then opened
     * with `notes(container, user.id)`: every query is limited to that owner, and `create`
     * writes it. `notes.all(container)` reads everyone's, for admin pages and jobs
     */
    owner?: string;
    /**
     * keep `created_at` and `updated_at` (milliseconds)
     */
    timestamps?: boolean;
    /**
     * column names, for a schema that does not list its own
     */
    fields?: string[];
    /**
     * more functions, with your own SQL; they may replace the standard ones. With `owner`
     * that SQL has to filter by it: null means everyone's rows were asked for
     */
    extend?: (ctx: {
        sql: Sql;
        table: string;
        container: Container;
        self: Crud<T>;
        row: (raw: any) => Row<T>;
        owner: Owner | null;
    }) => E;
};
export type Owner = string | number | bigint;
export type Row<T> = T & {
    id: number;
    created_at?: number;
    updated_at?: number;
};
export type Crud<T> = {
    list: (query?: Partial<ListQuery>, where?: Partial<T>) => Promise<{
        data: Row<T>[];
        total: number;
        page: number;
        pageSize: number;
    }>;
    get: (id: number | string) => Promise<Row<T> | null>;
    create: (input: T) => Promise<Row<T>>;
    /**
     * null when there is no such row
     */
    update: (id: number | string, patch: Partial<T>) => Promise<Row<T> | null>;
    /**
     * false when there is no such row
     */
    remove: (id: number | string) => Promise<boolean>;
};
