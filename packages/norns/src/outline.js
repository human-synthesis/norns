import { relative, sep } from 'node:path';

/**
 * What a module shows to the rest of the app, read from its source: public
 * functions, container tokens, route handlers with their permissions, SQL.
 *
 * This reads the text by indentation and does not compile it, so it also works
 * on an old version of a file from git. Handlers hidden behind a helper are
 * listed by name only.
 */

const CODE = /\.(c|civet|js|ts)$/;
const SQL = /^\s*(SELECT|INSERT|UPDATE|DELETE|REPLACE|WITH|CREATE|ALTER|DROP)\s/i;
const HTTP = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'fallback']);

export const isCode = (file) => CODE.test(file);

/** Blank out comments, keeping every position and line. */
export function withoutComments(source) {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
		.replace(/(^|\s)\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));
}

/** The text between the bracket at `from` and its partner; strings are skipped. */
function inside(text, from) {
	let depth = 0;
	let quote = '';
	for (let i = from; i < text.length; i++) {
		const ch = text[i];
		if (quote) {
			if (ch === '\\') i++;
			else if (ch === quote) quote = '';
		} else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
		else if ('([{'.includes(ch)) depth++;
		else if (')]}'.includes(ch) && --depth === 0) return text.slice(from + 1, i);
	}
	return null;
}

/** Split at commas that are not inside brackets or strings. */
export function splitArgs(text) {
	const out = [];
	let depth = 0;
	let quote = '';
	let from = 0;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (quote) {
			if (ch === '\\') i++;
			else if (ch === quote) quote = '';
		} else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
		else if ('([{'.includes(ch)) depth++;
		else if (')]}'.includes(ch)) depth--;
		else if (ch === ',' && depth === 0) {
			out.push(text.slice(from, i));
			from = i + 1;
		}
	}
	out.push(text.slice(from));
	return out.map((s) => s.trim()).filter(Boolean);
}

/** `(id: number, opts?: ListOpts)` without its types: `id, opts?`. */
export function shortParams(params) {
	return splitArgs(params)
		.map((p) => {
			if (/^[{[]/.test(p)) return p.startsWith('{') ? '{…}' : '[…]';
			const name = p.match(/^(\.{3})?[\w$]+\??/)?.[0] ?? p;
			return /^[\w$.]+\s*(:[^=]*)?=(?!>)/.test(p) && !name.endsWith('?') ? `${name}?` : name;
		})
		.join(', ');
}

/** Statements at one indentation: `[{ name?, text, line }]`, each with its block. */
export function blocks(lines, indent, from = 0, to = lines.length) {
	const out = [];
	for (let i = from; i < to; i++) {
		const line = lines[i];
		if (!line.trim()) {
			out.at(-1)?.lines.push(line); // keeps the line numbers right
			continue;
		}
		const depth = line.match(/^\s*/)[0].length;
		if (depth < indent) {
			if (indent > 0) break;
			continue;
		}
		if (depth > indent || (/^[)\]}]/.test(line.trim()) && out.length)) out.at(-1)?.lines.push(line);
		else out.push({ line: i, lines: [line] });
	}
	return out;
}

/** Members of the object that a block's first line opens: the next indentation. */
export function members(block) {
	const first = block.lines.slice(1).find((l) => l.trim());
	if (!first) return [];
	const indent = first.match(/^\s*/)[0].length;
	return blocks(block.lines, indent, 1)
		.map((b) => ({ ...b, line: block.line + b.line, key: b.lines[0].trim().match(/^(?:async\s+)?['"]?([\w$-]+)['"]?\s*(?=[:(,]|$)/)?.[1] }))
		.filter((b) => b.key);
}

function params(text) {
	const open = text.indexOf('(');
	if (open < 0) return null;
	const arrow = text.search(/[=-]>/);
	if (arrow >= 0 && arrow < open) return '';
	return inside(text, open);
}

/** Permission names a piece of code asks for. */
function permissions(text, constants) {
	const out = new Set();
	const value = (raw) => (/^(?:async\s*)?\(|^[\w$]+\s*=>/.test(raw) ? splitArgs(raw)[0] : null) ?? raw.match(/^['"`](.+?)['"`]/)?.[1] ?? constants.get(raw.match(/^[\w$.]+/)?.[0]) ?? raw.match(/^[^\s,}]+/)?.[0];
	for (const m of text.matchAll(/(?<![\w$.'"-])can\s*:\s*([^\n]+)/g)) out.add(value(m[1].trim()));
	// `{ can }` and a bare `can` line take the constant of that name.
	if (/(?:[{,]\s*|^\s*)can\s*(?:[,}]|$)/m.test(text)) out.add(constants.get('can') ?? 'can');
	for (const m of text.matchAll(/\b(?:requireCap|assertCan)\s*\(?\s*[\w$.?]+\s*,\s*([^\n)]+)/g)) out.add(value(m[1].trim()));
	return [...out].filter(Boolean).sort();
}

/** `public: true`: open to everyone, on purpose. */
const isPublic = (text) => /(?<![\w$.'"-])public\s*:\s*true\b/.test(text);

/** SQL in strings, on one line each. */
function statements(code) {
	const out = [];
	for (const m of code.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) {
		const text = m[1] ?? m[2] ?? m[3];
		if (SQL.test(text)) out.push(text.replace(/\s+/g, ' ').trim());
	}
	return out;
}

/** `src/routes/(site)/blog/[slug]/+page.server.c` → `/blog/[slug]`, or null. */
export function routePath(file) {
	const m = file.split(sep).join('/').match(/(?:^|\/)src\/routes(\/.*)?\/\+(page|layout|server)(?:\.server)?\.\w+$/);
	if (!m) return null;
	const path = (m[1] ?? '').replace(/\/\([^)]+\)/g, '') || '/';
	return m[2] === 'layout' ? `${path === '/' ? '' : path}/*` : path;
}

/**
 * @param {string} file path, for the kind of module
 * @param {string} source
 */
export function outline(file, source) {
	const code = withoutComments(source);
	const lines = code.split('\n');
	const tops = blocks(lines, 0);
	const constants = new Map();
	for (const m of code.matchAll(/^([\w$]+)\s*:?=\s*['"`]([^'"`\n]+)['"`]\s*$/gm)) constants.set(m[1], m[2]);

	const exports = [];
	const handlers = [];
	for (const top of tops) {
		const first = top.lines[0];
		const again = first.match(/^export\s*\{([^}]*)\}/);
		if (again) {
			for (const name of splitArgs(again[1])) exports.push({ name: name.replace(/^.*\bas\s+/, ''), kind: 'value', line: top.line + 1 });
			continue;
		}
		const m = first.match(/^export\s+(?:(?:async\s+)?function\*?\s+|const\s+|let\s+|class\s+)?([\w$]+)\s*(?::[^=]*)?(?::?=|\(|\{|\s|$)/);
		if (!m || ['default', 'type', 'interface', 'from'].includes(m[1])) continue;
		const name = m[1];
		const text = top.lines.join('\n');
		const route = routePath(file);
		if (route !== null) {
			if (name === 'actions' || name === 'pageActions') {
				const found = members(top);
				const shared = text.match(/\n\}\s*,\s*(\{[^\n]*\})\s*$/)?.[1];
				const all = shared ? permissions(shared, constants) : [];
				for (const a of found) {
					const body = a.lines.join('\n');
					const own = permissions(body, constants);
					const open = isPublic(body);
					handlers.push({ name: `?/${a.key}`, can: own.length || open ? own : all, public: open || (!own.length && isPublic(shared ?? '')), line: a.line + 1 });
				}
			} else if (name === 'load' || HTTP.has(name)) handlers.push({ name, can: permissions(text, constants), public: isPublic(text), line: top.line + 1 });
			continue;
		}
		const body = first.slice(first.indexOf(name) + name.length);
		if (/=>\s*\{?\s*$/.test(first) && /\(\s*[\w$]+\s*(:\s*Container)?\s*\)/.test(body)) {
			const methods = members(top).map((b) => ({ name: b.key, params: /=>/.test(b.lines[0]) || /^\s*[\w$]+\(/.test(b.lines[0]) ? (params(b.lines[0]) ?? '') : null }));
			if (methods.length && /\{\s*$/.test(first)) {
				exports.push({ name, kind: 'facade', methods, line: top.line + 1 });
				continue;
			}
		}
		const fn = /=>/.test(first) || /^export\s+(async\s+)?function/.test(first);
		const made = body.match(/:?=\s*(resource)\b\s*\(?\s*['"`]([^'"`]+)/);
		exports.push({ name, kind: made ? 'resource' : fn ? 'function' : 'value', params: fn ? (params(body) ?? '') : undefined, line: top.line + 1 });
	}

	// `pageActions := page.actions` behind a wrapper such as `protect`.
	if (routePath(file) !== null && !handlers.some((h) => h.name.startsWith('?/'))) {
		const inner = tops.find((t) => /^\w+\s*:?=\s*page\.actions\b/.test(t.lines[0]));
		for (const a of inner ? members(inner) : []) handlers.push({ name: `?/${a.key}`, can: permissions(a.lines.join('\n'), constants), public: isPublic(a.lines.join('\n')), line: a.line + 1 });
	}

	const tokens = [...code.matchAll(/\.(?:bind|single|override)\s*\(?\s*(['"`])([^'"`\n]+)\1/g)].map((m) => m[2]);
	return { exports, handlers, tokens, sql: statements(code), capabilities: permissions(code, constants) };
}

export const relativeTo = (cwd) => (file) => relative(cwd, file).split(sep).join('/');
