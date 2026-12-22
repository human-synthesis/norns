import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { walk } from './lint.js';

/**
 * `norns new`: the files of a feature, a table with its API, or a route, in the
 * shape the checks ask for: who may use it is part of the command, input has a
 * schema, and there is a test. Never overwrites a file.
 */

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const COLUMN = /^[a-z][a-z0-9_]*$/;
// JavaScript and Civet words that cannot name a variable.
const RESERVED = new Set('and as async await break by case catch class const continue debugger default delete do else enum export extends false finally for from function if implements import in instanceof interface is let loop new not null of or package page private protected public resource return route static super switch then this throw true try type typeof unless until var void when while with yield'.split(' '));

/** type → [schema, SQL type, sample in a test, changed sample] */
const TYPES = {
	string: ['v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200))', 'TEXT', "'one'", "'two'"],
	text: ['v.pipe(v.string(), v.maxLength(10_000))', 'TEXT', "'one'", "'two'"],
	email: ['v.pipe(v.string(), v.trim(), v.email(), v.maxLength(254))', 'TEXT', "'a@example.com'", "'b@example.com'"],
	url: ["v.pipe(v.string(), v.trim(), v.url(), v.regex(/^https?:/i, 'Use an http or https address'), v.maxLength(2000))", 'TEXT', "'https://example.com/a'", "'https://example.com/b'"],
	number: ['v.pipe(v.number(), v.finite())', 'REAL', '1.5', '2.5'],
	integer: ['v.pipe(v.number(), v.safeInteger())', 'INTEGER', '1', '2'],
	boolean: ['v.boolean()', 'INTEGER', 'true', 'false']
};

const camel = (name) => name.replace(/-(\w)/g, (_, c) => c.toUpperCase());
const pascal = (name) => camel(name).replace(/^./, (c) => c.toUpperCase());

/** `title:string body:text?` → fields. */
export function parseFields(specs, taken = []) {
	const seen = new Set(['id', 'created_at', 'updated_at', ...taken]);
	return specs.map((spec) => {
		const [name, rest = 'string', ...more] = spec.split(':');
		const optional = rest.endsWith('?');
		const type = rest.replace(/\?$/, '');
		if (more.length || !COLUMN.test(name)) throw new Error(`"${spec}": write a field as name:type, the name in lower_case`);
		if (!TYPES[type]) throw new Error(`"${spec}": no type "${type}". There are: ${Object.keys(TYPES).join(', ')}`);
		if (seen.has(name)) throw new Error(`"${name}" is already a column of the table`);
		seen.add(name);
		return { name, type, optional };
	});
}

/** The line that says who may use it. There is no default: that is the point. */
function accessLine({ can, signedIn, public: open }) {
	const given = [can !== undefined, signedIn, open].filter(Boolean).length;
	if (given !== 1) throw new Error('say who may use it, with one of: --can <permission>, --signed-in, --public');
	if (open) return 'public: true';
	if (signedIn) return 'can: ({ user }) => !!user';
	if (!/^[\w.:-]+$/.test(can)) throw new Error(`--can: "${can}" is not a permission name`);
	return `can: '${can}'`;
}

function checkName(name, what) {
	if (!name || !NAME.test(name) || RESERVED.has(name)) throw new Error(`norns new ${what} <name>: a name in lower-case-with-dashes that is not a keyword; got "${name ?? ''}"`);
}

const schemaFile = (v, fields) => `import * as v from 'valibot'

// What may come in. Used by the routes, and by the browser if it wants to check first.
export ${v}Schema := v.object
${fields.map((f) => `\t${f.name}: ${f.optional ? `v.optional(${TYPES[f.type][0]})` : TYPES[f.type][0]}`).join('\n')}

export ${v}Changes := v.partial ${v}Schema

export type ${pascal(v)}Input = v.InferOutput<typeof ${v}Schema>
`;

const stamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const sample = (fields, i, only = fields) => `{ ${only.map((f) => `${f.name}: ${TYPES[f.type][i]}`).join(', ')} }`;

function resourceFiles(name, fields, opts) {
	const access = accessLine(opts);
	const owner = opts.owner;
	if (owner !== undefined && !COLUMN.test(owner)) throw new Error(`--owner: "${owner}" is not a column name`);
	if (owner && opts.public) throw new Error('--owner needs someone signed in: use --can <permission> or --signed-in instead of --public');
	const v = camel(name);
	const table = name.replaceAll('-', '_');
	const text = fields.filter((f) => TYPES[f.type][1] === 'TEXT').map((f) => `'${f.name}'`);
	const open = owner ? `${v}(container, user.id)` : `${v}(container)`;
	const ctx = (...more) => `({ ${[...more, 'container', ...(owner ? ['user'] : [])].join(', ')} })`;
	const facade = `import { ${v} } from '$lib/norns/${name}/server/public'\n`;
	const schema = (...names) => `import { ${names.join(', ')} } from '$lib/norns/${name}/shared/schema'\n`;
	const a = owner ? ", 'ana'" : '';
	return {
		[`src/lib/norns/${name}/shared/schema.c`]: schemaFile(v, fields),
		[`src/lib/norns/${name}/server/public.c`]: `import { resource } from '@human-synthesis/norns/server'
import { ${v}Schema } from '../shared/schema'

// list, get, create, update and remove on one table. More goes in \`extend\`, with SQL.
${owner ? `// Opened with \`${v}(container, user.id)\`: only that person's rows exist then.\n` : ''}export ${v} := resource '${table}', ${v}Schema, {
	search: [${text.join(', ')}]
	sort: [${[...fields.map((f) => `'${f.name}'`), "'created_at'"].join(', ')}]
	defaultSort: 'created_at'
	defaultDir: 'desc'
	timestamps: true
${owner ? `\towner: '${owner}'\n` : ''}}
`,
		[`src/routes/api/${name}/+server.c`]: `import { error } from '@sveltejs/kit'
import { route } from '@human-synthesis/norns/server'
${facade}${schema(`${v}Schema`)}
// GET ?page=&pageSize=&sort=&dir=&q=
export GET := route
	${access}
	query: ${v}.query
	handler: ${ctx('query')} => ${open}.list query

export POST := route
	${access}
	input: ${v}Schema
	handler: ${ctx('input')} => ${open}.create input
`.replace("import { error } from '@sveltejs/kit'\n", ''),
		[`src/routes/api/${name}/[id]/+server.c`]: `import { error } from '@sveltejs/kit'
import { route } from '@human-synthesis/norns/server'
${facade}${schema(`${v}Changes`)}
found := (row: any) =>
	throw error(404, 'Not found') unless row
	row

export GET := route
	${access}
	handler: async ${ctx('event')} => found await ${open}.get(event.params.id)

export PATCH := route
	${access}
	input: ${v}Changes
	handler: async ${ctx('input', 'event')} => found await ${open}.update(event.params.id, input)

export DELETE := route
	${access}
	handler: async ${ctx('event')} =>
		found await ${open}.remove(event.params.id)
		{ ok: true }
`,
		[`migrations/${name}/${stamp()}_create.sql`]: `CREATE TABLE ${table} (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
${owner ? `\t${owner} INTEGER NOT NULL, -- the id of the user; TEXT when yours are text\n` : ''}${fields.map((f) => `\t"${f.name}" ${TYPES[f.type][1]}${f.optional ? '' : ' NOT NULL'},\n`).join('')}	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);
${owner ? `\nCREATE INDEX ${table}_${owner} ON ${table} (${owner});\n` : ''}`,
		[`tests/${name}.test.js`]: `import { describe, test, expect } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { createApp } from '@human-synthesis/norns/server';
import { ${v} } from '../src/lib/norns/${name}/server/public.c';

function start() {
	const db = new Database(':memory:');
	const dir = new URL('../migrations/${name}/', import.meta.url);
	for (const file of readdirSync(dir).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
	const app = createApp();
	app.bind('db', () => db);
	return app.scope();
}

describe('${name}', () => {
	test('create, list, update and remove', async () => {
		const table = ${v}(start()${a});
		const row = await table.create(${sample(fields, 2)});
		expect(row).toMatchObject(${sample(fields, 2)});
		expect((await table.list()).total).toBe(1);
		expect(await table.update(row.id, ${sample(fields, 3)})).toMatchObject(${sample(fields, 3)});
		expect(await table.remove(row.id)).toBe(true);
		expect(await table.get(row.id)).toBeNull();
	});
${
	owner
		? `
	test('one person never reaches the rows of another', async () => {
		const c = start();
		const row = await ${v}(c, 'ana').create(${sample(fields, 2)});
		const other = ${v}(c, 'bob');
		expect((await other.list()).total).toBe(0);
		expect(await other.get(row.id)).toBeNull();
		expect(await other.update(row.id, ${sample(fields, 3)})).toBeNull();
		expect(await other.remove(row.id)).toBe(false);
		expect(() => ${v}(c)).toThrow('whose?');
	});
`
		: ''
}});
`
	};
}

function featureFiles(name, fields) {
	const v = camel(name);
	const C = pascal(name);
	return {
		[`src/lib/norns/${name}/shared/schema.c`]: schemaFile(v, fields),
		[`src/lib/norns/${name}/server/module.c`]: `import type { Container } from '@human-synthesis/norns/server'
import { ${C}Repo } from './repo'
import { ${C}Service } from './service'

export default (app: Container) =>
	app.single '${name}.repo', => new ${C}Repo!
	app.single '${name}.service', (c: Container) => new ${C}Service c.resolve('${name}.repo')
`,
		[`src/lib/norns/${name}/server/repo.c`]: `import type { ${C}Input } from '../shared/schema'

// In memory, to start with: replace it with SQL or \`resource()\`.
export class ${C}Repo
	rows: (${C}Input & { id: number })[] = []

	list()
		[...@rows]

	add(input: ${C}Input)
		row := { ...input, id: @rows.length + 1 }
		@rows.push row
		row
`,
		[`src/lib/norns/${name}/server/service.c`]: `import type { ${C}Repo } from './repo'
import type { ${C}Input } from '../shared/schema'

// The rules of the feature. A check that needs the record belongs here.
export class ${C}Service
	repo: ${C}Repo
	constructor(@repo: ${C}Repo)

	list()
		@repo.list()

	create(input: ${C}Input)
		@repo.add input
`,
		[`src/lib/norns/${name}/server/public.c`]: `import type { Container } from '@human-synthesis/norns/server'
import type { ${C}Service } from './service'
import type { ${C}Input } from '../shared/schema'

svc := (c: Container) => c.resolve('${name}.service') as ${C}Service

// The only file that routes and other features import.
export ${v} := (c: Container) => {
	list: () => svc(c).list()
	create: (input: ${C}Input) => svc(c).create(input)
}
`,
		[`tests/${name}.test.js`]: `import { test, expect } from 'bun:test';
import { createApp } from '@human-synthesis/norns/server';
import register from '../src/lib/norns/${name}/server/module.c';
import { ${v} } from '../src/lib/norns/${name}/server/public.c';

test('${name}: create and list', () => {
	const app = createApp();
	register(app);
	const c = app.scope();
	${v}(c).create(${sample(fields, 2)});
	expect(${v}(c).list()).toMatchObject([${sample(fields, 2)}]);
});
`
	};
}

function routeFiles(path, opts) {
	const clean = (path ?? '').replace(/^\/+|\/+$/g, '');
	if (!clean || clean.split('/').some((p) => !/^(?:[\w.=-]|\[{1,2}(?:\.{3})?[\w=]+\]{1,2}|\([\w-]+\))+$/.test(p) || /^\.+$/.test(p))) throw new Error('norns new route <path>, such as api/notes/[id]');
	const access = accessLine(opts);
	const dir = `src/routes/${clean}`;
	if (!opts.page) {
		return {
			[`${dir}/+server.c`]: `import { route } from '@human-synthesis/norns/server'

// For a body add \`input: someSchema\`; for the URL \`query: someSchema\`.
export GET := route
	${access}
	handler: ({ container }) =>
		{ ok: true }
`
		};
	}
	return {
		[`${dir}/+page.server.c`]: `import { page } from '@human-synthesis/norns/server'

export load := page.load
	${access}
	handler: ({ container }) =>
		{ title: '${clean.split('/').at(-1).replace(/[^\w-]/g, '')}' }
`,
		[`${dir}/+page.n`]: `h1 {data.title}

<script>
	{ data } := $props()
</script>
`
	};
}

/**
 * @param {string} cwd
 * @param {string} kind feature, resource or route
 * @param {string[]} args name or path, then fields
 * @param {{ can?: string, signedIn?: boolean, public?: boolean, owner?: string, page?: boolean, dry?: boolean }} [opts]
 * @returns {{ files: string[], notes: string[] }}
 */
export function nornsNew(cwd, kind, [name, ...specs] = [], opts = {}) {
	let files;
	const notes = [];
	if (kind === 'route') {
		if (specs.length) throw new Error(`norns new route takes one path; got also: ${specs.join(' ')}`);
		files = routeFiles(name, opts);
	} else if (kind === 'feature' || kind === 'resource') {
		checkName(name, kind);
		const fields = parseFields(specs.length ? specs : ['title:string'], opts.owner ? [opts.owner] : []);
		files = kind === 'resource' ? resourceFiles(name, fields, opts) : featureFiles(name, fields);
		if (existsSync(join(cwd, 'src', 'lib', 'norns', name))) throw new Error(`there is already a feature "${name}" in src/lib/norns`);
		if (!existsSync(join(cwd, 'tests', 'civet-loader.js'))) {
			delete files[`tests/${name}.test.js`];
			notes.push('No test was written: it needs tests/civet-loader.js and bunfig.toml from the starter.');
		}
	} else throw new Error('norns new <feature|resource|route> …');

	const sources = walk(join(cwd, 'src'), (n) => /\.(c|civet|js|ts)$/.test(n)).map((f) => readFileSync(f, 'utf8'));
	const some = (re) => sources.some((s) => re.test(s));
	if (kind === 'resource') {
		if (!some(/\.(?:bind|single)\s*\(?\s*['"]db['"]/)) notes.push("Nothing binds 'db' yet: bind your SQLite or D1 database in a module.c with `app.bind 'db', …`.");
		notes.push('Create the table: `norns migrate up`, or `wrangler d1 migrations apply` on D1.');
	}
	if (opts.can !== undefined && !some(/\bboot\b[\s\S]*\bcan\s*[:(]/)) notes.push("boot() has no `can` yet, and without it a named permission is refused: boot({ can: (user, name) => … }).");
	if ((opts.signedIn || opts.owner) && !some(/locals\.user\s*=(?!=)/)) notes.push('Nothing sets `event.locals.user` yet: do that in a handle of your own (`extraHandle`).');

	const there = Object.keys(files).filter((f) => existsSync(join(cwd, f)));
	if (there.length) throw new Error(`already there, nothing was written: ${there.join(', ')}`);
	if (!opts.dry) {
		for (const [file, content] of Object.entries(files)) {
			mkdirSync(dirname(join(cwd, file)), { recursive: true });
			writeFileSync(join(cwd, file), content, { flag: 'wx' });
		}
	}
	return { files: Object.keys(files), notes };
}
