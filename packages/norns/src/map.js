import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from './lint.js';
import { isCode, outline, relativeTo, routePath, shortParams } from './outline.js';

/**
 * The app at a glance, for someone (or an agent) about to change it: what each
 * feature offers to the others, its container tokens, and every route with who
 * may use it. Without a name everything, in as few words as possible; with one,
 * that feature with full types.
 *
 * @param {string} cwd
 * @param {string} [only] feature name
 */
export function nornsMap(cwd, only) {
	const root = join(cwd, 'src', 'lib', 'norns');
	const rel = relativeTo(cwd);
	const names = existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : [];
	if (only && !names.includes(only)) throw new Error(`no feature "${only}". There are: ${names.join(', ') || 'none'}`);

	const features = names
		.filter((name) => !only || name === only)
		.map((name) => {
			const files = walk(join(root, name), isCode);
			const facade = files.find((f) => /\/server\/public\.\w+$/.test(rel(f)));
			const tokens = new Set();
			for (const f of files) for (const t of outline(rel(f), readFileSync(f, 'utf8')).tokens) tokens.add(t);
			return { name, file: facade && rel(facade), exports: facade ? outline(rel(facade), readFileSync(facade, 'utf8')).exports : [], tokens: [...tokens].sort() };
		});

	const routes = walk(join(cwd, 'src', 'routes'), (n) => n.startsWith('+') && isCode(n)).flatMap((f) => {
		const source = readFileSync(f, 'utf8');
		if (only && !source.includes(`norns/${only}/`)) return [];
		const { handlers } = outline(rel(f), source);
		return handlers.length ? [{ path: routePath(rel(f)), file: rel(f), handlers }] : [];
	});
	return { features, routes: routes.sort((a, b) => (a.path < b.path ? -1 : 1)) };
}

const signature = (e, full) => `${e.name}${e.params == null ? '' : `(${full ? e.params : shortParams(e.params)})`}`;

/** One line per route; handlers that share a permission share its mention. */
function routeLine({ path, handlers }) {
	const groups = new Map();
	for (const h of handlers) {
		const who = h.can.join(' + ') || (h.public ? 'public' : '');
		if (!groups.has(who)) groups.set(who, []);
		groups.get(who).push(h.name.replace('?/', '?'));
	}
	return `${path}  ${[...groups].map(([who, list]) => `${list.join(' ')}${who ? ` [${who}]` : ''}`).join('; ')}`;
}

/** @param {ReturnType<typeof nornsMap>} map */
export function printMap(map, full = false) {
	const out = [];
	for (const f of map.features) {
		const facades = f.exports.filter((e) => e.kind === 'facade');
		const rest = f.exports.filter((e) => e.kind !== 'facade');
		if (full) {
			out.push(`${f.name}  ${f.file ?? '(no server/public)'}`);
			for (const e of facades) out.push(`${e.name}(c)`, ...e.methods.map((m) => `  ${signature(m, true)}`));
			if (rest.length) out.push(...rest.map((e) => signature(e, true)));
			if (f.tokens.length) out.push(`tokens: ${f.tokens.join(', ')}`);
		} else {
			out.push(`## ${f.name}`);
			for (const e of facades) out.push(`${e.name}(c): ${e.methods.map((m) => m.name).join(' ')}`);
			if (rest.length) out.push(rest.map((e) => e.name).join(' '));
		}
	}
	if (map.routes.length) out.push('', '## routes  (path, handlers, [who may use it, as said in the route])', ...map.routes.map(routeLine));
	if (!full) out.push('', 'norns map <feature> adds parameters, types and container tokens.');
	return out.join('\n');
}
