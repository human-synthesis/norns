import { readFileSync } from 'node:fs';
import { codeFrame } from './positions.js';

/**
 * Container tokens are plain strings, so a typo only fails when the code runs.
 * This reads every token the app binds and reports the ones it resolves but
 * never binds.
 */

const BIND_RE = /\.(?:bind|single|override)\s*\(?\s*(['"`])([^'"`\n]+)\1(\s*\+)?/g;
const RESOLVE_RE = /([\w$]+)(?:\(\))?\.resolve\s*\(?\s*(['"`])([^'"`\n]+)\2(?!\s*\+)/g;
const NOT_A_CONTAINER = new Set(['path', 'Promise', 'require', 'meta', 'url', 'URL']);

/** Blank out comments, keeping every position. */
function withoutComments(source) {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
		.replace(/(^|\s)\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));
}

/** A bound `cms.${name}` accepts anything in the gap. */
function matcher(token) {
	if (!token.includes('${')) return (t) => t === token;
	const parts = token.split(/\$\{[^}]*\}/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
	const re = new RegExp(`^${parts.join('.+')}$`);
	return (t) => re.test(t);
}

function distance(a, b) {
	let row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const next = [i];
		for (let j = 1; j <= b.length; j++) {
			next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		}
		row = next;
	}
	return row[b.length];
}

/**
 * @param {string[]} files absolute paths of the `.c` / `.civet` modules
 * @param {(file: string) => string} rel
 * @returns {import('./check.js').CheckDiagnostic[]}
 */
export function checkTokens(files, rel) {
	const bound = new Set();
	const used = [];
	for (const file of files) {
		const source = readFileSync(file, 'utf8');
		const code = withoutComments(source);
		for (const m of code.matchAll(BIND_RE)) bound.add(m[3] ? `${m[2]}\${}` : m[2]);
		for (const m of code.matchAll(RESOLVE_RE)) {
			if (NOT_A_CONTAINER.has(m[1]) || m[3].includes('${')) continue;
			used.push({ file, source, token: m[3], index: m.index + m[0].lastIndexOf(m[3]) });
		}
	}
	if (bound.size === 0) return [];
	const matches = [...bound].map(matcher);
	return used
		.filter(({ token }) => !matches.some((m) => m(token)))
		.map(({ file, source, token, index }) => {
			const before = source.slice(0, index).split('\n');
			const line = before.length;
			const column = before[line - 1].length + 1;
			const near = [...bound].map((b) => [distance(token, b), b]).sort((a, b) => a[0] - b[0])[0];
			const hint = near[0] <= Math.max(2, token.length / 3) ? ` Did you mean "${near[1]}"?` : '';
			return {
				file: rel(file),
				line,
				column,
				message: `Container: nothing binds the token "${token}".${hint}`,
				stage: /** @type {const} */ ('tokens'),
				code: 'unknown_token',
				frame: codeFrame(source, line, column),
				mapped: true
			};
		});
}
