import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { nornsPreprocess } from '@human-synthesis/norns-core/preprocess';
import { applyBaseline, BASELINE_FILE } from '../src/baseline.js';
import { Shadow } from '../src/shadow.js';
import { checkTokens } from '../src/tokens.js';
import { checkTypes } from '../src/types-check.js';
import { failureLines, groupWarnings } from '../src/verify.js';

let cwd;
beforeEach(() => (cwd = mkdtempSync(join(tmpdir(), 'norns-types-'))));
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

function write(files) {
	for (const [rel, text] of Object.entries(files)) {
		mkdirSync(dirname(join(cwd, rel)), { recursive: true });
		writeFileSync(join(cwd, rel), text);
	}
}
const project = () => ({ preprocess: nornsPreprocess(), extensions: ['.svelte', '.n'], signature: cwd });

const APP = {
	'package.json': '{"type":"module"}',
	'src/lib/Tag.n': "span {label} {size}\n\n<script>\n\t{ label, size = 'md', wide = false } := $props()\n</script>\n",
	'src/routes/+layout.server.c': 'export load := => { site: "x" }\n',
	'src/routes/+page.server.c': 'export load := => { items: [{ id: 1 }] }\nexport actions := { send: => { sent: true } }\n',
	'src/routes/+page.n': "Tag(label=\"a\")\n+each('data.items as item')\n\tp {item.id} {data.site} {form.sent}\n\n<script>\n\timport Tag from '../lib/Tag.n'\n\t{ data, form } := $props()\n</script>\n"
};

describe('shadow tree', () => {
	test('converts components and modules, and links their imports', async () => {
		write(APP);
		const shadow = new Shadow(cwd, project());
		await shadow.build();
		const read = (p) => readFileSync(join(shadow.dir, p), 'utf8');
		const page = read('src/routes/route_page.svelte');
		expect(page).toContain("import Tag from '../lib/Tag.svelte'");
		expect(page).toContain("PageProps<[typeof import('./route_layout.server'), typeof import('./route_page.server')], typeof import('./route_page.server')>");
		expect(read('src/lib/Tag.svelte')).toContain('{ "label"?: any; "size"?: string; "wide"?: boolean }');
	});

	test('copies of deleted files go away', async () => {
		write(APP);
		await new Shadow(cwd, project()).build();
		rmSync(join(cwd, 'src/lib/Tag.n'));
		const shadow = new Shadow(cwd, project());
		await shadow.build();
		expect(existsSync(join(shadow.dir, 'src/lib/Tag.svelte'))).toBe(false);
	});
});

/** The workspace has svelte-check; a checkout of this repo alone may not. */
const modules = (() => {
	for (let dir = import.meta.dir; dir !== dirname(dir); dir = dirname(dir)) {
		const all = ['svelte-check', 'svelte', 'typescript', '@sveltejs/kit', 'vite'];
		if (all.every((p) => existsSync(join(dir, 'node_modules', p)))) return join(dir, 'node_modules');
	}
	return null;
})();

describe.skipIf(!modules)('type check', () => {
	async function errorsWith(file, from, to) {
		write({ ...APP, [file]: APP[file].replace(from, to) });
		symlinkSync(modules, join(cwd, 'node_modules'));
		const { errors } = await checkTypes(cwd, project());
		return errors.map((e) => `${e.file}:${e.line} ${e.message}`);
	}

	test('correct code passes', async () => {
		expect(await errorsWith('src/lib/Tag.n', '', '')).toEqual([]);
	}, 30000);

	test.each([
		['data key', 'src/routes/+page.n', 'data.items', 'data.itms', 2, 'itms'],
		['form key', 'src/routes/+page.n', 'form.sent', 'form.snt', 3, 'snt'],
		['prop name', 'src/routes/+page.n', 'label=', 'lable=', 1, 'lable'],
		['prop value', 'src/routes/+page.n', 'label="a"', 'wide="yes"', 1, 'boolean'],
		['component', 'src/routes/+page.n', 'Tag(label', 'Tagg(label', 1, 'Tagg']
	])('a wrong %s is reported on its line', async (_, file, from, to, line, text) => {
		const errors = await errorsWith(file, from, to);
		expect(errors.length).toBeGreaterThan(0);
		expect(errors[0]).toStartWith(`${file}:${line} `);
		expect(errors[0]).toContain(text);
	}, 30000);
});

describe('container tokens', () => {
	const check = (files) => {
		write(files);
		return checkTokens(Object.keys(files).map((f) => join(cwd, f)), (f) => f.slice(cwd.length + 1));
	};

	test('a token nobody binds is an error with a suggestion', () => {
		const [e, ...rest] = check({
			'm.c': "app.single 'notes.repo', => new Repo\napp.bind('db', f)",
			'p.c': "svc := (c) => c.resolve('notes.rpeo')\ndb := c.resolve 'db'\n# x"
		});
		expect(rest).toEqual([]);
		expect(e.line).toBe(1);
		expect(e.column).toBe(26);
		expect(e.message).toContain('Did you mean "notes.repo"?');
	});

	test('dynamic tokens, comments and other resolve() calls are left alone', () => {
		expect(
			check({
				'm.c': "app.single `type:${t}`, f\napp.single 'block:' + b, f",
				'p.c': "c.resolve('type:a')\nc.resolve('block:x')\nc.resolve('q:' + x)\npath.resolve('y')\n// c.resolve('gone')"
			})
		).toEqual([]);
	});
});

describe('baseline', () => {
	const err = (file, message) => ({ file, message: `Type: ${message}`, code: 'ts1', line: 1 });

	test('known errors pass, new ones and extra copies fail, fixed ones are counted', () => {
		applyBaseline(cwd, [err('a', 'x'), err('a', 'x'), err('b', 'y')], { update: true });
		expect(JSON.parse(readFileSync(join(cwd, BASELINE_FILE), 'utf8'))).toEqual({ a: { 'ts1 x': 2 }, b: { 'ts1 y': 1 } });
		const r = applyBaseline(cwd, [err('a', 'x'), err('a', 'z')]);
		expect(r.errors.map((e) => e.message)).toEqual(['Type: z']);
		expect([r.known, r.stale]).toEqual([1, 2]);
		expect(applyBaseline(cwd, [err('a', 'x'), err('a', 'x'), err('a', 'x')]).errors).toHaveLength(1);
	});

	test('an update without errors removes the file', () => {
		applyBaseline(cwd, [err('a', 'x')], { update: true });
		applyBaseline(cwd, [], { update: true });
		expect(existsSync(join(cwd, BASELINE_FILE))).toBe(false);
	});
});

describe('verify output', () => {
	test('equal warnings are one entry', () => {
		const w = 'https://svelte.dev/e/attribute_quoted\n';
		expect([...groupWarnings(w + w)]).toEqual([['attribute_quoted', 2]]);
	});

	test('a failure keeps its lines and drops the passing ones', () => {
		const out = ['(pass) a', '(pass) b', 'error: expected 1', 'Received: 2', '(fail) c'].join('\n');
		expect(failureLines(out)).toEqual(['error: expected 1', 'Received: 2', '(fail) c']);
		expect(failureLines(`error\n${Array.from({ length: 500 }, (_, i) => `line ${i}`).join('\n')}`).length).toBe(60);
	});
});

test('what Civet returns from an effect is no error, in old and new Svelte types', async () => {
	const { isEffectResult } = await import('../src/types-check.js');
	const message = "Type 'number' is not assignable to type 'void | (() => void)'.";
	expect([2769, 2345].map((code) => isEffectResult({ code, message }))).toEqual([true, true]);
	expect(isEffectResult({ code: 2345, message: "Argument of type 'string' is not assignable to parameter of type 'number'." })).toBe(false);
});
