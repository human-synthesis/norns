import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Type errors an app had when checking started. They do not fail the check;
 * anything beyond them does. Entries carry no line numbers, so editing the
 * file around one does not bring it back.
 *
 *   { "src/lib/X.n": { "ts2339 Property 'a' does not exist …": 2 } }
 */
export const BASELINE_FILE = 'norns-check-baseline.json';

/** The same for breaches of the security policy, from `norns lint`. */
export const LINT_BASELINE_FILE = 'norns-lint-baseline.json';

/** @param {{ code?: string, message: string }} e */
const entryOf = (e) => `${e.code} ${e.message.replace(/^Type: /, '')}`;

/**
 * @param {string} cwd
 * @param {import('./check.js').CheckDiagnostic[]} errors
 * @param {{ update?: boolean, partial?: boolean, name?: string }} [opts] `partial`: not every file was checked
 */
export function applyBaseline(cwd, errors, { update = false, partial = false, name = BASELINE_FILE } = {}) {
	const file = join(cwd, name);
	if (update) {
		/** @type {Record<string, Record<string, number>>} */
		const next = {};
		for (const e of errors.toSorted((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))) {
			const entries = (next[e.file] ??= {});
			entries[entryOf(e)] = (entries[entryOf(e)] ?? 0) + 1;
		}
		if (errors.length) writeFileSync(file, `${JSON.stringify(next, null, '\t')}\n`);
		else rmSync(file, { force: true });
		return { errors: [], known: errors.length, stale: 0 };
	}

	const left = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
	const fresh = [];
	let known = 0;
	for (const e of errors) {
		const entry = entryOf(e);
		if (left[e.file]?.[entry] > 0) {
			left[e.file][entry]--;
			known++;
		} else fresh.push(e);
	}
	let stale = 0;
	if (!partial) for (const entries of Object.values(left)) for (const n of Object.values(entries)) stale += n;
	return { errors: fresh, known, stale };
}
