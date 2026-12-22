import { readFile, stat, realpath, readdir, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { compileCivet } from '@human-synthesis/norns-core/cache';
import { extractPugClasses } from '@human-synthesis/norns-core/preprocess';

const DEFAULT_EXTENSIONS = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'];
const NORNS_EXTENSIONS = ['.svelte', '.n', '.civet', '.c'];
const RESOLVE_EXTENSIONS = [...NORNS_EXTENSIONS, '.ts', '.js'];
const FRAMEWORK_PKGS = ['@human-synthesis/norns-core', '@human-synthesis/norns'];

async function fileExists(path) {
	try {
		const s = await stat(path);
		return s.isFile();
	} catch {
		return false;
	}
}

/**
 * Resolve framework package src dirs that live OUTSIDE the consuming app's
 * node_modules (i.e. workspace symlinks pointing at sibling repos). Returns
 * real on-disk paths to watch. Empty array when packages are installed
 * normally — published consumers never enter this branch.
 *
 * @param {string} root
 * @returns {Promise<string[]>}
 */
async function resolveWorkspaceFrameworkSrcs(root) {
	const require = createRequire(join(root, 'package.json'));
	const out = [];
	for (const pkg of FRAMEWORK_PKGS) {
		try {
			const pkgJsonPath = require.resolve(`${pkg}/package.json`);
			const real = await realpath(pkgJsonPath);
			const pkgDir = dirname(real);
			// Only watch when the real path resolves outside any node_modules —
			// that's the workspace-symlink case. A normal install resolves to
			// a real path inside node_modules and we leave it alone.
			if (!pkgDir.includes(`${join('/', 'node_modules', '/')}`)) {
				out.push(join(pkgDir, 'src'));
			}
		} catch {
			// Package not installed (e.g. only norns-core present) — skip.
		}
	}
	return out;
}

/** Hosts from NORNS_ALLOWED_HOSTS. A list only: it cannot switch the check off. */
async function allowedHosts(userConfig, mode) {
	const root = userConfig.root ? resolve(userConfig.root) : process.cwd();
	const { loadEnv } = await import('vite');
	const dir = userConfig.envDir === false ? false : resolve(root, userConfig.envDir ?? '.');
	const value = process.env.NORNS_ALLOWED_HOSTS ?? (dir ? loadEnv(mode ?? 'development', dir, 'NORNS_').NORNS_ALLOWED_HOSTS : '');
	return (value ?? '').split(',').map((h) => h.trim()).filter((h) => /[.\w-]/.test(h) && h !== 'true' && h !== '.');
}

/**
 * Vite plugin that:
 *  - compiles `.civet` and `.c` files via @danielx/civet, so SvelteKit
 *    special files like `+page.civet`, `+page.server.c`, `hooks.server.civet`,
 *    and `+server.c` work the same as their `.js` / `.ts` counterparts;
 *  - registers `.svelte`, `.n`, `.civet`, `.c` with Vite's resolver so bare
 *    imports (`import X from './Foo'`) try those extensions in priority
 *    order, on top of Vite's defaults;
 *  - resolves bare-name imports (`import X from 'Foo'`, no `./` prefix) to a
 *    sibling file when one exists, in the same priority order. Real package
 *    imports (`'svelte/store'`, `'@scope/pkg'`) are unaffected because they
 *    contain a slash or scope marker;
 *  - in workspace-linked dev (sibling repos symlinked into node_modules),
 *    excludes the framework packages from `optimizeDeps` pre-bundling and
 *    lifts them out of the default `**\/node_modules\/**` watch ignore so
 *    Vite reads source on each request and HMR fires. No-op for normal
 *    (published) installs. The companion `norns dev` CLI handles
 *    process-level respawn when framework source changes — needed because
 *    Node's ESM module cache survives `server.restart()`.
 *
 *  - provides the `$lib` alias (→ `src/lib`). SvelteKit 3 removed its built-in
 *    `$lib` in favour of `#lib` subpath imports and deprecated its `alias`
 *    option, so Norns supplies it as a plain Vite alias. Pass `{ lib: false }`
 *    to opt out, or a different directory relative to the project root.
 *    Editors / svelte-check need the matching `paths` entry in jsconfig.json.
 *
 *  - lets the dev server answer to the hosts in NORNS_ALLOWED_HOSTS (comma
 *    separated, from the environment or .env.local), for a dev server behind a
 *    proxy. `allowedHosts: true` would switch off the check that keeps other web
 *    pages from reading it.
 *
 * `.c` is recognised as an alias for `.civet` — both compile through Civet.
 *
 * @param {{ lib?: string | false }} [options]
 * @returns {import('vite').Plugin}
 */
export function nornsCivetPlugin({ lib = 'src/lib' } = {}) {
	/** @type {string[]} */
	let watchSrcs = [];
	return {
		name: 'norns:civet',
		enforce: 'pre',
		async config(userConfig, { command, mode }) {
			/** @type {string[]} */
			let hosts = [];
			if (command === 'serve') {
				hosts = await allowedHosts(userConfig, mode);
				watchSrcs = await resolveWorkspaceFrameworkSrcs(process.cwd());
			}
			const root = userConfig.root ? resolve(userConfig.root) : process.cwd();
			/** @type {import('vite').UserConfig} */
			const cfg = {
				resolve: {
					extensions: [...DEFAULT_EXTENSIONS, ...NORNS_EXTENSIONS],
					...(lib === false
						? {}
						: { alias: [{ find: /^\$lib(?=\/|\?|$)/, replacement: resolve(root, lib) }] })
				},
				optimizeDeps: {
					exclude: [...FRAMEWORK_PKGS]
				}
			};
			if (watchSrcs.length > 0) {
				cfg.server = {
					fs: { allow: watchSrcs.map((p) => dirname(p)) },
					watch: {
						ignored: [
							'**/.git/**',
							(path) => {
								if (watchSrcs.some((src) => path.startsWith(src))) return false;
								return path.includes(`${join('/', 'node_modules', '/')}`);
							}
						]
					}
				};
			}
			if (hosts.length) cfg.server = { ...cfg.server, allowedHosts: hosts };
			return cfg;
		},
		async resolveId(source, importer) {
			if (!importer) return null;
			// Already explicit relative or absolute — let the default resolver run.
			if (source.startsWith('.') || source.startsWith('/')) return null;
			// Scoped package or package-with-subpath — treat as a bare module.
			if (source.startsWith('@') || source.includes('/')) return null;
			// Skip imports from inside node_modules — library code uses proper
			// module resolution; we'd otherwise hijack legitimate package imports
			// (e.g. `import { parse } from 'cookie'`) when a sibling file with
			// the same name happens to exist in the same dir.
			if (importer.includes(`${join('/', 'node_modules', '/')}`)) return null;

			// Single bare name — try resolving as a sibling file first, falling
			// back to the default resolver (node_modules) if nothing matches.
			const dir = dirname(importer);
			for (const ext of RESOLVE_EXTENSIONS) {
				const candidate = join(dir, source + ext);
				if (await fileExists(candidate)) return candidate;
			}
			return null;
		},
		async load(id) {
			const [path] = id.split('?');
			if (!path.endsWith('.civet') && !path.endsWith('.c')) return null;
			const source = await readFile(path, 'utf8');
			const { code, map } = await compileCivet(source, { filename: path });
			return { code, map: map && { ...map, sources: [path], sourcesContent: [source] } };
		}
	};
}

/* === pugTailwindExtract ==================================================
 *
 * Tailwind v4's content scanner only picks up utility candidates from
 * space-separated string contexts (`class="…"`, JS strings, etc.). It does
 * NOT understand Pug's chained-class shorthand: `.flex.items-center.p-4`
 * reads as one dotted token, doesn't match any utility, and gets dropped.
 * Same for chains followed by an attribute paren — `.grid.gap-6(class="…")`.
 *
 * Net effect without help: the HTML emitted by `.n` files has the class
 * names, but Tailwind never generates rules for them. Pages render with
 * silently-missing layout (no error, no warning, just visually wrong).
 *
 * This plugin walks every `.n` file under `root`, extracts each shorthand
 * class via `extractPugClasses` from `@human-synthesis/norns-core`, and
 * writes the deduplicated set into a sidecar HTML file. Consumers
 * reference the file from their CSS via
 *   `@source "./.tailwind-pug-classes.html";`
 * so Tailwind picks it up like any other content source.
 *
 * Extraction skips `<script>` and `<style>` blocks, mixin calls (`+if`),
 * text-emit lines (`|`), raw HTML lines (`<`), and Pug comments (`//`).
 * It also pulls tokens out of any `class="…"` / `class!="…"` attribute on
 * the same line — redundant with Tailwind's own scan in most cases, free
 * defence in depth.
 *
 * Runs with `enforce: 'pre'` so the scan sees the raw Pug source, not the
 * Svelte output that the rest of the chain emits.
 * ========================================================================
 */

async function walkNFiles(dir, ext, out = []) {
	let entries;
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch {
		return out;
	}
	for (const entry of entries) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
			await walkNFiles(full, ext, out);
		} else if (entry.isFile() && full.endsWith(ext)) {
			out.push(full);
		}
	}
	return out;
}

/**
 * Vite plugin that extracts Tailwind class candidates from Pug shorthand
 * in `.n` files and writes them to a sidecar file Tailwind can scan.
 *
 * @param {object} [options]
 * @param {string} [options.root]     Directory to scan (default `src`).
 * @param {string} [options.ext]      File extension (default `.n`).
 * @param {string} [options.outFile]  Sidecar path relative to the project
 *                                    root. The path is taken verbatim. Defaults
 *                                    to `node_modules/.cache/norns/tailwind-pug-classes.html`
 *                                    — node_modules is gitignored everywhere
 *                                    and `.cache/` is the conventional spot
 *                                    for build artifacts. Reference it from
 *                                    your CSS via `@source` with a path
 *                                    relative to the importing CSS file.
 *
 * @returns {import('vite').Plugin}
 */
export function pugTailwindExtract({
	root = 'src',
	ext = '.n',
	outFile = 'node_modules/.cache/norns/tailwind-pug-classes.html'
} = {}) {
	let projectRoot = process.cwd();
	const fileClasses = new Map(); // absolute path -> Set<string>

	async function writeSidecar() {
		const all = new Set();
		for (const set of fileClasses.values()) {
			for (const c of set) all.add(c);
		}
		const sorted = [...all].sort();
		const html =
			'<!-- AUTO-GENERATED by @human-synthesis/norns/vite pugTailwindExtract. Do not edit. -->\n' +
			`<div class="${sorted.join(' ')}"></div>\n`;
		// `outFile` is resolved from `projectRoot` directly; it doesn't get
		// joined with `root` (the scan dir). Lets the sidecar live anywhere —
		// inside src/, in a cache dir like `.norns/`, wherever.
		const out = join(projectRoot, outFile);
		await mkdir(dirname(out), { recursive: true });
		await writeFile(out, html, 'utf8');
	}

	async function scanFile(abs) {
		try {
			const content = await readFile(abs, 'utf8');
			fileClasses.set(abs, extractPugClasses(content));
		} catch {
			fileClasses.delete(abs);
		}
	}

	async function scanAll() {
		const dir = join(projectRoot, root);
		const files = await walkNFiles(dir, ext);
		await Promise.all(files.map(scanFile));
		await writeSidecar();
	}

	return {
		name: 'norns:pug-tailwind-extract',
		// Run before the Civet/Pug transform so the scan sees raw shorthand.
		enforce: 'pre',
		configResolved(config) {
			projectRoot = config.root || process.cwd();
		},
		async buildStart() {
			await scanAll();
		},
		async handleHotUpdate({ file }) {
			if (!file.endsWith(ext)) return;
			await scanFile(file);
			await writeSidecar();
		},
		configureServer(server) {
			server.watcher.on('add', async (file) => {
				if (!file.endsWith(ext)) return;
				await scanFile(file);
				await writeSidecar();
			});
			server.watcher.on('unlink', async (file) => {
				if (!file.endsWith(ext)) return;
				fileClasses.delete(file);
				await writeSidecar();
			});
		}
	};
}
