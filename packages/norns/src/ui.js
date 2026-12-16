import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/**
 * Component reference on the command line. A UI package says where its type
 * shims and examples are, in its package.json:
 *
 *   "norns": { "types": "./src/types", "examples": "./src/examples.json" }
 *
 * Components of the app itself (`src/lib/components`) are read from their
 * `$props()` block.
 */
function libraries(cwd) {
	const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
	const require = createRequire(join(cwd, 'package.json'));
	const out = [];
	for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
		try {
			const file = require.resolve(`${name}/package.json`);
			const { norns } = JSON.parse(readFileSync(file, 'utf8'));
			if (!norns?.types) continue;
			const dir = dirname(file);
			const examples = norns.examples && join(dir, norns.examples);
			out.push({ name, types: join(dir, norns.types), examples: examples && existsSync(examples) ? JSON.parse(readFileSync(examples, 'utf8')) : {} });
		} catch {
			// not installed, or it keeps its package.json to itself
		}
	}
	return out;
}

/** The props of a shim, without imports, declarations and blank lines. */
function props(shim) {
	return shim
		.replace(/^\/\*\*[\s\S]*?\*\/\n/, '')
		.replace(/^(import|declare|export default).*\n?/gm, '')
		.replace(/\/\*\*\s*([\s\S]*?)\s*\*\//g, (_, text) => `// ${text.replace(/(^|\s*\n)\s*\*\s?/g, ' ').trim()}`)
		.replace(/^export /gm, '')
		.replace(/\n\s*\n/g, '\n')
		.trim();
}

function ownComponents(cwd) {
	const dir = join(cwd, 'src', 'lib', 'components');
	return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.n')).map((f) => [f.slice(0, -2), join(dir, f)]) : [];
}

/**
 * @param {string} cwd
 * @param {string} [name] component; without it, the list of names
 */
export function nornsUi(cwd, name) {
	const libs = libraries(cwd);
	const own = ownComponents(cwd);
	const listed = libs.map((lib) => [lib.name, readdirSync(lib.types).filter((f) => f.endsWith('.d.ts')).map((f) => f.slice(0, -5))]);
	if (!name) {
		if (own.length) listed.unshift(['src/lib/components', own.map(([n]) => n)]);
		return listed.map(([from, names]) => `${from}\n  ${names.join(' ')}`).join('\n');
	}
	const mine = own.find(([n]) => n === name);
	if (mine) {
		const source = readFileSync(mine[1], 'utf8');
		const end = source.search(/\}\s*(?::\s*[^\n=]+)?\s*[.:]?:?=\s*\$props\(\)/);
		const start = source.lastIndexOf('\n\t{', end);
		return `${name}  src/lib/components/${name}.n\n${end < 0 ? '(no props)' : source.slice(start + 1, source.indexOf('\n', end)).replace(/^\t/gm, '')}`;
	}
	const lib = libs.find((l) => existsSync(join(l.types, `${name}.d.ts`)));
	if (!lib) {
		const all = [...own.map(([n]) => n), ...listed.flatMap(([, names]) => names)];
		const near = all.filter((n) => n.toLowerCase().includes(name.toLowerCase()) || name.toLowerCase().includes(n.toLowerCase()));
		throw new Error(`no component "${name}".${near.length ? ` Did you mean ${near.join(', ')}?` : ' `norns ui` lists them.'}`);
	}
	const example = lib.examples[name];
	return [props(readFileSync(join(lib.types, `${name}.d.ts`), 'utf8')), example && `\n${example}`].filter(Boolean).join('\n');
}
