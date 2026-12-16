import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { compileCivet, hash, readCache, writeCache } from '@human-synthesis/norns-core/cache';
import { nornsCivetScript } from '@human-synthesis/norns-core/preprocess';
import { walk } from './lint.js';

/**
 * The shadow tree: the project rewritten as plain Svelte + TypeScript, so the
 * ordinary type checker can read it. It is a disposable cache under
 * `.svelte-kit/norns/` that nothing else reads; never edit or commit it.
 *
 *   src/lib/X.n          → src/lib/X.svelte   (Pug rendered, Civet → TypeScript)
 *   src/lib/x.c          → src/lib/x.ts
 *   package components   → _pkg/<package>/…   (only those the app uses)
 *
 * Every file keeps the source map of its conversion, so a type error is
 * reported on the line the user wrote.
 *
 * @typedef {{ file: string, map: any, shift?: number }} ShadowFile
 */

const SPEC_RE = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"\n]+)\2/g;
const ROUTE_PROPS = '__NornsRouteProps';
const SHADOW = join('.svelte-kit', 'norns');

const toPosix = (p) => p.split(sep).join('/');

/** svelte-check treats Kit's own file names specially and wants Kit's types. */
const plainName = (p) => p.replace(/(^|\/)\+(?=[^/]*$)/, '$1route_').replace(/(^|\/)(hooks\.[^/]*)$/, '$1app_$2');

/** Where a source file goes, relative to the folder that holds it. */
function shadowName(path) {
	const rel = plainName(toPosix(path));
	if (rel.endsWith('.n')) return rel.slice(0, -2) + '.svelte';
	if (rel.endsWith('.civet')) return rel.slice(0, -6) + '.ts';
	if (rel.endsWith('.c')) return rel.slice(0, -2) + '.ts';
	return rel;
}

/**
 * The project's preprocess chain, with scripts kept as TypeScript.
 *
 * @param {any[]} groups
 */
function typedPipeline(groups) {
	return groups.map((g) => {
		if (g?.name === 'norns-civet-script') return nornsCivetScript({ types: true });
		if (g?.name === 'norns-svelte-preprocess') return { name: g.name, markup: g.markup };
		return g;
	});
}

export class Shadow {
	/**
	 * @param {string} cwd
	 * @param {{ preprocess: any, extensions: string[], autoImport?: any, signature: string }} project
	 */
	constructor(cwd, project) {
		this.cwd = cwd;
		this.project = project;
		this.dir = join(cwd, SHADOW);
		this.src = join(cwd, 'src');
		this.require = createRequire(join(cwd, 'package.json'));
		this.pipeline = typedPipeline([project.preprocess].flat(Infinity).filter(Boolean));
		/** @type {Map<string, ShadowFile>} shadow path → origin */
		this.files = new Map();
		/** @type {Map<string, string>} package file → shadow path */
		this.external = new Map();
		/** @type {string[]} */
		this.queue = [];
	}

	/** Convert the whole project, and the package components it uses. */
	async build(only = null) {
		const { preprocess } = await import('svelte/compiler');
		this.preprocess = preprocess;
		const sources = walk(this.src, (n) => /\.(n|c|civet|svelte|ts|js|json)$/.test(n));
		this.routes = new Set(sources.filter((f) => /^\+(page|layout)(\.server)?\.(c|civet|ts|js)$/.test(basename(f))));
		for (const file of sources) {
			await this.convert(file, join(this.dir, 'src', shadowName(relative(this.src, file))));
		}
		while (this.queue.length) {
			const file = this.queue.pop();
			await this.convert(file, this.external.get(file));
		}
		this.writeConfig(only);
		this.clean();
	}

	async convert(file, target) {
		const ext = extname(file);
		const source = readFileSync(file, 'utf8');
		let out = { code: source, map: null };
		if (this.project.extensions.includes(ext) || ext === '.c' || ext === '.civet') {
			const key = hash(this.project.signature, 'shadow', file, source);
			const hit = readCache('shadow', key);
			if (hit) out = hit;
			else {
				try {
					out = ext === '.c' || ext === '.civet' ? await this.module(source, file) : await this.component(source, file);
				} catch {
					return; // reported by the compile step
				}
				writeCache('shadow', key, out);
			}
		}
		let code = this.rewriteImports(out.code, file, target);
		if (ext !== '.json') code = this.typeRouteProps(code, file, target);
		this.files.set(target, { file, map: out.map });
		this.write(target, code);
	}

	async component(source, file) {
		const r = await this.preprocess(source, this.pipeline, { filename: file });
		// svelte2tsx misplaces snippets when an import touches the script tag.
		const code = (await this.typeProps(r.code, file)).replace(/(<script\b[^>]*>)(?=import\b)/g, '$1 ');
		return { code, map: r.map ? JSON.parse(r.map.toString()) : null };
	}

	async module(source, file) {
		const out = await compileCivet(source, { js: false, filename: file });
		const added = await this.project.autoImport?.transform?.(out.code, file);
		if (!added) return out;
		// Imports are whole lines in front, so the map only moves down.
		const lines = added.code.slice(0, added.code.length - out.code.length).split('\n').length - 1;
		return { code: added.code, map: out.map && { ...out.map, mappings: ';'.repeat(lines) + out.map.mappings } };
	}

	/** Point imports of `.n` / `.c` files at their shadow copies. */
	rewriteImports(code, file, target) {
		return code.replace(SPEC_RE, (all, lead, q, spec) => {
			const next = this.shadowSpecifier(spec, file, target);
			return next ? `${lead}${q}${next}${q}` : all;
		});
	}

	shadowSpecifier(spec, file, target) {
		const own = file.startsWith(this.src + sep);
		if (own && /^\.\/\$types(\.js)?$/.test(spec)) {
			const types = join(this.cwd, '.svelte-kit', 'types', 'src', relative(this.src, dirname(file)), '$types');
			return toPosix(relative(dirname(target), types));
		}
		if (own && (spec.startsWith('.') || spec.startsWith('$'))) {
			if (spec.endsWith('.n')) return spec.slice(0, -2) + '.svelte';
			if (/\.(c|civet)$/.test(spec)) return spec.replace(/\.(c|civet)$/, '');
			return null;
		}
		/** @type {string | null} */
		let real = null;
		if (spec.startsWith('.')) {
			if (own) return null;
			real = resolve(dirname(file), spec);
			if (!/\.(n|c|civet)$/.test(real)) return toPosix(real);
		} else if (spec.endsWith('.n')) {
			try {
				real = this.require.resolve(spec);
			} catch {
				return null;
			}
		}
		if (!real || !existsSync(real)) return null;
		real = realpathSync(real);
		let to = this.external.get(real);
		if (!to) {
			to = join(this.dir, '_pkg', shadowName(packagePath(real)));
			this.external.set(real, to);
			this.queue.push(real);
		}
		const rel = toPosix(relative(dirname(target), to)).replace(/\.ts$/, '');
		return rel.startsWith('.') ? rel : `./${rel}`;
	}

	/**
	 * Untyped `$props()` get a type on the same line: in a page or layout a
	 * marker for `typeRouteProps`, elsewhere one read from the defaults, with
	 * every prop optional.
	 */
	async typeProps(code, file) {
		const pattern = await propsPattern(code);
		if (!pattern) return code;
		const type = this.routeKind(file) ? ROUTE_PROPS : propsType(pattern, code);
		return `${code.slice(0, pattern.end)}: ${type}${code.slice(pattern.end)}`;
	}

	routeKind(file) {
		if (!file.startsWith(this.src + sep)) return null;
		return /^\+(page|layout)\.(n|svelte)$/.exec(basename(file))?.[1] ?? null;
	}

	/** Props of a page or layout come from its own `load` and `actions`. */
	typeRouteProps(code, file, target) {
		if (!code.includes(ROUTE_PROPS)) return code;
		const kind = this.routeKind(file);
		const here = dirname(file);
		/** Module types of one route file, server part first. */
		const mods = (dir, name) =>
			[`+${name}.server`, `+${name}`].flatMap((base) => {
				if (!['.c', '.civet', '.ts', '.js'].some((e) => this.routes.has(join(dir, base + e)))) return [];
				const path = plainName(toPosix(relative(here, join(dir, base))));
				return [`typeof import('${path.startsWith('.') ? path : `./${path}`}')`];
			});
		const chain = [];
		const top = join(this.src, 'routes');
		for (let dir = here; dir.startsWith(top); dir = dirname(dir)) chain.unshift(...mods(dir, 'layout'));
		const own = kind === 'page' ? mods(here, 'page') : [];
		const server = own.find((m) => m.includes('.server')) ?? '{}';
		const props = toPosix(relative(dirname(target), join(this.dir, 'props')));
		const args = `[${[...chain, ...own].join(', ')}]`;
		const type = kind === 'page' ? `PageProps<${args}, ${server}>` : `LayoutProps<${args}>`;
		return code.replace(ROUTE_PROPS, () => `import('${props}').${type}`);
	}

	writeConfig(only) {
		const config = ['tsconfig.json', 'jsconfig.json'].map((n) => join(this.cwd, n)).find((p) => existsSync(p));
		const inShadow = (p) => (p.startsWith('./src') ? p : toPosix(resolve(this.cwd, p)));
		const paths = { $lib: ['./src/lib'], '$lib/*': ['./src/lib/*'] };
		for (const [k, v] of Object.entries(readPaths(config))) paths[k] = v.map(inShadow);
		this.write(
			join(this.dir, 'tsconfig.json'),
			JSON.stringify(
				{
					...(config ? { extends: toPosix(config) } : {}),
					compilerOptions: {
						noEmit: true,
						allowJs: true,
						checkJs: false,
						skipLibCheck: true,
						strict: true,
						// Civet code rarely types its parameters or its empty state
						// (`x .= $state null`). Asking for it would bury the real
						// mistakes: names, members, arguments and props.
						noImplicitAny: false,
						strictNullChecks: false,
						strictPropertyInitialization: false,
						useUnknownInCatchVariables: false,
						// onPartOfUnion() reads the whole type; reports shorten it.
						noErrorTruncation: true,
						noUnusedLocals: false,
						noUnusedParameters: false,
						allowImportingTsExtensions: true,
						module: 'esnext',
						moduleResolution: 'bundler',
						target: 'esnext',
						paths
					},
					include: [
						...(only ? only.map((f) => `src/${shadowName(toPosix(relative(this.src, f)))}`) : ['src']),
						'ambient.d.ts'
					],
					exclude: []
				},
				null,
				'\t'
			)
		);
		this.write(join(this.dir, 'props.ts'), PROPS);
		const hasLocals = existsSync(join(this.src, 'app.d.ts'));
		this.write(join(this.dir, 'ambient.d.ts'), hasLocals ? AMBIENT : AMBIENT + LOCALS);
	}

	/** Write only what changed. */
	write(target, code) {
		this.written ??= new Set();
		this.written.add(target);
		try {
			if (readFileSync(target, 'utf8') === code) return;
		} catch {}
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, code);
	}

	/** Remove copies of files that are gone. */
	clean() {
		const visit = (dir) => {
			for (const e of readdirSync(dir, { withFileTypes: true })) {
				const p = join(dir, e.name);
				if (e.isDirectory()) visit(p);
				else if (!this.written.has(p)) rmSync(p, { force: true });
			}
		};
		visit(this.dir);
	}

	/** One hash over everything the type checker will read. */
	fingerprint() {
		return hash(...[...this.written].sort().map((p) => hash(p, readFileSync(p, 'utf8'))));
	}
}

/** The untyped `{ … }` in `let { … } = $props()`, if there is one. */
async function propsPattern(code) {
	if (!code.includes('$props()')) return null;
	const { parse } = await import('svelte/compiler');
	let ast;
	try {
		ast = parse(code, { modern: true });
	} catch {
		return null;
	}
	for (const node of ast.instance?.content.body ?? []) {
		for (const d of node.declarations ?? []) {
			if (d.init?.callee?.name !== '$props') continue;
			return d.id.type === 'ObjectPattern' && !d.id.typeAnnotation ? d.id : null;
		}
	}
	return null;
}

/**
 * @param {any} pattern the destructured `$props()`
 * @param {string} code
 */
function propsType(pattern, code) {
	const props = [];
	const names = [];
	let rest = null;
	for (const p of pattern.properties) {
		if (p.type === 'RestElement') rest = p.argument.name;
		else {
			const name = p.key.name ?? p.key.value;
			names.push(JSON.stringify(name));
			props.push(`${JSON.stringify(name)}?: ${p.value.type === 'AssignmentPattern' ? typeOfDefault(p.value.right) : 'any'}`);
		}
	}
	const own = `{ ${props.join('; ')} }`;
	if (!rest) return own;
	// `<input {...rest}>` accepts what an input does, and nothing else.
	const tags = new Set([...code.matchAll(new RegExp(`<([\\w:-]+)(?=[^<]*\\{\\.\\.\\.${rest.replace(/\$/g, '\\$')}\\})`, 'g'))].map((m) => m[1]));
	if (!tags.size || [...tags].some((t) => !/^[a-z][a-z0-9]*$/.test(t))) return `${own} & Record<string, any>`;
	const attrs = [...tags].map((t) => `import('svelte/elements').SvelteHTMLElements['${t}']`).join(' & ');
	return `${own} & Omit<${attrs}, ${names.join(' | ') || 'never'}>`;
}

/** A literal default says what the prop holds. Anything else says too little. */
function typeOfDefault(node) {
	if (node.type === 'CallExpression' && node.callee.name === '$bindable') {
		return node.arguments.length ? typeOfDefault(node.arguments[0]) : 'any';
	}
	if (node.type === 'TemplateLiteral') return 'string';
	if (node.type === 'Literal') {
		if (['string', 'number', 'boolean'].includes(typeof node.value)) return typeof node.value;
	}
	return 'any';
}

/** `/x/node_modules/@a/b/src/C.n` → `@a/b/src/C.n`, also for linked packages. */
function packagePath(file) {
	let dir = dirname(file);
	while (dir !== dirname(dir) && !existsSync(join(dir, 'package.json'))) dir = dirname(dir);
	let name = basename(dir);
	try {
		name = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name ?? name;
	} catch {}
	return join(name, relative(dir, file));
}

function readPaths(config) {
	if (!config) return {};
	try {
		return JSON.parse(readFileSync(config, 'utf8')).compilerOptions?.paths ?? {};
	} catch {
		return {};
	}
}

const PROPS = `import type { Snippet } from 'svelte';

type Any<T> = 0 extends 1 & T ? true : false;
type Merge<A, B> = Any<A> extends true ? any : Any<B> extends true ? any : Omit<A, keyof B> & B;
type DataOf<M> = M extends { load: (...args: any[]) => infer R } ? Exclude<Awaited<R>, void> : {};
type Data<Mods extends unknown[], Acc = {}> = Mods extends [infer M, ...infer Rest] ? Data<Rest, Merge<Acc, DataOf<M>>> : Acc;
/** Every key of every variant, optional where a variant lacks it. */
type Loose<U, K extends PropertyKey = U extends unknown ? keyof U : never> = U extends unknown
	? U & { [P in Exclude<K, keyof U>]?: never }
	: never;
type Result<T> = T extends { status: number; data: infer D } ? D : T extends void | Response ? never : T;
type FormOf<M> = M extends { actions: infer A }
	? string extends keyof A
		? any // wrapped in an untyped helper
		: { [K in keyof A]: A[K] extends (...args: any[]) => infer R ? Result<Awaited<R>> : never }[keyof A]
	: never;

export type LayoutProps<Mods extends unknown[]> = { data: Data<Mods>; params: Record<string, string>; children: Snippet };
export type PageProps<Mods extends unknown[], Server> = {
	data: Data<Mods>;
	params: Record<string, string>;
	form: Any<FormOf<Server>> extends true ? any : Loose<FormOf<Server>> | null;
};
`;

const AMBIENT = `/// <reference types="vite/client" />
/// <reference types="@sveltejs/kit" />
declare namespace Norns {
	interface Tokens {}
}
`;

const LOCALS = `declare namespace App {
	interface Locals {
		container: import('@human-synthesis/norns/server').Container;
		[key: string]: any;
	}
}
`;
