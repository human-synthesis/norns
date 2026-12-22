import { listQuery, listResult } from './list.js';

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
export function sqlOf(db) {
	if (db?.$client) return sqlOf(db.$client);
	if (typeof db?.prepare === 'function') {
		const call = (text, params, d1, plain) => {
			const stmt = db.prepare(text);
			return typeof stmt.bind === 'function' && typeof stmt.first === 'function' ? d1(stmt.bind(...params)) : plain(stmt);
		};
		return {
			all: async (t, p = []) => call(t, p, async (s) => (await s.all()).results, (s) => s.all(...p)),
			get: async (t, p = []) => (await call(t, p, (s) => s.first(), (s) => s.get(...p))) ?? null,
			run: async (t, p = []) => call(t, p, (s) => s.run(), (s) => s.run(...p))
		};
	}
	if (typeof db?.all === 'function' && typeof db.get === 'function') {
		return {
			all: async (t, p = []) => await db.all(t, p),
			get: async (t, p = []) => (await db.get(t, p)) ?? null,
			run: async (t, p = []) => await db.run(t, p)
		};
	}
	throw new Error('resource(): the bound `db` is not a SQLite or D1 database');
}

const NAME_RE = /^[A-Za-z_]\w*$/;
const JSON_KINDS = new Set(['object', 'strict_object', 'loose_object', 'object_with_rest', 'record', 'array', 'tuple', 'map', 'set']);

/** Fields of a Valibot or Zod object: name → 'boolean' | 'json' | 'plain'. */
function fieldsOf(schema) {
	const base = schema?.pipe?.[0] ?? schema;
	const entries = base?.entries ?? base?.shape;
	if (!entries || typeof entries !== 'object') return null;
	return Object.fromEntries(Object.entries(entries).map(([name, s]) => [name, kindOf(s)]));
}

function kindOf(schema) {
	let s = schema;
	for (;;) {
		const inner = s?.wrapped ?? s?.pipe?.[0] ?? s?._def?.innerType ?? s?._def?.schema ?? s?._def?.in;
		if (!inner || inner === s) break;
		s = inner;
	}
	const type = String(s?._def?.typeName ?? s?._def?.type ?? s?.type ?? '').replace(/^Zod/, '').toLowerCase();
	return type === 'boolean' ? 'boolean' : JSON_KINDS.has(type) ? 'json' : 'plain';
}

function encode(value) {
	if (typeof value === 'boolean') return value ? 1 : 0;
	if (value instanceof Date) return value.getTime();
	if (value && typeof value === 'object' && !ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer)) return JSON.stringify(value);
	return value;
}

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
export function resource(name, schema, options = {}) {
	const kinds = fieldsOf(schema) ?? Object.fromEntries((options.fields ?? []).map((f) => [f, 'plain']));
	const table = options.table ?? name;
	const stamps = options.timestamps ? ['created_at', 'updated_at'] : [];
	const owner = options.owner;
	// The owner comes from the session, never from the input.
	const fields = Object.keys(kinds).filter((f) => f !== owner);
	const known = new Set(['id', ...fields, ...stamps, ...(owner ? [owner] : [])]);
	const sort = options.sort ?? ['id'];
	const search = options.search ?? [];
	if (!fields.length) throw new Error(`resource('${name}'): the schema does not list its fields; pass \`fields: […]\``);
	for (const c of [table, ...known]) {
		if (!NAME_RE.test(c)) throw new Error(`resource('${name}'): "${c}" is not a plain SQL name`);
	}
	for (const c of [...sort, ...search]) {
		if (!known.has(c)) throw new Error(`resource('${name}'): "${c}" is not one of its columns (${[...known].join(', ')})`);
	}

	const query = listQuery({
		sort,
		defaultSort: options.defaultSort,
		defaultDir: options.defaultDir,
		pageSize: options.pageSize,
		maxPageSize: options.maxPageSize
	});
	const q = (column) => `"${column}"`;
	const row = (raw) => {
		if (!raw) return null;
		const out = { ...raw };
		for (const [f, kind] of Object.entries(kinds)) {
			if (out[f] == null) continue;
			if (kind === 'boolean') out[f] = !!out[f];
			else if (kind === 'json' && typeof out[f] === 'string') out[f] = JSON.parse(out[f]);
		}
		return out;
	};
	/** The schema's fields in `input`, as columns and values. */
	const values = (input) => fields.filter((f) => input?.[f] !== undefined).map((f) => [f, encode(input[f])]);

	const openFor = (container, who) => {
		const mine = who === null ? '' : ` AND ${q(owner)} = ?`;
		const whose = who === null ? [] : [who];
		const sql = sqlOf(container.resolve(options.db ?? 'db'));
		const self = {
			async list(given = {}, where = {}) {
				const ask = { ...query({}), ...given };
				if (given.offset === undefined) ask.offset = (ask.page - 1) * ask.pageSize;
				const params = [];
				const tests = [];
				if (who !== null) {
					tests.push(`${q(owner)} = ?`);
					params.push(who);
				}
				for (const [column, value] of Object.entries(where)) {
					if (!known.has(column)) throw new Error(`resource('${name}'): no column "${column}"`);
					if (value === undefined) continue;
					tests.push(value === null ? `${q(column)} IS NULL` : `${q(column)} = ?`);
					if (value !== null) params.push(encode(value));
				}
				if (ask.q && search.length) {
					tests.push(`(${search.map((c) => `${q(c)} LIKE ? ESCAPE '\\'`).join(' OR ')})`);
					const like = `%${ask.q.replace(/[\\%_]/g, '\\$&')}%`;
					params.push(...search.map(() => like));
				}
				const from = `FROM ${q(table)}${tests.length ? ` WHERE ${tests.join(' AND ')}` : ''}`;
				const by = known.has(ask.sort) ? ask.sort : 'id';
				const dir = ask.dir === 'desc' ? 'DESC' : 'ASC';
				const order = `ORDER BY ${q(by)} ${dir}${by === 'id' ? '' : `, "id" ${dir}`}`;
				const [data, count] = await Promise.all([
					sql.all(`SELECT * ${from} ${order} LIMIT ? OFFSET ?`, [...params, ask.pageSize, ask.offset]),
					sql.get(`SELECT COUNT(*) AS n ${from}`, params)
				]);
				return listResult(ask, data.map(row), Number(count.n));
			},
			get: async (id) => row(await sql.get(`SELECT * FROM ${q(table)} WHERE "id" = ?${mine}`, [id, ...whose])),
			async create(input) {
				if (owner && who === null) throw new Error(`resource('${name}'): create needs an owner: ${name}(container, user.id)`);
				const now = Date.now();
				const set = [...values(input), ...(who === null ? [] : [[owner, who]]), ...stamps.map((s) => [s, now])];
				const into = set.length
					? `(${set.map(([c]) => q(c)).join(', ')}) VALUES (${set.map(() => '?').join(', ')})`
					: 'DEFAULT VALUES';
				return row(await sql.get(`INSERT INTO ${q(table)} ${into} RETURNING *`, set.map(([, v]) => v)));
			},
			async update(id, patch) {
				const set = values(patch).filter(([c]) => c !== 'id');
				if (!set.length) return self.get(id);
				if (stamps.length) set.push(['updated_at', Date.now()]);
				const text = `UPDATE ${q(table)} SET ${set.map(([c]) => `${q(c)} = ?`).join(', ')} WHERE "id" = ?${mine} RETURNING *`;
				return row(await sql.get(text, [...set.map(([, v]) => v), id, ...whose]));
			},
			remove: async (id) => !!(await sql.get(`DELETE FROM ${q(table)} WHERE "id" = ?${mine} RETURNING "id"`, [id, ...whose]))
		};
		return options.extend ? { ...self, ...options.extend({ sql, table, container, self, row, owner: who }) } : self;
	};
	const open = (container, who) => {
		if (!owner) return openFor(container, null);
		if (who === undefined || who === null || who === '' || !['string', 'number', 'bigint'].includes(typeof who)) {
			throw new Error(`resource('${name}'): whose? Open it with ${name}(container, user.id), or ${name}.all(container) for everyone's`);
		}
		return openFor(container, who);
	};
	return /** @type {any} */ (Object.assign(open, { all: (container) => openFor(container, null), query, schema }));
}
