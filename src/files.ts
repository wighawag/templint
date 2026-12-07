import {execFileSync, spawnSync} from 'node:child_process';
import {existsSync, readFileSync, realpathSync} from 'node:fs';
import {
	basename,
	dirname,
	isAbsolute,
	join,
	relative,
	resolve,
} from 'node:path';

/**
 * A repository as the checks see it: its tracked files (paths relative to the
 * root, `/`-separated) and a reader for them.
 */
export type Repo = {files: string[]; read: (file: string) => string};

/**
 * The root of the git repository holding `cwd`, or undefined outside one.
 * Throws when git cannot be run, or refuses for another reason (a
 * `safe.directory` refusal, say), with git's own first line.
 */
export function gitRoot(cwd: string): string | undefined {
	const done = spawnSync('git', ['rev-parse', '--show-toplevel'], {
		cwd,
		encoding: 'utf8',
		// git's messages in English, so that its refusal can be read
		env: {...process.env, LC_ALL: 'C'},
	});
	if (done.error) {
		if ((done.error as NodeJS.ErrnoException).code === 'ENOENT')
			throw new Error(
				'git not found: templint reads the tracked files with it',
			);
		throw done.error;
	}
	if (done.status === 0) return realpathSync.native(done.stdout.trim());
	if (/not a git repository/i.test(done.stderr)) return undefined;
	const first = done.stderr.trim().split(/\r?\n/)[0] ?? '';
	throw new Error(
		`git rev-parse --show-toplevel: ${first || (done.signal ?? `exit ${done.status}`)}`,
	);
}

/** `path` with the symlinks of its longest existing part resolved. */
function realpathOfExisting(path: string): string {
	const rest: string[] = [];
	let at = path;
	for (;;) {
		try {
			return join(realpathSync.native(at), ...rest.reverse());
		} catch {
			const parent = dirname(at);
			if (parent === at) return path;
			rest.push(basename(at));
			at = parent;
		}
	}
}

/**
 * A path given on the command line (relative to `cwd`, or absolute) as a path
 * relative to the repository `root`, `/`-separated; undefined when it is
 * outside the repository, or the repository itself.
 */
export function fromRoot(
	root: string,
	cwd: string,
	path: string,
): string | undefined {
	// the folders of the path resolved, not its last part: a tracked symlink
	// is excluded by its own path
	const given = resolve(realpathSync.native(cwd), path);
	const absolute = join(realpathOfExisting(dirname(given)), basename(given));
	const inside = relative(root, absolute);
	if (inside === '' || inside.split(/[\\/]/)[0] === '..' || isAbsolute(inside))
		return undefined;
	return inside.replace(/\\/g, '/');
}

/**
 * The repository at `root`: what `git ls-files` lists, less a tracked file
 * deleted from the checkout.
 */
export function readRepo(root: string): Repo {
	const files = execFileSync('git', ['ls-files', '-z'], {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024,
	})
		.split('\0')
		.filter((file) => file !== '' && existsSync(join(root, file)));
	return {files, read: (file) => readFileSync(join(root, file), 'utf8')};
}

function normalise(path: string): string {
	return path.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
}

/**
 * `files` less those `exclude` names: a file by its path, a folder by its path
 * with or without a trailing `/` (and everything under it).
 */
export function excludeFiles(files: string[], exclude: string[]): string[] {
	const prefixes = exclude
		.map(normalise)
		.filter((path) => path !== '')
		.map((path) => path.replace(/\/+$/, ''));
	return files.filter(
		(file) =>
			!prefixes.some(
				(prefix) => file === prefix || file.startsWith(`${prefix}/`),
			),
	);
}
