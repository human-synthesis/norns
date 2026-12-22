// The runtime half of the security policy: declared access, limits, body size,
// headers, what a failed form gives back, and rows that belong to someone.
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { with_request_store } from '@sveltejs/kit/internal/server';
import { boot, createApp, memoryLimiter, page, resource, route, securityHandle, setAccess, setCan, setLimiter } from '../src/server/index.js';
import { setDev } from '../src/server/dev.js';
import { addressKey } from '../src/server/limit.js';
import { echoValues, isSecretName, publicIssues } from '../src/server/redact.js';
import { setMaxBody } from '../src/server/route.js';
import { nornsCsp } from '../src/config.js';

afterEach(() => {
	setAccess('open');
	setCan(null);
	setLimiter(null);
	setMaxBody(0);
	setDev(false);
});

const event = (method = 'GET', { path = '/x', body, headers = {}, user, ip = '1.1.1.1', container } = {}) => ({
	request: new Request(`http://t${path}`, { method, body, headers }),
	url: new URL(`http://t${path}`),
	route: { id: path.split('?')[0] },
	params: {},
	locals: { user, container },
	getClientAddress: () => ip,
	setHeaders() {}
});
const form = (fields, more) => event('POST', { body: new URLSearchParams(fields), ...more });
const json = (text, more) => event('POST', { body: text, headers: { 'content-type': 'application/json' }, ...more });
const status = (promise) => promise.then((r) => r?.status ?? 200, (e) => e.status ?? e.message);
const refuse = (issues) => ({ '~standard': { validate: () => ({ issues }) } });

describe('declared access', () => {
	test('strict refuses a definition that does not say who may use it', async () => {
		await boot({ strict: true });
		const handler = () => 1;
		expect(() => route({ handler })).toThrow('say who may use it');
		expect(() => page.load({ handler })).toThrow('say who may use it');
		expect(() => page.actions({ save: { run: handler } })).toThrow('action "save": say who');
		route({ public: true, handler });
		page.load({ can: () => true, handler });
		page.actions({ save: { run: handler } }, { public: true });
	});

	test('one defined before boot is refused when it is called', async () => {
		const early = route({ handler: () => 1 });
		expect(await status(early(event()))).toBe(200);
		await boot({ access: 'explicit' });
		expect(await status(early(event()))).toContain('say who may use it');
	});

	test('without strict nothing changes', async () => {
		await boot({});
		expect(await status(route({ handler: () => 1 })(event()))).toBe(200);
	});

	test('`public` is `true` or absent, and never together with `can`', () => {
		expect(() => route({ public: false, handler: () => 1 })).toThrow('can only be `true`');
		expect(() => route({ public: undefined, handler: () => 1 })).toThrow('can only be `true`');
		expect(() => route({ public: true, can: 'a', handler: () => 1 })).toThrow('exclude each other');
	});

	test('a public action stays public next to a shared `can`, the others do not', async () => {
		const actions = page.actions({ open: { public: true, run: () => ({}) }, shut: { run: () => ({}) } }, { can: () => false });
		expect(await status(actions.open(form({})))).toBe(200);
		expect(await status(actions.shut(form({})))).toBe(403);
	});

	test('a public cached answer cannot read who asked', async () => {
		await boot({ strict: true });
		const of = (handler) => route({ public: true, cache: { ttl: 5 }, handler })(event('GET', { user: { id: 1 } }));
		expect(await status(of(({ user }) => user))).toContain('cannot depend on `user`');
		expect(await status(of(({ query }) => query ?? 1))).toBe(200);
	});
});

describe('limit', () => {
	test('a route answers 429 with retry-after, per address and per route', async () => {
		const get = route({ limit: { max: 2, per: 60 }, handler: () => 1 });
		await get(event());
		await get(event());
		const third = await get(event());
		expect([third.status, third.headers.get('retry-after')]).toEqual([429, '60']);
		expect((await get(event('GET', { ip: '2.2.2.2' }))).status).toBe(200);
		expect((await get(event('GET', { path: '/y' }))).status).toBe(200);
	});

	test('it counts before the permission check, and an action fails like a form does', async () => {
		let asked = 0;
		const { go } = page.actions({ go: { limit: { max: 1, per: 60 }, can: () => (asked++, true), run: () => ({}) } });
		await go(form({}));
		const r = await go(form({}));
		expect([r.status, r.data.values, asked]).toEqual([429, {}, 1]);
	});

	test('by user, whatever the address; without one by address', async () => {
		const get = route({ limit: { max: 1, per: 60, by: 'user' }, handler: () => 1 });
		expect((await get(event('GET', { user: { id: 7 } }))).status).toBe(200);
		expect((await get(event('GET', { user: { id: 7 }, ip: '9.9.9.9' }))).status).toBe(429);
		expect((await get(event())).status).toBe(200);
	});

	test('the memory limiter forgets after the period and stays small', () => {
		let now = 0;
		const l = memoryLimiter({ size: 2, now: () => now });
		expect([l.hit('a', 1, 10).ok, l.hit('a', 1, 10).ok]).toEqual([true, false]);
		now = 10_000;
		expect(l.hit('a', 1, 10).ok).toBe(true);
		l.hit('b', 1, 10);
		l.hit('c', 1, 10); // pushes out the oldest, a
		expect([l.hit('b', 1, 10).ok, l.hit('a', 1, 10).ok]).toEqual([false, true]);
	});

	test('IPv6 counts per /64', () => {
		expect(addressKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
		expect(addressKey('2001:0db8:0:0:ffff::2')).toBe('2001:db8:0:0::/64');
		expect(addressKey('::ffff:1.2.3.4')).toBe('::ffff:1.2.3.4');
		expect(addressKey('1.2.3.4')).toBe('1.2.3.4');
	});

	test('a wrong limit stops the app', () => {
		for (const limit of [{}, { max: 0, per: 1 }, { max: 1, per: 1, by: 'x' }, null]) expect(() => route({ limit, handler: () => 1 })).toThrow('`limit` must be');
	});
});

describe('request body', () => {
	const input = (raw) => raw;
	test('over the limit is a 413, also without a content-length', async () => {
		await boot({ security: { maxBody: 10 } });
		const post = route({ input, handler: ({ input }) => input });
		const big = JSON.stringify('x'.repeat(50));
		expect(await status(post(json(big)))).toBe(413);
		expect(await status(post(json(big, { headers: { 'content-type': 'application/json', 'content-length': '52' } })))).toBe(413);
		expect(await (await post(json('"ok"'))).json()).toBe('ok');
		expect(await status(route({ input, maxBody: 100, handler: () => 1 })(json(big)))).toBe(200);
	});
	test('broken JSON is a 400, an empty body is null', async () => {
		const post = route({ input, handler: ({ input }) => ({ input }) });
		expect(await status(post(json('{bad')))).toBe(400);
		expect(await (await post(json(''))).json()).toEqual({ input: null });
	});
	test('a form still reads after counting', async () => {
		await boot({ security: true });
		const { go } = page.actions({ go: { input, run: ({ input }) => input } });
		expect(await go(form({ a: '1' }))).toEqual({ a: '1' });
	});
});

describe('what a refused form gives back', () => {
	test('names', () => {
		for (const n of ['password', 'newPassword', 'password_confirm', 'api_key', 'apiKey', 'reset-token', 'pwd', 'otp', 'password2', 'client_secret']) expect([n, isSecretName(n)]).toEqual([n, true]);
		for (const n of ['email', 'passenger', 'compass', 'spinner', 'keyword', 'title', 'opinion']) expect([n, isSecretName(n)]).toEqual([n, false]);
	});

	test('neither values nor errors carry the password', async () => {
		const raw = { email: 'a@b.c', password: 'hunter2' };
		const issues = [{ kind: 'validation', type: 'min_length', input: 'hunter2', message: 'Invalid: Received "hunter2"', path: [{ type: 'object', input: raw, key: 'password', value: 'hunter2' }] }];
		const { go } = page.actions({ go: { input: refuse(issues), run: () => 1 } });
		const r = await go(form(raw));
		expect(r.data).toEqual({ errors: [{ kind: 'validation', type: 'min_length', message: 'Invalid: Received the given value', path: [{ key: 'password' }] }], values: { email: 'a@b.c' } });
		const thrown = await route({ input: refuse(issues), handler: () => 1 })(form(raw)).catch((e) => e);
		expect(JSON.stringify(thrown.body)).not.toContain('hunter2');
	});

	test('files are left out, nested secrets too; `echo` decides otherwise', () => {
		const raw = { a: 1, token: 't', file: new File(['x'], 'x'), list: [new File(['x'], 'x'), 'y'], deep: { secret: 's', b: 2 } };
		expect(echoValues(raw)).toEqual({ a: 1, list: ['y'], deep: { b: 2 } });
		expect(echoValues(raw, false)).toEqual({});
		expect(echoValues(raw, ['token', 'file', 'nope'])).toEqual({ token: 't' });
		expect(echoValues(null)).toBeNull();
	});

	test('issues with plain paths, or none, still work', () => {
		expect(publicIssues([{ message: 'x', path: ['a', 0] }, { message: 'y' }])).toEqual([{ kind: 'validation', message: 'x', path: [{ key: 'a' }, { key: 0 }] }, { kind: 'validation', message: 'y' }]);
	});
});

describe('headers', () => {
	const run = (opts, ev = event(), response = new Response('x')) => securityHandle(opts)({ event: ev, resolve: async () => response });
	test('defaults, own values, and what the app set stays', async () => {
		const r = await run({ headers: { 'x-frame-options': 'DENY', 'Permissions-Policy': false } }, event(), new Response('x', { headers: { 'referrer-policy': 'no-referrer' } }));
		expect(Object.fromEntries(r.headers)).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' });
		expect(r.headers.has('permissions-policy')).toBe(false);
		expect(r.headers.has('strict-transport-security')).toBe(false);
	});
	test('HSTS over https only; nothing about a signed-in person is stored', async () => {
		const ev = event('GET', { user: { id: 1 } });
		ev.url = new URL('https://t/');
		const r = await run({}, ev);
		expect([r.headers.get('strict-transport-security'), r.headers.get('cache-control')]).toEqual(['max-age=15552000', 'private, no-store']);
		expect((await run({ dev: true }, ev)).headers.has('strict-transport-security')).toBe(false);
	});
	test('a response with fixed headers is copied', async () => {
		const r = await run({}, event(), Response.redirect('http://t/y', 303));
		expect([r.status, r.headers.get('location'), r.headers.get('x-content-type-options')]).toEqual([303, 'http://t/y', 'nosniff']);
	});
	test('strict turns them on, `security: false` off again', async () => {
		const headers = async (opts) => {
			const { handle } = await boot(opts);
			const ev = { ...event(), locals: {} };
			return (await with_request_store({ event: ev, state: { tracing: { record_span: ({ fn }) => fn({}) } } }, () => handle({ event: ev, resolve: async () => new Response('x') }))).headers;
		};
		expect((await headers({ strict: true })).has('x-frame-options')).toBe(true);
		expect((await headers({ strict: true, security: false })).has('x-frame-options')).toBe(false);
		expect((await headers({})).has('x-frame-options')).toBe(false);
	});
	test('nornsCsp adds to its defaults without changing them', () => {
		const { directives } = nornsCsp({ 'img-src': ['https:'], 'object-src': ['self'], 'frame-src': ['https://a.b'] });
		expect([directives['img-src'], directives['object-src'], directives['frame-src']]).toEqual([['self', 'data:', 'blob:', 'https:'], ['self'], ['self', 'https://a.b']]);
		expect(nornsCsp().directives['img-src']).toEqual(['self', 'data:', 'blob:']);
	});
});

describe('cache params', () => {
	test('unknown parameters share one stored copy', async () => {
		const keys = [];
		const store = { match: async () => undefined, put: async (k) => void keys.push(new URL(k.url).search) };
		const get = route({ cache: { ttl: 5, vary: [], params: ['q'] }, handler: () => 1 });
		for (const path of ['/x?q=1&junk=1', '/x?junk=2&q=1']) await get({ ...event('GET', { path }), platform: { caches: { default: store } } });
		expect(keys).toEqual(['?q=1', '?q=1']);
	});
});

describe('resource with an owner', () => {
	const schema = { entries: { title: { type: 'string' }, user_id: { type: 'string' } } };
	const start = () => {
		const db = new Database(':memory:');
		db.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, title TEXT)');
		const app = createApp();
		app.bind('db', () => db);
		return app.scope();
	};
	const notes = resource('notes', schema, { owner: 'user_id', search: ['title'], extend: ({ owner }) => ({ whose: () => owner }) });

	test('every query stays inside the owner', async () => {
		const c = start();
		const mine = await notes(c, 1).create({ title: 'mine', user_id: 2 });
		expect(mine.user_id).toBe(1);
		const other = notes(c, 2);
		expect(await other.get(mine.id)).toBeNull();
		expect(await other.update(mine.id, { title: 'x' })).toBeNull();
		expect(await other.remove(mine.id)).toBe(false);
		expect((await other.list({}, { user_id: 1 })).total).toBe(0);
		expect((await other.list({ q: 'mine' })).total).toBe(0);
		expect((await notes(c, 1).update(mine.id, { user_id: 2, title: 'y' })).user_id).toBe(1);
		expect(other.whose()).toBe(2);
	});
	test('without an owner it does not open; `all` reads everything but creates nothing', async () => {
		const c = start();
		for (const who of [undefined, null, '', {}]) expect(() => notes(c, who)).toThrow('whose?');
		await notes(c, 1).create({ title: 'a' });
		await notes(c, 'u-2').create({ title: 'b' });
		expect((await notes.all(c).list()).total).toBe(2);
		expect(notes.all(c).create({ title: 'c' })).rejects.toThrow('needs an owner');
	});
});

describe('warnings while developing', () => {
	test('an unchecked body and a stored secret, once per place, only in dev', async () => {
		const warn = spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const post = route({ handler: async ({ event }) => ({ got: await event.request.text(), user: [{ password_hash: 'x' }] }) });
			await post(json('1'));
			expect(warn).toHaveBeenCalledTimes(0);
			setDev(true);
			await post(json('1'));
			await post(json('1'));
			const said = warn.mock.calls.map(([m]) => m);
			expect(said).toHaveLength(2);
			expect(said[0]).toContain('POST /x reads the request body without `input:`');
			expect(said[1]).toContain('`user[0].password_hash`');
		} finally {
			warn.mockRestore();
		}
	});
});
