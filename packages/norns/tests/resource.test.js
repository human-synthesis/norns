import { afterAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resource } from '../src/server/resource.js';

const optional = (name) => import(name).catch(() => null);
const v = await optional('valibot');
const z = await optional('zod');
const wrangler = await optional('wrangler');
const drizzle = await optional('drizzle-orm/bun-sqlite');

// The shape Valibot gives an object schema.
const schema = {
	type: 'object',
	'~standard': { validate: (value) => ({ value }) },
	entries: { title: { type: 'string' }, done: { type: 'optional', wrapped: { type: 'boolean' } }, tags: { type: 'optional', wrapped: { type: 'array' } } }
};
const DDL = 'CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, done INTEGER DEFAULT 0, tags TEXT, owner INTEGER, created_at INTEGER, updated_at INTEGER)';

const sqlite = () => {
	const db = new Database(':memory:');
	db.run(DDL);
	return db;
};
let worker, dir;
afterAll(async () => {
	await worker?.dispose();
	if (dir) rmSync(dir, { recursive: true, force: true });
});

const DRIVERS = {
	sqlite,
	'all/get/run object': () => {
		const db = sqlite();
		return {
			all: async (s, p) => db.prepare(s).all(...p),
			get: async (s, p) => db.prepare(s).get(...p) ?? undefined,
			run: async (s, p) => db.prepare(s).run(...p)
		};
	},
	...(drizzle ? { drizzle: () => drizzle.drizzle(sqlite()) } : {}),
	...(wrangler
		? {
				D1: async () => {
					dir = mkdtempSync(join(tmpdir(), 'norns-d1-'));
					const configPath = join(dir, 'wrangler.json');
					writeFileSync(configPath, JSON.stringify({ name: 't', compatibility_date: '2026-01-01', d1_databases: [{ binding: 'DB', database_name: 't', database_id: 't' }] }));
					worker = await wrangler.getPlatformProxy({ configPath, persist: false });
					const db = worker.env.DB;
					await db.prepare(DDL).run();
					return db;
				}
			}
		: {})
};
const inside = (db) => ({ resolve: (token) => (token === 'db' ? db : null) });

const options = {
	search: ['title'],
	sort: ['title', 'updated_at'],
	timestamps: true,
	extend: ({ sql, table, self }) => ({
		finish: (id) => self.update(id, { done: true }),
		open: async () => (await sql.get(`SELECT COUNT(*) AS n FROM ${table} WHERE done = 0`)).n
	})
};

describe.each(Object.entries(DRIVERS))('resource on %s', (_, connect) => {
	test('create, read, update, list and delete', async () => {
		const notes = resource('notes', schema, options)(inside(await connect()));

		const a = await notes.create({ title: 'Alpha', done: false, tags: ['x', 'y'], owner: 9, id: 77 });
		expect(a).toMatchObject({ id: 1, title: 'Alpha', done: false, tags: ['x', 'y'], owner: null });
		expect(a.created_at).toBeGreaterThan(0);
		expect(await notes.get(1)).toEqual(a);
		expect(await notes.get(99)).toBeNull();

		await notes.create({ title: '50% off' });
		await notes.create({ title: 'beta' });

		const b = await notes.update(1, { title: 'Alef', owner: 3 });
		expect(b).toMatchObject({ title: 'Alef', owner: null, tags: ['x', 'y'] });
		expect(await notes.update(1, { owner: 3 })).toMatchObject({ title: 'Alef', owner: null });
		expect(await notes.update(99, { title: 'no' })).toBeNull();

		const page = await notes.list({ page: 2, pageSize: 2, sort: 'title', dir: 'asc' });
		expect(page).toMatchObject({ total: 3, page: 2, pageSize: 2 });
		expect(page.data.map((r) => r.title)).toEqual(['beta']);
		expect((await notes.list({ q: '%' })).data.map((r) => r.title)).toEqual(['50% off']);
		expect((await notes.list({}, { title: 'beta' })).total).toBe(1);

		expect(await notes.open()).toBe(3);
		expect((await notes.finish(1)).done).toBe(true);
		expect(await notes.open()).toBe(2);

		expect(await notes.remove(1)).toBe(true);
		expect(await notes.remove(1)).toBe(false);
	}, 30000);
});

describe('resource', () => {
	test('names from outside never reach the SQL', async () => {
		const notes = resource('notes', schema, options);
		const open = notes(inside(sqlite()));
		await open.create({ title: 'a', 'title") --': 'x' });
		expect((await open.list({ sort: 'title; DROP TABLE notes' })).total).toBe(1);
		await expect(open.list({}, { 'x" OR 1=1 --': 1 })).rejects.toThrow('no column');
		expect(() => notes.query({ sort: 'owner' })).toThrow('must be one of');
	});

	test('mistakes in the definition are reported at once', () => {
		expect(() => resource('notes', schema, { sort: ['titel'] })).toThrow('"titel" is not one of its columns');
		expect(() => resource('my notes', schema)).toThrow('plain SQL name');
		expect(() => resource('notes', (x) => x)).toThrow('fields');
		expect(() => resource('notes', (x) => x, { fields: ['title'] })).not.toThrow();
	});

	test.skipIf(!v || !z)('reads the fields of Valibot and Zod schemas', async () => {
		const both = [
			v?.object({ title: v.pipe(v.string(), v.trim()), done: v.optional(v.boolean(), false), tags: v.nullish(v.array(v.string())) }),
			z?.object({ title: z.string().trim(), done: z.boolean().default(false), tags: z.array(z.string()).nullish() })
		];
		for (const s of both) {
			const notes = resource('notes', s)(inside(sqlite()));
			expect(await notes.create({ title: 'a', done: true, tags: ['t'], owner: 1 })).toMatchObject({ done: true, tags: ['t'], owner: null });
		}
	});
});
