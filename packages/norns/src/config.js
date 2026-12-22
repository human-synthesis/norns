import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { nornsPreprocess } from '@human-synthesis/norns-core/preprocess';

/**
 * Build the options for SvelteKit 3's `sveltekit()` Vite plugin, preconfigured
 * for Norns. SvelteKit 3 no longer reads `svelte.config.js`; pass the result
 * straight to the plugin:
 *
 *   sveltekit(nornsConfig({ adapter: adapter() }))
 *
 * Defaults:
 * - `extensions: ['.svelte', '.n']`         — both vanilla and Norns components
 * - `moduleExtensions: ['.js', '.ts', '.c', '.civet']` — Kit special files
 *   (`+page.c`, `+page.civet`, etc.)
 * - `files.hooks.*` — set to `src/hooks.server.{c,civet}` (and the client /
 *   universal counterparts) when such a file exists, so `.c`/`.civet` hooks
 *   are found regardless of SvelteKit's entry resolution.

 * The `$lib` alias (which SvelteKit 3 no longer provides) comes from
 * `nornsCivetPlugin()` as a plain Vite alias — Kit's own `alias` option is
 * deprecated.
 * - `preprocess: nornsPreprocess()`         — Pug + Civet
 *
 * A SvelteKit 2 style `kit: { ... }` block is still accepted and flattened
 * into the top level, so older call sites keep working.
 *
 * @param {Record<string, any>} [overrides]
 * @returns {import('@sveltejs/kit/vite').Config}
 */
export function nornsConfig(overrides = {}) {
	const {
		kit: legacyKit = {},
		preprocess: preprocessOverride,
		extensions: extensionsOverride,
		...flat
	} = overrides;

	// Flatten the Kit 2 `kit` namespace; explicit top-level keys win.
	const options = { ...legacyKit, ...flat };

	const cwd = process.cwd();
	const userFiles = options.files ?? {};
	const userHooks = userFiles.hooks ?? {};

	const hooks = {
		...userHooks,
		server: userHooks.server ?? findHook(cwd, ['src/hooks.server.c', 'src/hooks.server.civet']),
		client: userHooks.client ?? findHook(cwd, ['src/hooks.client.c', 'src/hooks.client.civet']),
		universal: userHooks.universal ?? findHook(cwd, ['src/hooks.c', 'src/hooks.civet'])
	};
	// Drop keys whose value is undefined so SvelteKit applies its defaults
	for (const k of /** @type {const} */ (['server', 'client', 'universal'])) {
		if (hooks[k] === undefined) delete hooks[k];
	}

	const { files: _files, ...rest } = options;

	return {
		extensions: extensionsOverride ?? ['.svelte', '.n'],
		preprocess: preprocessOverride ?? nornsPreprocess(),
		moduleExtensions: ['.js', '.ts', '.c', '.civet'],
		...rest,
		files: {
			...userFiles,
			hooks
		}
	};
}

/** What a page may load when the app says nothing else. */
const CSP = {
	'default-src': ['self'],
	// The hash is of `this.__e=event`, which Svelte writes on images rendered on the
	// server so that a `load` before hydration is not lost. It allows that text only.
	'script-src': ['self', 'unsafe-hashes', 'sha256-7dQwUgLau1NFCCGjfn9FsYptB6ZtWxJin6VohGIu20I='],
	// Style attributes in rendered HTML and Svelte transitions need it.
	'style-src': ['self', 'unsafe-inline'],
	'img-src': ['self', 'data:', 'blob:'],
	'font-src': ['self', 'data:'],
	'connect-src': ['self'],
	'object-src': ['none'],
	'base-uri': ['self'],
	'form-action': ['self'],
	'frame-ancestors': ['self']
};

/**
 * A Content-Security-Policy for SvelteKit's `csp` option: the app's own files
 * and nothing else. SvelteKit adds the nonce of its inline script; give your
 * own inline scripts in app.html `nonce="%sveltekit.nonce%"`.
 *
 *   nornsConfig({ csp: nornsCsp({ 'img-src': ['https://cdn.example.com'] }) })
 *
 * @param {Record<string, string[]>} [more] sources to add, per directive
 * @returns {{ mode: 'auto', directives: Record<string, any> }}
 */
export function nornsCsp(more = {}) {
	/** @type {Record<string, string[]>} */
	const directives = Object.fromEntries(Object.entries(CSP).map(([k, v]) => [k, [...v]]));
	for (const [name, sources] of Object.entries(more)) {
		// A directive of its own no longer falls back to default-src: start from it.
		const base = (directives[name] ?? (/-src(-|$)/.test(name) ? CSP['default-src'] : [])).filter((s) => s !== 'none');
		directives[name] = [...new Set([...base, ...sources])];
	}
	return { mode: 'auto', directives };
}

/**
 * Return the first relative path whose file exists, or `undefined` so
 * SvelteKit falls back to its default `.js` / `.ts` resolution.
 *
 * @param {string} cwd
 * @param {string[]} candidates
 * @returns {string | undefined}
 */
function findHook(cwd, candidates) {
	for (const rel of candidates) {
		if (existsSync(join(cwd, rel))) return rel;
	}
	return undefined;
}
