import { isSecretName } from './redact.js';

/**
 * Warnings while developing: what a reviewer would point out, said on the
 * first request that does it. Nothing here runs in a built app.
 */

let on = false;
try {
	// Written out in full: Vite replaces exactly this. Outside Vite there is no `env`.
	// @ts-ignore
	on = import.meta.env.DEV === true;
} catch {
	// Not under Vite: a test or a plain script.
}
const said = new Set();

/** @param {boolean} value */
export function setDev(value) {
	on = value === true;
	said.clear();
}

export const isDev = () => on;

/** Say it once per place. */
export function devWarn(key, message) {
	if (!on || said.has(key)) return;
	said.add(key);
	console.warn(`[norns] ${message}`);
}

const isPlain = (v) => !!v && typeof v === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(v));

/** Path of a field that looks like a stored secret, or null. */
export function findSecret(value, depth = 4, path = '') {
	if (depth === 0) return null;
	if (Array.isArray(value)) return value.length ? findSecret(value[0], depth - 1, `${path}[0]`) : null;
	if (!isPlain(value)) return null;
	for (const [key, v] of Object.entries(value)) {
		const at = path ? `${path}.${key}` : key;
		if (typeof v === 'string' && v && (isSecretName(key) || /_?hash$/i.test(key))) return at;
		const inner = findSecret(v, depth - 1, at);
		if (inner) return inner;
	}
	return null;
}

/**
 * @param {string} where
 * @param {{ request?: Request }} event
 * @param {{ hasInput: boolean, result: any }} seen
 */
export function devCheck(where, event, { hasInput, result }) {
	if (!on) return;
	if (!hasInput && event.request?.bodyUsed) devWarn(`body ${where}`, `${where} reads the request body without \`input:\`, so nothing validates it or limits its size.`);
	const secret = findSecret(result);
	if (secret) devWarn(`secret ${where}`, `${where} sends \`${secret}\` to the browser. Return only the fields the page needs.`);
}
