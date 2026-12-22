import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * `norns hooks`: let git run the fast checks before each commit. The hook is a
 * file in the repository, `.githooks/pre-commit`; this points git at it. Other
 * hooks are never replaced.
 *
 * @param {string} cwd
 * @returns {string} what was done, or why nothing was
 */
export function installHooks(cwd) {
	const git = (...args) => {
		const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
		return r.status === 0 ? r.stdout.trim() : null;
	};
	if (process.env.CI) return 'skipped in CI';
	const top = git('rev-parse', '--show-toplevel');
	if (!top) return 'skipped: not a git repository';
	if (realpathSync(top) !== realpathSync(cwd)) return `skipped: the repository starts at ${top}; add \`norns verify --changed\` to its own hook`;
	const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
	if (!pkg.scripts?.verify) return 'skipped: package.json needs the script `"verify": "norns verify"`';

	const current = git('config', '--get', 'core.hooksPath');
	if (current && resolve(cwd, current) !== resolve(cwd, '.githooks')) return `skipped: git already uses hooks from ${current}`;
	const own = join(resolve(cwd, git('rev-parse', '--git-common-dir') ?? '.git'), 'hooks', 'pre-commit');
	if (!current && existsSync(own)) return 'skipped: there is already a pre-commit hook in .git/hooks';

	const file = join(cwd, '.githooks', 'pre-commit');
	if (!existsSync(file)) {
		const bun = pkg.packageManager?.startsWith('bun') || existsSync(join(cwd, 'bun.lock'));
		mkdirSync(join(cwd, '.githooks'), { recursive: true });
		writeFileSync(file, hookText(bun ? 'bun run verify --changed' : 'npm run --silent verify -- --changed'));
	}
	chmodSync(file, 0o755);
	if (!current && git('config', 'core.hooksPath', '.githooks') === null) return 'failed: git config did not accept core.hooksPath';
	return 'pre-commit runs `norns verify --changed` (skip once with `git commit --no-verify`)';
}

export const hookText = (command) => `#!/bin/sh
# Lint, type check of what changed, tests and the security policy. Checks the
# files as they are on disk. The build and the dependency audit are left to
# \`norns verify\`.
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE
exec ${command}
`;
