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
export function nornsConfig(overrides?: Record<string, any>): import("@sveltejs/kit/vite").Config;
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
export function nornsCsp(more?: Record<string, string[]>): {
    mode: "auto";
    directives: Record<string, any>;
};
