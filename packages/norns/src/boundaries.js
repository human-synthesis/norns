import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { withoutComments } from './outline.js';

/**
 * Rules between feature folders (`src/lib/norns/<feature>/`):
 *
 *  1. other code reaches a feature only through `server/public`, `shared/` or
 *     `ui/`, never its service, repo or module;
 *  2. `shared/` and `ui/` also run in the browser, so they never import `server/`;
 *  3. inside a feature, project code is imported by relative path, or tests that
 *     run without Vite cannot find it;
 *  4. one container token has one owner.
 *
 * @param {string} cwd
 * @param {string[]} files absolute paths under `src/`
 * @returns {import('./lint.js').Finding[]}
 */
export function lintBoundaries(cwd, files) {
	const root = join(cwd, 'src', 'lib', 'norns');
	if (!existsSync(root)) return [];
	const out = [];
	const owners = new Map();
	const parts = (path) => {
		const rel = relative(root, path);
		return rel.startsWith('..') ? null : rel.split(sep);
	};
	for (const file of files) {
		let source;
		try {
			source = withoutComments(readFileSync(file, 'utf8'));
		} catch {
			continue; // reported by the rules per file
		}
		const here = parts(file);
		const at = (index) => source.slice(0, index).split('\n').length;
		const say = (index, rule, msg, severity = 'error') => out.push({ file, line: at(index), severity, rule, msg });

		for (const m of source.matchAll(/(?:^|\n)[ \t]*(?:import|export)\b[^'"\n]*(?:\{[^}]*\}[^'"\n]*)?['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]/g)) {
			const spec = m[1] ?? m[2];
			const index = m.index + m[0].lastIndexOf(spec);
			let to;
			if (spec.startsWith('$lib/')) {
				to = parts(join(cwd, 'src', 'lib', spec.slice(5)));
				if (here) say(index, 'norns/relative-import', `\`${spec}\`: inside src/lib/norns use a relative path, so that tests without Vite find it.`, 'warning');
			} else if (spec.startsWith('.')) to = parts(join(dirname(file), spec));
			if (!to || to.length < 2) continue;
			const [feature, area, ...rest] = to;
			if (area !== 'server') continue;
			if (feature !== here?.[0]) {
				if (!/^public(\.\w+)?$/.test(rest.join('/'))) say(index, 'norns/feature-boundary', `\`${spec}\` is private to the feature "${feature}". Import its server/public.`);
			} else if (here[1] === 'shared' || here[1] === 'ui') say(index, 'norns/server-in-browser', `${here[1]}/ also runs in the browser and must not import server/.`);
		}

		if (here) {
			for (const m of source.matchAll(/\.(?:bind|single)\s*\(?\s*(['"])([^'"`\n]+)\1(?!\s*\+)/g)) {
				const owner = owners.get(m[2]);
				if (!owner) owners.set(m[2], file);
				else if (owner !== file) say(m.index, 'norns/one-owner', `The token "${m[2]}" is already bound in ${relative(cwd, owner)}. Use \`override\` to replace it on purpose.`);
			}
		}
	}
	return out;
}
