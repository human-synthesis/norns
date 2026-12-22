# Norns

**AI-driven software architecture and development framework, based on Svelte.**

SvelteKit with **Pug + Civet** and the `.n` / `.c` file extensions — preconfigured. The `.c` extension is recognised as an alias for `.civet`; both compile through Civet.

Includes a small runtime layer: feature-folder modularity, a DI container, route/page wrappers with valibot validation, and a migrations CLI.

## Stack

- [Svelte 5](https://svelte.dev) — components and runes
- [SvelteKit 3](https://svelte.dev/docs/kit) — file-system routing, SSR, endpoints
- [Pug](https://pugjs.org) — templates
- [Civet](https://civet.dev) — script (TypeScript-flavored, indented)
- [Tailwind CSS v4](https://tailwindcss.com) — recommended styling (consumer-installed)
- [Vite 8](https://vite.dev) — bundler
- [bun](https://bun.sh) — runtime / package manager

## Install

```sh
bun add -D @human-synthesis/norns @sveltejs/kit @sveltejs/vite-plugin-svelte svelte vite
```

Or use the [`norns-app`](https://github.com/human-synthesis/norns-app) starter, which has everything wired up.

## Setup

SvelteKit 3 has no `svelte.config.js`: its options go to the `sveltekit()` Vite
plugin. `nornsConfig()` builds them with the Norns defaults (`.n` components,
`.c` / `.civet` modules and hooks, the Pug + Civet preprocessor).

`vite.config.js`:

```js
import { defineConfig } from 'vite';
import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-auto';
import { nornsConfig } from '@human-synthesis/norns/config';
import { nornsCivetPlugin } from '@human-synthesis/norns/vite';

export default defineConfig({
  plugins: [
    nornsCivetPlugin(),
    sveltekit(nornsConfig({ adapter: adapter() }))
  ]
});
```

`nornsCivetPlugin()` also provides the `$lib` alias (→ `src/lib`), which
SvelteKit 3 no longer ships. For editors and svelte-check, extend `$app/tsconfig`
and declare the same path in `jsconfig.json`:

```json
{
  "extends": "$app/tsconfig",
  "compilerOptions": {
    "paths": { "$lib": ["./src/lib"], "$lib/*": ["./src/lib/*"] }
  },
  "include": ["src", "tests", "*.js"]
}
```

`package.json`:

```json
{
  "scripts": {
    "dev": "norns dev",
    "build": "norns build",
    "preview": "norns preview",
    "migrate": "norns migrate"
  }
}
```

## Auto-imports

`nornsAutoImport()` returns an object that's both a Svelte preprocessor (for `.n` / `.svelte` files) and a Vite plugin (for standalone `.c` / `.civet` modules). The same instance has all four resolvers: framework helpers, project components, library presets, and (opt-in) project utilities. Wire it in both places — as a Vite plugin and in the `sveltekit()` preprocess list — because Svelte's compiler ignores the Vite hooks and Vite ignores the Svelte hooks:

```js
// vite.config.js
import { sveltekit } from '@sveltejs/kit/vite';
import { nornsConfig } from '@human-synthesis/norns/config';
import { nornsPreprocess } from '@human-synthesis/norns/preprocess';
import { nornsCivetPlugin } from '@human-synthesis/norns/vite';
import { nornsAutoImport } from '@human-synthesis/norns/auto-import';

export default {
  plugins: [
    nornsCivetPlugin(),
    nornsAutoImport(),
    sveltekit(
      nornsConfig({
        preprocess: [
          ...nornsPreprocess(),
          nornsAutoImport({ componentDirs: ['src/lib/components', 'src/routes'] })
        ]
      })
    )
  ]
};
```

### What gets auto-imported

Only names your code really uses and does not declare: components in tags, and identifiers in scripts and `{expressions}`. Words in text, class names, attribute names, strings and object keys never count.

| Layer | Resolves | Examples |
|-------|----------|----------|
| Helpers | Hardcoded module-name lists, optionally path-gated | `onMount` from `svelte`, `redirect` from `@sveltejs/kit`, `page` from `$app/state` (client) or `@human-synthesis/norns/server` (server) |
| Components (dir scan) | Capitalised basenames in `componentDirs` | `<Card>` → `$lib/components/Card.svelte`; `<Game>` → `./Game.n` (route-colocated, importer-relative) |
| Components (preset map) | Bare-specifier `Record<name, importPath>` from a UI library | `<Btn>` → `'@human-synthesis/norns-ui/components/Btn.n'` (used verbatim) |
| Project utilities (opt-in) | Named exports (`export const X`, `export X := …`, `export { a, b }`) found in files matching `exportGlobs` | `notes` from `$lib/notes/server/public` when `exportGlobs: ['src/lib/**/public.c']` |

Resolution priority is **helpers → component dir → component preset → exports**. A name picked up earlier shadows a later match silently — first-match-wins lets you override a library preset by dropping a file under your own `componentDirs`.

`exportGlobs` is **off by default**: project code (facades, schemas, services, stores) is imported explicitly unless you opt in. The recommended opt-in is barrel scope only (`['src/lib/**/public.c']`) so a feature's internals never leak through auto-import. Server-path files (`/server/`, `*.server.*`, `+server.*`, `hooks.server.*`) are never auto-imported into client files, and a name exported from two files in the same scope is logged and excluded. The starter and demo apps do not enable it. (The older `exportDirs` option was replaced by `exportGlobs` in 0.0.11.)

Path emission:

- Files inside `$lib` emit `$lib/...` paths (portable, friendly to the dts file).
- Files outside `$lib` emit a path relative to the importer.
- Project-utility paths are stripped of their file extension (`'$lib/notes/server/public'`, not `…/public.c`); the configured `extensions` array does the rest.

Files without a `<script>` block get one prepended automatically when a known component is referenced from markup. Runes (`$state`, `$derived`, `$effect`, `$props`) are Svelte compiler globals — no import needed; the plugin doesn't touch them.

### Defaults

- **Helpers**: `svelte`, `svelte/store`, `@sveltejs/kit`, `$app/state` (non-server paths), `@human-synthesis/norns/server` (server paths only).
- **Component dirs**: `['src/lib/components']`.
- **Component extensions**: `['.svelte', '.n']`.
- **Export globs**: `[]` (off) — opt in with e.g. `['src/lib/**/public.c']`. SvelteKit route/hook files (`+*`, `hooks.*`) are excluded from the export scan since their named exports (`load`, `actions`, `handle`, …) are framework-consumed.
- **Export extensions**: `['.c', '.civet', '.js']`. `.ts` is excluded by default — regex-based scanning can't reliably tell value exports from type-only ones under `verbatimModuleSyntax`.

### UI library presets

A preset names the components and functions of a library. Both are added to the defaults:

```js
// vite.config.js
import { presetUI } from '@human-synthesis/norns-ui/auto-import';

const ui = presetUI();

export default {
  plugins: [
    nornsCivetPlugin(),
    nornsAutoImport({
      presets: [ui]   // <Btn>, <Dialog>, …, toast(), confirmSubmit(), …
    }),
    sveltekit()
  ]
};
```

Drop `src/lib/components/Btn.n` in your project and it shadows the preset's `Btn` silently — `componentDirs` resolves first.

### Full options reference

| Option | Default | Notes |
|--------|---------|-------|
| `helpers` | `DEFAULT_HELPERS` (5 modules) | Pass `false` to disable. Each entry: `{ from, imports[], match? }` where `match` is a regex tested against the filename. |
| `presets` | `[]` | UI library presets (`presetUI()`): `{ components, helpers }`, added to the two options of that name. |
| `componentDirs` | `['src/lib/components']` | `false` or `[]` to disable. |
| `componentExtensions` | `['.svelte', '.n']` | |
| `components` | `null` | `Record<name, importPath>` — bare-specifier preset map. |
| `exportGlobs` | `[]` | Off by default. Opt in with e.g. `['src/lib/**/public.c']`. |
| `exportExtensions` | `['.c', '.civet', '.js']` | |
| `libRoot` | `'src/lib'` | Project-relative root that `libAlias` maps to. |
| `libAlias` | `'$lib'` | Alias prefix emitted in import paths. |
| `root` | `process.cwd()` | Project root. |

## Runtime — feature folders + DI

Wire your hooks once:

```civet
# src/hooks.server.c
import { boot } from '@human-synthesis/norns/server'

features := import.meta.glob './lib/*/server/{module,public}.c', { eager: true }

# No top-level `await`: a Cloudflare Worker cannot start with one.
booting := boot { features }

export handle := (input) =>
  app := await booting
  app.handle input

export handleError := (input) =>
  app := await booting
  app.handleError input
```

Each feature is a folder under `src/lib/<feature>/`:

```
src/lib/notes/
  server/
    module.c        # registers DI bindings + migrations
    repo.c          # SQL / data access
    service.c       # business logic
    public.c        # the ONLY file other features may import
  shared/
    schema.c        # valibot validation schemas
```

A small feature fits in one file: `server/public.c` with the registration as its default export. Split it when it grows; nothing outside the folder changes. `resource()` gives it list, get, create, update and remove on one table:

```civet
# src/lib/notes/server/public.c
import { noteSchema } from '../shared/schema'

export notes := resource 'notes', noteSchema, { search: ['title'], sort: ['title', 'updated_at'] }
```

`notes(container)` then has `list(query)`, `get(id)`, `create(input)`, `update(id, input)` and `remove(id)`; `notes.query` is the matching `listQuery()` for a route. It works on D1, bun:sqlite, better-sqlite3 and Drizzle over them, bound as `db`. It does not validate: routes do, with `input:`. Options: `table`, `db`, `search`, `sort`, `defaultSort`, `defaultDir`, `pageSize`, `maxPageSize`, `timestamps`, `fields`, and `extend` for methods of your own.

Routes use thin wrappers from `@human-synthesis/norns/server`:

```civet
# src/routes/notes/+page.server.c
import { page } from '@human-synthesis/norns/server'
import { notes } from '$lib/notes/server/public'
import { createNoteSchema } from '$lib/notes/shared/schema'

export load := page.load
  handler: ({ container }) =>
    notes: notes(container).list()

export actions := page.actions
  create:
    input: createNoteSchema
    run: ({ input, container }) =>
      id := notes(container).create input
      throw redirect 303, `/notes/${id}`
```

The wrappers handle: input parsing, [valibot](https://valibot.dev) validation, container resolution, and consistent error mapping. `route()` reads JSON, form and (through the app-wide serializer) TRON bodies with one `readBody()`; `page.actions` uses the same reader, though SvelteKit itself only dispatches form-encoded POSTs to actions, so JSON/TRON clients target a `+server.c` route.

### Who may, and what is logged

Tell `boot()` once how your app checks a permission and where the audit log goes. Both are optional:

```civet
boot {
  features
  can: (user, name) => user?.permissions.includes(name) ?? false
  audit: (entry, { user, container }) => log(container).add user, entry.action, entry.target, entry.detail
}
```

Then say it in the definition, where it is seen:

```civet
export load := page.load
  can: 'notes.read'
  query: notes.query            # a wrong query is a 400
  handler: ({ query, container }) => notes(container).list query

export actions := page.actions {
  remove:
    input: byId
    audit: ({ input }) => ({ action: 'notes.remove', target: input.id })
    run: ({ input, container }) => notes(container).remove input.id
}, { can: 'notes.write' }       # every action without its own `can`
```

- `can` runs before the body is read. A name goes to the app's check; a function `(ctx) => boolean` decides by itself. Only `true` passes; anything else is a 403. A check that needs the record belongs in the service.
- `audit` writes after success, redirects included; not after `fail()` or an error. A text is the action's name.
- `route()` takes both too. `can` together with a public `cache` is refused at startup.

### Security policy

New apps start strict:

```civet
booting := boot { features, strict: true, can: (user, name) => … }
```

That one switch does three things:

- **Access is said, never assumed.** Every `route()`, `page.load` and action has `can: '…'` or `public: true` (for `page.actions` also in its second argument, for all). One that has neither throws when its file loads.
- **Every response** gets `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options`, `Cross-Origin-Opener-Policy` and, over https, HSTS. What a signed-in person gets is `private, no-store` unless the route says otherwise. `input:` reads at most 1 MB; a route that takes files sets its own `maxBody`.
- **`norns lint` treats a breach as an error** instead of a warning.

`access: 'explicit'` and `security: true | { headers, hsts, maxBody }` switch on the halves one by one. The Content-Security-Policy is SvelteKit's, with a strict default; an inline script of your own in `app.html` needs `nonce="%sveltekit.nonce%"`:

```js
sveltekit(nornsConfig({ csp: nornsCsp({ 'img-src': ['https://cdn.example.com'] }) }))
```

**Limits.** `limit: { max: 5, per: 60 }` on a route, load or action allows five requests a minute per address (`by: 'user'` or a function for another key); more is a 429. It counts before `can` and before the body is read. The default counter lives in memory, so on Cloudflare Workers and with several servers each instance counts alone. Where the number has to be exact, give `boot({ limiter })` an object with `hit(key, max, per) => { ok, retryAfter }` over D1, KV or Redis.

**Refused forms.** `{ errors, values }` comes back without files and without fields named like a password, token or secret, and errors do not carry the input. `echo: ['title']` on the action names the fields to return instead; `echo: false` returns none.

**Rows with an owner.** `resource 'notes', noteSchema, { owner: 'user_id' }` is opened with `notes(container, user.id)`. Every query is then limited to that owner and `create` writes it, whatever the input says. Opening it without one throws; `notes.all(container)` is for admin pages and jobs. SQL in `extend` gets `owner` and filters by itself.

**In dev** the wrappers warn when a handler reads the body without `input:` or sends something like `password_hash` to the browser.

**Rules** (`norns lint`): `norns/access-declared`, `norns/unwrapped-handler`, `norns/cache-reads-user`, `pug/raw-html`, and `vite/allowed-hosts`, which is always an error. An exception is a comment with a reason on the line above:

```civet
// norns-allow norns/unwrapped-handler: streams the file itself
export GET := ({ params }) => …
```

An existing app starts with `norns lint --strict --update-baseline` and commits `norns-lint-baseline.json`: what is open today is accepted, anything new fails. It can turn on `strict: true` in `boot()` when the file is empty; before that, the listed routes would stop working.

**A dev server behind a proxy** needs its host names in `NORNS_ALLOWED_HOSTS` (comma separated, in `.env.local`). Do not set `allowedHosts: true`: it lets any web page you visit read the dev server.

### List endpoints and caching

Large lists stay out of `load`: a `route()` serves one page at a time, and the page owns the paging state. `listQuery()` is the query convention (`?page=&pageSize=&sort=&dir=&q=`, validated: unknown sort keys are a 400) and `listResult()` the `{ data, total, page, pageSize }` envelope that norns-ui's `useList()` and a TRON `path: '$.data'` contract expect:

```civet
# src/routes/api/notes/+server.c
export GET := route
  query: listQuery { sort: ['title', 'updated_at'], defaultSort: 'updated_at', defaultDir: 'desc', pageSize: 25 }
  handler: async ({ query, container }) =>
    { data, total } := await notes(container).page query   # query.offset / pageSize / sort / dir / q
    listResult query, data, total
```

`cache: { ttl }` turns a GET route into a cacheable one: `Cache-Control` + `ETag` on the response, `If-None-Match` answered with a 304, and on Cloudflare Workers (`event.platform.caches`) the encoded body is stored in the edge cache so the handler and the serializer run once per TTL. Entries vary on `Accept` by default, so JSON and TRON never mix; `private: true` skips the shared cache. `params: ['q', 'page']` names the URL parameters the answer depends on, so that made-up ones cannot fill the cache. The response carries `x-norns-cache: hit|miss`. Note that wrangler's dev platform proxy implements the Cache API as a no-op, so locally every request is a `miss`; the header logic is still exercised.

```civet
export GET := route
  serializer: tronSerializer({ columnar: true })
  cache: { ttl: 30 }
  handler: ({ container }) => notes(container).stats()
```

## CLI

The `norns` binary wraps Vite and adds the checks an agent (or a human) should run before calling a change done:

```sh
norns dev | build | preview        # vite, with framework-source watching in workspace mode
norns new resource <name> [field:type…]   # table, schema, API routes, migration, test; --owner <column>
norns new route <path> [--page]    # both need --can <permission>, --signed-in or --public
norns new feature <name>           # feature folder with a test
norns hooks                        # run `verify --changed` before each commit
norns lint [--json]                # Civet / Pug pitfall scan over .c / .civet / .n (templates AND script blocks) + vite.config
norns check [--json] [--warnings]  # compile every .n / .c / .civet, type-check, and check container tokens
norns check <files> | --changed    # only these files, or those changed since the last commit
norns check --no-types             # compile only
norns check --update-baseline      # accept today's type errors; from then on only new ones fail
norns lint --strict | --update-baseline   # the security policy as errors; accept what is open today
norns verify [--changed]           # lint, check, test, build, security; prints only what fails. --changed: before a commit
norns security [commit]            # policy breaches, risky changes, vulnerable dependencies (bun, npm or pnpm audit)
norns map [feature]                # what each feature offers, every route and who may use it
norns ui [Component]               # props of a UI component and an example
norns review [commit]              # permissions, routes, SQL, migrations and public functions a change touches
norns diag <file>                  # the JS Civet emits for a .c / .civet / .n script block
norns diag --template <file.n>     # the Svelte source the compiler sees after Pug / Civet / auto-import preprocessing
norns migrate status | up | create <feature>/<name> | accept <feature>/<file>
```

`norns lint` also keeps feature folders apart: other code may import a feature only through `server/public`, `shared/` or `ui/`; `shared/` and `ui/` never import `server/`; a container token has one owner. Files over 500 lines and lines over 200 characters are listed, not refused. `norns review` puts a lost permission check first and marks what needs a look with `!`.

`norns security` fails on a high or critical advisory. One that cannot be fixed yet is accepted in package.json: `"norns": { "audit": { "ignore": ["GHSA-…"] } }`. Offline it says that dependencies were not checked, and passes.

A UI package shows up in `norns ui` when its `package.json` has `"norns": { "types": "./src/types", "examples": "./src/examples.json" }`.

Before calling a change done: `norns verify`, then `curl` through `dev`. `lint` catches the known traps (`isnt`, `:= $state` reassigned, `+each` with `of`, leading `{` in Pug, `#{}` interpolation); `check` is the full compile. Pug, Civet and Svelte errors all point at the line you wrote; `diag --template` shows the Svelte source behind one, when the message alone is not enough. `svelte-check` never reads `.n` / `.c` by itself, so running it directly is not a pass signal for Norns code.

### The type check

`norns check` converts the project to plain Svelte and TypeScript under `.svelte-kit/norns/` (a disposable cache), runs the installed `svelte-check` on that, and reports each error on the line you wrote. Without `svelte-check` in the project this step is skipped with a note.

- `data` and `form` in a `+page.n` or `+layout.n` are typed from its own `load` and `actions`.
- Props of components without types are read from their defaults: `{ size = 'md' } := $props()` takes a string, and an unknown prop is an error.
- A container token that nothing binds is an error. To type what a token resolves to, declare it: `declare global { namespace Norns { interface Tokens { 'notes.repo': NotesRepo } } }`.
- Missing parameter types and possible nulls are not reported.
- Existing apps start with `norns check --update-baseline` and commit `norns-check-baseline.json`.

Compiled files are cached by content in `node_modules/.cache/norns/`; `NORNS_CACHE=0` turns that off.

## Migrations

```sh
bun run migrate create notes/add_pinned    # scaffold migrations/notes/<ts>_add_pinned.sql
bun run migrate up                         # apply pending migrations
bun run migrate status                     # list applied + pending
```

Migration files live at `<project>/migrations/<feature>/*.sql`. The CLI tracks applied migrations in a `norns_migrations` table, with a checksum. When an applied file was edited, `up` applies nothing and says which: restore it and write a new migration, or, when the database is right as it is, `norns migrate accept <feature>/<file>`. `wrangler d1 migrations apply` keeps no checksums; there `norns review` marks an edited file.

v1 supports SQLite via `better-sqlite3`. For Cloudflare D1 use `wrangler d1 migrations apply`. Postgres / libSQL via the CLI are planned.

## Drivers

The `db` helpers wire Drizzle across multiple targets:

```civet
# module.c — Node + better-sqlite3 in dev
import { betterSqlite } from '@human-synthesis/norns/server'
db := await betterSqlite 'data/app.db', { pragma: ['journal_mode = WAL'] }
app.single 'db', => db
```

D1, libSQL, and Postgres factories ship in the same module; the driver packages are user-installed (peer-style).

## License

MIT © Daniel Teodoroiu / [Human Synthesis](https://humansynthesis.ai). Built on top of [SvelteKit](https://github.com/sveltejs/kit) and [Svelte](https://github.com/sveltejs/svelte) © Svelte Contributors, MIT licensed.
