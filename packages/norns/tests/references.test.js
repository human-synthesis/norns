import { describe, expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { nornsAutoImport } from '../src/auto-import.js';
import { componentReferences, moduleReferences } from '../src/references.js';

const names = (src) => [...componentReferences(src)].sort();
const inModule = (src) => [...moduleReferences(src)].sort();

describe('componentReferences', () => {
	test('text, class names, attribute names and strings are not references', () => {
		expect(names('<p class="text page" title="error" data-get="json">text fail {"redirect"}</p>')).toEqual([]);
	});

	test('object keys and member names are not references', () => {
		expect(names('<p>{item.text} {fn({ error: 1, [key]: 2 })}</p>')).toEqual(['fn', 'item', 'key']);
	});

	test('components, actions and transitions are', () => {
		expect(names('<Card><Tabs.Item use:tip transition:fade={{ x }} /></Card>')).toEqual(['Card', 'Tabs', 'fade', 'tip', 'x']);
	});

	test('names bound by blocks stay local', () => {
		const src = `{#each rows as { page, id = def }, i (id)}{page}{i}{/each}
{#await load then json}{json}{:catch error}{error}{/await}
{#snippet row(text)}{text}{/snippet}{@render row(1)}
<List let:get>{get}</List>
{#if a}{@const tick = a}{tick}{/if}`;
		expect(names(src)).toEqual(['List', 'a', 'def', 'load', 'rows']);
	});

	test('a name bound in one block is still free outside it', () => {
		expect(names('{#each rows as page}{page}{/each}{page.url}')).toEqual(['page', 'rows']);
	});

	test('script declarations cover the markup, in both scripts', () => {
		const src = `<script module>export const text = 1;</script>
<script>let { page, ...rest } = $props(); const n = $derived(page.x); import { error } from 'x';</script>
<p {...rest}>{text}{n}{error}{tick}</p>`;
		expect(names(src)).toEqual(['$derived', '$props', 'tick']);
	});

	test('$store counts as the store', () => {
		expect(componentReferences('<p>{$page.url}</p>').has('page')).toBe(true);
		expect(componentReferences('<script>const n = $derived(1)</script>').has('derived')).toBe(false);
	});

	test('null when it does not parse', () => {
		expect(componentReferences('<p>{a b}</p>')).toBe(null);
	});
});

describe('moduleReferences', () => {
	test('follows JavaScript scopes', () => {
		const src = `import a from 'a';
export class S { text() { return this.text + b } }
function f(page, { json = c } = {}) { var late; { let x = late } return x + page + json }
for (const error of a) error.fail;
try { f() } catch (get) { get }
outer: for (;;) { break outer }
const s = \`\${d} text\`;
export { f as redirect };`;
		expect(inModule(src)).toEqual(['b', 'c', 'd', 'x']);
	});

	test('a closing script tag in a string does not end the module', () => {
		expect(inModule("const h = '</script>'; use(h)")).toEqual(['use']);
	});
});

describe('nornsAutoImport uses real references only', () => {
	const pp = () => nornsAutoImport({ componentDirs: false, root: tmpdir() });

	test('a local called `text` or `page` pulls nothing in', () => {
		expect(pp().transform('export const f = (page, text) => page[text];', '/p/src/routes/+page.server.c')).toBe(null);
	});

	test('with two scripts the imports go to the module script, once', () => {
		const p = pp();
		const filename = '/p/src/A.n';
		p.markup({ content: '<script module>untrack(() => 1)</script><script>onMount(() => {})</script>', filename });
		const m = p.script({ content: 'untrack(() => 1)', attributes: { module: true }, filename });
		const i = p.script({ content: 'onMount(() => {})', attributes: {}, filename });
		expect(m.code).toContain("import { onMount, untrack } from 'svelte';");
		expect(i).toBe(null);
	});
});
