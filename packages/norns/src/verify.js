import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { nornsSecurity, printSecurity } from './security.js';

/**
 * `norns verify`: everything to run before calling a change done, with output
 * only where something is wrong. Passing steps take one line, equal warnings
 * are counted once, and a failing step shows the part that says why.
 */

const MAX_LINES = 60;
const ANSI = /\u001b\[[0-9;]*m/g;

function run(command, cwd) {
	const bins = [];
	for (let dir = cwd; ; dir = join(dir, '..')) {
		bins.push(join(dir, 'node_modules', '.bin'));
		if (dir === join(dir, '..')) break;
	}
	return new Promise((done) => {
		const child = spawn(command, {
			cwd,
			shell: true,
			stdio: ['ignore', 'pipe', 'pipe'],
			env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', PATH: [...bins, process.env.PATH].join(delimiter) }
		});
		let out = '';
		child.stdout.on('data', (d) => (out += d));
		child.stderr.on('data', (d) => (out += d));
		child.on('error', (e) => done({ code: 1, out: e.message }));
		child.on('exit', (code) => done({ code: code ?? 1, out: out.replace(ANSI, '') }));
	});
}

/** Svelte and Vite warnings by kind: code → count. */
export function groupWarnings(out) {
	const kinds = new Map();
	for (const line of out.split('\n')) {
		const code = /https:\/\/svelte\.dev\/e\/([\w-]+)/.exec(line)?.[1] ?? /\[(?:WARN|warn(?:ing)?)\]\s*(.{1,80})/.exec(line)?.[1];
		if (code) kinds.set(code, (kinds.get(code) ?? 0) + 1);
	}
	return kinds;
}

/**
 * The lines worth reading: from the first that reports a failure, without
 * progress output, passing tests and repeats.
 */
export function failureLines(out, max = MAX_LINES) {
	const seen = new Set();
	const lines = out.split('\n').filter((line) => {
		if (!line.trim() || /^\(pass\)|^\$ |^\s*(✓|ok)\s|^transforming|^rendering|^computing/.test(line)) return false;
		if (seen.has(line) && line.length > 20) return false;
		seen.add(line);
		return true;
	});
	const first = lines.findIndex((l) => /error|fail|✗|×/i.test(l));
	const kept = lines.slice(Math.max(0, first - 12));
	if (kept.length <= max) return kept;
	return [...kept.slice(0, max - 6), `… ${kept.length - max + 1} more line(s)`, ...kept.slice(-5)];
}

/**
 * @param {string} cwd
 * @param {(line: string) => void} [print]
 * @param {{ changed?: boolean }} [opts] `changed`: the fast round before a commit; checks only the
 *   changed files and leaves out the build and the dependency audit
 * @returns {Promise<boolean>} whether every step passed
 */
export async function nornsVerify(cwd, print = console.log, { changed = false } = {}) {
	const scripts = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')).scripts ?? {};
	const hasTests = scripts.test ?? (existsSync(join(cwd, 'tests')) ? 'bun test' : null);
	const steps = [
		['lint', scripts.lint ?? 'norns lint'],
		['check', changed && /^norns check\b[^&|;]*$/.test(scripts.check ?? 'norns check') ? `${scripts.check ?? 'norns check'} --changed` : (scripts.check ?? 'norns check')],
		['test', hasTests],
		...(changed ? [] : [['build', scripts.build ?? 'norns build']])
	];
	let ok = true;
	for (const [name, command] of steps) {
		if (!command) {
			print(`-  ${name}: no tests`);
			continue;
		}
		const start = Date.now();
		const { code, out } = await run(command, cwd);
		const time = `${((Date.now() - start) / 1000).toFixed(1)} s`;
		if (code !== 0) {
			ok = false;
			print(`FAIL ${name} (${time}): ${command}`);
			print(failureLines(out).join('\n'));
			if (name === 'check') break; // tests and build would repeat it
			continue;
		}
		const warnings = [...groupWarnings(out)].map(([kind, n]) => `${kind} ×${n}`);
		print(`ok   ${name} (${time})${warnings.length ? `  warnings: ${warnings.slice(0, 8).join(', ')}` : ''}`);
	}
	const start = Date.now();
	const security = await nornsSecurity(cwd, { audit: !changed });
	const text = printSecurity(security, 8);
	const time = `${((Date.now() - start) / 1000).toFixed(1)} s`;
	if (!security.ok) ok = false;
	print(`${security.ok ? 'ok  ' : 'FAIL'} security (${time})`);
	if (!security.ok || security.risks.length || security.advisories.length || security.findings.length || (security.auditSkipped && !changed)) print(text.replace(/^/gm, '     '));
	if (changed) print('-    build and dependency audit: left out by --changed');
	return ok;
}
