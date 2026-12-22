import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { lintBaseline, nornsLint } from './lint.js';
import { POLICY } from './policy.js';
import { nornsReview } from './review.js';

/**
 * `norns security`: breaches of the policy, what this change does to
 * permissions, and known vulnerabilities in the dependencies. Breaches in a
 * strict app and serious vulnerabilities fail; the rest is for a reviewer.
 *
 * A vulnerability that cannot be fixed yet is accepted by its id in
 * package.json: `"norns": { "audit": { "ignore": ["GHSA-…"] } }`.
 */

const LOCKS = [
	['bun.lock', 'bun', ['audit', '--json']],
	['bun.lockb', 'bun', ['audit', '--json']],
	['package-lock.json', 'npm', ['audit', '--json']],
	['pnpm-lock.yaml', 'pnpm', ['audit', '--json']]
];
const SERIOUS = new Set(['high', 'critical']);

/** @typedef {{ package: string, id: string, severity: string, title: string, url: string }} Advisory */

/** The advisories in the JSON of `bun audit`, `npm audit` or `pnpm audit`. */
export function advisoriesOf(json) {
	/** @type {Map<string, Advisory>} */
	const out = new Map();
	const add = (pkg, a) => {
		const url = a.url ?? '';
		const id = a.github_advisory_id ?? url.match(/GHSA(?:-\w{4}){3}/)?.[0] ?? String(a.id ?? a.source ?? url);
		out.set(`${pkg} ${id}`, { package: pkg, id, severity: a.severity, title: a.title, url });
	};
	if (json.vulnerabilities) {
		for (const v of Object.values(json.vulnerabilities)) for (const a of v.via ?? []) if (typeof a === 'object') add(a.name ?? v.name, a);
	} else if (json.advisories) for (const a of Object.values(json.advisories)) add(a.module_name, a);
	else for (const [pkg, list] of Object.entries(json)) if (Array.isArray(list)) for (const a of list) add(pkg, a);
	return [...out.values()];
}

/** @returns {Promise<{ advisories: Advisory[], skipped?: string }>} */
async function audit(cwd, ignore) {
	let dir = cwd;
	let lock;
	while (!(lock = LOCKS.find(([name]) => existsSync(join(dir, name)))) && dir !== dirname(dir)) dir = dirname(dir);
	if (!lock) return { advisories: [], skipped: 'no lockfile' };
	const out = await new Promise((done) => {
		const child = spawn(lock[1], lock[2], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000 });
		let text = '';
		child.stdout.on('data', (d) => (text += d));
		child.on('error', () => done(''));
		child.on('close', () => done(text));
	});
	try {
		const json = JSON.parse(out.slice(out.indexOf('{')));
		if (json.error) throw new Error('no answer');
		return { advisories: advisoriesOf(json).filter((a) => !ignore.includes(a.id)) };
	} catch {
		// Offline is not a vulnerability, but it is not a pass either: it is said.
		return { advisories: [], skipped: `\`${lock[1]} audit\` gave no answer (offline?)` };
	}
}

/**
 * @param {string} cwd
 * @param {{ audit?: boolean, base?: string }} [opts] `base`: commit to compare with, default HEAD
 */
export async function nornsSecurity(cwd, { audit: withAudit = true, base } = {}) {
	const pkg = existsSync(join(cwd, 'package.json')) ? JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) : {};
	const { findings: all, known } = lintBaseline(cwd, nornsLint(cwd));
	const findings = all.filter((f) => POLICY.has(f.rule) || f.rule === 'vite/allowed-hosts');
	/** @type {{ file: string, at?: string, text: string }[]} */
	let risks = [];
	let review = '';
	try {
		const changes = nornsReview(cwd, base);
		risks = Object.values(changes).flat().filter((item) => item.risk).map(({ file, at, text }) => ({ file, at, text }));
	} catch (e) {
		if (base) throw e;
		review = 'not a git repository with a commit';
	}
	const deps = withAudit ? await audit(cwd, pkg.norns?.audit?.ignore ?? []) : { advisories: [], skipped: 'not asked for' };
	const ok = !findings.some((f) => f.severity === 'error') && !deps.advisories.some((a) => SERIOUS.has(a.severity));
	return { ok, findings, known, risks, reviewSkipped: review || undefined, advisories: deps.advisories, auditSkipped: deps.skipped };
}

/** @param {Awaited<ReturnType<typeof nornsSecurity>>} result */
export function printSecurity(result, max = 20) {
	const out = [];
	const list = (title, items) => {
		if (!items.length) return;
		out.push(title, ...items.slice(0, max));
		if (items.length > max) out.push(`  … ${items.length - max} more (--json lists all)`);
	};
	list('Policy', result.findings.map((f) => `${f.severity === 'error' ? 'error' : 'warn '} ${f.file}:${f.line}  ${f.rule}  ${f.msg}`));
	list('Changed, look at these', result.risks.map((r) => `! ${r.at ? `${r.at}: ` : ''}${r.text}  (${r.file})`));
	list('Dependencies', result.advisories.map((a) => `${SERIOUS.has(a.severity) ? 'error' : 'warn '} ${a.package}: ${a.title} (${a.severity}, ${a.id})`));
	if (result.known) out.push(`${result.known} accepted in norns-lint-baseline.json`);
	if (result.auditSkipped && result.auditSkipped !== 'not asked for') out.push(`dependencies NOT checked: ${result.auditSkipped}`);
	return out.length ? out.join('\n') : 'norns security: nothing found.';
}
