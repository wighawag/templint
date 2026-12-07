import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';

/**
 * A repository as the checks see it: its tracked files (paths relative to the
 * root, `/`-separated) and a reader for them.
 */
export type Repo = {files: string[]; read: (file: string) => string};

/** The root of the git repository holding `cwd`, or undefined outside one. */
export function gitRoot(cwd: string): string | undefined {
	try {
		return execFileSync('git', ['rev-parse', '--show-toplevel'], {
			cwd,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
		}).trim();
	} catch {
		return undefined;
	}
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
