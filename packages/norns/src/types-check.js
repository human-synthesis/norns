import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { hash, readCache, writeCache } from '@human-synthesis/norns-core/cache';
import { Shadow } from './shadow.js';
import { codeFrame, originalPosition } from './positions.js';

/** @typedef {import('./check.js').CheckDiagnostic} CheckDiagnostic */

/** `svelte-check`'s entry point, or null when the project does not have it. */
function findChecker(cwd) {
	try {
		const pkg = createRequire(join(cwd, 'package.json')).resolve('svelte-check/package.json');
		const bin = JSON.parse(readFileSync(pkg, 'utf8')).bin;
		return { bin: join(dirname(pkg), typeof bin === 'string' ? bin : bin['svelte-check']), pkg };
	} catch {
		return null;
	}
}

/**
 * Versions of the project's dependencies. A linked package changes without a
 * new version, so its files count too.
 */
function dependencies(cwd) {
	const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
	const parts = [];
	for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).sort()) {
		let dir = cwd;
		while (!existsSync(join(dir, 'node_modules', name, 'package.json')) && dir !== dirname(dir)) dir = dirname(dir);
		const at = join(dir, 'node_modules', name);
		if (!existsSync(at)) continue;
		parts.push(readFileSync(join(at, 'package.json'), 'utf8'));
		const real = realpathSync(at);
		if (!real.includes(`${sep}node_modules${sep}`)) parts.push(...stamps(join(real, 'src')), ...stamps(join(real, 'types')));
	}
	return parts.join('\n');
}

function stamps(dir) {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const path = join(dir, e.name);
		if (e.isDirectory()) return e.name === 'node_modules' ? [] : stamps(path);
		return [`${path} ${statSync(path).mtimeMs}`];
	});
}

function run(cmd, args, cwd) {
	return new Promise((done, fail) => {
		const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
		let out = '';
		let err = '';
		child.stdout.on('data', (d) => (out += d));
		child.stderr.on('data', (d) => (err += d));
		child.on('error', fail);
		child.on('exit', () => done({ out, err }));
	});
}

/**
 * Type-check the project through its shadow tree.
 *
 * @param {string} cwd
 * @param {{ preprocess: any, extensions: string[], autoImport?: any, signature: string }} project
 * @param {string[] | null} [only] absolute paths; check these and what they depend on
 * @returns {Promise<{ errors: CheckDiagnostic[], skipped?: string }>}
 */
export async function checkTypes(cwd, project, only) {
	const checker = findChecker(cwd);
	if (!checker) return { errors: [], skipped: 'svelte-check is not installed' };
	if (!existsSync(join(cwd, 'src'))) return { errors: [] };

	const shadow = new Shadow(cwd, project);
	await shadow.build(only);

	const key = hash(project.signature, 'types', dependencies(cwd), readFileSync(checker.pkg, 'utf8'), shadow.fingerprint());
	let found = readCache('types', key);
	if (!found) {
		const { out, err } = await run(
			process.versions.bun ? 'node' : process.execPath,
			// Node sizes its heap from the machine; in a small container that is
			// too little for a TypeScript program.
			['--max-old-space-size=4096', checker.bin, '--workspace', shadow.dir, '--tsconfig', join(shadow.dir, 'tsconfig.json'), '--output', 'machine-verbose', '--threshold', 'error', '--diagnostic-sources', 'js'],
			cwd
		);
		found = [];
		let finished = false;
		for (const line of out.split('\n')) {
			const at = line.indexOf('{');
			if (/^\d+ COMPLETED/.test(line)) finished = true;
			if (at < 0 || !/^\d+ \{/.test(line)) continue;
			found.push(JSON.parse(line.slice(at)));
		}
		if (!finished) throw new Error(`type check did not finish\n${(err || out).slice(-2000)}`);
		writeCache('types', key, found);
	}

	const errors = [];
	for (const d of found) {
		if (d.type !== 'ERROR' || isEffectResult(d) || isOptionalOnly(d) || onPartOfUnion(d, shadow)) continue;
		const origin = shadow.files.get(join(shadow.dir, d.filename));
		if (!origin || !origin.file.startsWith(join(cwd, 'src'))) continue; // a package's own code
		if (only && !only.includes(origin.file)) continue;
		if (isNumericAttribute(d, join(shadow.dir, d.filename))) continue;
		errors.push(toDiagnostic(d, origin, cwd));
	}
	return { errors };
}

/**
 * `result.error` where only the failure variant has `error`: untyped code
 * returns such unions all the time, and the name is not a mistake.
 */
function onPartOfUnion(d, shadow) {
	if (d.code !== 2339) return false;
	const m = /^Property '([\w$]+)' does not exist on type '(\w+(?=')|.*)'/s.exec(d.message);
	if (!m) return false;
	const type = /^\w+$/.test(m[2]) ? typeText(m[2], shadow) : m[2];
	return type.includes('|') && new RegExp(`[{;,]\\s*${m[1].replace(/\$/g, '\\$')}\\??:`).test(type);
}

/** The text of a named type of the project. */
function typeText(name, shadow) {
	const re = new RegExp(`\\btype ${name}\\s*=([^]*?)(?:\\n\\n|;\\n|$)`);
	for (const path of shadow.files.keys()) {
		const m = /\.ts$/.test(path) && re.exec(readFileSync(path, 'utf8'));
		if (m) return m[1];
	}
	return '';
}

/**
 * Without null checks a schema field with a default reads as optional, so
 * passing parsed input to a service is not worth reporting.
 */
function isOptionalOnly(d) {
	return /is optional in type .* but required in type '[^']*'\.?$/s.test(d.message.trim());
}

/**
 * Civet returns the last expression of `$effect =>`; Svelte ignores it.
 * 2769 with the overloads of `$effect` up to Svelte 5.60, 2345 after that.
 */
export function isEffectResult(d) {
	return (d.code === 2769 || d.code === 2345) && d.message.includes("is not assignable to type 'void | (() => void)'");
}

/** `rows="4"` on a component: markup has no other way to write a number. */
function isNumericAttribute(d, file) {
	if (d.code !== 2322 || !/'string' is not assignable to type 'number'/.test(d.message)) return false;
	const line = readFileSync(file, 'utf8').split('\n')[d.start.line] ?? '';
	return /^[\w-]+="-?[\d.]+"/.test(line.slice(d.start.character));
}

function toDiagnostic(d, origin, cwd) {
	const line = d.start.line + 1;
	const pos = origin.map
		? originalPosition(origin.map, line, d.start.character)
		: { line, column: d.start.character + 1 };
	const source = readFileSync(origin.file, 'utf8');
	const message = shortMessage(d.message);
	return {
		file: relative(cwd, origin.file),
		line: pos?.line ?? null,
		column: pos?.column ?? null,
		message: `Type: ${message}`,
		stage: /** @type {const} */ ('types'),
		code: `ts${d.code}`,
		frame: pos ? codeFrame(source, pos.line, pos.column) : null,
		mapped: !!pos
	};
}

/** The first line says what is wrong; the last one why. The rest is nesting. */
function shortMessage(text) {
	const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
	const clip = (s) => (s.length > 300 ? `${s.slice(0, 300)}…` : s);
	return lines.length < 2 ? clip(lines[0] ?? '') : `${clip(lines[0])} — ${clip(lines[lines.length - 1])}`;
}
