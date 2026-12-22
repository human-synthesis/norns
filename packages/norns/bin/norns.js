#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, watch, realpathSync, readFileSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import {
	listMigrations,
	resolveDatabaseUrl,
	openSqliteDb,
	getApplied,
	applyMigrations,
	acceptChecksums,
	verifyApplied,
	createMigration
} from '../src/migrate.js';
import { parseArgs } from 'node:util';
import { nornsLint, lintBaseline, printFindings, countFindings } from '../src/lint.js';
import { nornsDiag, nornsDiagTemplate } from '../src/diag.js';
import { nornsCheck, printCheck, loadSvelteConfig } from '../src/check.js';
import { nornsVerify } from '../src/verify.js';
import { nornsMap, printMap } from '../src/map.js';
import { nornsUi } from '../src/ui.js';
import { nornsReview, printReview } from '../src/review.js';
import { nornsSecurity, printSecurity } from '../src/security.js';
import { nornsNew } from '../src/scaffold.js';
import { installHooks } from '../src/hooks.js';

const FRAMEWORK_PKGS = ['@human-synthesis/norns-core', '@human-synthesis/norns'];

function resolveWorkspaceFrameworkSrcs(root) {
	const require = createRequire(join(root, 'package.json'));
	const out = [];
	for (const pkg of FRAMEWORK_PKGS) {
		try {
			const real = realpathSync(require.resolve(`${pkg}/package.json`));
			const pkgDir = dirname(real);
			if (!pkgDir.includes(`${join('/', 'node_modules', '/')}`)) {
				out.push(join(pkgDir, 'src'));
			}
		} catch {}
	}
	return out;
}

/**
 * In workspace mode (a parent node_modules has framework packages as symlinks),
 * a `bun add <pkg>` from the consumer dir often drops the *published* version
 * of @human-synthesis/* into the local node_modules, which then shadows the
 * workspace symlinks. The shadow is the npm-published code, not the local
 * source — silently breaks dev. This detects the shadow and removes it.
 *
 * Only acts when both conditions hold:
 *   1. some ancestor node_modules has the framework package as a symlink
 *      (proves we're in workspace mode)
 *   2. the cwd-local node_modules has the same package as a real directory
 *      (the shadow that's overriding the symlink)
 *
 * No-op for normal installs (no symlinked ancestor → nothing to shadow).
 *
 * @param {string} cwd
 * @returns {string[]} package names that were cleaned
 */
function cleanShadowedFrameworkPkgs(cwd) {
	// Walk up from cwd looking for a parent with a framework package as symlink.
	let workspaceMode = false;
	let dir = dirname(cwd);
	while (dir !== dirname(dir)) {
		for (const pkg of FRAMEWORK_PKGS) {
			try {
				const stat = lstatSync(join(dir, 'node_modules', ...pkg.split('/')));
				if (stat.isSymbolicLink()) {
					workspaceMode = true;
					break;
				}
			} catch {}
		}
		if (workspaceMode) break;
		dir = dirname(dir);
	}
	if (!workspaceMode) return [];

	const removed = [];
	for (const pkg of FRAMEWORK_PKGS) {
		const shadowPath = join(cwd, 'node_modules', ...pkg.split('/'));
		try {
			const stat = lstatSync(shadowPath);
			// lstat doesn't follow symlinks — a symlinked dir reports
			// isDirectory() === false, so this only matches real dirs.
			if (stat.isDirectory()) {
				rmSync(shadowPath, { recursive: true, force: true });
				removed.push(pkg);
			}
		} catch {}
	}

	// Tidy up an emptied @human-synthesis/ scope dir if it has no other content.
	const scopeDir = join(cwd, 'node_modules', '@human-synthesis');
	try {
		if (readdirSync(scopeDir).length === 0) rmSync(scopeDir, { recursive: true, force: true });
	} catch {}

	return removed;
}

function findViteBin(root) {
	const require = createRequire(join(root, 'package.json'));
	const pkgPath = require.resolve('vite/package.json');
	const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
	const binEntry = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.vite;
	if (!binEntry) throw new Error('vite package has no bin entry');
	return join(dirname(pkgPath), binEntry);
}

function devCommand(passthrough) {
	const cwd = process.cwd();
	const cleaned = cleanShadowedFrameworkPkgs(cwd);
	if (cleaned.length > 0) {
		console.log(
			`[norns] removed shadowed framework packages from local node_modules: ${cleaned.join(', ')} ` +
				`— the workspace symlinks at the parent will be used instead.`
		);
	}
	const viteBin = findViteBin(cwd);
	const watchSrcs = resolveWorkspaceFrameworkSrcs(cwd);

	let child = null;
	let restarting = false;
	let pendingRestart = false;

	function spawnVite() {
		child = spawn(process.execPath, [viteBin, 'dev', ...passthrough], {
			cwd,
			stdio: 'inherit',
			env: process.env
		});
		child.on('exit', (code, signal) => {
			child = null;
			if (restarting) {
				restarting = false;
				if (pendingRestart) {
					pendingRestart = false;
				}
				spawnVite();
				return;
			}
			process.exit(code ?? (signal ? 1 : 0));
		});
	}

	function restart(reason) {
		if (restarting) {
			pendingRestart = true;
			return;
		}
		restarting = true;
		console.log(`\n[norns] ${reason} — respawning vite dev for fresh module cache.\n`);
		if (child && child.exitCode === null) child.kill('SIGTERM');
		else spawnVite();
	}

	let debounce = null;
	function onChange(file) {
		clearTimeout(debounce);
		debounce = setTimeout(() => {
			restart(`framework source changed (${file})`);
		}, 100);
	}

	for (const src of watchSrcs) {
		try {
			watch(src, { recursive: true }, (_event, filename) => {
				if (!filename) return;
				onChange(join(src, filename));
			});
			console.log(`[norns] watching framework src: ${src}`);
		} catch (err) {
			console.warn(`[norns] could not watch ${src}: ${err.message}`);
		}
	}

	for (const sig of ['SIGINT', 'SIGTERM']) {
		process.on(sig, () => {
			if (child && child.exitCode === null) child.kill(sig);
			else process.exit(0);
		});
	}

	spawnVite();
}

function passthroughCommand(name, passthrough) {
	const cwd = process.cwd();
	const cleaned = cleanShadowedFrameworkPkgs(cwd);
	if (cleaned.length > 0) {
		console.log(
			`[norns] removed shadowed framework packages from local node_modules: ${cleaned.join(', ')}`
		);
	}
	const viteBin = findViteBin(cwd);
	const child = spawn(process.execPath, [viteBin, name, ...passthrough], {
		cwd,
		stdio: 'inherit',
		env: process.env
	});
	child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}

function migrateCommand(rest) {
	const sub = rest[0] || 'status';
	const cwd = process.cwd();
	const cleaned = cleanShadowedFrameworkPkgs(cwd);
	if (cleaned.length > 0) {
		console.log(
			`[norns] removed shadowed framework packages from local node_modules: ${cleaned.join(', ')}`
		);
	}
	try {
		switch (sub) {
			case 'status':
				return runMigrateStatus(cwd);
			case 'up':
				return runMigrateUp(cwd);
			case 'accept':
				return runMigrateAccept(cwd, rest[1]);
			case 'create': {
				const file = createMigration(cwd, rest[1]);
				console.log(`Created ${file}`);
				return;
			}
			default:
				console.error(`norns migrate: unknown subcommand "${sub}"`);
				console.error('Usage: norns migrate <status|up|create <feature>/<name>|accept <feature>/<file>>');
				process.exit(1);
		}
	} catch (err) {
		console.error(err.message);
		process.exit(1);
	}
}

function runMigrateStatus(cwd) {
	const all = listMigrations(cwd);
	if (all.length === 0) {
		console.log('No migrations found.');
		return;
	}
	const db = openTargetDb(cwd);
	const applied = getApplied(db);
	const { changed, missing } = verifyApplied(db, all);
	console.log(`Found ${all.length} migration(s):`);
	for (const m of all) {
		const tag = changed.includes(m.id) ? '[CHANGED]' : applied.has(m.id) ? '[applied]' : '[pending]';
		console.log(`  ${tag} ${m.id}`);
	}
	for (const id of missing) console.log(`  [NO FILE] ${id}`);
	const pending = all.filter((m) => !applied.has(m.id)).length;
	console.log(`\n${pending} pending, ${all.length - pending} applied.`);
}

function runMigrateUp(cwd) {
	const all = listMigrations(cwd);
	if (all.length === 0) {
		console.log('No migrations found.');
		return;
	}
	const db = openTargetDb(cwd);
	const { changed, unknown } = verifyApplied(db, all);
	if (changed.length) {
		console.error(
			`Edited after they were applied: ${changed.join(', ')}.\n` +
				'The edit is not in this database, and nothing was applied. Restore the file and put the change in a new\n' +
				'migration, or, when the database is right as it is: norns migrate accept <feature>/<file>'
		);
		process.exit(1);
	}
	// Applied before checksums were kept: from now on they are.
	acceptChecksums(db, unknown);
	const applied = getApplied(db);
	const pending = all.filter((m) => !applied.has(m.id));
	if (pending.length === 0) {
		console.log('Nothing to apply — all migrations are up to date.');
		return;
	}
	console.log(`Applying ${pending.length} migration(s)...`);
	for (const m of pending) {
		try {
			applyMigrations(db, [m]);
			console.log(`  [ok] ${m.id}`);
		} catch (err) {
			console.error(`  [fail] ${m.id}: ${err.message}`);
			process.exit(1);
		}
	}
	console.log('Done.');
}

function runMigrateAccept(cwd, name) {
	const db = openTargetDb(cwd);
	const m = listMigrations(cwd).find((x) => x.id === name?.replace(/\.sql$/, ''));
	if (!m || !getApplied(db).has(m.id)) throw new Error(`norns migrate accept <feature>/<file>: "${name ?? ''}" is not an applied migration (see norns migrate status)`);
	acceptChecksums(db, [m]);
	console.log(`Accepted ${m.id} as it is now.`);
}

function openTargetDb(cwd) {
	const target = resolveDatabaseUrl(cwd);
	return openSqliteDb(cwd, target.path);
}

function lintCommand(args, flags) {
	const cwd = process.cwd();
	const update = flags.has('--update-baseline');
	const { findings, known, stale } = lintBaseline(cwd, nornsLint(cwd, flags.has('--strict') ? { strict: true } : {}), { update });
	if (flags.has('--json')) {
		const { errors, warnings } = countFindings(findings);
		console.log(JSON.stringify({ ok: errors === 0, errors, warnings, findings }, null, 2));
		process.exit(errors > 0 ? 1 : 0);
	}
	const { errors } = printFindings(findings);
	if (known) console.log(`norns lint: ${known} breach(es) of the security policy ${update ? 'accepted in' : 'known from'} norns-lint-baseline.json.`);
	if (stale) console.log(`norns lint: ${stale} entr${stale === 1 ? 'y' : 'ies'} in norns-lint-baseline.json no longer occur: run norns lint --update-baseline to drop them.`);
	process.exit(errors > 0 ? 1 : 0);
}

/** Files that differ from the last commit, plus new ones. */
function changedFiles(cwd) {
	const git = (...args) => {
		const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
		if (r.status !== 0) throw new Error(`--changed needs a git repository: ${(r.stderr || '').trim()}`);
		return r.stdout.split('\0').filter(Boolean);
	};
	return [
		...git('diff', '--name-only', '--relative', '--diff-filter=d', '-z', 'HEAD'),
		...git('ls-files', '--others', '--exclude-standard', '-z')
	];
}

async function checkCommand(args, flags) {
	const cwd = process.cwd();
	let result;
	try {
		const files = flags.has('--changed') ? changedFiles(cwd) : args.length ? args : undefined;
		const missing = (files ?? []).filter((f) => !existsSync(resolve(cwd, f)));
		if (missing.length) throw new Error(`no such file: ${missing.join(', ')}`);
		result = await nornsCheck({
			cwd,
			files,
			warnings: flags.has('--warnings'),
			types: !flags.has('--no-types'),
			updateBaseline: flags.has('--update-baseline')
		});
	} catch (err) {
		console.error(`norns check: ${err.message}`);
		process.exit(2);
	}
	if (flags.has('--json')) {
		console.log(JSON.stringify({ ok: result.errors.length === 0, ...result }, null, 2));
		process.exit(result.errors.length > 0 ? 1 : 0);
	}
	const errors = printCheck(result);
	process.exit(errors > 0 ? 1 : 0);
}

async function verifyCommand(flags) {
	const ok = await nornsVerify(process.cwd(), console.log, { changed: flags.has('--changed') });
	process.exit(ok ? 0 : 1);
}

async function securityCommand(args, flags) {
	try {
		const result = await nornsSecurity(process.cwd(), { audit: !flags.has('--no-audit'), base: args[0] });
		console.log(flags.has('--json') ? JSON.stringify(result, null, 2) : printSecurity(result));
		process.exit(result.ok ? 0 : 1);
	} catch (err) {
		console.error(`norns security: ${err.message}`);
		process.exit(2);
	}
}

function newCommand(rest) {
	try {
		const { values, positionals } = parseArgs({
			args: rest,
			allowPositionals: true,
			options: {
				can: { type: 'string' },
				owner: { type: 'string' },
				public: { type: 'boolean' },
				'signed-in': { type: 'boolean' },
				page: { type: 'boolean' },
				dry: { type: 'boolean' }
			}
		});
		const [kind, ...args] = positionals;
		const { files, notes } = nornsNew(process.cwd(), kind, args, { ...values, signedIn: values['signed-in'] });
		console.log(`${values.dry ? 'Would write' : 'Wrote'}:\n${files.map((f) => `  ${f}`).join('\n')}`);
		if (notes.length) console.log(`\nStill to do:\n${notes.map((n) => `  - ${n}`).join('\n')}`);
	} catch (err) {
		console.error(`norns new: ${err.message}`);
		process.exit(1);
	}
}

/** Run a command that prints text, or data with `--json`. */
function report(name, flags, data, print) {
	try {
		const result = data();
		console.log(flags.has('--json') ? JSON.stringify(result, null, 2) : print(result));
	} catch (err) {
		console.error(`norns ${name}: ${err.message}`);
		process.exit(1);
	}
}

async function diagCommand(args, flags) {
	const file = args[0];
	if (!file) {
		console.error('Usage: norns diag [--template] <file.c | file.civet | file.n>');
		process.exit(1);
	}
	try {
		let out;
		if (flags.has('--template')) {
			const config = await loadSvelteConfig(process.cwd());
			let pre = config?.preprocess;
			if (!pre) {
				const { nornsPreprocess } = await import('@human-synthesis/norns-core/preprocess');
				pre = nornsPreprocess();
			}
			out = await nornsDiagTemplate(file, pre);
		} else {
			out = await nornsDiag(file);
		}
		process.stdout.write(out);
		if (!out.endsWith('\n')) process.stdout.write('\n');
	} catch (err) {
		console.error(`norns diag: ${err.message}`);
		if (err.stack && !err.line) console.error(err.stack);
		process.exit(1);
	}
}

const [, , cmd = 'dev', ...rest] = process.argv;
// `--flag` options are collected separately for the norns-owned commands;
// dev/build/preview pass everything through to vite untouched.
const flags = new Set(rest.filter((a) => a.startsWith('--')));
const args = rest.filter((a) => !a.startsWith('--'));

switch (cmd) {
	case 'dev':
		devCommand(rest);
		break;
	case 'build':
	case 'preview':
		passthroughCommand(cmd, rest);
		break;
	case 'migrate':
		migrateCommand(rest);
		break;
	case 'lint':
		lintCommand(args, flags);
		break;
	case 'check':
		checkCommand(args, flags);
		break;
	case 'verify':
		verifyCommand(flags);
		break;
	case 'security':
		securityCommand(args, flags);
		break;
	case 'new':
		newCommand(rest);
		break;
	case 'hooks':
		console.log(`norns hooks: ${installHooks(process.cwd())}`);
		break;
	case 'map':
		report('map', flags, () => nornsMap(process.cwd(), args[0]), (map) => printMap(map, !!args[0]));
		break;
	case 'ui':
		report('ui', flags, () => nornsUi(process.cwd(), args[0]), String);
		break;
	case 'review':
		report('review', flags, () => nornsReview(process.cwd(), args[0]), printReview);
		break;
	case 'diag':
		diagCommand(args, flags);
		break;
	case '-h':
	case '--help':
		console.log(`norns <command>

Commands:
  dev                                start vite dev with framework-source watching (default)
  build                              run vite build
  preview                            run vite preview
  migrate status                     list applied + pending migrations
  migrate up                         apply pending migrations
  migrate create <feature>/<name>    scaffold a new SQL migration
  migrate accept <feature>/<file>    keep an applied migration that was edited since; \`up\` refuses until then
  new resource <name> [field:type…]  table, schema, API routes, migration and test. Types: string text email url
                                     number integer boolean; "body:text?" is optional
        --owner <column>             each row belongs to a user, and only they reach it
  new route <path> [--page]          an endpoint, or a page with its load
        --can <permission> | --signed-in | --public    who may use it; required for resource and route
  new feature <name> [field:type…]   feature folder: schema, repo, service, public, test
        --dry                        only list the files
  hooks                              run \`verify --changed\` before each git commit
  lint [--json]                      scan .c/.civet/.n (templates + script blocks) and vite.config for known pitfalls,
                                     and for breaches of the security policy
        --strict                     breaches are errors, as in an app with boot({ strict: true })
        --update-baseline            accept today's breaches (norns-lint-baseline.json); only new ones are reported
  check [files] [--changed]          compile every .n/.c/.civet, type-check and check container tokens; or only
                                     the given files, or those changed since the last commit
        --no-types --warnings --json skip the type check; list compiler warnings; machine output
        --update-baseline            accept today's type errors (norns-check-baseline.json); only new ones fail
  verify                             lint, check, test, build and security; prints only what fails
        --changed                    fast round: checks changed files, no build, no dependency audit
  security [commit] [--no-audit] [--json]
                                     policy breaches, risky changes since a commit, vulnerable dependencies
  map [feature] [--json]             what each feature offers, every route and who may use it
  ui [Component]                     props of a UI component and an example; without a name, the list
  review [commit] [--json]           permissions, routes, SQL, migrations and public functions changed since
                                     a commit (default HEAD); what needs a look first is marked !
  diag <file>                        print the JS Civet compiles a .c/.civet/.n script to
  diag --template <file.n>           print the Svelte source the compiler sees after Pug/Civet/auto-import preprocessing

Before calling a change done: verify, then curl through dev.
Migration db is read from \$DATABASE_URL (default: file:./data/app.db).
Only file: (better-sqlite3) is supported in v1; for D1 use \`wrangler d1 migrations apply\`.
`);
		break;
	default:
		console.error(`norns: unknown command "${cmd}"`);
		process.exit(1);
}
