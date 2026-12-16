import { SourceMap } from 'node:module';

/**
 * Source position of a position in the preprocessed output.
 *
 * @param {any} map    source map from Svelte's `preprocess`
 * @param {number} line   1-based
 * @param {number} column 0-based
 * @returns {{ line: number, column: number } | null} both 1-based
 */
export function originalPosition(map, line, column) {
	if (!map?.mappings) return null;
	const entry = new SourceMap(plain(map)).findEntry(line - 1, column);
	if (!entry || !('originalLine' in entry) || entry.generatedLine !== line - 1) return null;
	return { line: entry.originalLine + 1, column: entry.originalColumn + 1 };
}

/**
 * @param {string} source
 * @param {number} line 1-based
 * @param {number | null} column 1-based
 * @returns {string}
 */
export function codeFrame(source, line, column) {
	const lines = source.split('\n');
	const from = Math.max(1, line - 2);
	const to = Math.min(lines.length, line + 1);
	const width = String(to).length;
	const out = [];
	for (let n = from; n <= to; n++) {
		const marker = n === line ? '>' : ' ';
		out.push(`${marker} ${String(n).padStart(width)}| ${lines[n - 1] ?? ''}`);
		if (n === line && column) {
			out.push(`  ${' '.repeat(width)}| ${' '.repeat(Math.max(0, column - 1))}^`);
		}
	}
	return out.join('\n');
}

/** Svelte hands out a map object with getters; a cached one is plain JSON. */
function plain(map) {
	return Object.getPrototypeOf(map) === Object.prototype && !Object.hasOwn(map, 'toString') ? map : JSON.parse(map.toString());
}
