import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { fail, redirect } from '@sveltejs/kit';
import { setAudit, setCan } from '../src/server/guard.js';
import { listQuery } from '../src/server/list.js';
import { page } from '../src/server/page.js';
import { route } from '../src/server/route.js';

let log;
beforeEach(() => {
	log = [];
	setCan((user, name) => !!user?.can?.includes(name));
	setAudit((entry, { user }) => log.push([user?.id, entry.action, entry.target, entry.detail]));
});
afterAll(() => {
	setCan(null);
	setAudit(null);
});

const editor = { id: 1, can: ['edit'] };
const event = (user, { url = 'http://x/a', ...init } = {}) => ({
	request: new Request(url, init),
	url: new URL(url),
	params: {},
	locals: { container: {}, user }
});
const status = (p) => p.then(() => 200, (e) => e.status ?? e.message);

describe('can', () => {
	test('a denied request reaches no handler and no body is read', async () => {
		let ran = 0;
		const run = () => ++ran;
		const load = page.load({ can: 'edit', handler: run });
		const actions = page.actions({ save: { can: 'edit', input: run, run } });
		const api = route({ can: 'edit', input: run, handler: run });
		for (const user of [undefined, { id: 2, can: ['read'] }]) {
			expect(await status(load(event(user)))).toBe(403);
			expect(await status(actions.save(event(user, { method: 'POST' })))).toBe(403);
			expect(await status(api(event(user, { method: 'POST' })))).toBe(403);
		}
		expect(ran).toBe(0);
		expect(await load(event(editor))).toBe(1);
	});

	test('one `can` covers all actions, and an action may set its own', async () => {
		const a = page.actions({ x: { run: () => 'x' }, y: { can: () => true, run: () => 'y' } }, { can: 'edit' });
		expect(await status(a.x(event(null)))).toBe(403);
		expect(await a.y(event(null))).toBe('y');
	});

	test('fails closed: only true passes, and a name needs a configured check', async () => {
		setCan(() => 'yes');
		expect(await status(page.load({ can: 'edit', handler: () => 1 })(event(editor)))).toBe(403);
		setCan(null);
		expect(await status(page.load({ can: 'edit', handler: () => 1 })(event(editor)))).toContain('boot({ can');
		expect(() => page.load({ can: undefined, handler: () => 1 })).toThrow('permission name');
		expect(() => page.actions({ a: { can: '', run: () => 1 } })).toThrow('permission name');
	});

	test('a guarded response is never shared through the public cache', () => {
		const handler = () => 1;
		expect(() => route({ can: 'edit', cache: { ttl: 5 }, handler })).toThrow('private');
		expect(() => route({ can: 'edit', cache: { ttl: 5, private: true }, handler })).not.toThrow();
	});
});

describe('audit', () => {
	const act = (audit, run) => page.actions({ a: { audit, input: (raw) => raw ?? { id: 7 }, run } }).a(event(editor, { method: 'POST' }));

	test('a success is logged with its outcome', async () => {
		await act('thing.save', () => ({ ok: 1 }));
		await act(({ input, result }) => ({ action: 'thing.save', target: `#${input.id}`, detail: result }), () => ({ ok: 1 }));
		expect(log).toEqual([[1, 'thing.save', undefined, undefined], [1, 'thing.save', '#7', { ok: 1 }]]);
	});

	test('a redirect is a success and still happens', async () => {
		expect(await status(act('thing.save', () => { throw redirect(303, '/'); }))).toBe(303);
		expect(log).toHaveLength(1);
	});

	test('failures leave no entry', async () => {
		expect((await act('x', () => fail(400, { no: 1 }))).status).toBe(400);
		await status(act('x', () => { throw new Error('db'); }));
		await act(() => null, () => 1);
		await route({ audit: 'x', handler: () => new Response('no', { status: 409 }) })(event(editor));
		expect(log).toEqual([]);
	});
});

describe('query in page.load', () => {
	const load = page.load({ query: listQuery({ sort: ['title'] }), handler: ({ query }) => query });

	test('is parsed as in route(), and a wrong value is a 400', async () => {
		expect(await load(event(null, { url: 'http://x/a?page=3&q=hi' }))).toMatchObject({ page: 3, offset: 40, q: 'hi', sort: 'title' });
		expect(await status(load(event(null, { url: 'http://x/a?sort=secret' })))).toBe(400);
	});
});
