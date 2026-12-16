import { readFileSync, existsSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { compileCivet, hash, pruneCache, readCache, writeCache } from '@human-synthesis/norns-core/cache';
import { codeFrame, originalPosition } from './positions.js';
import { checkTypes } from './types-check.js';
import { walk } from './lint.js';
import { checkTokens } from './tokens.js';
import { applyBaseline } from './baseline.js';

export { codeFrame, originalPosition };

/**
 * `norns check` — compile-check every Norns source file the way the build
 * does, without running the build.
 *
 *   - `.n` / `.svelte` (any extension in the project's `extensions`) go
 *     through the project's own preprocess chain (Pug, Civet, auto-imports —
 *     the `sveltekit()` options in `vite.config.js`) and then the Svelte
 *     compiler.
 *   - `.c` / `.civet` modules go through the Civet compiler.
 *
 * Errors carry `file:line:column` in the *source* file: norns-core maps Pug
 * and Civet errors itself and hands Svelte a source map for the rest. A
 * project with another preprocessor that gives no map gets positions in the
 * preprocessed output, marked `mapped: false`.
 *
 * @typedef {{
 *   file: string,
 *   line: number | null,
 *   column: number | null,
 *   message: string,
 *   stage: 'civet' | 'pug' | 'preprocess' | 'svelte' | 'types' | 'tokens',
 *   code?: string,
 *   frame?: string | null,
 *   mapped: boolean
 * }} CheckDiagnostic
 *
 * @typedef {{
 *   files: number,
 *   errors: CheckDiagnostic[],
 *   warnings: CheckDiagnostic[],
 *   known: number,
 *   stale: number,
 *   notes: string[]
 * }} CheckResult `known` type errors are in the baseline; `stale` entries of it are fixed
 */

/**
 * Load the project's Svelte/SvelteKit options (`preprocess`, `extensions`, …).
 *
 * SvelteKit 3: the options are passed to the `sveltekit()` plugin in
 * `vite.config.js`, so resolve the Vite config and read them back from the
 * `vite-plugin-sveltekit-setup` plugin's API. A legacy `svelte.config.js` is
 * still honoured first, for projects that haven't moved yet. Returns null when
 * neither is found.
 *
 * @param {string} cwd
 * @returns {Promise<Record<string, any> | null>}
 */
export async function loadSvelteConfig(cwd) {
	return (await loadProject(cwd)).options;
}

function configFile(cwd, names) {
	return names.map((name) => join(cwd, name)).find((p) => existsSync(p));
}

/**
 * The options above, plus the auto-import plugin that `.c` modules go through.
 *
 * @param {string} cwd
 * @returns {Promise<{ options: Record<string, any> | null, autoImport?: any }>}
 */
async function loadProject(cwd) {
	const svelteConfig = configFile(cwd, ['svelte.config.js', 'svelte.config.mjs']);
	if (svelteConfig) {
		const mod = await import(pathToFileURL(svelteConfig).href);
		return { options: mod.default ?? mod };
	}
	const viteConfig = configFile(cwd, ['vite.config.js', 'vite.config.mjs', 'vite.config.ts', 'vite.config.mts']);
	if (!viteConfig) return { options: null };
	const require = createRequire(join(cwd, 'package.json'));
	const vite = await import(pathToFileURL(require.resolve('vite')).href);
	const prevCwd = process.cwd();
	try {
		if (prevCwd !== cwd) process.chdir(cwd);
		const resolved = await vite.resolveConfig(
			{ configFile: viteConfig, root: cwd, logLevel: 'silent' },
			'build',
			process.env.MODE ?? 'production'
		);
		const plugin = (name) => resolved.plugins.find((p) => p.name === name);
		return {
			options: plugin('vite-plugin-sveltekit-setup')?.api?.options ?? null,
			autoImport: plugin('norns-auto-import')
		};
	} finally {
		if (process.cwd() !== prevCwd) process.chdir(prevCwd);
	}
}

/**
 * Everything besides a file's own text that can change how it compiles: the
 * framework, Svelte, the project's config, and which components exist.
 */
function projectSignature(cwd, componentFiles) {
	const require = createRequire(join(cwd, 'package.json'));
	const parts = [process.version];
	const add = (file) => {
		try {
			parts.push(readFileSync(file, 'utf8'));
		} catch {}
	};
	const own = dirname(fileURLToPath(import.meta.url));
	for (const file of walk(own, (n) => n.endsWith('.js'))) add(file);
	const core = dirname(fileURLToPath(import.meta.resolve('@human-synthesis/norns-core/preprocess')));
	for (const file of walk(core, (n) => n.endsWith('.js'))) add(file);
	for (const name of ['vite.config.js', 'vite.config.ts', 'svelte.config.js', 'package.json']) add(join(cwd, name));
	for (const spec of ['svelte/package.json', 'typescript/package.json', '@human-synthesis/norns-ui/auto-import']) {
		try {
			add(require.resolve(spec));
		} catch {}
	}
	parts.push(componentFiles.map((f) => relative(cwd, f)).join('\n'));
	return hash(...parts);
}

function firstLine(msg) {
	return String(msg).split('\n')[0];
}

/**
 * Strip a leading `file:line:col` / `file:line:col:` prefix that norns-core
 * and Civet put on their messages so it isn't printed twice.
 */
function stripLocationPrefix(msg) {
	return msg.replace(/^\S+:\d+:\d+:?\s*/, '');
}

/**
 * @param {{
 *   cwd?: string,
 *   preprocess?: any,
 *   extensions?: string[],
 *   srcDir?: string,
 *   warnings?: boolean,
 *   files?: string[],
 *   types?: boolean,
 *   updateBaseline?: boolean
 * }} [opts] `files` limits the check to these; `types: false` skips the type check
 * @returns {Promise<CheckResult>}
 */
export async function nornsCheck(opts = {}) {
	const cwd = opts.cwd ?? process.cwd();
	let pre = opts.preprocess;
	let extensions = opts.extensions;
	let autoImport;
	// With its own pipeline the caller has a reason to skip the project's.
	const custom = pre !== undefined;

	if (pre === undefined || extensions === undefined) {
		const project = await loadProject(cwd);
		autoImport = project.autoImport;
		if (pre === undefined) {
			if (project.options?.preprocess) pre = project.options.preprocess;
			else {
				const { nornsPreprocess } = await import('@human-synthesis/norns-core/preprocess');
				pre = nornsPreprocess();
			}
		}
		if (extensions === undefined) extensions = project.options?.extensions ?? ['.svelte', '.n'];
	}

	const srcDir = opts.srcDir ?? (existsSync(join(cwd, 'src')) ? join(cwd, 'src') : cwd);
	const allComponents = walk(srcDir, (n) => extensions.some((ext) => n.endsWith(ext)));
	const allModules = walk(srcDir, (n) => n.endsWith('.c') || n.endsWith('.civet'));
	const only = opts.files ? new Set(opts.files.map((f) => resolve(cwd, f))) : null;
	const wanted = (f) => !only || only.has(f);
	const componentFiles = allComponents.filter(wanted);
	const moduleFiles = allModules.filter(wanted);

	/** @type {CheckDiagnostic[]} */
	const errors = [];
	/** @type {CheckDiagnostic[]} */
	const warnings = [];
	const rel = (f) => relative(cwd, f);
	const signature = projectSignature(cwd, allComponents);
	if (!only) for (const kind of ['civet', 'check', 'shadow', 'types']) pruneCache(kind);

	for (const file of componentFiles) {
		const source = readFileSync(file, 'utf8');
		const key = custom ? '' : hash(signature, rel(file), source);
		let result = custom ? undefined : readCache('check', key);
		if (!result) {
			result = await checkComponent(file, rel(file), source, pre);
			if (!custom) writeCache('check', key, result);
		}
		errors.push(...result.errors);
		if (opts.warnings) warnings.push(...result.warnings);
	}

	for (const file of moduleFiles) {
		const source = readFileSync(file, 'utf8');
		try {
			await compileCivet(source, { filename: file });
		} catch (e) {
			const line = typeof e.line === 'number' ? e.line : null;
			const column = typeof e.column === 'number' ? e.column : null;
			errors.push({
				file: rel(file),
				line,
				column,
				message: `Civet: ${stripLocationPrefix(firstLine(e.message))}`,
				stage: 'civet',
				frame: line ? codeFrame(source, line, column) : null,
				mapped: true
			});
		}
	}

	errors.push(...checkTokens(allModules, rel).filter((e) => wanted(resolve(cwd, e.file))));

	/** @type {CheckResult} */
	const result = { files: componentFiles.length + moduleFiles.length, errors, warnings, known: 0, stale: 0, notes: [] };
	if (opts.types === false || (only && result.files === 0)) return result;

	const types = await checkTypes(cwd, { preprocess: pre, extensions, autoImport, signature }, only && [...only]);
	if (types.skipped) result.notes.push(`types not checked: ${types.skipped}`);
	const fresh = applyBaseline(cwd, types.errors, { update: opts.updateBaseline && !only, partial: !!only });
	errors.push(...fresh.errors);
	result.known = fresh.known;
	result.stale = fresh.stale;
	return result;
}

/** @returns {Promise<{ errors: CheckDiagnostic[], warnings: CheckDiagnostic[] }>} */
async function checkComponent(file, name, source, pre) {
	const { preprocess, compile } = await import('svelte/compiler');
	let processed;
	try {
		processed = await preprocess(source, pre, { filename: file });
	} catch (e) {
		return { errors: [preprocessError(e, name, source)], warnings: [] };
	}
	try {
		const { warnings = [] } = compile(processed.code, { filename: file, generate: 'client' });
		return {
			errors: [],
			warnings: warnings.map((w) => svelteDiagnostic(w, name, source, processed, w.code, w.message))
		};
	} catch (e) {
		return { errors: [svelteDiagnostic(e, name, source, processed, e.code, e.message)], warnings: [] };
	}
}

/**
 * @param {any} e
 * @param {string} file
 * @param {string} source
 * @returns {CheckDiagnostic}
 */
function preprocessError(e, file, source) {
	const line = typeof e.line === 'number' ? e.line : null;
	const column = typeof e.column === 'number' ? e.column : null;
	/** @type {CheckDiagnostic['stage']} */
	let stage = 'preprocess';
	if (e.code === 'norns_pug_error') stage = 'pug';
	else if (e.code === 'norns_civet_error' || e.name === 'ParseError') stage = 'civet';
	const label = stage === 'pug' ? 'Pug' : stage === 'civet' ? 'Civet' : 'Preprocess';
	let message = stripLocationPrefix(firstLine(e.message));
	message = message.replace(/^(Pug|Civet):\s*/, '');
	return {
		file,
		line,
		column,
		message: `${label}: ${message}`,
		stage,
		frame: e.frame ?? (line ? codeFrame(source, line, column) : null),
		mapped: line !== null && !e.approximate
	};
}

/**
 * @param {any} e Svelte CompileError or warning
 * @returns {CheckDiagnostic}
 */
function svelteDiagnostic(e, file, source, processed, code, message) {
	const start = e.start ?? null;
	let line = start?.line ?? null;
	let column = start?.column != null ? start.column + 1 : null;
	let mapped = false;

	const pos = line ? originalPosition(processed?.map, line, start.column ?? 0) : null;
	if (pos) {
		({ line, column } = pos);
		mapped = true;
	}

	const frame = mapped
		? codeFrame(source, line, column)
		: line
			? codeFrame(processed.code, start.line, (start.column ?? 0) + 1)
			: null;

	return {
		file,
		line: mapped ? line : start?.line ?? null,
		column: mapped ? column : start?.column != null ? start.column + 1 : null,
		message: mapped
			? `Svelte: ${firstLine(message)}`
			: `Svelte: ${firstLine(message)} (position is in the preprocessed output — run \`norns diag --template ${file}\` to see it)`,
		stage: 'svelte',
		code,
		frame,
		mapped
	};
}

/**
 * Pretty-print a check result. Returns the error count.
 *
 * @param {CheckResult} result
 * @returns {number}
 */
export function printCheck(result) {
	const all = [...result.errors.map((e) => ({ ...e, severity: 'error' })), ...result.warnings.map((w) => ({ ...w, severity: 'warning' }))];
	const extra = [
		result.known ? `${result.known} known type error(s) in the baseline` : '',
		result.stale ? `${result.stale} of them fixed: run \`norns check --update-baseline\`` : '',
		...result.notes
	].filter(Boolean);
	const tail = extra.length ? ` (${extra.join('; ')})` : '';
	if (all.length === 0) {
		console.log(`norns check: ${result.files} file(s), no errors.${tail}`);
		return 0;
	}
	/** @type {Map<string, any[]>} */
	const byFile = new Map();
	for (const d of all) {
		if (!byFile.has(d.file)) byFile.set(d.file, []);
		byFile.get(d.file).push(d);
	}
	for (const [file, items] of byFile) {
		for (const d of items.sort((a, b) => (a.line ?? 0) - (b.line ?? 0))) {
			const loc = d.line ? `${file}:${d.line}${d.column ? `:${d.column}` : ''}` : file;
			const tag = d.severity === 'error' ? 'error' : 'warn ';
			console.log(`\n${loc}  ${tag}  ${d.message}`);
			if (d.frame) console.log(d.frame.replace(/^/gm, '    '));
		}
	}
	console.log(
		`\nnorns check: ${result.errors.length} error(s), ${result.warnings.length} warning(s) across ${result.files} file(s).${tail}`
	);
	return result.errors.length;
}

/** @param {string} file */
export function isComponentFile(file, extensions = ['.svelte', '.n']) {
	return extensions.some((ext) => basename(file).endsWith(ext));
}
