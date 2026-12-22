import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isCode, outline, routePath } from './outline.js';

/**
 * What a change does to the things a reviewer has to look at: permissions,
 * routes, SQL, migrations and public functions. The riskiest come first.
 *
 * @param {string} cwd
 * @param {string} [base] commit to compare the working tree with
 */
export function nornsReview(cwd, base = 'HEAD') {
	const git = (...args) => {
		const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
		if (r.status !== 0) throw new Error((r.stderr || '').trim() || `git ${args[0]} failed`);
		return r.stdout;
	};
	const prefix = git('rev-parse', '--show-prefix').trim();
	const commit = git('rev-parse', '--verify', `${base}^{commit}`).trim();
	const fields = git('diff', '--name-status', '-M', '--relative', '-z', commit).split('\0').filter(Boolean);
	/** @type {{ was: string | null, now: string | null }[]} */
	const files = [];
	while (fields.length) {
		const status = fields.shift()[0];
		const first = fields.shift();
		if (status === 'R' || status === 'C') files.push({ was: first, now: fields.shift() });
		else files.push({ was: status === 'A' ? null : first, now: status === 'D' ? null : first });
	}
	for (const f of git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean)) files.push({ was: null, now: f });

	const out = { permissions: [], routes: [], migrations: [], sql: [], functions: [] };
	const gone = (list, other) => {
		const left = [...other];
		return list.filter((x) => {
			const i = left.indexOf(x);
			if (i >= 0) left.splice(i, 1);
			return i < 0;
		});
	};
	for (const { was, now } of files) {
		const file = now ?? was;
		if (!/^(src|migrations)\//.test(file)) continue;
		if (file.endsWith('.sql')) {
			out.migrations.push({ file, text: was && now ? 'CHANGED: a migration that has already run is not run again' : now ? 'new' : 'DELETED', risk: !!was });
			continue;
		}
		if (!isCode(file)) continue;
		const empty = { exports: [], handlers: [], sql: [], capabilities: [] };
		const before = was ? outline(was, git('show', `${commit}:${prefix}${was}`)) : empty;
		const after = now && existsSync(join(cwd, now)) ? outline(now, readFileSync(join(cwd, now), 'utf8')) : empty;
		const path = routePath(file);

		if (path !== null) {
			const old = new Map(before.handlers.map((h) => [h.name, h]));
			for (const h of after.handlers) {
				const prev = old.get(h.name);
				old.delete(h.name);
				const where = { file: `${file}:${h.line}`, at: `${path} ${h.name}` };
				if (!prev) out.routes.push({ ...where, text: h.can.length ? `new, needs ${h.can.join(' + ')}` : h.public ? 'new, open to everyone (public: true)' : 'new, NO permission check in the route', risk: !h.can.length });
				else {
					const lost = gone(prev.can, h.can);
					const won = gone(h.can, prev.can);
					if (lost.length) out.permissions.push({ ...where, text: `no longer needs ${lost.join(' + ')}${won.length ? `, now ${won.join(' + ')}` : ''}`, risk: true, removed: !h.can.length });
					else if (won.length) out.permissions.push({ ...where, text: `now also needs ${won.join(' + ')}` });
					else if (h.public && !prev.public) out.permissions.push({ ...where, text: 'now says it is open to everyone (public: true)', risk: true });
				}
			}
			for (const h of old.values()) out.routes.push({ file, at: `${path} ${h.name}`, text: 'removed' });
		} else {
			const lost = gone(before.capabilities, after.capabilities);
			if (lost.length) out.permissions.push({ file, at: file, text: `no longer checks ${lost.join(' + ')}`, risk: true, removed: !after.capabilities.length });
		}

		for (const text of gone(after.sql, before.sql)) out.sql.push({ file, text: `+ ${text}`, risk: /^(DELETE|UPDATE|DROP|ALTER)\b(?![\s\S]*\bWHERE\b)/i.test(text) });
		for (const text of gone(before.sql, after.sql)) out.sql.push({ file, text: `- ${text}` });

		if (/\/server\/public\.\w+$/.test(file) || /src\/lib\/norns\/[^/]+\/shared\//.test(file)) {
			const list = (o) => o.exports.flatMap((e) => (e.methods ? e.methods.map((m) => `${e.name}(c).${m.name}${m.params == null ? '' : `(${m.params})`}`) : [`${e.name}${e.params == null ? '' : `(${e.params})`}`]));
			for (const text of gone(list(before), list(after))) out.functions.push({ file, text: `- ${text}`, risk: true });
			for (const text of gone(list(after), list(before))) out.functions.push({ file, text: `+ ${text}` });
		}
	}
	const first = (list) => list.sort((a, b) => Number(!!b.removed) - Number(!!a.removed) || Number(!!b.risk) - Number(!!a.risk));
	for (const key of Object.keys(out)) first(out[key]);
	return out;
}

const TITLES = { permissions: 'Permissions', routes: 'Routes', migrations: 'Migrations', sql: 'SQL', functions: 'Public functions' };

/** @param {ReturnType<typeof nornsReview>} review */
export function printReview(review) {
	const out = [];
	for (const [key, title] of Object.entries(TITLES)) {
		if (!review[key].length) continue;
		out.push(`${title}`);
		let last;
		for (const item of review[key]) {
			const where = item.at ? `${item.at}: ` : '';
			if (!item.at && item.file !== last) out.push(`  ${(last = item.file)}`);
			out.push(`${item.risk ? '!' : ' '} ${item.at ? '' : '  '}${where}${item.text}${item.at && item.file !== item.at ? `  (${item.file})` : ''}`);
		}
	}
	return out.length ? out.join('\n') : 'norns review: no change to routes, permissions, SQL, migrations or public functions.';
}
