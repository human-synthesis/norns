// norns map, ui and review, and the boundary and pitfall rules of norns lint.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { lintSource, nornsLint } from '../src/lint.js';
import { nornsMap, printMap } from '../src/map.js';
import { nornsReview, printReview } from '../src/review.js';
import { nornsUi } from '../src/ui.js';
import { outline, shortParams } from '../src/outline.js';

let dir;
const put = (files) => {
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), text);
	}
};
const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir });
const rules = (findings) => findings.filter((f) => !f.rule.startsWith('vite/')).map((f) => `${f.rule} ${f.file}:${f.line}`);

const PUBLIC = `import type { Container } from '@human-synthesis/norns/server'
export { noteHtml } from '../shared/html'
svc := (c: Container) => c.resolve('notes.service') as any

// The facade.
export notes := (c: Container) => {
	list: (opts?: { q?: string, page?: number }) => svc(c).list(opts)
	get: (id: number) => svc(c).get(id)
	counts: () => svc(c).counts()
}
export slugify := (text: string, max = 80) => text.slice(0, max)
export LIMIT := 20
`;
const ROUTE = `import { page } from '@human-synthesis/norns/server'
import { notes } from '$lib/norns/notes/server/public'
can := 'notes.view'

export load := page.load {
	can
	handler: ({ container }) => notes(container).list()
}

export actions := page.actions {
	save:
		can: 'notes.edit'
		run: ({ container }) => notes(container).get 1
	remove:
		run: ({ container, user }) =>
			requireCap user, 'notes.delete'
			{ ok: true }
	other:
		run: => null
}, { can: 'notes.any' }
`;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'norns-insight-'));
	put({
		'package.json': '{"name":"t"}',
		'src/lib/norns/notes/server/public.c': PUBLIC,
		'src/lib/norns/notes/server/module.c': "export default (app) =>\n\tapp.bind 'notes.service', => ({})\n",
		'src/lib/norns/notes/server/repo.c': "export class Repo\n\tall()\n\t\t@db.all 'SELECT id FROM notes WHERE user_id = ?', [1]\n",
		'src/routes/(app)/notes/[id]/+page.server.c': ROUTE
	});
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('outline', () => {
	test('shortens parameters', () => {
		expect(shortParams('id: number, opts?: { a: string, b: number }, { x }: any, ...rest: any[], n = 3, f: (a) => void')).toBe('id, opts?, {…}, ...rest, n?, f');
	});
	test('reads handlers behind a wrapper', () => {
		const { handlers } = outline('src/routes/x/+page.server.c', "pageActions := page.actions\n\tsend:\n\t\tcan: 'a.b'\n\t\trun: => 1\nexport actions := protect pageActions, { send: 'x' }\n");
		expect(handlers.map((h) => [h.name, h.can])).toEqual([['?/send', ['a.b']]]);
	});
});

describe('norns map', () => {
	test('lists functions, tokens, routes and permissions', () => {
		const map = nornsMap(dir);
		expect(map.features[0].exports.map((e) => [e.name, e.kind])).toEqual([['noteHtml', 'value'], ['notes', 'facade'], ['slugify', 'function'], ['LIMIT', 'value']]);
		expect(map.features[0].tokens).toEqual(['notes.service']);
		expect(map.routes[0].path).toBe('/notes/[id]');
		expect(map.routes[0].handlers.map((h) => [h.name, h.can])).toEqual([['load', ['notes.view']], ['?/save', ['notes.edit']], ['?/remove', ['notes.delete']], ['?/other', ['notes.any']]]);
		expect(printMap(map)).toContain('notes(c): list get counts');
		expect(printMap(nornsMap(dir, 'notes'), true)).toContain('  list(opts?: { q?: string, page?: number })');
		expect(() => nornsMap(dir, 'nope')).toThrow('There are: notes');
	});
});

describe('norns review', () => {
	beforeEach(() => {
		git('init', '-q');
		git('add', '-A');
		git('commit', '-qm', 'a');
	});
	test('a removed permission comes first', () => {
		expect(printReview(nornsReview(dir))).toContain('no change');
		put({
			'src/routes/(app)/notes/[id]/+page.server.c': ROUTE.replace("\tcan\n", '').replace("\t\tcan: 'notes.edit'\n", "\t\tcan: 'notes.view'\n").replace("}, { can: 'notes.any' }", '}'),
			'src/lib/norns/notes/server/public.c': PUBLIC.replace('get: (id: number)', 'get: (id: number, full?: boolean)'),
			'src/lib/norns/notes/server/repo.c': "export class Repo\n\tall()\n\t\t@db.run 'DELETE FROM notes'\n",
			'migrations/notes/1.sql': 'CREATE TABLE x (id);',
			'src/routes/open/+server.c': 'export GET := route\n\thandler: => 1\n'
		});
		const review = nornsReview(dir);
		expect(review.permissions.slice(0, 2).map((p) => p.at).sort()).toEqual(['/notes/[id] ?/other', '/notes/[id] load']);
		expect(review.permissions.every((p) => p.risk)).toBe(true);
		expect(review.routes).toEqual([{ file: 'src/routes/open/+server.c:1', at: '/open GET', text: 'new, NO permission check in the route', risk: true }]);
		expect(review.sql.map((s) => [s.text, s.risk])).toEqual([['+ DELETE FROM notes', true], ['- SELECT id FROM notes WHERE user_id = ?', undefined]]);
		expect(review.functions.map((f) => f.text)).toEqual(['- notes(c).get(id: number)', '+ notes(c).get(id: number, full?: boolean)']);
		expect(printReview(review).split('\n')[0]).toBe('Permissions');
		expect(review.migrations[0].text).toBe('new');
	});
	test('a changed old migration is a risk', () => {
		put({ 'migrations/a.sql': 'SELECT 1;' });
		git('add', '-A');
		git('commit', '-qm', 'b');
		put({ 'migrations/a.sql': 'SELECT 2;' });
		expect(nornsReview(dir).migrations[0].risk).toBe(true);
	});
});

describe('norns ui', () => {
	test('prints props and an example, and names near misses', () => {
		put({
			'package.json': '{"name":"t","dependencies":{"kit-ui":"1"}}',
			'node_modules/kit-ui/package.json': '{"name":"kit-ui","norns":{"types":"./types","examples":"./examples.json"}}',
			'node_modules/kit-ui/examples.json': '{"Btn":"Btn Save"}',
			'node_modules/kit-ui/types/Btn.d.ts': "import type { Component } from 'svelte';\n\nexport type BtnProps = {\n\t/** How it looks. */\n\tvariant?: string;\n};\n\ndeclare const Btn: Component<BtnProps>;\nexport default Btn;\n",
			'src/lib/components/Pager.n': 'p x\n\n<script>\n\t{ page, total = 0 } := $props()\n</script>\n'
		});
		expect(nornsUi(dir, 'Btn')).toBe('type BtnProps = {\n\t// How it looks.\n\tvariant?: string;\n};\n\nBtn Save');
		expect(nornsUi(dir, 'Pager')).toContain('{ page, total = 0 }');
		expect(nornsUi(dir)).toContain('Pager');
		expect(() => nornsUi(dir, 'btn')).toThrow('Did you mean Btn?');
	});
});

describe('lint: boundaries', () => {
	test('a clean app has no findings', () => expect(rules(nornsLint(dir))).toEqual([]));
	test('finds every kind of wrong import', () => {
		put({
			'src/routes/a/+page.server.c': "import { X } from '$lib/norns/notes/server/service'\nimport { y } from '$lib/norns/notes/shared/html'\n",
			'src/lib/norns/tags/server/service.c': "import { Repo } from '../../notes/server/repo'\nimport { notes } from '../../notes/server/public'\nimport {\n\tslugify\n} from '$lib/norns/notes/server/public'\n",
			'src/lib/norns/tags/server/module.c': "export default (app) =>\n\tapp.single 'notes.service', => 1\n\tapp.override 'notes.service', => 2\n",
			'src/lib/norns/tags/ui/Tag.n': "p x\n\n<script>\n\timport { a } from '../server/public'\n</script>\n"
		});
		expect(rules(nornsLint(dir)).sort()).toEqual([
			'norns/feature-boundary src/lib/norns/tags/server/service.c:1',
			'norns/feature-boundary src/routes/a/+page.server.c:1',
			'norns/one-owner src/lib/norns/tags/server/module.c:2',
			'norns/relative-import src/lib/norns/tags/server/service.c:5',
			'norns/server-in-browser src/lib/norns/tags/ui/Tag.n:4'
		]);
	});
});

describe('lint: pitfalls', () => {
	const one = (text) => lintSource('a.c', text).map((f) => `${f.rule}@${f.line}`);
	test.each([
		["loop := 1\n", 'civet/keyword-name@1'],
		["# a note\nx := 1\n", 'civet/hash-comment@1'],
		["if (a)[k]\n\tb()\n", 'civet/paren-condition@1'],
		["if (a).b()\n\tc()\n", 'civet/paren-condition@1'],
		["f := (c) => {\n\ttype: (id) => c.get(id)\n}\n", 'civet/type-key@2'],
		["export actions := page.actions\n\t...extra('x')\n\tsave: 1\n", 'civet/leading-spread@2'],
		["key := randomBytes(16)\n", 'workers/no-global-io@1'],
		["f := (event) =>\n\tevent.platform.env\n", 'kit/no-platform@2']
	])('%j', (text, rule) => expect(one(text)).toEqual([rule]));
	test.each(["if (a) b()\n", "if (a) or (b)\n\tc()\n", "x := { type: 'text' }\n", "f := =>\n\tkey := randomBytes(16)\n", "f := page.actions {\n\t...extra\n}\n", "loopCount := 1\n"])('leaves %j alone', (text) => expect(one(text)).toEqual([]));
});
