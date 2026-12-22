// The half of the security policy that tools check: lint rules and their
// exceptions, the baseline, `norns security`, `norns new`, `norns hooks` and
// migration checksums.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { installHooks } from '../src/hooks.js';
import { lintBaseline, lintSource, nornsLint } from '../src/lint.js';
import { acceptChecksums, applyMigrations, listMigrations, openSqliteDb, verifyApplied } from '../src/migrate.js';
import { outline } from '../src/outline.js';
import { definitions, isStrict, lintPolicy } from '../src/policy.js';
import { nornsNew, parseFields } from '../src/scaffold.js';
import { advisoriesOf, nornsSecurity } from '../src/security.js';
import { nornsCivetPlugin } from '../src/vite.js';

let dir;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'norns-policy-'));
	put({ 'package.json': '{"name":"t","scripts":{"verify":"norns verify"},"packageManager":"bun@1.3.0"}' });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const put = (files) => {
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), text);
	}
};
const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' });
const PAGE = 'src/routes/a/+page.server.c';
const API = 'src/routes/a/+server.c';
const at = (file, source) => lintPolicy(file, source).map((f) => `${f.rule}@${f.line}`);

describe('access-declared', () => {
	test.each([
		["export GET := route\n\tcan: 'a'\n\thandler: => 1\n"],
		['export GET := route { public: true, handler: => 1 }\n'],
		["can := 'a'\nexport GET := route {\n\tcan\n\thandler: => 1\n}\n"],
		["export const GET = route({\n\tcan: 'a',\n\thandler: () => 1\n});\n"],
		['export GET := route options\n'],
		['export GET := route { ...guarded, handler: => 1 }\n']
	])('fine: %j', (source) => expect(at(API, source)).toEqual([]));

	test.each([
		['export GET := route\n\thandler: => 1\n', 1],
		// `can` in what the handler returns is data, not a declaration.
		['export GET := route { handler: ({ user }) =>\n\tcan: user.can\n}\n', 1],
		['export GET := route\n\thandler: ({ user }) =>\n\t\tcan: user.can\n', 1],
		['\n\nexport GET := route\n\tpublic: false\n\thandler: => 1\n', 3]
	])('reported: %j', (source, line) => expect(at(API, source)).toEqual([`norns/access-declared@${line}`]));

	test('actions one by one, with the line of each; a shared `can` covers all', () => {
		const source = "export actions := page.actions {\n\tsave:\n\t\tcan: 'a'\n\t\trun: => 1\n\n\tdrop:\n\t\trun: => 1\n}";
		expect(at(PAGE, `${source}\n`)).toEqual(['norns/access-declared@6']);
		expect(at(PAGE, `${source}, { can: 'b' }\n`)).toEqual([]);
		expect(outline(PAGE, source).handlers.map((h) => h.line)).toEqual([2, 6]);
	});

	test('handlers behind a helper are read through it', () => {
		const source = "pageActions := page.actions\n\tsend:\n\t\trun: => 1\nexport actions := protect pageActions, { send: 'x' }\n";
		expect(definitions(source).map((d) => [d.name, d.wrapped, d.declared])).toEqual([['?/send', true, false]]);
	});
});

describe('the other rules', () => {
	test('a handler without a wrapper', () => {
		expect(at(API, 'export GET := (event) => new Response\n')).toEqual(['norns/unwrapped-handler@1']);
		expect(at(API, 'export async function POST({ request }) {}\n')).toEqual(['norns/unwrapped-handler@1']);
		expect(at(API, 'go := (event) => 1\nexport { go as GET }\n')).toEqual(['norns/unwrapped-handler@2']);
		expect(at('src/routes/a/+page.c', 'export load := => 1\n')).toEqual([]);
		expect(at('src/lib/x.c', 'export load := => 1\n')).toEqual([]);
	});
	test('a shared cache that reads user', () => {
		const source = (cache) => `export GET := route\n\tpublic: true\n\tcache: ${cache}\n\thandler: ({ user }) => user.name\n`;
		expect(at(API, source('{ ttl: 5 }'))).toEqual(['norns/cache-reads-user@1']);
		expect(at(API, source('{ ttl: 5, private: true }'))).toEqual([]);
	});
	test('raw HTML, unless a sanitizer makes it', () => {
		const source = "p\n\t| {@html data.body}\n\t| {@html sanitizeHtml(data.body)}\n\n<script>\n\tx := '{@html y}'\n</script>\n";
		expect(at('src/A.n', source)).toEqual(['pug/raw-html@2']);
	});
	test('an exception needs the rule and a reason', () => {
		const h = 'export GET := (event) => 1\n';
		expect(at(API, `// norns-allow norns/unwrapped-handler: streams a file\n// more\n${h}`)).toEqual([]);
		expect(at(API, `// norns-allow norns/unwrapped-handler\n${h}`)).toHaveLength(1);
		expect(at(API, `// norns-allow norns/unwrapped-handler:\n${h}`)).toHaveLength(1);
		expect(at(API, `// norns-allow pug/raw-html: x\n${h}`)).toHaveLength(1);
		expect(at('src/A.n', 'p\n\t//- norns-allow pug/raw-html: a constant\n\t| {@html x}\n')).toEqual([]);
	});
	test('allowedHosts: true', () => {
		const rule = (s) => lintSource('vite.config.js', s).map((f) => `${f.rule}@${f.line} ${f.severity}`);
		expect(rule('export default {\n\tserver: { allowedHosts: true }\n}')).toEqual(['vite/allowed-hosts@2 error']);
		expect(rule("export default { server: { allowedHosts: ['a.b'] } }")).toEqual([]);
		expect(rule('// never allowedHosts: true\nexport default {}')).toEqual([]);
	});
	test('NORNS_ALLOWED_HOSTS is a list, and cannot switch the check off', async () => {
		const was = process.env.NORNS_ALLOWED_HOSTS;
		try {
			process.env.NORNS_ALLOWED_HOSTS = 'a.example.com, .b.example.com,true,.';
			const cfg = await nornsCivetPlugin().config({ root: dir }, { command: 'serve', mode: 'development' });
			expect(cfg.server.allowedHosts).toEqual(['a.example.com', '.b.example.com']);
			const built = await nornsCivetPlugin().config({ root: dir }, { command: 'build', mode: 'production' });
			expect(built.server).toBeUndefined();
		} finally {
			if (was === undefined) delete process.env.NORNS_ALLOWED_HOSTS;
			else process.env.NORNS_ALLOWED_HOSTS = was;
		}
	});
});

describe('strict and the baseline', () => {
	const open = 'export GET := route\n\thandler: => 1\n';
	test('boot({ strict: true }) turns warnings into errors', () => {
		put({ [API]: open, 'src/hooks.server.c': 'booting := boot { features }\n// strict: true\n' });
		expect([isStrict(dir), nornsLint(dir)[0].severity]).toEqual([false, 'warning']);
		put({ 'src/hooks.server.c': 'booting := boot { features, strict: true }\n' });
		expect([isStrict(dir), nornsLint(dir)[0].severity]).toEqual([true, 'error']);
	});
	test('accepted breaches are quiet, new ones are not, fixed ones are counted', () => {
		put({ [API]: open });
		const run = (opts) => lintBaseline(dir, nornsLint(dir, { strict: true }), opts);
		expect(run({ update: true })).toMatchObject({ findings: [], known: 1 });
		put({ [API]: `// moved down\n${open}`, 'src/routes/b/+server.c': open });
		expect(run().findings.map((f) => f.file)).toEqual(['src/routes/b/+server.c']);
		rmSync(join(dir, 'src/routes/a'), { recursive: true });
		expect(run().stale).toBe(1);
	});
});

describe('norns security', () => {
	test('reads the JSON of bun, npm and pnpm', () => {
		const url = 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc';
		const same = [{ package: 'x', id: 'GHSA-aaaa-bbbb-cccc', severity: 'high', title: 'T', url }];
		expect(advisoriesOf({ x: [{ id: 1, url, title: 'T', severity: 'high' }] })).toEqual(same);
		expect(advisoriesOf({ vulnerabilities: { x: { name: 'x', via: [{ source: 1, name: 'x', url, title: 'T', severity: 'high' }] }, y: { name: 'y', via: ['x'] } } })).toEqual(same);
		expect(advisoriesOf({ advisories: { 1: { module_name: 'x', github_advisory_id: 'GHSA-aaaa-bbbb-cccc', url, title: 'T', severity: 'high' } } })).toEqual(same);
		expect(advisoriesOf({})).toEqual([]);
	});
	test('a breach fails a strict app; a risky change is shown, and says when it could not look', async () => {
		put({ [API]: 'export GET := route\n\thandler: => 1\n', 'src/hooks.server.c': 'boot { strict: true }\n' });
		const before = await nornsSecurity(dir, { audit: false });
		expect([before.ok, before.reviewSkipped]).toEqual([false, 'not a git repository with a commit']);
		git('init', '-q');
		git('add', '-A');
		git('commit', '-qm', 'a');
		put({ [API]: 'export GET := route\n\tpublic: true\n\thandler: => 1\n' });
		const after = await nornsSecurity(dir, { audit: false });
		expect([after.ok, after.risks.map((r) => r.text)]).toEqual([true, ['now says it is open to everyone (public: true)']]);
		expect((await nornsSecurity(dir)).auditSkipped).toBe('no lockfile');
	});
});

describe('norns new', () => {
	test('asks who may use it', () => {
		expect(() => nornsNew(dir, 'route', ['api/x'])).toThrow('say who may use it');
		expect(() => nornsNew(dir, 'resource', ['notes'], { can: 'a', public: true })).toThrow('say who may use it');
		expect(() => nornsNew(dir, 'resource', ['notes'], { public: true, owner: 'user_id' })).toThrow('--owner needs someone signed in');
		expect(() => nornsNew(dir, 'route', ['api/x'], { can: "a'; evil" })).toThrow('not a permission name');
	});
	test('refuses names that would not work', () => {
		for (const name of ['Notes', 'loop', '../x', 'a b', '']) expect(() => nornsNew(dir, 'feature', [name])).toThrow('norns new feature <name>');
		for (const path of ['../x', 'a/../b', '', "a'b"]) expect(() => nornsNew(dir, 'route', [path], { public: true })).toThrow('norns new route <path>');
		for (const f of ['id:string', 'a:nope', 'A:string', 'a:string:x']) expect(() => parseFields([f])).toThrow();
		expect(() => parseFields(['a', 'a'])).toThrow('already a column');
		expect(existsSync(join(dir, 'src'))).toBe(false);
	});
	test('what it writes passes the policy, and nothing is overwritten', () => {
		put({ 'tests/civet-loader.js': '', 'src/hooks.server.c': 'boot { strict: true }\n' });
		const { files, notes } = nornsNew(dir, 'resource', ['todo-items', 'title:string', 'note:text?', 'done:boolean'], { signedIn: true, owner: 'user_id' });
		expect(files).toHaveLength(6);
		expect(notes.join()).toContain("Nothing binds 'db'");
		nornsNew(dir, 'feature', ['reports', 'total:number']);
		nornsNew(dir, 'route', ['(app)/x/[id]'], { can: 'x.read', page: true });
		expect(nornsLint(dir)).toEqual([]);
		expect(() => nornsNew(dir, 'feature', ['todo-items'])).toThrow('already a feature');
		expect(() => nornsNew(dir, 'route', ['(app)/x/[id]'], { can: 'x.read', page: true })).toThrow('nothing was written');
	});
	test('--dry writes nothing', () => {
		expect(nornsNew(dir, 'route', ['x'], { public: true, dry: true }).files).toEqual(['src/routes/x/+server.c']);
		expect(existsSync(join(dir, 'src'))).toBe(false);
	});
});

describe('norns hooks', () => {
	let ci;
	beforeEach(() => {
		ci = process.env.CI;
		delete process.env.CI;
	});
	afterEach(() => {
		if (ci !== undefined) process.env.CI = ci;
	});
	test('installs once, and never replaces another hook', () => {
		expect(installHooks(dir)).toContain('not a git repository');
		git('init', '-q');
		put({ '.git/hooks/pre-commit': '#!/bin/sh\n' });
		expect(installHooks(dir)).toContain('already a pre-commit hook');
		rmSync(join(dir, '.git/hooks/pre-commit'));
		expect(installHooks(dir)).toContain('pre-commit runs');
		expect(readFileSync(join(dir, '.githooks/pre-commit'), 'utf8')).toContain('exec bun run verify --changed');
		expect(statSync(join(dir, '.githooks/pre-commit')).mode & 0o111).toBeTruthy();
		expect(git('config', '--get', 'core.hooksPath').stdout.trim()).toBe('.githooks');
		expect(installHooks(dir)).toContain('pre-commit runs');
		git('config', 'core.hooksPath', '.husky');
		expect(installHooks(dir)).toContain('already uses hooks from .husky');
	});
});

describe('migration checksums', () => {
	test('an edited one is found, line endings do not count, old tables are upgraded', () => {
		put({ 'migrations/a/1.sql': 'CREATE TABLE a (x);\n', 'migrations/a/2.sql': 'CREATE TABLE b (x);\n' });
		const all = listMigrations(dir);
		const path = join(dir, 'data/app.db');
		const db = openSqliteDb(dir, path);
		applyMigrations(db, all);
		put({ 'migrations/a/1.sql': 'CREATE TABLE a (x);\r\n' });
		expect(verifyApplied(db, all)).toEqual({ changed: [], missing: [], unknown: [] });
		put({ 'migrations/a/1.sql': 'CREATE TABLE a (x, y);\n' });
		expect(verifyApplied(db, all).changed).toEqual(['a/1']);
		acceptChecksums(db, [all[0]]);
		expect(verifyApplied(db, all).changed).toEqual([]);
		rmSync(join(dir, 'migrations/a/2.sql'));
		expect(verifyApplied(db, listMigrations(dir)).missing).toEqual(['a/2']);

		db.exec('DROP TABLE norns_migrations');
		db.exec('CREATE TABLE norns_migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)');
		db.exec("INSERT INTO norns_migrations VALUES ('a/1', 1)");
		db.close();
		const old = openSqliteDb(dir, path);
		expect(verifyApplied(old, listMigrations(dir)).unknown.map((m) => m.id)).toEqual(['a/1']);
		old.close();
	});
	test('the command refuses to go on, and accept lets it', () => {
		const cli = (...args) => spawnSync('bun', [join(import.meta.dir, '../bin/norns.js'), 'migrate', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, DATABASE_URL: '' } });
		put({ 'migrations/a/1.sql': 'CREATE TABLE a (x);' });
		expect(cli('up').status).toBe(0);
		put({ 'migrations/a/1.sql': 'CREATE TABLE a (y);', 'migrations/a/2.sql': 'CREATE TABLE b (x);' });
		const refused = cli('up');
		expect([refused.status, refused.stderr.includes('a/1')]).toEqual([1, true]);
		expect(cli('status').stdout).toContain('[CHANGED] a/1');
		expect(cli('accept', 'a/2').status).toBe(1);
		expect(cli('accept', 'a/1').status).toBe(0);
		expect(cli('up').stdout).toContain('[ok] a/2');
		expect(readdirSync(join(dir, 'data'))).toContain('app.db');
	});
});
