import { existsSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { blocks, members, routePath, splitArgs, withoutComments } from './outline.js';

/**
 * The security policy, read from the source: who may use a route is said where
 * the route is, requests go through the wrappers, raw HTML has a reason. In an
 * app that boots with `strict: true` a breach is an error, elsewhere a warning.
 *
 * One place that is right as it is says so in a comment on the line itself or
 * right above it, with the reason:
 *
 *   // norns-allow norns/unwrapped-handler: streams the file itself
 */

export const POLICY = new Set(['norns/access-declared', 'norns/unwrapped-handler', 'norns/cache-reads-user', 'pug/raw-html']);

const HTTP = 'GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|fallback';
const HANDLER = new RegExp(`^export\\s+(?:const\\s+|let\\s+|(?:async\\s+)?function\\*?\\s+)?(load|actions|${HTTP})\\b`);
const WRAPPER = /(?<![\w$.])(route|page\s*\.\s*(?:load|actions))\b(?!\s*:)/;

/** Whether the app turned the policy on in its hooks. */
export function isStrict(cwd) {
	return ['c', 'civet', 'js', 'ts'].some((ext) => {
		const file = join(cwd, 'src', `hooks.server.${ext}`);
		return existsSync(file) && /\bboot\b[\s\S]*\bstrict\s*:\s*true\b/.test(withoutComments(readFileSync(file, 'utf8')));
	});
}

/**
 * The options given to a wrapper: name → source, from the rest of the line the
 * call starts on and from the lines one level in.
 */
function optionsOf(block, rest) {
	const out = new Map();
	let unknown = false;
	const put = (text) => {
		const key = text.trim().match(/^(?:async\s+)?['"]?([\w$]+)/)?.[1];
		if (text.trim().startsWith('...')) unknown = true;
		else if (key) out.set(key, text);
	};
	const head = rest.trim().replace(/^\(\s*/, '');
	let bodyFollows = false;
	if (head.startsWith('{')) {
		const chunks = splitArgs(head.slice(1));
		chunks.forEach(put);
		// `{ handler: ({ x }) =>`: the lines below are the handler, not options.
		bodyFollows = chunks.length > 0 && /(?:=>|[{([])\s*$/.test(chunks.at(-1));
	} else if (/^[\w$]/.test(head)) unknown = true; // `route options`
	if (!bodyFollows) {
		const first = block.lines.slice(1).find((l) => l.trim());
		if (first) for (const b of blocks(block.lines, first.match(/^\s*/)[0].length, 1)) put(b.lines.join('\n'));
	}
	return { options: out, unknown };
}

const says = ({ options, unknown }) => unknown || options.has('can') || /^\s*public\s*:\s*true\b/.test(options.get('public') ?? '');

/**
 * Every handler a route file exports and what its definition says.
 *
 * @param {string} source
 * @returns {{ name: string, line: number, wrapped: boolean, declared: boolean, options: Map<string, string>, text: string }[]}
 */
export function definitions(source) {
	const tops = blocks(withoutComments(source).split('\n'), 0);
	const out = [];
	for (const top of tops) {
		const again = top.lines[0].match(/^export\s*\{([^}]*)\}/);
		if (again) {
			for (const part of splitArgs(again[1])) {
				const name = part.replace(/^.*\bas\s+/, '');
				if (new RegExp(`^(load|actions|${HTTP})$`).test(name)) out.push(...define(name, top, tops.find((t) => t.lines[0].match(/^(?:const\s+)?([\w$]+)\s*:?=/)?.[1] === part.split(/\s/)[0]) ?? top));
			}
			continue;
		}
		const name = top.lines[0].match(HANDLER)?.[1];
		if (!name) continue;
		let from = top;
		if (!WRAPPER.test(headOf(top))) {
			// `export actions := protect pageActions`: look at what it wraps.
			const words = new Set(headOf(top).match(/[\w$]+/g));
			from = tops.find((t) => t !== top && words.has(t.lines[0].match(/^(?:const\s+)?([\w$]+)\s*:?=/)?.[1]) && WRAPPER.test(headOf(t))) ?? top;
		}
		out.push(...define(name, top, from));
	}
	return out;
}

/** The first line after its `=`; the next one when the value starts there. */
function headOf(block) {
	const first = block.lines[0].replace(/^[^=]*?:?=(?![=>])/, '');
	return first.trim() ? first : (block.lines[1] ?? '');
}

function define(name, top, from) {
	const text = from.lines.join('\n');
	const head = headOf(from);
	const call = head.match(WRAPPER);
	if (!call) return [{ name, line: top.line + 1, wrapped: false, declared: false, options: new Map(), text }];
	const rest = head.slice(/** @type {number} */ (call.index) + call[0].length);
	if (!/actions/.test(call[1])) {
		const found = optionsOf(from, rest);
		return [{ name, line: top.line + 1, wrapped: true, declared: says(found), options: found.options, text }];
	}
	const tail = from.lines.findLast((l) => l.trim()) ?? '';
	const shared = tail.match(/^\s*\}\s*,\s*(\{.*)$/)?.[1];
	const covered = shared !== undefined && says(optionsOf({ lines: [] }, shared));
	return members(from).map((action) => {
		const found = optionsOf(action, action.lines[0].replace(/^\s*['"]?[\w$-]+['"]?\s*:\s*/, ''));
		return { name: `?/${action.key}`, line: action.line + 1, wrapped: true, declared: covered || says(found), options: found.options, text: action.lines.join('\n') };
	});
}

/** Whether a comment at this line (1-based) allows the rule and gives a reason. */
export function allowed(lines, line, rule) {
	const says = (text) => new RegExp(`(?://|<!--).*\\bnorns-allow\\s+${rule}\\s*:\\s*\\S`).test(text ?? '');
	if (says(lines[line - 1])) return true;
	for (let i = line - 2; i >= 0 && /^\s*(\/\/|<!--)/.test(lines[i]); i--) if (says(lines[i])) return true;
	return false;
}

/**
 * @param {string} file
 * @param {string} source
 * @param {{ strict?: boolean }} [opts]
 * @returns {import('./lint.js').Finding[]}
 */
export function lintPolicy(file, source, { strict = false } = {}) {
	/** @type {import('./lint.js').Finding[]} */
	const out = [];
	const lines = source.split('\n');
	const report = (line, rule, msg) => {
		if (!allowed(lines, line, rule)) out.push({ file, line, severity: strict ? 'error' : 'warning', rule, msg });
	};

	if (file.endsWith('.n')) {
		// Blank the script and style blocks, keeping every line in place.
		const template = source.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, (m) => m.replace(/[^\n]/g, ' ')).split('\n');
		template.forEach((text, i) => {
			if (/^\s*\/\//.test(text)) return;
			for (const m of text.matchAll(/\{@html\s+(.+?)\}/g)) {
				if (/^\s*[\w$.]*(sanitize|escape)\w*\s*\(/i.test(m[1])) continue;
				report(i + 1, 'pug/raw-html', `{@html ${m[1].trim()}} puts HTML into the page unchecked. Call a sanitize…() function there, or say why it is safe: \`//- norns-allow pug/raw-html: reason\`.`);
			}
		});
		return out;
	}

	const path = file.split(sep).join('/');
	if (routePath(path) === null || !/\/\+(server|(page|layout)\.server)\.\w+$/.test(path)) return out;
	for (const d of definitions(source)) {
		if (!d.wrapped) {
			report(d.line, 'norns/unwrapped-handler', `${d.name} does not go through route() or page: no permission check, validation, limit or audit entry. Wrap it, or say why not: \`// norns-allow norns/unwrapped-handler: reason\`.`);
			continue;
		}
		if (!d.declared) report(d.line, 'norns/access-declared', `${d.name} does not say who may use it. Add \`can: '…'\`, or \`public: true\` when everyone may.`);
		const cache = d.options.get('cache');
		if (cache && !/\bprivate\s*:\s*true\b/.test(cache) && /\buser\b/.test(d.text.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, ''))) {
			report(d.line, 'norns/cache-reads-user', `${d.name} is cached for everyone but reads \`user\`: one person's answer goes to the next. Use \`cache: { private: true, … }\`, or drop \`user\`.`);
		}
	}
	return out;
}
